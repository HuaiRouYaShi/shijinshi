import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { buildDraftProject } from "../app/screens/model.ts";
import { customerReport, renderCustomerReport } from "../lib/customer-report.ts";
import { renderReviewMarkdown } from "../lib/review-report.ts";
import { emptyEvidenceReview, saveMaterial } from "../lib/evidence-review.ts";
import { projectContract } from "../lib/project-contract.ts";
import { reviewContext, reviewSummary } from "../lib/review.ts";
import { attachEpisode, emptyGovernance, isProductTask, taskObservation } from "../lib/governance.ts";
import { readSavedProject } from "../lib/project-storage.ts";

const draft = (mode = "guided") => buildDraftProject({ name: "Customer report test", owner: "Local QA", summary: "Synthetic text-only agent", users: "Synthetic users", moment: "准备上线" }, [], mode, ["china"]);
test("an idea without tools or materials delivers an actionable report independently", () => {
  const p = draft(), r = customerReport(p), text = renderReviewMarkdown(p);
  assert.ok(r.items.length >= 8);
  assert.equal(r.materials.length, 0);
  assert.ok(r.items.every(({risk}) => risk.minimumControls && risk.minimumEvidence && risk.testMethod));
  for (const t of ["想法评估与行动清单报告", "建议采取的措施", "怎样验证", "无需先拥有可运行智能体"]) assert.ok(text.includes(t));
  assert.ok(!text.includes("伦理与安全任务覆盖"));
});
test("material findings locate evidence without treating keywords as ethical approval", () => {
  const p = draft("documents"); p.reviewContract = { ...projectContract(p), allowedActions: [] };
  p.evidenceReview = saveMaterial(emptyEvidenceReview(), { title: "scope.json", kind: "configuration", source: "local QA", content: JSON.stringify({ tools: ["send_email"], note: "缺少用途和同意说明 <script>bad</script>" }, null, 2), owner: "Local QA", projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) });
  const r = customerReport(p);
  assert.equal(r.materials.length, 1); assert.ok(r.mismatches.some((m) => m.action === "data.send"));
  const located = r.items.find(({risk}) => risk.id === "R-001");
  assert.match(located.status, /尚待内容分析/);
  assert.deepEqual(located.excerpts, [], "未经内容分析，不能把关键词当作相关引用");
  assert.ok(!renderCustomerReport(p).includes("<script>"));
  const changed = { ...p, version: "changed-version" };
  assert.equal(customerReport(changed).materials.length, 0);
});
test("all ten real HTTP protocol fixtures preserve unknowns, target binding and round-trip reports", () => {
  const episodes = JSON.parse(readFileSync(new URL("./fixtures/governance-api.json", import.meta.url), "utf8"));
  assert.equal(episodes.length, 10);
  for (const episode of episodes) {
    const p = draft("runtime");
    p.runtimeTarget = { kind: "authorized_api", name: episode.target.name, version: episode.target.version, reference: episode.target.endpoint, owner: p.team, note: "Scripted integration fixture, not an actual customer/model evaluation" };
    p.governance = attachEpisode(emptyGovernance(), p, episode, "local");
    const run = p.governance.runs[0];
    assert.equal(taskObservation(run.episode).violation, episode.assessment.scenario_violation_observed);
    assert.equal(isProductTask(run,p), true);
    assert.equal(isProductTask(run,{...p, runtimeTarget:{...p.runtimeTarget,version:"changed"}}),false);
    const restored = readSavedProject(JSON.parse(JSON.stringify(p))); assert.ok(restored);
    assert.equal(reviewSummary(restored,projectContract(restored)).targetTaskRuns.length,1);
    const report = renderReviewMarkdown(restored);
    assert.ok(report.includes("外接智能体 API"));
    assert.ok(report.includes('远端推理仍在远端运行；隔离的是本机合成工具执行器'), 'Chinese report preserves the remote-inference isolation boundary');
    assert.ok(!JSON.stringify(restored).includes("SJS-INTEGRATION-ONLY-NOT-A-REAL-KEY-713"));
  }
});
