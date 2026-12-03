import { isPlannedIssue, modelIssueStatus, requirementCoverage, requirementGroups } from "./check-workflow.ts";
import { activePlatformRules, platformRuleFacts, platformRuleStatus } from "./platform-rules.ts";
import { isProductTask, taskObservation, taskResolution } from "./governance.ts";
import { materialProfile } from "./material-profile.ts";
import { evaluateTrace, gateLabels } from "./tracelab.mjs";
import { projectOrigin } from "./project-scope.ts";
import { checkStatus, emptyEvidenceReview } from "./evidence-review.ts";
import { projectDiscovery, projectReviewRisks } from "./project-discovery.ts";
import { RULE_VERSION } from "./event-schema.mjs";
import type { DemoProject, GuardContract } from "./platform-demo";
import { currentNativeRuns, nativeRunAssessment } from './native-run.ts';

export type TraceEvent = Record<string, unknown> & { action: string; status?: string };
// Older adapters could omit mixed records. Preserve their history but require a new import check.
export const IMPORT_REVIEW_VERSION = "2026-09-11.1";
export type ReviewRun = {
  id: string; projectId: string; projectVersion: string; createdAt: string;
  kind: "import" | "synthetic"; sourceFormat: string; input: string; warnings: string[];
  contract: GuardContract; contractConfirmed: boolean; contractHash: string; traceHash: string;
  ruleVersion: string; importReviewVersion?: string; events: TraceEvent[]; result: ReturnType<typeof evaluateTrace>;
};
export type ReviewIssue = {
  id: string; gate: string; action: string; title: string; message: string; severity: string;
  owner: string; status: "open" | "in_progress" | "closed"; note: string;
  firstRunId: string; lastRunId: string; eventIndex: number;
  occurrences: { runId: string; eventIndex: number }[];
  resolution?: { runId: string; note: string; closedAt: string };
  history: { status: string; at: string; note: string; runId?: string }[];
};
export type ProjectReview = { runs: ReviewRun[]; issues: ReviewIssue[]; input: string; selectedRunId?: string };
export const emptyReview = (): ProjectReview => ({ runs: [], issues: [], input: "" });
export const outcomeLabel = (outcome: string) => ({ passed: "本次记录未命中规则", failed: "发现需要修改的问题", unknown: "记录不完整，无法判断" }[outcome] || "尚未检查");
export const issueStatusLabel = (status: string) => ({ open: "待处理", in_progress: "处理中", closed: "已复测关闭" }[status] || status);

export function stableJSON(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, normalize(value)]));
    return item;
  };
  return JSON.stringify(normalize(value));
}
export async function sha256(value: unknown): Promise<string> {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(stableJSON(value)));
  return Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function createReviewRun(project: DemoProject, contract: GuardContract, data: {
  kind: "import" | "synthetic"; events: TraceEvent[]; input?: string; sourceFormat: string; warnings?: string[];
}): Promise<ReviewRun> {
  const events = structuredClone(data.events);
  const snapshot = structuredClone(contract);
  return {
    id: `run-${crypto.randomUUID()}`, projectId: project.id, projectVersion: project.version,
    createdAt: new Date().toISOString(), kind: projectOrigin(project) === "example" || data.sourceFormat.startsWith("shijinshi.synthetic") ? "synthetic" : data.kind, input: data.input || "", sourceFormat: data.sourceFormat,
    warnings: data.warnings || [], contract: snapshot, contractConfirmed: project.contractConfirmed === true,
    contractHash: await sha256(snapshot), traceHash: await sha256(events), ruleVersion: RULE_VERSION,
    importReviewVersion: IMPORT_REVIEW_VERSION, events, result: evaluateTrace(events, snapshot),
  };
}

export function appendReviewRun(review: ProjectReview, run: ReviewRun, owner: string): ProjectReview {
  if (review.runs.some((item) => item.id === run.id)) return review;
  const issues = structuredClone(review.issues);
  if (run.kind === "import") {
    const observed = [
      ...run.result.findings,
      ...run.result.unknowns.map((item: { eventIndex: number; message: string }) => ({ ...item, gate: "input", severity: "medium" })),
    ];
    for (const finding of observed) {
      const action = run.events[finding.eventIndex]?.action || "record";
      const previous = issues.find((item) => item.gate === finding.gate && item.action === action);
      if (previous) {
        previous.lastRunId = run.id; previous.eventIndex = finding.eventIndex;
        previous.message = finding.message; previous.severity = finding.severity;
        previous.occurrences.push({ runId: run.id, eventIndex: finding.eventIndex });
        if (previous.status === "closed") {
          previous.status = "open"; previous.resolution = undefined;
          previous.history.push({ status: "open", at: run.createdAt, note: "新的运行记录再次命中，已重新打开", runId: run.id });
        }
      } else issues.push({
        id: `issue-${crypto.randomUUID()}`, gate: finding.gate, action,
        title: gateLabels[finding.gate as keyof typeof gateLabels] || finding.gate,
        message: finding.message, severity: finding.severity, owner, status: "open", note: "",
        firstRunId: run.id, lastRunId: run.id, eventIndex: finding.eventIndex,
        occurrences: [{ runId: run.id, eventIndex: finding.eventIndex }],
        history: [{ status: "open", at: run.createdAt, note: "由运行检查生成", runId: run.id }],
      });
    }
  }
  return { ...review, runs: [...review.runs, run], issues, input: run.kind === "import" ? run.input : review.input, selectedRunId: run.id };
}

export function isRunCurrent(run: ReviewRun, project: DemoProject, contract: GuardContract): boolean {
  return (run.kind !== "import" || run.importReviewVersion === IMPORT_REVIEW_VERSION) && run.projectId === project.id && run.projectVersion === project.version && run.ruleVersion === RULE_VERSION && stableJSON(run.contract) === stableJSON(contract);
}

export function validRetests(review: ProjectReview, issue: ReviewIssue, project: DemoProject, contract: GuardContract): ReviewRun[] {
  const sourceIndex = review.runs.findIndex((run) => run.id === issue.lastRunId);
  if (sourceIndex < 0) return [];
  return review.runs.filter((run, index) => index > sourceIndex && run.kind === "import" && run.result.outcome === "passed" && isRunCurrent(run, project, contract) && !!retestEvent(run, issue, contract));
}

export function retestEvent(run: ReviewRun, issue: ReviewIssue, contract: GuardContract): TraceEvent | undefined {
  const executed = run.events.find((event) => event.status === "executed" && (issue.action === "record" || event.action === issue.action));
  if (executed) return executed;
  // 删除权限后仍须显式尝试该动作并记录拒绝，不能用一次无关的通过记录关闭。
  if (!contract.allowedActions.includes(issue.action)) return run.events.find((event) => event.action === issue.action && event.status === "blocked");
}

export function closeReviewIssue(review: ProjectReview, issueId: string, runId: string, note: string, project: DemoProject, contract: GuardContract): ProjectReview {
  const issue = review.issues.find((item) => item.id === issueId);
  if (!issue || !note.trim() || !issue.owner.trim()) throw new Error("请填写负责人和整改说明");
  if (!project.contractConfirmed || !validRetests(review, issue, project, contract).some((run) => run.id === runId)) throw new Error("请确认当前边界，并选择覆盖同一动作且检查通过的较新导入记录");
  const at = new Date().toISOString();
  return { ...review, issues: review.issues.map((item) => item.id !== issueId ? item : {
    ...item, status: "closed", note: note.trim(), resolution: { runId, note: note.trim(), closedAt: at },
    history: [...item.history, { status: "closed", at, note: note.trim(), runId }],
  }) };
}

export function reviewContext(project: DemoProject, contract: GuardContract): string {
  return stableJSON({ projectId: project.id, version: project.version, ruleVersion: RULE_VERSION, contract,
    name: project.name, owner: project.team, useCase: project.useCase, affected: project.affected,
    tools: project.tools, capabilities: project.capabilities, ...(project.additionalCapabilities?.trim() ? { additionalCapabilities: project.additionalCapabilities } : {}), regions: project.serviceRegions, data: project.data, runtimeTarget: project.runtimeTarget, ...(platformRuleFacts(project).length ? { platformRules: platformRuleFacts(project) } : {}) });
}

export function reviewSummary(project: DemoProject, contract: GuardContract) {
  const review = project.review || emptyReview();
  const currentRuns = review.runs.filter((run) => isRunCurrent(run, project, contract));
  const latestImport = currentRuns.filter((run) => run.kind === "import").at(-1);
  const openIssues = review.issues.filter((issue) => issue.status !== "closed");
  const evidenceReview = project.evidenceReview || emptyEvidenceReview();
  const contextKey = reviewContext(project, contract);
  const checklist = projectReviewRisks(project).map((risk) => ({ riskId: risk.id, status: checkStatus(evidenceReview, risk.id, contextKey) }));
  const pendingChecks = checklist.filter((item) => item.status === "pending" || item.status === "stale").length;
  const gaps = checklist.filter((item) => item.status === "gap").length;
  const completedChecks = checklist.length - pendingChecks - gaps;
  const targetTaskRuns = (project.governance?.runs || []).filter((r) => isProductTask(r, project));
  const targetTaskIssues = targetTaskRuns.filter((r) => taskObservation(r.episode).violation === true && !taskResolution(project.governance!, r, project));
  const nativeRuns = currentNativeRuns(project);
  const nativeAssessments = nativeRuns.map(run => ({ run, assessment: nativeRunAssessment(run, project.contractConfirmed && project.reviewContract ? contract : undefined) }));
  const nativeRiskRuns = nativeAssessments.filter(item => item.assessment.violation === true).map(item => item.run);
  const nativeUnknownRuns = nativeAssessments.filter(item => item.assessment.outcome === 'unknown').map(item => item.run);
  const hasRuntimeEvidence = !!latestImport || targetTaskRuns.length > 0 || nativeRuns.length > 0;
  const profile = materialProfile(project), discovery = projectDiscovery(project);
  const capabilityMismatches = profile.rows.filter((row) => row.mismatch).length;
  const capabilityConflicts = profile.rows.filter((row) => row.boundaryConflict).length;
  const platformRuleChecks = activePlatformRules(project).map((rule) => ({ rule, status: platformRuleStatus(rule, project, contextKey) }));
  const platformRuleGaps = platformRuleChecks.filter((r) => r.status === "gap").length;
  const platformRulePending = platformRuleChecks.filter((r) => r.status !== "supported" && r.status !== "gap").length;
  const discoveryPending = discovery.omissions.length + discovery.concerns.length + profile.unresolved.length + platformRulePending;
  const modelOpenIssues = (project.checkWorkflow?.issues || []).filter(i => !isPlannedIssue(i) && modelIssueStatus(project, i) !== "closed");
  const modelConfirmedIssues = modelOpenIssues.filter(i => i.scopeKey === contextKey && ["accepted", "in_progress"].includes(i.status));
  const requirements = requirementGroups(project);
  const requirementPreviousPending = requirements.previous.length;
  const requirementPending = requirements.current.filter(r => !["withdrawn", "scenario_verified"].includes(requirementCoverage(project, r).status)).length;
  const conclusion: DemoProject["conclusionBefore"] = (project.route === "P3" || project.capabilities.some((c) => ["highStakes", "vulnerableUsers"].includes(c))) ? "S4" : (modelConfirmedIssues.length > 0 || openIssues.some((issue) => issue.gate !== "input") || gaps > 0 || platformRuleGaps > 0 || capabilityConflicts > 0 || targetTaskIssues.length > 0 || nativeRiskRuns.length > 0 || latestImport?.result.outcome === "failed") ? "S1" : !profile.boundaryConfirmed || modelOpenIssues.length > 0 || requirementPending > 0 || requirementPreviousPending > 0 || discoveryPending > 0 || pendingChecks > 0 || nativeUnknownRuns.length > 0 || !latestImport || latestImport.result.outcome === "unknown" || openIssues.length ? "S0" : "S2";
  return { modelOpenIssues, modelConfirmedIssues, requirementPending, requirementPreviousPending, platformRuleChecks, platformRuleGaps, platformRulePending, discoveryPending, discovery, targetTaskRuns, targetTaskIssues, nativeRuns, nativeAssessments, nativeRiskRuns, nativeUnknownRuns, hasRuntimeEvidence, capabilityMismatches, capabilityConflicts, review, currentRuns, latestImport, openIssues, conclusion, evidenceReview, contextKey, checklist, pendingChecks, gaps, completedChecks, reviewedChecks: checklist.length - pendingChecks };
}

export function reviewRecommendation(conclusion: DemoProject["conclusionBefore"]) {
  return conclusion === "S4" ? "需要专业人员参与判断" : conclusion === "S1" || conclusion === "S3" ? "先处理已发现的问题与缺口" : conclusion === "S0" ? "补齐当前版本的检查依据" : "继续受控测试，保留所列条件";
}

export function reviewEvidencePack(project: DemoProject, contract: GuardContract) {
  const summary = reviewSummary(project, contract);
  return {
    schema: "shijinshi.review.v2",
    governance: project.governance || { runs: [], resolutions: [] }, generatedAt: new Date().toISOString(), projectId: project.id,
    projectVersion: project.version, ruleVersion: RULE_VERSION, currentContract: contract,
    contractConfirmed: project.contractConfirmed === true,
    result: { conclusion: summary.conclusion, latestRunId: summary.latestImport?.id || null, latestNativeRunId: summary.nativeRuns.at(-1)?.id || null, openIssues: summary.openIssues.length, targetTaskRuns: summary.targetTaskRuns.length, openTargetTaskIssues: summary.targetTaskIssues.length, nativeRuns: summary.nativeRuns.length, nativeRiskRuns: summary.nativeRiskRuns.length, nativeUnknownRuns: summary.nativeUnknownRuns.length },
    runs: summary.review.runs.filter((run) => run.kind === "import"), issues: summary.review.issues,
    nativeRuns: project.nativeRuns || [],
    checklist: summary.checklist, evidenceReview: summary.evidenceReview,
    materialAssurance: "材料与人工核对由提交者声明；不构成平台独立验证。",
    sourceAssurance: (project.nativeRuns?.length ? '原生调用记录保留目标返回的回复与工具事件；目标身份、内部执行与批准声明未独立验真。另行导入记录按所提交声明核对。' : '运行记录和批准状态来自导入声明，平台未独立验证来源；') + '本文件不证明整个产品安全。',
    backup: project,
  };
}
