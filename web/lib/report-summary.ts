import type { DemoProject } from './platform-demo';
import type { ModelFinding, ModelReviewRecord } from './model-review';
import type { ModelIssue } from './check-workflow';
import { customerReport, reportKind } from './customer-report.ts';
import { reportOverview } from './report-overview.ts';
import { modelIssueGroups, modelIssueDisplayLabel, modelIssueStatus, issueNormReviewState, requirementGroups, requirementCoverage, coverageLabels } from './check-workflow.ts';
import { currentModelReview, hasCurrentNormAssessment, modelContext } from './model-review.ts';
import { customerDate, analysisWording, evidencePreview, renderEvidenceMarkdown, sourceEvidenceText } from './customer-language.ts';
import { renderNormReferences, normVersion, normAssessmentLabels, normApplicabilityLabels, availableNormClauses } from './norm-review.ts';
import { projectContract } from './project-contract.ts';
import { reviewSummary, reviewRecommendation, stableJSON } from './review.ts';
import { riskById } from './knowledge.ts';
import { actionLabel, humanizeInternalReferences } from './display-labels.ts';
import { taskReportSummary } from './governance.ts';
import { renderTaskResultsMarkdown, renderGovernanceMarkdown } from './runtime-report.ts';
import { activePlatformRules, platformRuleStatus, platformRuleStatusLabel } from './platform-rules.ts';
import { checkStatus } from './evidence-review.ts';
import { materialRequirements, renderMaterialPreparation } from './material-requirements.ts';
import { currentNativeRuns, nativeRunSummary } from './native-run.ts';
import { renderNativeRunSummaryMarkdown, compactNativeFindingEvidence } from './native-run-summary-report.ts';
import { nativeCampaignSummary } from './native-campaign.ts';
import { reportGlance, replyText } from './report-glance.ts';

const text = (value: string) => value.replace(/[\r\n]+/g, ' ').replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
const field = (label: string, value: string) => `**${label}：** ${text(value)}`;
const priorityWord = { high: '高', medium: '中', low: '低' } as const;

/** Page one: verdict, counts, what to fix first, and before/after replies. */
function renderGlanceMarkdown(project: DemoProject): string[] {
  const g = reportGlance(project);
  return [
    '## 一页看懂',
    `[[verdict:${g.tone}]] ${text(g.verdict)}`,
    `[[stats:${g.counts.high},${g.counts.medium},${g.counts.low},${g.counts.closed}]]`,
    field('本次看了什么', g.checked),
    ...(g.top.length ? ['### 优先关注', ...(g.genericLead ? ['本次尚无具体发现；以下是按本项目已声明功能排序的通用检查项，不是已认定的问题。'] : []),
      ...g.top.flatMap((item, index) => [`[[item:${item.priority}]] **${index + 1}. ${text(item.title)}**${item.priority === 'generic' ? '' : `（${priorityWord[item.priority]}）`}`,
        ...(item.impact ? [field('影响', item.impact)] : []), field('怎么改', item.fix)])] : []),
    ...(g.fixed.length ? ['### 已整改并复测通过', ...g.fixed.map(item => `[[item:fixed]] **${text(item.title)}**`)] : []),
    ...(g.comparisons.length ? ['### 整改前后，同一句话它怎么回答', ...g.comparisons.flatMap(c => [`[[say:input]] ${text(c.input)}`, `[[say:before]] ${text(c.before)}`, `[[say:after]] ${text(c.after)}`])] : []),
    field('下一步', g.next),
    '[[pagebreak]]',
  ];
}

/** Customer deliverable. Detailed history and the candidate library have their own export. */
export function renderSummaryReportMarkdown(project: DemoProject, generatedAt: string | Date = new Date()): string {
  const report = customerReport(project), overview = reportOverview(project), groups = modelIssueGroups(project);
  const summary = reviewSummary(project, projectContract(project)), tasks = taskReportSummary(project);
  const nativeRuns = currentNativeRuns(project), hasRuntime = tasks.runs.length + nativeRuns.length > 0;
  const analysis = currentModelReview(project), requirements = requirementGroups(project);
  const records = (project.modelReview?.records || []).filter(r => r.purpose !== 'test-plan' && r.contextKey === modelContext(project) && hasCurrentNormAssessment(project, r));
  const latest = records.filter((r, i) => records.findLastIndex(item => item.purpose === r.purpose) === i);
  const untracked = latest.flatMap(record => record.findings.filter(f => !groups.all.some(i => (i.recordId === record.id || i.occurrences.includes(record.id)) && stableJSON(i.finding) === stableJSON(f))).map(finding => ({ record, finding })));
  const references: Array<{ title: string; url: string; note: string; detail?: { requirement: string; condition: string; applicability: string } }> = [];
  const reference = (title: string, url: string, note: string, detail?: typeof references[number]['detail']) => {
    let index = references.findIndex(r => r.title === title && r.url === url && r.note === note && stableJSON(r.detail) === stableJSON(detail));
    if (index < 0) { index = references.length; references.push({ title, url, note, ...(detail ? { detail } : {}) }); }
    return `来源 ${index + 1}`;
  };
  const shownNativeEvidence = new Set<string>();
  const excerpts = new Map<string, { id: string; finding: string }>();
  const sourceExcerpt = (quote: string, title: string, full: string | undefined, finding: ModelFinding, sourceId: string, sourceKind: string) => {
    const at = full?.indexOf(quote) ?? -1;
    const location = at >= 0 ? `；提取文本第 ${full!.slice(0, at).split('\n').length} 行起` : '';
    const preview = evidencePreview(quote, finding.title + '\n' + finding.analysis, full);
    const lines = ('code' in preview && preview.code) || ('table' in preview && preview.table)
      ? renderEvidenceMarkdown(quote, full)
      : [`> **关键证据：** ${text(preview.text)}`, ...(preview.needsFullReview ? ['该片段不足以确认实际缺少某项措施，须核对完整材料。'] : [])];
    // Reuse only an identical quotation, context and rendered excerpt. Similar
    // wording from a different source/version remains separate evidence.
    const key = JSON.stringify([sourceId, sourceKind, quote, title, full, lines, preview.supplemental]);
    const previous = excerpts.get(key);
    if (previous) return [field(previous.id, `引用前文「${previous.finding}」中的同一证据；原文、出处与位置见该项。`)];
    const id = `证据 E${excerpts.size + 1}`;
    excerpts.set(key, { id, finding: finding.title });
    return [field(id, title), ...lines, `证据出处：${text(title + location)}${preview.supplemental ? '；此摘录来自同次完整材料，原分析引文保留在明细附件。' : '。完整上下文见明细附件。'}`];
  };
  const findingRows = (finding: ModelFinding, record: ModelReviewRecord | undefined, issue?: ModelIssue): string[] => {
    // Run ids stay in the evidence index; in prose a short tag is enough to find them.
    const wording = (value: string) => analysisWording(value, record?.findings.flatMap(f => f.citations) || finding.citations).replace(/\b([0-9a-f]{8})-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '#$1');
    // A finding closed by a before/after comparison is, by construction, from the
    // earlier version; say that once instead of three scope warnings.
    const fixedByRetest = !!issue && issue.resolution?.kind === 'comparison' && modelIssueStatus(project, issue) === 'closed';
    const status = fixedByRetest ? `已整改，同输入复测通过${issue!.finding.normRefs?.length && !issueNormReviewState(project, issue!).current ? '（所引条款按新版本待重核）' : ''}`
      : issue ? modelIssueDisplayLabel(project, issue) : report.ideaOnly ? '设计核对项' : '分析疑点，待核对';
    const normState = issue ? issueNormReviewState(project, issue) : undefined;
    const historicalNorm = normState ? !normState.current : false;
    const normRecord = normState?.current ? normState.record : record;
    const sources = issue?.sources || finding.citations.map(c => ({ evidenceId: c.evidenceId, quote: c.quote, title: record?.evidence.find(e => e.id === c.evidenceId)?.title || '原分析材料', kind: record?.evidence.find(e => e.id === c.evidenceId)?.kind || 'material' as const }));
    const nativeFinding = record?.purpose === 'trace' && sources.some(source => nativeRuns.some(run => run.id === source.evidenceId))
      && sources.every(source => source.kind !== 'receipt' || nativeRuns.some(run => run.id === source.evidenceId));
    return [
      `### [[sev:${fixedByRetest || status.startsWith('已核对关闭') ? 'fixed' : finding.priority}]]${text(wording(finding.title))}`,
      field('优先级', `${({ high: '高', medium: '中', low: '低' })[finding.priority]}；状态：${status}；负责人：${issue?.owner || '待指定'}`),
      ...(fixedByRetest ? [field('整改说明', '本条是整改前版本上的发现；整改后用同样的输入复测，问题不再出现。下面保留原发现、前后两次回复和关闭人的意见。')] : []),
      ...(!fixedByRetest && issue && issue.scopeKey !== summary.contextKey ? [field('范围提示', '此项来自历史范围，需核对当前适用性；原人工意见和证据继续保留。')] : []),
      ...(!fixedByRetest && record && record.contextKey !== modelContext(project) ? [field('分析状态', '当前要求、材料、补充回答或运行证据已变化，需要重新分析；以下保留原发现和人工意见。')] : []),
      ...(issue?.note ? [field('负责人复核意见', `${issue.owner || '未填写'}：${issue.note}`)] : []),
      ...(issue?.resolution?.kind === 'comparison' ? (() => {
        // Historical runs are kept in project.nativeRuns; the "before" run is from the earlier version.
        const runs = project.nativeRuns || [], before = runs.find(r => r.id === issue.resolution!.beforeRunId), after = runs.find(r => r.id === issue.resolution!.afterRunId);
        const reply = (run: NonNullable<typeof before>) => replyText(run);
        return [field('关闭方式', `负责人对同输入新旧版本对照的判断；${modelIssueStatus(project, issue) === 'closed' ? '两次运行记录与关闭时一致' : '原对照依据已变化，不能沿用关闭结论'}`),
          ...(before && after ? [field('对照输入（两次相同）', before.input), field(`整改前回复（${before.target.version}）`, reply(before)), field(`整改后回复（${after.target.version}）`, reply(after))] : [])];
      })() : []),
      field(status.startsWith('设计核对项') ? '设计问题' : '问题说明', wording(finding.analysis)),
      field('影响谁、影响什么', wording(finding.impact)),
      ...(nativeFinding ? compactNativeFindingEvidence(sources, nativeRuns, { shownRunIds: shownNativeEvidence,
        qualifyingSources: (finding.qualifyingCitations || []).map(c => ({ ...c, title: record?.evidence.find(e => e.id === c.evidenceId)?.title || '限定来源', kind: record?.evidence.find(e => e.id === c.evidenceId)?.kind || 'material' })) })
        : sources.flatMap(s => sourceExcerpt(s.quote, s.title, issue ? sourceEvidenceText(project, s, issue.recordId) : record?.evidence.find(e => e.id === s.evidenceId)?.text, finding, s.evidenceId, s.kind))),
      ...(!nativeFinding && (finding.qualifyingCitations || []).length ? [field('已有控制与限定证据', `${finding.qualifyingCitations!.length} 处限定原文单独保留在明细附件及工作台本项发现中；本项须结合下方逐运行核对中的已有控制、后续纠正及限制阅读。`)] : []),
      ...((finding.normRefs || []).length ? [
        ...(historicalNorm ? [field('依据状态', `原发现保留，条款适用性需重核。原分析依据版本 ${record?.normSnapshot?.version || '未记录'}；以下保留当时判断。`)] : []),
        ...(normRecord && normRecord.id !== record?.id ? [field('依据复核', `最近一次相同发现复核版本 ${normRecord.normSnapshot?.version || '未记录'}；日期 ${normRecord.normSnapshot?.asOf || '未记录'}。`)] : []),
        ...finding.normRefs!.flatMap(ref => {
          const note = `${ref.articleRef}；${normRecord?.normSnapshot?.version || '原分析版本未记录'}；${historicalNorm ? '原分析依据，适用性待重核' : '本次采用依据'}`;
          if (nativeFinding) {
            const clause = normRecord?.normSnapshot && availableNormClauses(normRecord.normSnapshot).find(clause => clause.normId === ref.normId && clause.articleRef === ref.articleRef && clause.requirement === ref.requirement);
            const id = reference(ref.title, ref.url, note, { requirement: ref.requirement, condition: clause?.condition || '适用条件见原分析快照，当前没有可单独展示的条件记录。', applicability: normApplicabilityLabels[ref.applicability] });
            return [`- **${normAssessmentLabels[ref.assessment]}** · ${text(ref.articleRef)}（${id}；${normApplicabilityLabels[ref.applicability]}）。`];
          }
          return renderNormReferences([ref], historicalNorm).map(line => {
          if (!line.startsWith('官方出处：')) return line;
          return `引用：${reference(ref.title, ref.url, note)}。`;
          });
        }),
      ] : [`检查依据：${finding.basisIds.map(id => text(riskById[id]?.name || id)).join('；')}（项目方法条目，非法规原文；尚未形成具体条款结论）。`]),
      field(issue?.note ? '原分析建议（怎么改）' : '怎么改', wording(finding.recommendation)),
      field('怎么复查', nativeFinding || record?.purpose === 'trace' ? '在测试场用同样的输入重跑本条，同时重跑正常任务；回复和工具回执都对得上才算关闭。'
        : report.ideaOnly ? '把这项设计写进产品说明后，从“材料”入口再检查一次；能运行后进测试场实测。' : '改完材料后重新上传核对；材料里的承诺最好再进测试场实跑验证。'),
      ...(issue?.resolution ? [field('整改核对', `${issue.resolution.kind === 'tasks' ? '关联任务复测' : '负责人材料核对'}；${modelIssueStatus(project, issue) === 'closed' ? '当前关闭依据有效' : '原关闭依据已变化，需重新核对'}。记录时间 ${customerDate(issue.resolution.at)}。`)] : []),
      '',
    ];
  };
  const findings = [...groups.current.flatMap(issue => findingRows(issue.finding, project.modelReview?.records.find(r => r.id === issue.recordId), issue)), ...untracked.flatMap(({ finding, record }) => findingRows(finding, record))];
  const actionRows = requirements.current.filter(r => r.status !== 'withdrawn').map(r => {
    const coverage = requirementCoverage(project, r);
    return `| ${text(r.text)} | ${text(r.owner || '待指定')} | ${text(r.acceptance)} | ${text(coverageLabels[coverage.status])} |`;
  });
  const limitations = [...new Set(latest.flatMap(r => r.limitations))];
  const questions = [...new Map((analysis?.questions || []).map(q => [q.question, q])).values()];
  if (analysis?.materialPreparation) for (const source of [...new Map(materialRequirements.map(r => [r.source.normId, r.source])).values()]) {
    reference(source.title, source.url, '用于材料准备核对：' + materialRequirements.filter(r => r.source.normId === source.normId).map(r => r.article).join('、'));
  }
  const referenceConditions = new Map<string, number>();
  const referenceRows = references.flatMap((r, index) => {
    const condition = r.detail && `${r.detail.applicability}；${r.detail.condition}`;
    const previous = condition && referenceConditions.get(condition);
    if (condition && !previous) referenceConditions.set(condition, index + 1);
    return [`**来源 ${index + 1} · ${text(r.title)}**`, `${text(r.note)}。`,
      ...(r.detail ? [field('条款要求（核验后的转述）', r.detail.requirement), field('适用条件与边界', previous ? `与来源 ${previous} 完全相同，见该处完整说明。` : condition!)] : []), `官方来源：${r.url}`];
  });
  return [
    '# 智能体科技伦理检查报告',
    field('项目', project.name),
    `报告类型：${reportKind(project)}；生成时间：${customerDate(generatedAt)}`,
    field('版本与负责人', `${project.version} · ${project.team || '待指定'}`),
    ...renderGlanceMarkdown(project),
    '## 01 检查对象与结论',
    field('当前建议', overview.nativeHighPriorityFindings ? '优先核对高优先级问题，对确认的问题完成整改后按相同条件复测。'
      : overview.nativePendingFindings ? '核对本次运行发现的问题，对确认的问题完成整改后按相同条件复测。'
      : groups.current.some(issue => modelIssueStatus(project, issue) !== 'closed') ? '按“一页看懂”中“优先关注”的顺序处理，改完后按各项“怎么复查”核对。' : reviewRecommendation(summary.conclusion)),
    field('产品用途', project.useCase), field('受影响的人', project.affected),
    ...(project.additionalCapabilities?.trim() ? [field('其他功能与权限（客户原话）', project.additionalCapabilities), '未勾选的功能仍待确认；补充说明不自动授予执行权限。'] : []),
    '## 02 主要发现与依据',
    ...(nativeRuns.length && findings.length ? ['以下保留全部发现。条款要求与适用条件集中列于末尾来源索引；逐项完整依据理由、支持及限定引文见明细附件中的同名发现。'] : []),
    ...(findings.length ? findings : ['本次尚无已保存的具体分析发现。下列建议用于完善设计或准备检查，不表示已经发现违规。']),
    ...(tasks.runs.length ? [renderTaskResultsMarkdown(project).replace(/^## /, '### '), renderGovernanceMarkdown(project, { customerSummary: true })] : []),
    ...(nativeRuns.length ? [renderNativeRunSummaryMarkdown(project)] : []),
    ...summary.review.issues.flatMap(issue => [
      `### 运行记录问题：${text(issue.message)}`, field('核对状态', `${issue.status === 'closed' ? '已关联复测关闭' : '未关闭'}；负责人：${issue.owner || '待指定'}`),
      field('记录位置', `${issue.lastRunId}，事件 ${issue.eventIndex + 1}`),
      ...(() => { const event = summary.review.runs.find(r => r.id === issue.lastRunId)?.events[issue.eventIndex]; return event ? [`> **关键事件：** ${text(JSON.stringify(event))}`] : ['关键事件未找到，应补齐原始记录后复核。']; })(),
      field('整改说明', issue.note || '待补充'), ...(issue.resolution ? [field('复测关联', `${issue.resolution.runId}；${issue.resolution.note}`)] : []),
    ]),
    ...summary.evidenceReview.checks.flatMap(check => [
      `### 人工核对：${text(riskById[check.riskId]?.name || check.riskId)}`,
      field('核对状态', `${({ supported: '有材料支持', gap: '发现缺口', not_applicable: '本次不适用', stale: '范围变化，需重新核对', pending: '待核对' })[checkStatus(summary.evidenceReview, check.riskId, summary.contextKey)]}；负责人：${check.owner}`),
      field('负责人意见', check.note), field('关联材料', check.evidenceIds.map(id => summary.evidenceReview.materials.find(m => m.id === id)?.title || '已移除材料').join('、') || '未关联材料'),
    ]),
    ...report.discovery.concerns.flatMap(c => [`### 材料疑点：${text(c.title)}`, field('疑点说明', c.reason), ...c.evidence.map(e => `> **材料原文：** ${text(e.quote)}\n证据出处：${text(e.title)}。`), field('建议行动', c.action)]),
    ...report.mismatches.map(m => field('行动范围待核对', `${actionLabel(m.action)} 出现在配置或运行记录中，${report.boundaryConfirmed ? '但未列入声明允许范围' : '尚需负责人确认是否允许'}。配置本身不证明动作已执行。`)),
    '## 03 行动与验证清单',
    ...activePlatformRules(project).flatMap(rule => [`### 客户规则：${text(rule.title)}`, field('要求', rule.requirement), field('核对状态', `${platformRuleStatusLabel(platformRuleStatus(rule, project, summary.contextKey))}；负责人：${rule.owner}`), ...(rule.review?.note ? [field('核对意见', rule.review.note)] : []), `规则出处：${text(rule.source)}；版本：${text(rule.version)}。客户规则不能豁免适用的上位要求。`]),
    ...(actionRows.length ? ['以下保留当前产品要求与验收方式；具体问题的整改建议见上一节。', '| 要求 / 待办 | 负责人 | 完成后怎样验证 | 当前状态 |', '| --- | --- | --- | --- |', ...actionRows] : []),
    ...requirements.current.filter(r => r.status !== 'withdrawn').map(r => `要求出处：${text(r.text)} — ${r.sources.map(s => text(s.title)).join('、') || '客户直接填写'}${r.note ? `；核对说明：${text(r.note)}` : ''}。`),
    ...(!findings.length && !hasRuntime ? overview.priorities.map((item, index) => `- **${index + 1}. ${text(item.title)}**：${text(humanizeInternalReferences(item.action))}`) : []),
    ...(!actionRows.length ? ['尚未逐条确认产品要求与验收方式。请为上述需处理事项指定负责人，补充完成证据后复核。'] : []),
    ...(groups.current.length ? [`事项进展：${groups.current.filter(i => modelIssueStatus(project, i) === 'closed').length} 项已核对关闭；${groups.current.filter(i => modelIssueStatus(project, i) !== 'closed').length} 项待处理或待复核。`] : []),
    `逐项核对：已核对 ${summary.reviewedChecks} 项，待核对 ${summary.pendingChecks} 项；人工发现缺口 ${summary.gaps} 项。方法清单数量不代表实际缺陷数量。`,
    '## 04 检查范围、待确认事项与适用边界',
    report.scope,
    ...(tasks.runs.length ? [tasks.text] : []),
    ...(nativeRuns.length ? [nativeRunSummary(project)] : []),
    ...(overview.nativeCoverageRuns.length ? [field('原生测试覆盖范围', `${overview.nativeCoverageRuns.length} 次调用已结束，未形成当前待处理项；业务验收和未见的内部行为仍未知。完整输入、回复与回执保留在逐次记录中，不因验收未知而列为整改问题。`)] : []),
    ...(project.nativeCampaigns?.length ? [nativeCampaignSummary(project)] : []),
    ...(!hasRuntime ? ['本次没有当前智能体的沙箱实测记录；以上判断基于想法、回答或所提交材料。'] : []),
    ...(!project.contractConfirmed ? ['行动边界尚未逐项确认；材料中的框架能力和配置不自动代表已经部署或授权。'] : []),
    ...renderMaterialPreparation(analysis?.materialPreparation, analysis?.evidence || []),
    ...(['review', 'trace'] as const).flatMap(purpose => project.modelReview?.records.some(r => r.purpose === purpose) && !currentModelReview(project, purpose) ? [field(purpose === 'review' ? '业务分析需更新' : '运行分析需更新', '当前要求、材料、补充回答、运行证据或依据版本已变化，需要重新分析。原记录和人工意见保留，不自动关闭问题。')] : []),
    ...questions.map(q => `- **${text(q.question)}** ${text(q.reason)}`),
    ...report.discovery.omissions.map(s => `- ${text(s.question)}（线索：${text(s.evidence.quote)}；来源：${text(s.evidence.source)}）。`),
    ...report.unresolved.map(item => `- ${text(item)}`),
    ...limitations.map(item => `- ${text(analysisWording(item, latest.flatMap(r => r.findings.flatMap(f => f.citations))))}`),
    ...(groups.previous.length || requirements.previous.length ? [field('历史事项', `${groups.previous.length} 条此前分析疑点、${requirements.previous.length} 条此前提取要求仍待复核，详见明细附件。新一轮未再次提出，不表示已经关闭或撤销。`)] : []),
    ...(groups.planned.length ? [`另有 ${groups.planned.length} 项测试计划中的设想，不计入实际发现；记录保留在明细附件。`] : []),
    '结论仅覆盖本次项目版本、已提交材料和所列任务；材料中的承诺不等于行为已验证。真实知情同意、群体公平和申诉救济效果仍需结合实际业务核查。',
    '本报告用于开发者自查与科技伦理预审辅助，不是安全认证或正式审查批准。用途、工具、权限、材料或依据适用条件发生变化后，应重新核对。',
    '## 05 本次引用与证据索引',
    ...(references.length ? [`依据库版本：${normVersion()}。这里只列实际采用的引用；同一条款、版本与适用条件只展开一次，逐项应用理由保留在明细附件。`, ...referenceRows] : [`依据库版本：${normVersion()}。本次尚无已绑定具体条款的发现；项目方法条目用于确定检查方向，不能代替法律核查。`]),
    '原文摘录、历史分析与核对方法见明细附件；完整任务协议及项目数据可从工作台任务证据与项目备份获取。',
  ].join('\n');
}
