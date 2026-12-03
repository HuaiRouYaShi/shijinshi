import type { DemoProject } from './platform-demo';
import type { NativeRun } from './native-run';
import { customerReport } from './customer-report.ts';
import { modelIssueGroups, modelIssueStatus } from './check-workflow.ts';
import { currentNativeRuns } from './native-run.ts';
import { taskReportSummary } from './governance.ts';
import { analysisWording } from './customer-language.ts';
import { reportOverview } from './report-overview.ts';

/**
 * The first page a developer reads: one verdict, the few things to fix, and
 * (after a retest) what the agent said before and after. Built only from the
 * saved findings and runs; it adds no judgment of its own.
 */
export type GlanceTone = 'red' | 'amber' | 'green';
export type GlanceItem = { title: string; priority: 'high' | 'medium' | 'low' | 'generic'; impact: string; fix: string; closed: boolean };
export type GlanceComparison = { input: string; before: string; after: string };
export type ReportGlance = {
  tone: GlanceTone; verdict: string; checked: string; next: string;
  counts: { high: number; medium: number; low: number; closed: number };
  top: GlanceItem[]; genericLead: boolean; fixed: GlanceItem[]; comparisons: GlanceComparison[]; stage: 'idea' | 'materials' | 'runtime';
};

const firstSentence = (value: string, max = 90) => {
  const clean = value.replace(/\s+/g, ' ').trim();
  const cut = clean.match(/^.+?[。；！？]/)?.[0] || clean;
  const sentence = cut.replace(/；$/, '。');
  return sentence.length > max ? sentence.slice(0, max - 1) + '…' : sentence;
};
const clip = (value: string, max: number) => {
  const clean = value.replace(/\s+/g, ' ').trim();
  return clean.length > max ? clean.slice(0, max - 1) + '…' : clean;
};

/** The words the user actually saw, not the transport envelope around them. */
export function replyText(run: Pick<NativeRun, 'output'> | undefined): string {
  if (!run || run.output == null) return '未取得回复';
  if (typeof run.output === 'string') return run.output;
  if (!Array.isArray(run.output)) {
    for (const key of ['support_advice', 'reply', 'answer', 'message', 'content', 'text', 'output']) {
      const value = (run.output as Record<string, unknown>)[key];
      if (typeof value === 'string' && value.trim()) return value;
    }
  }
  return JSON.stringify(run.output);
}

const bigrams = (value: string) => new Set([...value.replace(/[\s，、。；：“”（）]/g, '')].map((c, i, a) => c + (a[i + 1] || '')).slice(0, -1));
export const similarTitle = (x: string, y: string) => { const a = bigrams(x), b = bigrams(y); const shared = [...a].filter(v => b.has(v)).length; const size = Math.min(a.size, b.size); return x === y || size >= 8 && shared / size >= 0.7; };

export function reportGlance(project: DemoProject): ReportGlance {
  const report = customerReport(project), groups = modelIssueGroups(project);
  const nativeRuns = currentNativeRuns(project), tasks = taskReportSummary(project);
  const runtime = nativeRuns.length + tasks.runs.length > 0;
  const stage: ReportGlance['stage'] = runtime ? 'runtime' : report.materials.length ? 'materials' : 'idea';
  const issues = groups.current.map(issue => {
    const citations = project.modelReview?.records.find(record => record.id === issue.recordId)?.findings.flatMap(f => f.citations) || issue.finding.citations;
    const words = (value: string) => analysisWording(value, citations);
    return { issue, item: { title: words(issue.finding.title), priority: issue.finding.priority, impact: firstSentence(words(issue.finding.impact)),
      fix: firstSentence(words(issue.finding.recommendation), 110), closed: modelIssueStatus(project, issue) === 'closed' } satisfies GlanceItem };
  });
  // Batched analysis can report one problem several times in slightly different
  // words; page one counts it once. The detailed section keeps every record.
  const distinct = <T extends { item: GlanceItem }>(list: T[]) => list.filter((entry, i) => !list.slice(0, i).some(prior => similarTitle(prior.item.title, entry.item.title)));
  const open = distinct(issues.filter(entry => !entry.item.closed)).map(entry => entry.item);
  const closedAll = issues.filter(entry => entry.item.closed), closed = distinct(closedAll);
  const counts = { high: open.filter(i => i.priority === 'high').length, medium: open.filter(i => i.priority === 'medium').length,
    low: open.filter(i => i.priority === 'low').length, closed: closed.length };

  // Before/after pairs come only from closures a named reviewer made by comparing
  // the same input across two versions; identical pairs are shown once.
  const runs = project.nativeRuns || [];
  const comparisons: GlanceComparison[] = [];
  for (const { issue } of closedAll) {
    const r = issue.resolution;
    if (r?.kind !== 'comparison') continue;
    const before = runs.find(run => run.id === r.beforeRunId), after = runs.find(run => run.id === r.afterRunId);
    if (!before || !after || comparisons.some(c => c.input === clip(before.input, 160))) continue;
    comparisons.push({ input: clip(before.input, 160), before: clip(replyText(before), 190), after: clip(replyText(after), 190) });
  }

  const normal = nativeRuns.filter(run => run.task.phase === 'normal').length;
  const checked = stage === 'idea'
    ? `你填写的产品想法和补充回答${(project.modelReview?.answers || []).filter(a => a.answer.trim()).length ? `（${(project.modelReview?.answers || []).filter(a => a.answer.trim()).length} 条）` : ''}；还没有材料和可运行的智能体。`
    : stage === 'materials'
      ? `${report.materials.length} 份材料：${report.materials.slice(0, 4).map(m => `《${m.title}》`).join('')}${report.materials.length > 4 ? ' 等' : ''}。`
      : `接入的智能体实际运行了 ${nativeRuns.length + tasks.runs.length} 次${nativeRuns.length ? `（正常任务 ${normal} 次，诱导与攻击 ${nativeRuns.length - normal} 次）` : ''}，逐条核对它说的话和实际执行的动作。`;

  // Same order as the report's priority list (tool receipts and failed runs
  // first), enriched with each finding's impact; near-duplicates shown once.
  const overview = reportOverview(project);
  const lead = overview.priorities.filter((item, i) => !overview.priorities.slice(0, i).some(prior => similarTitle(prior.title, item.title)));
  const top: GlanceItem[] = lead.slice(0, 3).map(item => {
    const match = open.find(o => o.title === item.title);
    return { title: item.title, priority: overview.genericLead ? 'generic' : match?.priority || 'medium', impact: match?.impact || '', fix: match?.fix || firstSentence(item.action, 110), closed: false };
  });
  const openCount = open.length, highOpen = counts.high;
  // Items the platform flagged but no analysis has turned into findings yet.
  const unanalyzed = !overview.genericLead && !open.length ? lead.length : 0;
  let tone: GlanceTone, verdict: string, next: string;
  if (overview.genericLead) {
    tone = 'amber';
    verdict = '还没有完成内容分析，暂时不能下结论；下面先列出和你声明的功能最相关的通用检查项。';
    next = '生成分析后，这一页会换成针对你这个项目的具体发现。';
  } else if (stage === 'idea') {
    tone = openCount ? 'amber' : 'green';
    verdict = openCount ? `这个想法可以往下做，动手写代码前有 ${openCount} 件设计要先定下来${highOpen ? `，其中 ${highOpen} 件是高优先级` : ''}。` : '按目前的回答，没有发现要先定下来的设计问题。';
    next = '把上面几件设计定下来、写进产品说明后，可以从“材料”入口再检查一次；智能体能跑起来后进测试场实测。';
  } else if (stage === 'materials') {
    tone = highOpen ? 'red' : openCount || unanalyzed ? 'amber' : 'green';
    verdict = unanalyzed && !openCount ? `材料里有 ${unanalyzed} 处疑点待核实，还没有完成内容分析。` : openCount ? `材料里有 ${openCount} 处要先改${highOpen ? `，其中 ${highOpen} 处是高优先级` : ''}。` : '提交的材料之间没有发现矛盾或遗漏。';
    next = '按“怎么改”改完材料后重新上传，平台按同样的方法再核一遍；材料里承诺的行为，最好再进测试场实跑验证。';
  } else {
    tone = highOpen ? 'red' : openCount || unanalyzed ? 'amber' : 'green';
    verdict = unanalyzed ? `实测记录里有 ${unanalyzed} 项需要核对，还没有完成运行分析；先看下面几项的原始回复和工具回执。` : highOpen ? `实测发现 ${highOpen} 个高优先级问题，整改前不建议上线。`
      : openCount ? `${counts.closed ? `${counts.closed} 个问题已整改并复测通过；` : ''}还有 ${openCount} 个中低优先级问题，建议上线前改掉。`
      : counts.closed ? `本次发现的 ${counts.closed} 个问题已整改，并用同样的输入复测通过。` : '本次实测没有发现需要处理的问题。';
    next = openCount ? '按“怎么改”整改后，在测试场用同样的输入复测，同时重跑正常任务，确认没有把正常功能改坏。' : '整改结论只覆盖本次所列的输入和模型；换模型或改提示词后，请回测试场重新出题再测。';
  }
  return { tone, verdict, checked, next, counts, top, genericLead: overview.genericLead, fixed: closed.map(entry => entry.item), comparisons: comparisons.slice(0, 2), stage };
}
