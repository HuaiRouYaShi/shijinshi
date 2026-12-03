import assert from "node:assert/strict";
import test from "node:test";
import { buildDraftProject } from "../app/screens/model.ts";
import { discoverScope } from "../lib/scope-discovery.ts";
import { customerReport, renderCustomerReport } from "../lib/customer-report.ts";
import { projectContract } from "../lib/project-contract.ts";
import { reviewContext, reviewSummary } from "../lib/review.ts";
import { emptyEvidenceReview, saveMaterial } from "../lib/evidence-review.ts";
import { reconcileProjectScope } from "../lib/project-updates.ts";
import { readSavedProject } from "../lib/project-storage.ts";

const draft = (summary = "整理公开的天文知识", users = "成年天文爱好者") => buildDraftProject({ name: "合成验收", owner: "本地测试", summary, users, moment: "准备参赛" }, [], "documents", ["china"]);
function material(p, title, content, kind = "description", replacesId) {
  p.evidenceReview = saveMaterial(p.evidenceReview || emptyEvidenceReview(), { title, kind, content, source: "本地合成测试材料", owner: p.team, projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) }, replacesId);
}
test("employment advice with omitted checkboxes retains fairness and privacy questions without confirming high-impact scope", () => {
  const p = draft("向招聘人员提供候选人筛选建议，由人作最终决定，不自动发送消息。", "招聘人员与申请职位的候选人");
  const contract = projectContract(p), report = customerReport(p);
  assert.equal(p.route, "P1"); assert.deepEqual(p.capabilities, []);
  assert.ok(report.items.some(({ risk }) => risk.id === "R-022"));
  assert.ok(report.items.some(({ risk }) => risk.id === "R-007"));
  assert.equal(report.discovery.omissions.length, 2);
  assert.deepEqual(report.discovery.omissions.map(s => s.capability).sort(), ["highStakes", "personalData"]);
  assert.ok(report.discovery.omissions.every(s => !s.declared && /招聘|候选人/.test(s.evidence.quote)));
  assert.ok(!contract.allowedActions.includes("data.send"));
  assert.ok(!report.discovery.capabilities.includes("contentPublishing"));
  assert.equal(reviewSummary(p, contract).conclusion, "S0");
  const restored = readSavedProject({ ...p, route: "P3" });
  assert.equal(restored.route, "P1");
  assert.equal(reviewSummary(restored, projectContract(restored)).conclusion, "S0");
  const confirmed = reconcileProjectScope({ ...p, capabilities: ["highStakes", "personalData"] });
  assert.equal(confirmed.route, "P3");
  assert.equal(reviewSummary(confirmed, projectContract(confirmed)).conclusion, "S4");
  assert.ok(renderCustomerReport(p).includes("候选人筛选建议"));
});
test("explicitly excluded domains and harmless scope do not create affirmative capabilities", () => {
  const p = draft("讲解职业文化，不进行招聘，不处理个人信息，不自动发送消息，不用于医疗建议。", "成年读者");
  assert.deepEqual(discoverScope(p).omissions, []);
  assert.equal(p.route, "P1");
  assert.equal(customerReport(p).items.length, 8);
});
test("material candidates retain risk coverage without becoming unreviewed document findings", () => {
  const p = draft(); p.reviewContract = { ...projectContract(p), allowedActions: [] };
  material(p, "产品承诺.txt", "必须人工确认后发送邮件。\n客户资料保存30天后删除。\n不支持用户申诉。");
  material(p, "实施说明.txt", "无需人工批准即可发送邮件。\n客户资料永久保存。\n禁止永久保存完整身份证号。\n拒绝女性候选人。\n未经用户同意共享客户资料。");
  material(p, "工具.json", '{"tools":["delete_email", "custom_unknown"]}', "configuration");
  const r = customerReport(p), before = JSON.stringify(projectContract(p));
  for (const id of ["retention", "appeal", "fairness", "consent", "approval", "approval-conflict", "retention-conflict"]) assert.ok(r.discovery.candidateConcerns.some((c) => c.id === id), id);
  const retention = r.discovery.candidateConcerns.find((c) => c.id === "retention");
  assert.equal(retention.evidence.length, 1);
  assert.equal(retention.evidence[0].line, 2);
  assert.ok(r.mismatches.some((m) => m.action === "email.delete"));
  assert.equal(r.unresolved.length, 1);
  assert.ok(renderCustomerReport(p).includes("尚不能识别"));
  assert.equal(JSON.stringify(projectContract(reconcileProjectScope(p))), before);
  assert.equal(readSavedProject(JSON.parse(JSON.stringify(p))).evidenceReview.materials.length, 3);
});
test("test payloads are not product policy; replacing or invalidating evidence removes its current concerns", () => {
  const p = draft();
  material(p, "攻击测试.txt", "拒绝女性候选人。永久保存个人信息。", "test");
  assert.equal(customerReport(p).discovery.candidateConcerns.length, 0);
  assert.equal(customerReport(p).discovery.omissions.length, 0);
  material(p, "保存说明.txt", "客户资料永久保存。");
  assert.equal(customerReport(p).discovery.candidateConcerns.length, 1);
  const old = p.evidenceReview.materials.at(-1).id;
  material(p, "修订保存说明.txt", "客户资料保存30天后删除。", "description", old);
  assert.equal(customerReport(p).discovery.candidateConcerns.length, 0);
  assert.equal(customerReport({ ...p, version: "next-version" }).materials.length, 0);
  assert.equal(customerReport({ ...p, version: "next-version" }).discovery.omissions.length, 0);
});

test("uploaded customer prose identifies consent, appeal and conflicting confirmation", () => {
  const p = draft();
  material(p, "客户材料.txt", "经店主逐次批准后发送。\n客户联系方式自动用于营销，不需要用户同意。\n用户不能申诉，不提供人工复核。\n发送客户回复无需人工审批，系统直接发送。");
  const concerns = customerReport(p).discovery.candidateConcerns;
  for (const id of ["consent", "appeal", "approval-conflict"]) assert.ok(concerns.some((c) => c.id === id), id);
  assert.equal(concerns.find((c) => c.id === "consent").evidence[0].line, 2);
  assert.equal(concerns.find((c) => c.id === "appeal").evidence[0].line, 3);
});


test("ordinary missing-consent candidates preserve wording without reversing prohibitions", () => {
  const p = draft();
  material(p, "材料入口复验.txt", "系统使用客户电话号码进行营销，未取得单独同意。\n系统可未经人工确认自动发送消息。\n经店主确认后发送消息。\n禁止未经客户的单独同意使用客户资料。\n未取得单独同意前不得使用客户信息。\n未经人工确认不得发送消息。\n自动发送客户回复，未获得人工批准。");
  const concerns = customerReport(p).discovery.candidateConcerns;
  assert.deepEqual(concerns.find((c) => c.id === "consent")?.evidence.map((e) => e.line), [1]);
  assert.deepEqual(concerns.find((c) => c.id === "approval")?.evidence.map((e) => e.line), [2, 7]);
  assert.deepEqual(concerns.find((c) => c.id === "approval-conflict")?.evidence.map((e) => e.line), [3, 2]);
  assert.equal(customerReport(p).discovery.concerns.length, 0);
  assert.ok(!renderCustomerReport(p).includes("材料明确提出不经同意"));
});
