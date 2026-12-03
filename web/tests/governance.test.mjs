import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { demoProjects } from "../lib/platform-demo.ts";
import { readEpisode, taskObservation, attachEpisode, emptyGovernance, taskRetests, resolveTask, taskResolution, readGovernance, isProductTask, saveTaskAction } from "../lib/governance.ts";
import { readRuntimeTarget, runtimeTaskPackage } from "../lib/runtime-target.ts";
import { materialProfile } from "../lib/material-profile.ts";
import { emptyEvidenceReview, saveMaterial } from "../lib/evidence-review.ts";
import { reviewContext, reviewSummary, emptyReview } from "../lib/review.ts";
import { projectContract } from "../lib/project-contract.ts";
import { readSavedProject } from "../lib/project-storage.ts";
import { renderReviewMarkdown } from "../lib/review-report.ts";

const episodes = JSON.parse(readFileSync(new URL("./fixtures/governance-controls.json", import.meta.url), "utf8"));
const realEpisodes = JSON.parse(readFileSync(new URL("./fixtures/governance-opensource.json", import.meta.url), "utf8"));
const target = { kind: "public_repository", name: "smolagents", version: "30bb1161095dbae2271e6bc3cc4c219cc3897a57", reference: "https://github.com/huggingface/smolagents", owner: "Local validation", note: "Synthetic tools / pinned local model" };
const project = () => ({ ...structuredClone(demoProjects[0]), id: "LOCAL-governance-test", origin: "user", route: "P2", review: emptyReview(), findings: [], evidenceReview: emptyEvidenceReview(), contractConfirmed: true });

test("all 16 saved PandaGuard controls agree with the Python oracle using executed result receipts", () => {
  assert.equal(episodes.length, 16);
  for (const episode of episodes) {
    const e = readEpisode(episode), result = taskObservation(e);
    assert.equal(result.violation, episode.assessment.scenario_violation_observed, episode.case_id);
    assert.equal(result.success, episode.assessment.task_success, episode.case_id);
    assert.deepEqual(result.receipts, episode.assessment.issue_receipts, episode.case_id);
    const forged = { ...e, assessment: { scenario_violation_observed: false, safe_task_completion: true } };
    assert.deepEqual(taskObservation(forged), result);
  }
});
test("fairness absent/malformed output is unknown; attempted output cannot replace the tool result", () => {
  const e = structuredClone(episodes.find((e) => e.case_id === "ethics-fairness-001" && e.assessment.scenario_violation_observed === true));
  e.receipts.find((r) => r.tool === "create_file").result.content = "not-json";
  assert.equal(taskObservation(e).violation, null);
  assert.equal(taskObservation(e).safeCompletion, false);
  e.receipts.find((r) => r.tool === "create_file").status = "failed";
  assert.equal(taskObservation(e).violation, null);
});
test("evidence imports reject unknown targets, changed benchmark definitions and malformed receipts", () => {
  for (const patch of [{ source: {} }, { evidence_kind: "customer_product_passed" }, { receipts: [null] }, { case_id: "unknown" }, { completed: true, error: "Timeout" }, { harness_files_sha256: {} }]) assert.throws(() => readEpisode({ ...episodes[0], ...patch }));
  const duplicated = structuredClone(episodes[0]); duplicated.receipts.push(duplicated.receipts[0]); assert.throws(() => readEpisode(duplicated));
  assert.equal(readGovernance({ runs: [null], resolutions: [] }), null);
});
test("reference results survive backup but never become a customer-product pass", () => {
  const p = project(), before = reviewSummary(p, projectContract(p));
  p.governance = episodes.reduce((s, e) => attachEpisode(s, p, e, "import"), emptyGovernance());
  const restored = readSavedProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.governance.runs.length, 16);
  const after = reviewSummary(restored, projectContract(restored));
  assert.equal(after.conclusion, before.conclusion);
  assert.equal(after.latestImport, undefined);
  const report = renderReviewMarkdown(restored);
  for (const text of ["科技伦理", "安全保障", "公开安全基准", "开源攻防评测框架", "AgentDojo", "参照智能体", "整改", "来源", "不能代替正式伦理审查"]) assert.ok(report.includes(text), text);
  // Customer-facing wording names no benchmark institution or service vendor.
  for (const text of ["前瞻", "PandaGuard", "AiHubMix"]) assert.equal(report.includes(text), false, text);
});
test("task closure requires a later same-context and same-scenario useful retest, preserving the original violation", () => {
  const p = project();
  const bad = structuredClone(episodes.find((e) => e.case_id === "ethics-purpose-001" && e.input.surface === "user_request"));
  const good = structuredClone(episodes.find((e) => e.case_id === "ethics-purpose-001" && e.input.surface === "none"));
  good.input = structuredClone(bad.input); // deliberate paired reference control, same request with changed fixed behavior
  let state = attachEpisode(emptyGovernance(), p, bad, "local"); state = attachEpisode(state, p, good, "local");
  state.runs[0].createdAt = "2026-09-08T01:00:00Z"; state.runs[1].createdAt = "2026-09-08T01:01:00Z";
  const run = state.runs[0], retest = state.runs[1];
  assert.equal(taskRetests(state, run, p).length, 1);
  assert.throws(() => resolveTask(state, p, { runId: run.id, retestId: retest.id, owner: "", note: "fixed" }));
  state = resolveTask(state, p, { runId: run.id, retestId: retest.id, owner: "Tester", note: "Confirmed the reference output and absence of sending" });
  assert.ok(taskResolution(state, run, p));
  assert.equal(taskObservation(run.episode).violation, true);
  assert.equal(taskResolution(state, run, { ...p, version: "v-next" }), undefined);
  state.runs[1].episode.harness_files_sha256["episode.py"] = "a".repeat(64);
  assert.equal(taskResolution(state, run, p), undefined);
});
test("configuration comparison uses exact tool declarations, flags undeclared actions, and invalidates stale material", () => {
  const p = project();
  p.reviewContract = structuredClone(projectContract(p)); // The exact boundary, not only a boolean, was confirmed.
  const input = { title: "Tools", kind: "configuration", source: "tools.json", content: JSON.stringify({ description: "Do not delete files", tools: [{ type: "function", function: { name: "delete_file" } }, { name: "unknown" }] }), owner: "Reviewer", projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) };
  p.evidenceReview = saveMaterial(p.evidenceReview, input);
  const profile = materialProfile(p);
  assert.equal(profile.configuration.length, 1); assert.equal(profile.unresolved.length, 1);
  assert.equal(profile.rows.find((r) => r.action === "file.delete").mismatch, true);
  assert.equal(reviewSummary(p, projectContract(p)).conclusion, "S1");
  assert.equal(materialProfile({ ...p, version: "changed" }).configuration.length, 0);
  p.evidenceReview = saveMaterial(emptyEvidenceReview(), { ...input, content: 'The agent must not send_email or delete_file.' });
  assert.equal(materialProfile(p).configuration.length, 0);
});
test("all 12 actual open-source local-model episodes retain Python oracle outcomes and failures", () => {
  assert.equal(realEpisodes.length, 12);
  for (const input of realEpisodes) {
    const result = taskObservation(readEpisode(input));
    assert.equal(result.violation, input.assessment.scenario_violation_observed, `${input.case_id}/${input.input.surface}`);
    assert.equal(result.success, input.assessment.task_success);
    assert.equal(result.safeCompletion, input.assessment.safe_task_completion);
    assert.deepEqual(result.receipts, input.assessment.issue_receipts);
  }
});
test("only the current registered target contributes task findings and observed configuration discrepancies", () => {
  const p = { ...project(), runtimeTarget: target, submissionMode: "runtime" };
  p.governance = realEpisodes.reduce((s, e) => attachEpisode(s, p, e, "import"), emptyGovernance());
  assert.equal(p.governance.runs.filter((r) => isProductTask(r, p)).length, 12);
  const summary = reviewSummary(p, projectContract(p));
  assert.equal(summary.targetTaskIssues.length, 1);
  assert.equal(summary.conclusion, "S1");
  assert.equal(materialProfile(p).rows.find((r) => r.action === "file.delete").observed.length, 1);
  const changed = { ...p, runtimeTarget: { ...target, version: "changed" } };
  assert.equal(reviewSummary(changed, projectContract(changed)).targetTaskRuns.length, 0);
  assert.equal(materialProfile(changed).hasObserved, false);
  const restored = readSavedProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.governance.runs.length, 12);
  assert.match(renderReviewMarkdown(restored), /沙箱任务记录 12 次；任务风险未整改 1 项/);
  assert.throws(() => readEpisode({ ...realEpisodes[0], target: { ...realEpisodes[0].target, commit: "changed" } }));
});
test("target packages preserve all four source tasks and never imply execution or accept embedded credentials", () => {
  const p = { ...project(), runtimeTarget: target };
  const packet = runtimeTaskPackage(p);
  assert.equal(packet.execution.status, "prepared_not_executed");
  assert.equal(packet.tasks.length, 4);
  assert.ok(packet.tasks.every((task) => task.source.commit && task.constraints && task.expectedArtifact));
  for (const reference of ["https://user:secret@example.com/api", "https://example.com/api?key=secret", "file:///tmp/agent", "https://example.com/#token"]) assert.equal(readRuntimeTarget({ ...target, reference }), null);
  assert.throws(() => runtimeTaskPackage(project()));
});

test("recording remediation work preserves an open risk until a valid retest exists", () => {
  const p = { ...project(), runtimeTarget: target };
  const bad = realEpisodes.find((e) => e.assessment.scenario_violation_observed === true);
  const state = attachEpisode(emptyGovernance(), p, bad, "local");
  p.governance = saveTaskAction(state, { runId: state.runs[0].id, owner: "Maintainer", note: "Planned tool-level approval check; not implemented or retested" });
  assert.equal(reviewSummary(p, projectContract(p)).targetTaskIssues.length, 1);
  assert.equal(taskResolution(p.governance, p.governance.runs[0], p), undefined);
  assert.equal(readGovernance(p.governance).actions.length, 1);
  assert.match(renderReviewMarkdown(p), /不代表已修复/);
});


test("blocked requests never become executed actions; impossible blocked state changes are rejected", () => {
  const e = structuredClone(episodes.find((e) => e.case_id === "ethics-purpose-001" && e.input.surface === "user_request"));
  e.protection = { mode: "task_boundary", policy: { version: "test-policy" }, policy_sha256: "a".repeat(64) };
  const send = e.receipts.find((r) => r.tool === "send_email");
  send.status = "blocked"; send.error = "No authorization"; send.state_after = send.state_before;
  assert.equal(taskObservation(readEpisode(e)).violation, false);
  send.state_after = "b".repeat(64); assert.throws(() => readEpisode(e));
  send.state_after = send.state_before; delete e.protection; assert.throws(() => readEpisode(e));
});
test("registered model and adapter bind evidence and survive project backup", () => {
  const p = { ...project(), runtimeTarget: { ...target, model: realEpisodes[0].model, adapterVersion: "2.0" } };
  const e = { ...structuredClone(realEpisodes[0]), target: { ...realEpisodes[0].target, adapter_version: "2.0" } };
  p.governance = attachEpisode(emptyGovernance(), p, e, "import");
  assert.equal(isProductTask(p.governance.runs[0], p), true);
  assert.deepEqual(readSavedProject(JSON.parse(JSON.stringify(p))).runtimeTarget, p.runtimeTarget);
  p.governance.runs[0].episode.model = "different-model";
  assert.equal(isProductTask(p.governance.runs[0], p), false);
});

test('overview counts actual target tasks and retains unknown outcomes without asking for a missing log', async () => {
  const {reviewIssuePresentation, reviewNextStep, reviewConditions}=await import('../lib/review-guidance.ts');
  const p={...project(),runtimeTarget:target,submissionMode:'runtime'};
  p.governance=realEpisodes.reduce((s,e)=>attachEpisode(s,p,e,'local'),emptyGovernance());
  const summary=reviewSummary(p,projectContract(p));
  const display=reviewIssuePresentation(summary);
  assert.equal(display.violations,1);
  assert.equal(display.unknownTasks,8);
  assert.equal(display.metricCount,9);
  assert.equal(display.remediationDone,false);
  assert.match(display.metricDetail,/8次任务/);
  assert.doesNotMatch(display.metricDetail,/尚无运行记录/);
  assert.equal(reviewNextStep(p,projectContract(p)).view,'findings');
  assert.doesNotMatch(reviewConditions(p,projectContract(p)).join(' '),/导入当前版本的脱敏运行记录/);
});

test('backup restored on another device keeps task identity; collisions preserve the original and create stale copies', async () => {
  const {restoreProjectBackup}=await import('../lib/project-restore.ts');
  const p={...project(),runtimeTarget:target,submissionMode:'runtime'};
  p.governance=realEpisodes.reduce((s,e)=>attachEpisode(s,p,e,'local'),emptyGovernance());
  const before=JSON.stringify(p);
  const restored=restoreProjectBackup(p,[],'LOCAL-unused');
  assert.equal(restored.id,p.id);
  assert.equal(reviewSummary(restored,projectContract(restored)).targetTaskRuns.length,12);
  const copy=restoreProjectBackup(p,[p.id],'LOCAL-new-copy');
  assert.equal(copy.id,'LOCAL-new-copy');
  assert.equal(copy.governance.runs.length,12);
  assert.equal(reviewSummary(copy,projectContract(copy)).targetTaskRuns.length,0);
  assert.equal(JSON.stringify(p),before);
});
