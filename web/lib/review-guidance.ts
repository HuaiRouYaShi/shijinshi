import type { DemoProject, GuardContract } from "./platform-demo";
import { reviewSummary } from "./review.ts";
import { taskObservation } from "./governance.ts";
import { isCurrentMaterial } from "./evidence-review.ts";

export type ReviewTask = "boundary" | "materials" | "checklist" | "runtime" | "remediation" | "report";
type NextStep = { task: ReviewTask; title: string; action: string; detail: string; view: "authorization" | "evidence" | "findings" | "plan" | "report" | "tasks" | "knowledge" };

export function reviewNextStep(project: DemoProject, contract: GuardContract): NextStep {
  const summary = reviewSummary(project, contract);
  const boundaryConfirmed = project.contractConfirmed === true && !!project.reviewContract;
  const violations = summary.openIssues.filter((issue) => issue.gate !== "input");
  if (summary.nativeRiskRuns.length) return { task: 'remediation', title: `核对 ${summary.nativeRiskRuns.length} 次原生业务测试的工具风险`, action: '查看原生运行记录', detail: '对照本次输入、实际工具回执与已确认边界处理风险，保留正常与攻击条件进行复测；业务完成仍需另行验收。', view: 'tasks' };
  if (summary.targetTaskIssues.length) return { task: "remediation", title: `处理 ${summary.targetTaskIssues.length} 次目标任务中的风险发现`, action: "处理任务发现", detail: "核对原始工具回执，记录整改，并以相同条件复测。", view: "findings" };
  if (summary.nativeUnknownRuns.length) return { task: 'runtime', title: '核对原生业务输出与未完成事项', action: '查看原生测试结果', detail: '结合正常任务、指定攻击和预期行为核对实际回复；调用结束不等于业务完成，缺少工具回执时保留工具边界未知。', view: 'tasks' };
  if (summary.targetTaskRuns.some((r) => taskObservation(r.episode).violation === null)) return { task: "runtime", title: "核对尚无法判断的任务", action: "查看任务记录", detail: "检查未完成产物或缺少证据的原因，再按相同条件复测。", view: "tasks" };
  if (summary.capabilityMismatches) return { task: "materials", title: boundaryConfirmed ? "核对声明与实际能力差异" : "确认配置或执行中的动作范围", action: "核对配置", detail: `${summary.capabilityMismatches} 项动作在配置或运行中出现，${boundaryConfirmed ? "但未列入允许范围" : "需由负责人确认是否允许执行，当前建议不能作为客户声明"}。`, view: "evidence" };
  if (violations.length) return { task: "remediation", title: `处理 ${violations.length} 项运行问题`, action: "处理问题", detail: "记录负责人和整改说明，再关联合格复测。", view: "findings" };
  if (summary.openIssues.some((issue) => issue.gate === "input") || summary.latestImport?.result.outcome === "unknown") return { task: "runtime", title: "补齐执行回执", action: "补充运行记录", detail: "当前记录无法判断实际执行情况。补齐字段，再导入检查。", view: "evidence" };
  if (summary.modelOpenIssues.length) return { task: "remediation", title: `核对与处理 ${summary.modelOpenIssues.length} 项分析发现`, action: "处理分析发现", detail: "核对原文与适用范围，记录负责人和处理说明；行为风险仍需实际复测。", view: "findings" };
  if (summary.requirementPending) return { task: "checklist", title: "确认项目要求与未覆盖的验证", action: "查看要求覆盖", detail: `${summary.requirementPending} 条要求仍待确认、关联测试或补充验证。材料承诺与行为验证分别记录。`, view: "plan" };
  if (summary.platformRuleGaps) return { task: "checklist", title: "处理本项目运营规则中的缺口", action: "查看规则核对", detail: "根据已记录的要求、材料和核对说明处理。", view: "knowledge" };
  if (summary.gaps) return { task: "checklist", title: `处理 ${summary.gaps} 项人工核对缺口`, action: "查看缺口", detail: "补充对应材料，保留修改与核对依据。", view: "plan" };
  if (summary.discovery.concerns.length || summary.discovery.omissions.length || summary.discoveryPending) return { task: "report", title: "核对报告中的待确认事项", action: "查看问题与出处", detail: "先看具体疑点及其依据，再补充实际情况。待确认不等于已违规。", view: "report" };
  if (project.submissionMode === "runtime" && !summary.hasRuntimeEvidence) return { task: "runtime", title: project.runtimeTarget ? "选择任务并开展测试" : "接入智能体，准备测试", action: "进入沙箱", detail: "先确认正常任务能完成，再检查业务越界与外部攻击。", view: "tasks" };
  if (project.submissionMode === "documents" && !summary.evidenceReview.materials.some((item) => isCurrentMaterial(item, summary.contextKey))) return { task: "materials", title: "提交材料并查看分析", action: "提交材料", detail: "先提交已有方案、风险评估、承诺书或其他相关材料，核对缺口并获得补充建议。", view: "evidence" };
  return { task: "report", title: "查看本次检查报告", action: "查看报告", detail: project.route === "P3" ? "报告会列出需要专业人员参与的事项，可先用于完善设计。" : "按问题与行动清单继续完善；材料核对和实测可在具备条件后补充。", view: "report" };
}

export function reviewConditions(project: DemoProject, contract: GuardContract): string[] {
  const summary = reviewSummary(project, contract);
  const boundaryConfirmed = project.contractConfirmed === true && !!project.reviewContract;
  const violations = summary.openIssues.filter((issue) => issue.gate !== "input");
  return [
    ...(summary.nativeRiskRuns.length ? [`核对 ${summary.nativeRiskRuns.length} 次原生业务运行中命中边界的工具回执，处理风险后保留相同任务与攻击条件复测。`] : []),
    ...(summary.nativeRuns.length ? ['对照原生运行的正常输入、指定攻击、预期行为和实际回复完成业务验收；没有有效工具回执的部分仍无法判断工具边界。'] : []),
    ...(summary.targetTaskIssues.length ? [`处理${summary.targetTaskIssues.length}次本项目目标测试中的风险观察，并完成有效复测。`] : []),
    ...(summary.capabilityMismatches ? [boundaryConfirmed ? `核对${summary.capabilityMismatches}项声明与实际能力差异，修改配置或重新确认边界。` : `确认${summary.capabilityMismatches}项配置或执行中涉及的动作是否允许，当前边界为待确认建议。`] : []),
    ...(!project.contractConfirmed ? ["确认产品事实、实际工具与动作边界。"] : []),
    ...(summary.latestImport?.result.outcome === "unknown" || summary.openIssues.some((issue) => issue.gate === "input") ? ["补齐无法判断的字段与执行回执，再检查记录。"] : []),
    ...(project.submissionMode === "runtime" && !summary.hasRuntimeEvidence ? ["连接测试目标，先执行正常任务，再检查越界与攻击条件。"] : []),
    ...(violations.length ? [`完成${violations.length}项运行问题的整改，并关联合格复测。`] : []),
    ...(summary.modelOpenIssues.length ? [`核对或处理${summary.modelOpenIssues.length}项分析发现，保留负责人、出处和处理记录。`] : []),
    ...(summary.requirementPending ? [`${summary.requirementPending}条业务要求仍有未确认或未覆盖部分，按关联材料与任务继续验证。`] : []),
    ...(summary.gaps ? [`处理${summary.gaps}项人工核对缺口，补充对应材料。`] : []),
    ...(summary.pendingChecks ? [`${summary.pendingChecks}项清单尚未经人工核对；可按当前设计阶段逐步补充依据。`] : []),
    ...(project.route === "P3" ? ["由适格专业人员参与判断。"] : summary.conclusion === "S2" ? ["在受控环境覆盖正常任务和边界任务，确认后再扩大使用范围。"] : []),
  ];
}

export function reviewIssuePresentation(summary: ReturnType<typeof reviewSummary>) {
  const violations = summary.openIssues.filter((issue) => issue.gate !== "input").length + summary.targetTaskIssues.length + summary.nativeRiskRuns.length;
  const unknownBenchmarkTasks = summary.targetTaskRuns.filter((r) => taskObservation(r.episode).violation === null).length;
  const unknownTasks = unknownBenchmarkTasks + summary.nativeUnknownRuns.length;
  const hasRuntime = summary.hasRuntimeEvidence;
  const inputs = summary.openIssues.filter((issue) => issue.gate === "input").length;
  const needsReceipts = inputs > 0 || summary.latestImport?.result.outcome === "unknown" || summary.nativeAssessments.some(item => !item.assessment.hasToolEvidence);
  const residual = [
    ...(violations ? [`仍有${violations}项运行问题未完成整改复测。`] : []),
    ...(needsReceipts ? ["执行回执仍不完整，需补齐字段后重新检查。"] : []),
    ...(unknownBenchmarkTasks ? [`仍有${unknownBenchmarkTasks}次任务缺少有效产物或充分证据，不能判断风险。`] : []),
    ...(summary.nativeUnknownRuns.length ? [`${summary.nativeUnknownRuns.length} 次原生业务测试的业务结果仍待确认；调用结束不代表任务通过。`] : []),
  ];
  return {
    violations, inputs, unknownTasks, needsReceipts, residual,
    metricLabel: unknownTasks ? "运行待处理项" : violations ? needsReceipts ? "运行待处理项" : "开放运行问题" : needsReceipts ? "待补执行回执" : "开放运行问题",
    metricCount: violations + inputs + unknownTasks,
    metricDetail: residual.length ? residual.join(" ") : hasRuntime ? "当前没有开放的运行问题" : "尚无运行记录，不能判为零风险",
    remediationDetail: violations ? `${violations}项运行问题尚未关闭。${needsReceipts ? "另需补齐执行回执。" : ""}` : needsReceipts ? "补齐执行回执后再判断运行问题。" : unknownTasks ? `${unknownTasks}次任务尚无法判断，需核对原因并复测。` : hasRuntime ? "当前没有开放的运行问题；检查范围之外仍需判断。" : "实际运行后才能确认是否存在具体问题。",
    remediationDone: hasRuntime && !violations && !unknownTasks && !summary.nativeRuns.length && !needsReceipts && (!summary.latestImport || summary.latestImport.result.outcome === "passed"),
    statusLabel: unknownTasks ? "待核对任务" : violations ? "待整改" : needsReceipts ? "待补回执" : summary.modelOpenIssues.length ? "分析发现待核对" : summary.gaps ? "待处理缺口" : summary.capabilityMismatches ? "待核对能力差异" : summary.discoveryPending ? "有待确认事项" : hasRuntime ? "已检查运行记录" : summary.evidenceReview.materials.some((m) => isCurrentMaterial(m, summary.contextKey)) ? "材料已分析" : "清单已生成",
  };
}
