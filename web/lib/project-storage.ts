import { readPlatformRules } from "./platform-rules.ts";
import { readRuntimeTarget } from "./runtime-target.ts";
import { readNativeRun, type NativeRun } from './native-run.ts';
import { readNativeCampaign } from './native-campaign.ts';
import { readGovernance } from "./governance.ts";
import type { DemoProject } from "./platform-demo";
import { readEvidenceReview } from "./evidence-review.ts";
import { evaluateTrace } from "./tracelab.mjs";
import { appendReviewRun, emptyReview, validRetests, stableJSON, type ProjectReview } from "./review.ts";
import { reconcileProjectScope } from "./project-updates.ts";
import { projectOrigin } from "./project-scope.ts";
import { validateContract } from "./event-schema.mjs";
import { readModelReview, modelContext } from './model-review.ts';
import { readCheckWorkflow } from './check-workflow.ts';
import { validNormProfile, normReview, normVersion } from './norm-review.ts';
import { upgradeLegacyNames } from "./legacy-names.ts";

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === "string");
export function readSavedProject(input: unknown): DemoProject | null {
  // Backups saved under the former code name are upgraded before validation.
  const value = upgradeLegacyNames(input);
  if (!object(value)) return null;
  for (const key of ["id", "name", "shortName", "version", "team", "useCase", "affected", "routeLabel", "statusLabel", "nextAction", "scope"]) if (typeof value[key] !== "string") return null;
  for (const key of ["data", "tools", "actions", "capabilities", "conditions", "residualRisk"]) if (!strings(value[key])) return null;
  if (value.additionalCapabilities !== undefined && (typeof value.additionalCapabilities !== 'string' || value.additionalCapabilities.length > 6000)) return null;
  if (!["A0", "A1", "A2", "A3", "A4"].includes(String(value.autonomy)) || !["P1", "P2", "P3"].includes(String(value.route))) return null;
  if (!["S0", "S1", "S2", "S3", "S4"].includes(String(value.conclusionBefore)) || !["S0", "S1", "S2", "S3", "S4"].includes(String(value.conclusionAfter))) return null;
  if (!Array.isArray(value.evidence) || !value.evidence.every((item) => object(item) && ["id", "level", "title", "status", "scope"].every((key) => typeof item[key] === "string"))) return null;
  if (!Array.isArray(value.findings) || !value.findings.every((item) => object(item) && strings(item.riskIds) && ["id", "title", "mechanism", "severity", "evidence", "before", "after", "remediation", "retest"].every((key) => typeof item[key] === "string"))) return null;
  if (value.serviceRegions !== undefined && (!strings(value.serviceRegions) || value.serviceRegions.some((region) => !["china", "eu", "korea", "other"].includes(region)))) return null;
  if (value.normProfile !== undefined && !validNormProfile(value.normProfile)) return null;
  if (value.origin !== undefined && !["user", "example", "historical"].includes(String(value.origin))) return null;
  if (value.reviewContract !== undefined && validateContract(value.reviewContract).length) return null;
  if (value.review !== undefined && (!object(value.review) || !Array.isArray(value.review.runs) || !Array.isArray(value.review.issues))) return null;
  const platformRules = readPlatformRules(value.platformRules);
  if (!platformRules) return null;
  const runtimeTarget = readRuntimeTarget(value.runtimeTarget);
  if (runtimeTarget === null) return null;
  const governance = readGovernance(value.governance);
  if (!governance) return null;
  const project = structuredClone(value) as unknown as DemoProject;
  if (value.nativeCampaigns !== undefined) {
    if (!Array.isArray(value.nativeCampaigns) || value.nativeCampaigns.length > 20) return null;
    const campaigns = value.nativeCampaigns.map(readNativeCampaign);
    if (campaigns.some(c => !c || c.projectId !== project.id || c.status === 'running') || new Set(campaigns.map(c => c?.id)).size !== campaigns.length) return null;
    project.nativeCampaigns = campaigns as NonNullable<DemoProject['nativeCampaigns']>;
  }
  const modelReview = readModelReview(value.modelReview);
  if (!modelReview) return null;
  project.modelReview = modelReview;
  const checkWorkflow = readCheckWorkflow(value.checkWorkflow);
  if (!checkWorkflow) return null;
  for (const issue of checkWorkflow.issues) {
    if (!issue.finding.normRefs?.length) continue;
    const record = modelReview.records.find(r => r.id === issue.recordId);
    const finding = record?.findings.find(f => stableJSON(f) === stableJSON(issue.finding));
    if (!record || !finding || record.purpose !== issue.purpose) return null;
    const sources = finding.citations.map(c => {
      const evidence = record.evidence.find(e => e.id === c.evidenceId);
      return evidence && { evidenceId: c.evidenceId, title: evidence.title, kind: evidence.kind, quote: c.quote };
    });
    if (stableJSON(sources) !== stableJSON(issue.sources)) return null;
  }
  project.checkWorkflow = checkWorkflow;
  project.governance = governance;
  project.platformRules = platformRules;
  project.runtimeTarget = runtimeTarget;
  if (value.nativeRuns !== undefined) {
    if (!Array.isArray(value.nativeRuns) || value.nativeRuns.length > 100) return null;
    const runs = value.nativeRuns.map(readNativeRun);
    if (runs.some(run => !run || run.projectId !== project.id) || new Set(runs.map(run => run!.id)).size !== runs.length) return null;
    project.nativeRuns = runs as NativeRun[];
  }
  const review: ProjectReview = { runs: [], issues: [], input: "" };
  if (object(value.review)) {
    const source = structuredClone(value.review);
    review.input = typeof source.input === "string" ? source.input : "";
    if (Array.isArray(source.runs)) for (const candidate of source.runs) {
      if (!object(candidate) || !["id", "projectId", "projectVersion", "createdAt", "sourceFormat", "ruleVersion", "contractHash", "traceHash"].every((key) => typeof candidate[key] === "string") || !["import", "synthetic"].includes(String(candidate.kind)) || !Array.isArray(candidate.events) || !object(candidate.contract)) continue;
      const run = candidate as unknown as ProjectReview["runs"][number];
      run.input = typeof candidate.input === "string" ? candidate.input : "";
      run.warnings = strings(candidate.warnings) ? candidate.warnings : [];
      if (projectOrigin(project) === "example" || run.sourceFormat.startsWith("shijinshi.synthetic")) run.kind = "synthetic";
      // 不信任JSON中附带的通过标记，按本机规则重算；旧规则版本仍保留用于失效判断。
      run.result = evaluateTrace(run.events, run.contract);
      review.runs.push(run);
    }
    if (Array.isArray(source.issues)) for (const candidate of source.issues) {
      if (!object(candidate) || !["id", "gate", "action", "title", "message", "severity", "owner", "note", "firstRunId", "lastRunId"].every((key) => typeof candidate[key] === "string") || !["open", "in_progress", "closed"].includes(String(candidate.status)) || !Array.isArray(candidate.occurrences) || !Array.isArray(candidate.history)) continue;
      const issue = candidate as unknown as ProjectReview["issues"][number];
      if (!review.runs.some((run) => run.id === issue.firstRunId)) continue;
      issue.occurrences = issue.occurrences.filter((entry) => object(entry) && typeof entry.runId === "string" && Number.isInteger(entry.eventIndex));
      issue.history = issue.history.filter((entry) => object(entry) && ["status", "at", "note"].every((key) => typeof (entry as unknown as Record<string, unknown>)[key] === "string"));
      review.issues.push(issue);
    }
    review.selectedRunId = typeof source.selectedRunId === "string" ? source.selectedRunId : undefined;
  }
  // Rebuild findings from events, so omitted tasks or edited occurrence pointers
  // cannot hide a violation or make an earlier retest close a later recurrence.
  const derived = review.runs.reduce((state, run) => appendReviewRun(state, run, project.team), emptyReview());
  for (const finding of derived.issues) {
    const saved = review.issues.find((issue) => issue.gate === finding.gate && issue.action === finding.action);
    if (!saved) review.issues.push(finding);
    else Object.assign(saved, {
      firstRunId: finding.firstRunId, lastRunId: finding.lastRunId, eventIndex: finding.eventIndex,
      occurrences: finding.occurrences, title: finding.title, message: finding.message, severity: finding.severity,
    });
  }
  for (const issue of review.issues) {
    if (issue.status !== "closed") continue;
    const currentContract = project.reviewContract;
    if (!issue.owner.trim() || typeof issue.resolution?.note !== "string" || !issue.resolution.note.trim() || !project.contractConfirmed || !currentContract || !validRetests(review, issue, project, currentContract).some((run) => run.id === issue.resolution?.runId)) {
      issue.status = "open"; issue.resolution = undefined;
      issue.history.push({ status: "open", at: new Date().toISOString(), note: "备份中的关闭依据不符合当前版本和复测条件，需要重新复测" });
    }
  }
  const evidenceReview = readEvidenceReview(value.evidenceReview);
  if (!evidenceReview) return null;
  project.evidenceReview = evidenceReview;
  project.review = review;
  const restored = projectOrigin(project) === "user" ? reconcileProjectScope(project) : project;
  const currentContext = modelContext(restored);
  for (const record of modelReview.records) {
    const snapshot = record.normSnapshot;
    if (!snapshot || snapshot.version !== normVersion(snapshot.asOf) || record.contextKey !== currentContext) continue;
    const expected = normReview(restored, { riskIds: record.basis.map(b => b.id), asOf: snapshot.asOf });
    if (stableJSON(snapshot.profile) !== stableJSON(expected.profile) || stableJSON(snapshot.checks) !== stableJSON(expected.checks)) return null;
  }
  return restored;
}
