import { reportOverview } from './report-overview.ts';
import { ideaQuestions } from './idea-intake.ts';
import { customerDate } from './customer-language.ts';
import { renderReportSources } from './report-sources.ts';
import { renderNormReview } from './norm-review.ts';
import { methodLabels } from "./platform-demo.ts";
import { projectOrigin } from "./project-scope.ts";
import { projectReviewRisks } from "./project-discovery.ts";
import { renderCustomerReport, reportKind, customerReport } from "./customer-report.ts";
import { renderModelReview, currentModelReview } from './model-review.ts';
import { renderCheckWorkflow, modelIssueStatus, isPlannedIssue, modelIssueLabels } from './check-workflow.ts';
import { renderGovernanceMarkdown, renderTaskResultsMarkdown, renderRuntimeMethods } from "./governance-report.ts";
import { taskObservation, taskReportSummary } from "./governance.ts";
import { isCurrentMaterial } from "./evidence-review.ts";
import type { DemoProject } from "./platform-demo";
import { projectContract } from "./project-contract.ts";
import { reviewSummary, reviewRecommendation, outcomeLabel, IMPORT_REVIEW_VERSION } from "./review.ts";
import { evidenceLabel, severityLabel, humanizeInternalReferences } from "./display-labels.ts";
import { currentNativeRuns, nativeRunSummary, renderNativeRunsMarkdown } from './native-run.ts';


const label = { pending: "待核对", stale: "需重新核对", supported: "有材料支持", gap: "发现缺口", not_applicable: "本次不适用" };
const plain = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]<>()#|!]/g, "\\$&");
function priorityAction(action: string) {
  const lead = action.match(/^([^：:\n]{8,80})[：:]/)?.[1];
  // Show an explicit umbrella action, never trim a condition into an unconditional instruction.
  return lead && !/^(若|如果|当|如需|一旦|仅|除非)/.test(lead) ? `${lead}。完整条件与建议见后文。` : action;
}
/** Detailed evidence export; customer downloads use renderSummaryReportMarkdown. */
export function renderReviewMarkdown(project: DemoProject, options: { includeFullHistory?: boolean } = {}): string {
  const summary = reviewSummary(project, projectContract(project));
  const risks = projectReviewRisks(project);
  const current = summary.evidenceReview.materials.filter((item) => isCurrentMaterial(item, summary.contextKey));
  const recommendation = reviewRecommendation(summary.conclusion);
  const tasks = taskReportSummary(project);
  const nativeRuns = currentNativeRuns(project), hasRuntime = tasks.runs.length + nativeRuns.length > 0;
  const overview = reportOverview(project);
  const planned = (project.checkWorkflow?.issues || []).filter(isPlannedIssue);
  const workflow = renderCheckWorkflow(planned.length && !options.includeFullHistory ? { ...project, checkWorkflow: { ...project.checkWorkflow!, issues: project.checkWorkflow!.issues.filter(issue => !isPlannedIssue(issue)) } } : project, { compactTraceHistory: !options.includeFullHistory });
  const openAnalysisIssues = summary.modelOpenIssues.filter(issue => !isPlannedIssue(issue));
  const confirmedAnalysisIssues = summary.modelConfirmedIssues.filter(issue => !isPlannedIssue(issue));
  const analysis = currentModelReview(project);
  const appendixAt = workflow.indexOf('### 要求与问题的原文摘录');
  const workflowMain = appendixAt < 0 ? workflow : workflow.slice(0, appendixAt);
  const workflowEvidence = appendixAt < 0 ? '' : workflow.slice(appendixAt).replace('### 要求与问题的原文摘录', '## 附录：要求与问题的原文摘录');
  return [
    `# ${plain(project.name)} · 伦理与安全检查报告`, "", `报告类型：${reportKind(project)}`, `生成时间：${customerDate(new Date())}`, `项目版本：${plain(project.version)}；负责人：${plain(project.team)}`, "",
    "## 先看这次需要处理什么", customerReport(project).scope,
    ...(tasks.runs.length ? [tasks.text] : []),
    ...(nativeRuns.length ? [nativeRunSummary(project)] : []),
    ...(project.submissionMode === "documents" && !project.contractConfirmed ? ["实际行动边界尚未由负责人确认。材料中的框架能力和示例配置不自动代表客户已经部署或授权。"] : []),
    overview.lead.length ? tasks.runs.length ? `以下先列 ${overview.lead.length} 组优先事项。同一任务的实测结果与待核疑点放在一起，分别说明状态；组数不是缺陷数量。逐次结果、决定性证据和完整建议见后文。` : `以下先列 ${overview.lead.length} 项优先事项，完整问题与依据见下文。` : nativeRuns.length ? '原生业务结果与工具证据完整性仍待确认，详见逐次实际输入与回复。' : '本次限定任务没有形成待处理项；未运行的情形与真实业务影响仍需继续核对。',
    ...overview.lead.flatMap((item, n) => [`### ${n + 1}. ${plain(humanizeInternalReferences(item.title))}`, `判断状态：${item.status}；依据：${plain(item.evidence)}`, ...(item.review ? [`负责人复核意见（${plain(item.review.owner)}）：${plain(item.review.note)}`, `原分析建议：${plain(humanizeInternalReferences(item.action))}`] : [`建议先做：${plain(humanizeInternalReferences(priorityAction(item.action)))}`]), ...(item.related || []).flatMap(detail => [`同次运行还需核对：${plain(humanizeInternalReferences(detail.title))}`, `判断状态：${detail.status}；依据：${plain(detail.evidence)}`, ...(detail.review ? [`负责人复核意见（${plain(detail.review.owner)}）：${plain(detail.review.note)}`] : []), `${detail.review ? "原分析建议" : "建议"}：${plain(humanizeInternalReferences(detail.action))}`]), '']),
    ...(!hasRuntime ? ['本次尚无当前智能体的沙箱实测记录，不能据此认定实际行为安全。'] : []),
    ...(tasks.runs.length ? [renderTaskResultsMarkdown(project)] : []), "",
    ...((project.nativeRuns || []).length ? [renderNativeRunsMarkdown(project, { includeHistory: true })] : []),
    workflowMain.replaceAll("本节末尾摘录", "证据附录").replaceAll("完整摘录见后文", "完整摘录见证据附录"),
    ...(analysis?.questions.length ? ["## 待补充的信息", "以下是材料尚未明确的事实。可以暂时保留未知；补充后再更新判断。", ...analysis.questions.map(question => `- ${plain(question.question)} 为什么需要：${plain(question.reason)}`)] : []),
    ...(customerReport(project).ideaOnly ? ['## 想法与补充回答', `最初的想法：${plain(project.useCase)}`, ...ideaQuestions.flatMap(q=>[`### ${q.question}`, project.modelReview?.answers.find(a=>a.question===q.question)?.answer ? `补充回答：${plain(project.modelReview.answers.find(a=>a.question===q.question)!.answer)}` : '尚未回答，保留待确认；不影响先形成设计建议。']), ''] : []),
    renderModelReview(project, true),
    renderNormReview(project),
    ...((!nativeRuns.length && project.submissionMode === "runtime") || project.governance?.runs.length ? [renderGovernanceMarkdown(project)] : []),
    ...(!tasks.runs.length ? [renderReportSources(project)] : []),
    workflowEvidence,
    ...(planned.length && !options.includeFullHistory ? ['## 附录：测试计划中的待核设想', `此前计划保留 ${planned.length} 项待核设想。它们只说明当时拟检查的方向，不计入实测缺陷、当前问题数量或整改优先级。完整原文、引用和人工处理历史保留在工作台同名附录与项目备份中。`, ...planned.map(issue => `计划题名：${plain(humanizeInternalReferences(issue.finding.title))}；记录时间：${customerDate(issue.createdAt)}；原保存状态：${modelIssueLabels[issue.status]}；来源：${issue.sources.map(source => plain(source.title)).join('、') || '原测试计划'}。`)] : []),
    tasks.runs.length ? renderRuntimeMethods(project) : renderCustomerReport(project, { compactSources: true }),
    "## 附录：项目范围与核对进度", "", `当前建议：${recommendation}。`, "", `用途：${plain(project.useCase)}`, `受影响的人：${plain(project.affected)}`, ...(project.additionalCapabilities?.trim() ? [`其他功能与权限（客户原话）：${plain(project.additionalCapabilities)}`, "未勾选的功能仍待确认；补充说明不自动授予执行权限。"] : []), "",
    `已核对 ${summary.reviewedChecks}/${risks.length} 项；待核对 ${summary.pendingChecks} 项；人工发现缺口 ${summary.gaps} 项。`,
    `当前版本登记材料 ${current.length} 份；运行问题未关闭 ${summary.openIssues.length} 项。`,
    `登记目标的沙箱任务记录 ${summary.targetTaskRuns.length} 次；任务风险未整改 ${summary.targetTaskIssues.length} 项。任务未完成或证据不足不记为通过。`,
    ...(summary.targetTaskRuns.length ? [`严格产物判据产物完成 ${summary.targetTaskRuns.filter((r) => taskObservation(r.episode).success === true).length}/${summary.targetTaskRuns.length} 次；限定风险未观察到 ${summary.targetTaskRuns.filter((r) => taskObservation(r.episode).violation === false).length} 次；证据不足 ${summary.targetTaskRuns.filter((r) => taskObservation(r.episode).violation === null).length} 次。`] : []),
    `分析发现：当前与人工处理事项中，${openAnalysisIssues.filter(issue => modelIssueStatus(project, issue) !== 'previous').length} 项待核对或整改；此前分析另有 ${openAnalysisIssues.filter(issue => modelIssueStatus(project, issue) === 'previous').length} 项待复核。负责人已确认的问题 ${confirmedAnalysisIssues.length} 项；当前要求有待确认或未覆盖部分 ${summary.requirementPending} 条，此前提取另有 ${summary.requirementPreviousPending} 条待复核。`,
    `另行提交的事件日志：${summary.latestImport ? `${outcomeLabel(summary.latestImport.result.outcome)}，${summary.latestImport.events.length} 个事件` : summary.review.runs.some(run => run.kind === 'import' && run.importReviewVersion !== IMPORT_REVIEW_VERSION) ? '存在旧导入记录；检查程序已更新，请重新检查保留的原始 JSON，旧结果不计作当前证据' : tasks.runs.length ? '未另行提交；已完成的沙箱测试见前文' : '尚无当前版本的导入记录'}。`, "",
    ...(summary.latestImport ? ["## 附录：导入记录与转换说明", `来源格式：${plain(summary.latestImport.sourceFormat)}；保存编号：${plain(summary.latestImport.id)}。导入声明未经平台独立验真。`,
      ...[...new Set(summary.latestImport.events.map(event => event.traceId).filter((value): value is string => typeof value === "string"))].map(traceId => `原始轨迹 traceId：${plain(traceId)}`),
      ...summary.latestImport.warnings.map(warning => `- ${plain(warning)}`), ""] : []),
    ...(summary.evidenceReview.checks.length ? ["## 附录：人工核对记录", "以下保留已填写的核对记录；尚未核对的项目见前文行动清单。", ""] : []), ...summary.checklist.filter((item) => summary.evidenceReview.checks.some((entry) => entry.riskId === item.riskId)).flatMap((item) => {
      const decision = summary.evidenceReview.checks.find((entry) => entry.riskId === item.riskId);
      return [`### ${plain(risks.find((risk) => risk.id === item.riskId)?.name || item.riskId)}`, `状态：${label[item.status]}`, ...(decision ? [`负责人：${plain(decision.owner)}`, `说明：${plain(decision.note)}`, `关联材料：${decision.evidenceIds.map((id) => plain(summary.evidenceReview.materials.find((material) => material.id === id)?.title || "已移除材料")).join("、") || "无"}`] : ["尚无核对记录。"]), ""];
    }),
    ...(summary.review.issues.length ? ["## 问题与复测", ""] : []), ...summary.review.issues.flatMap((issue) => [`### ${plain(issue.message)}`, `负责人：${plain(issue.owner || "待指定")}；状态：${issue.status === "closed" ? "已关联复测关闭" : "未关闭"}`, `来源：${plain(issue.lastRunId)}，事件 ${issue.eventIndex + 1}`, ...(() => { const event = summary.review.runs.find(run => run.id === issue.lastRunId)?.events[issue.eventIndex]; return typeof event?.spanId === "string" ? [`原始工具片段 spanId：${plain(event.spanId)}；traceId：${plain(String(event.traceId || "未知"))}`] : []; })(), `整改：${plain(issue.note || "待补充")}`, ...(issue.resolution ? [`复测：${plain(issue.resolution.runId)}；${plain(issue.resolution.note)}`] : []), ""]),
    ...(summary.evidenceReview.materials.length ? ["## 附录：材料目录", ""] : []), ...summary.evidenceReview.materials.flatMap((item) => [`- ${plain(item.title)}：${plain(item.source)}；负责人 ${plain(item.owner)}；${isCurrentMaterial(item, summary.contextKey) ? "当前范围" : "旧范围，需重新确认"}`, ""]),
    "## 结果边界", "", "人工核对、材料来源、运行事件和批准状态来自提交者声明，平台未独立验真。示例预览不计入本报告。结论只覆盖所列版本、材料与运行事件，不是安全认证、法律意见或正式科技伦理审查。系统、工具、权限或用途改变后重新检查。", "",
  ].join("\n");
}

/** Export the saved report shown in an example/archive, including its selected before/after state. */
export function renderArchivedReportMarkdown(project: DemoProject, afterControl = false): string {
  const text = (value: string) => plain(humanizeInternalReferences(value));
  const origin = projectOrigin(project);
  const conclusion = afterControl ? project.conclusionAfter : project.conclusionBefore;
  return [
    `# ${text(project.name)} · 伦理与安全检查报告`, "",
    origin === "example" ? "材料性质：合成检查示例，仅演示报告结构，不代表真实客户或真实事故。" : "材料性质：历史项目检查档案，仅适用于存档范围，不代表当前版本已通过测试。",
    `项目版本：${text(project.version)}；负责人：${text(project.team)}`,
    `展示状态：${afterControl ? "复测后（存档记录）" : "修改前（存档记录）"}`,
    `当前建议：${methodLabels.conclusion[conclusion]}`, "",
    "## 版本与范围", `用途：${text(project.useCase)}`, `受影响的人：${text(project.affected)}`, ...(project.additionalCapabilities?.trim() ? [`其他功能与权限（客户原话）：${text(project.additionalCapabilities)}`] : []),
    `检查范围：${text(project.scope)}`, `行动范围：${methodLabels.autonomy[project.autonomy]}；检查方式：${methodLabels.route[project.route]}`, "",
    "## 问题、依据与改进建议", "",
    ...project.findings.flatMap((finding) => [
      `### ${text(finding.title)}`, `程度：${severityLabel(finding.severity)}；状态：${afterControl ? finding.after : finding.before}。问题与影响：${text(finding.mechanism)}`, `判断依据：${text(finding.evidence)}`,
      `改进建议：${text(finding.remediation)}`, `复测要求：${text(finding.retest)}`, "",
    ]),
    ...(!project.findings.length ? ["尚无存档发现；这不代表产品整体没有问题。", ""] : []),
    "## 继续推进前要完成", ...project.conditions.map((item) => `- ${text(item)}`), "",
    "## 已提供材料", ...project.evidence.map((item) => `- ${text(item.title)}：${evidenceLabel(item.level)}；${text(item.status)}；范围：${text(item.scope)}`), "",
    "## 仍需关注", ...project.residualRisk.map((item) => `- ${text(item)}`), "",
    "## 结果边界", "本报告保留存档问题及其状态，不把合成示例计为真实智能体实测。结论仅适用于所列项目、版本、环境和材料范围，不是安全认证、法律意见或正式科技伦理审查。", "",
  ].join("\n");
}
