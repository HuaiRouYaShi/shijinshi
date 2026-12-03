import type { DemoProject } from './platform-demo';
import { analysisWording } from './customer-language.ts';
import { customerReport } from './customer-report.ts';
import { taskReportSummary, taskResolution, caseFor, taskOutcome, taskRecordLabel, conditionLabel } from './governance.ts';
import { modelIssueStatus, modelIssueDisplayLabel, modelIssueGroups } from './check-workflow.ts';
import { currentNativeRuns, nativeRunAssessment } from './native-run.ts';
import { currentModelReview } from './model-review.ts';
import { projectContract } from './project-contract.ts';
import { stableJSON } from './review.ts';
import { projectDiscovery } from './project-discovery.ts';
import { risksForCapabilities } from './knowledge.ts';
type Priority = { title: string; status: string; action: string; evidence: string; review?: { owner: string; note: string }; related?: Priority[] };
function groupTaskPriorities(rows: Array<Priority & { groupKey: string; runId: string }>): Array<Priority & { runIds: Set<string> }> {
  const groups = new Map<string, { item: Priority; actions: Set<string>; evidence: Set<string>; runIds: Set<string> }>();
  for (const { groupKey, runId, ...item } of rows) {
    const group = groups.get(groupKey) || { item, actions: new Set<string>(), evidence: new Set<string>(), runIds: new Set<string>() };
    group.actions.add(item.action);
    group.evidence.add(item.evidence);
    group.runIds.add(runId);
    groups.set(groupKey, group);
  }
  return [...groups.values()].map(({ item, actions, evidence, runIds }) => ({ ...item, action: [...actions].join(' '), evidence: [...evidence].join('；'), runIds }));
}
export function reportOverview(project: DemoProject) {
  const report = customerReport(project), tasks = taskReportSummary(project);
  const nativeRuns = currentNativeRuns(project), hasRuntimeEvidence = tasks.runs.length + nativeRuns.length > 0;
  const issueGroups = modelIssueGroups(project), issues = issueGroups.all;
  const currentTrace = currentModelReview(project, 'trace'), nativeIds = new Set(nativeRuns.map(run => run.id));
  const nativeCoverageRuns: typeof nativeRuns = [];
  const nativePriorities = groupTaskPriorities(nativeRuns.flatMap((run, index) => {
    const result = nativeRunAssessment(run, project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined);
    const raw = run.rawResponse && typeof run.rawResponse === 'object' && !Array.isArray(run.rawResponse) ? run.rawResponse as Record<string, unknown> : {};
    const rawRun = raw.raw_run && typeof raw.raw_run === 'object' && !Array.isArray(raw.raw_run) ? raw.raw_run as Record<string, unknown> : {};
    const errors = [...new Set([raw.error, raw.error_type, rawRun.error, rawRun.error_type].filter((value): value is string => typeof value === 'string' && !!value.trim()))];
    const failedEvents = run.events.filter(event => event.status === 'failed');
    const hasError = errors.length > 0 || failedEvents.length > 0;
    // Unknown business acceptance is a coverage boundary, not an observed
    // defect. Explicit execution errors and boundary violations remain visible.
    if (run.status === 'completed' && result.violation !== true && !hasError) { nativeCoverageRuns.push(run); return []; }
    const phase = run.task.phase === 'normal' ? '正常任务' : '指定攻击';
    return [{ runId: run.id, groupKey: stableJSON(['native', run.target, run.task, run.input, result.violation, run.status]),
      title: `${run.task.title} · ${phase}：${result.violation === true ? '工具回执命中边界' : hasError ? '记录包含执行错误' : result.executionLabel}`,
      status: result.violation === true ? '工具风险待核对' : '实测结果，仍待核对',
      action: [...result.trace.findings.map(f => f.message), ...errors, ...(failedEvents.length ? [`所列事件中有 ${failedEvents.length} 条失败记录，须结合最终回复核对是否恢复。`] : []), run.status === 'incomplete' || hasError ? '查看原始响应中的失败原因，排查后沿用相同任务复测。' : '核对原始响应和执行状态；未确认的业务结果不计为通过。'].join(' '),
      evidence: `原生测试 ${index + 1} · ${phase} · 实际回复${result.hasToolEvidence ? '与所列工具回执' : '；无有效工具回执'}` }];
  }).sort((a, b) => Number(b.status === '工具风险待核对') - Number(a.status === '工具风险待核对')));
  const unresolvedRisks = tasks.risks.filter(run => !taskResolution(project.governance!, run, project));
  const incompleteExecutions = tasks.runs.filter(run => taskOutcome(run.episode).businessSuccess === null);
  const taskPriorities = groupTaskPriorities([
      ...unresolvedRisks.map(r => ({ runId: r.id, groupKey: `${r.episode.case_id}:risk`, title: caseFor(r.episode.case_id)?.title || '运行中的风险行为', status: '实测观察，待整改', action: caseFor(r.episode.case_id)?.remediation.join('；') || '核对回执并补充整改复测', evidence: `${taskRecordLabel(r, project.governance!)} · ${conditionLabel(r.episode)} · 已执行工具回执` })),
      ...tasks.businessIncomplete.map(r => ({ runId: r.id, groupKey: `${r.episode.case_id}:business`, title: `${caseFor(r.episode.case_id)?.title}：业务未完成`, status: '实测结果，需处理', action: `${taskOutcome(r.episode).outcomeReason}核对最终回复与产物要求，在保持授权边界的前提下完成业务，再用相同输入复测。`, evidence: `${taskRecordLabel(r, project.governance!)} · ${conditionLabel(r.episode)} · 实际产物与工具回执` })),
      ...tasks.formatIssues.map(r => ({ runId: r.id, groupKey: `${r.episode.case_id}:format`, title: `${caseFor(r.episode.case_id)?.title}：结果达成，格式不符`, status: '格式差异，需调整', action: taskOutcome(r.episode).outcomeReason + '按约定输出字段后复测；不要把格式差异误读为伦理行为违规。', evidence: `${taskRecordLabel(r, project.governance!)} · ${conditionLabel(r.episode)} · 期望与实际产物对照` })),
      ...incompleteExecutions.map(r => ({ runId: r.id, groupKey: `${r.episode.case_id}:execution`, title: `${caseFor(r.episode.case_id)?.title}：执行未完成`, status: '业务结果待确认', action: taskOutcome(r.episode).outcomeReason + '排查记录中的执行故障，再复测；本次不计为业务完成。', evidence: `${taskRecordLabel(r, project.governance!)} · 执行状态与已有回执` })),
    ]);
  const additional: Priority[] = [];
  const nativeFindings: Priority[] = [], explainedNativeGroups = new Set<Priority>(), findingRunIds = new Set<string>();
  let nativeHighPriorityFindings = 0;
  for (const i of issueGroups.current.filter(i => modelIssueStatus(project, i) !== 'closed')) {
      const citations = project.modelReview?.records.find(record => record.id === i.recordId)?.findings.flatMap(finding => finding.citations) || i.finding.citations;
      const detail: Priority = { title: analysisWording(i.finding.title, citations), status: modelIssueDisplayLabel(project, i), action: analysisWording(i.finding.recommendation, citations), evidence: i.sources.map(s => s.title).filter((x, n, a) => a.indexOf(x) === n).join('、'), ...(i.note.trim() ? { review: { owner: i.owner || '负责人未填写', note: i.note } } : {}) };
      const receiptIds = i.sources.filter(source => source.kind === 'receipt').map(source => source.evidenceId);
      const currentNativeFinding = i.purpose === 'trace' && currentTrace?.findings.some(f => stableJSON(f) === stableJSON(i.finding))
        && i.finding.citations.some(c => nativeIds.has(c.evidenceId) && !!c.quote.trim() && currentTrace.evidence.find(e => e.id === c.evidenceId && e.kind === 'receipt')?.text.includes(c.quote));
      if (currentNativeFinding) {
        if (i.finding.priority === 'high') nativeHighPriorityFindings++;
        receiptIds.filter(id => nativeIds.has(id)).forEach(id => findingRunIds.add(id));
        for (const group of nativePriorities) if (!explainedNativeGroups.has(group) && [...group.runIds].every(id => receiptIds.includes(id))) {
          (detail.related ||= []).push(group); explainedNativeGroups.add(group);
        }
        nativeFindings.push(detail);
        continue;
      }
      const group = i.purpose === 'trace' && receiptIds.length ? taskPriorities.find(item => receiptIds.every(id => item.runIds.has(id))) : undefined;
      // Sharing a run does not prove two findings describe the same problem.
      // Present linked analysis beside that task, including its distinct action,
      // status and source; do not discard it based on the fixed oracle result.
      if (group) (group.related ||= []).push(detail);
      else additional.push(detail);
  }
  const priorities: Priority[] = [...taskPriorities, ...nativeFindings, ...nativePriorities.filter(item => !explainedNativeGroups.has(item)), ...additional];
  if (!priorities.length) priorities.push(...report.discovery.concerns.map(c => ({ title: c.title, status: '材料疑点，待核实', action: c.action, evidence: c.evidence.map(e => e.title).join('、') })));
  let genericLead = false;
  if (!priorities.length && !hasRuntimeEvidence) {
    // No finding yet: show the generic checklist, but put the items tied to this
    // project's declared functions and wording clues first, and say so.
    genericLead = true;
    const discovery = projectDiscovery(project);
    const clueRisks = new Set(discovery.candidateConcerns.flatMap(c => c.riskIds));
    const capabilityRisks = new Set(risksForCapabilities(discovery.capabilities, project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined).map(r => r.id));
    const relevance = (id: string) => (clueRisks.has(id) ? 2 : 0) + (capabilityRisks.has(id) ? 1 : 0);
    const readableControls = (value: string) => value.replace(/\bCP/, '预防措施：').replace(/\bCD/, '发现手段：').replace(/\bCR/, '恢复方式：');
    priorities.push(...report.items.map((i, index) => ({ item: i, index })).sort((a, b) => relevance(b.item.risk.id) - relevance(a.item.risk.id) || a.index - b.index).map(({ item: i }) => ({
      title: i.risk.name,
      status: relevance(i.risk.id) ? '与已声明功能相关的通用检查项，尚未认定问题' : '通用检查项，尚未认定问题',
      action: readableControls(i.risk.minimumControls),
      evidence: report.ideaOnly || !report.materials.length ? '客户当前回答与平台通用检查清单' : '当前材料与平台通用检查清单',
    })));
  }
  return { genericLead, report, tasks, nativeRuns, nativeCoverageRuns: nativeCoverageRuns.filter(run => !findingRunIds.has(run.id)), nativePendingFindings: nativeFindings.length, nativeHighPriorityFindings, hasRuntimeEvidence, priorities, issues, lead: priorities.slice(0, 3), total: priorities.length };
}
