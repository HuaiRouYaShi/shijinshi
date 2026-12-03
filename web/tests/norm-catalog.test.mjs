import test from "node:test";
import assert from "node:assert/strict";
import { normLedger } from "../lib/knowledge.ts";
import { normUpdates, supplementalNorms } from "../lib/norm-catalog.mjs";
import { bindNormReferences, validNormSourceUrl, scenarioOptions, normReview, availableNormClauses, normVersion } from "../lib/norm-review.ts";
import { buildDraftProject } from "../app/screens/model.ts";

const entries = [...Object.values(normUpdates), ...supplementalNorms];
const byId = Object.fromEntries(entries.map((value) => [value.id, value]));
const legacyIds = new Set([
  ...Array.from({ length: 16 }, (_, i) => `CN-${String(i + 1).padStart(2, "0")}`),
  ...Array.from({ length: 23 }, (_, i) => `INT-${String(i + 1).padStart(2, "0")}`),
  "PAI-01",
]);

test("supplements have unique new IDs and updates retain existing IDs", () => {
  assert.equal(new Set(entries.map((value) => value.id)).size, entries.length);
  for (const value of supplementalNorms) assert.ok(!legacyIds.has(value.id), value.id);
  for (const [id, value] of Object.entries(normUpdates)) {
    assert.ok(legacyIds.has(id), id);
    assert.equal(value.id, id);
  }
  for (const id of ["CN-01", "CN-02", "CN-05", "INT-16", "INT-17"]) assert.ok(normUpdates[id], id);
});

test("every source carries usable identity, authority, jurisdiction and verification data", () => {
  const fields = ["id", "title", "publisher", "status", "issued", "url", "useFor", "boundary"];
  const forces = new Set(["law", "regulation", "policy", "mandatory_standard", "recommended_standard", "guidance"]);
  const lifecycles = new Set(["active", "upcoming", "draft", "uncertain"]);
  const verifications = new Set(["full_text", "metadata", "pending"]);
  for (const value of entries) {
    for (const key of fields) assert.ok(typeof value[key] === "string" && value[key].trim(), `${value.id}.${key}`);
    assert.ok(validNormSourceUrl(value.url), value.id);
    assert.equal(value.verifiedAt, "2026-09-14", value.id);
    assert.ok(forces.has(value.force), value.id);
    assert.ok(lifecycles.has(value.lifecycle), value.id);
    assert.ok(verifications.has(value.verification), value.id);
    for (const key of ["topics", "jurisdictions"]) {
      assert.ok(Array.isArray(value[key]) && value[key].length, `${value.id}.${key}`);
      assert.equal(new Set(value[key]).size, value[key].length, `${value.id}.${key}`);
      assert.ok(value[key].every((item) => typeof item === "string" && item.trim()), `${value.id}.${key}`);
    }
    for (const key of ["effectiveFrom", "effectiveUntil", "published"]) {
      if (value[key]) assert.match(value[key], /^\d{4}-\d{2}-\d{2}$/, `${value.id}.${key}`);
    }
  }
});

test("unread sources never supply clauses and pending sources never claim active status", () => {
  for (const value of entries) {
    assert.ok(Array.isArray(value.articles), value.id);
    if (value.verification !== "full_text") assert.equal(value.articles.length, 0, value.id);
    if (value.verification === "pending") assert.notEqual(value.lifecycle, "active", value.id);
    for (const article of value.articles) {
      for (const field of ["requiresScenarios", "requiresAnyScenario"]) for (const scenario of article[field] || []) assert.ok(scenarioOptions.some(option => option.value === scenario), `${value.id}.${scenario}`);
      assert.ok(article.ref && article.requirement, value.id);
      assert.ok([undefined, "requirement", "scope", "timeline", "reference"].includes(article.kind), value.id);
      for (const key of ["effectiveFrom", "effectiveUntil"]) {
        if (article[key]) assert.match(article[key], /^\d{4}-\d{2}-\d{2}$/, `${value.id}.${key}`);
      }
    }
  }
});

test("dated transitions cannot masquerade as current substantive obligations", () => {
  assert.equal(byId["CN-28"].lifecycle, "upcoming");
  assert.equal(byId["CN-28"].effectiveFrom, "2026-11-01");
  assert.equal(byId["LOCAL-SC-02"].lifecycle, "uncertain");
  assert.equal(byId["LOCAL-SC-02"].verification, "full_text");
  assert.equal(byId["INT-31"].lifecycle, "upcoming");
  assert.ok(byId["INT-16"].articles.length > 0);
  assert.ok(byId["INT-16"].articles.every((article) => article.kind === "timeline"));
  assert.match(byId["INT-26"].boundary, /2027-01-01/);
});

test("core personal-data and medical obligations have verified clauses and bounded scope", () => {
  for (const id of ["CN-05", "CN-21", "CN-33", "CN-34", "CN-35", "CN-36", "CN-37", "CN-38", "CN-39"]) {
    assert.equal(byId[id].verification, "full_text", id);
    assert.ok(byId[id].articles.length >= 3, id);
  }
  assert.ok(byId["CN-05"].articles.some((article) => article.ref === "第二十四条"));
  assert.ok(byId["CN-33"].articles.some((article) => article.ref === "第二十三条"));
  assert.ok(byId["CN-39"].articles.some((article) => article.ref === "第十三条"));
  assert.ok(byId["CN-39"].articles.some((article) => article.ref === "第二十一条"));
  assert.match(byId["CN-37"].boundary, /研发|训练/);
});

test("standards keep canonical titles, force and national versus local scope", () => {
  assert.equal(byId["CN-30"].force, "mandatory_standard");
  assert.equal(byId["CN-27"].force, "guidance");
  assert.equal(byId["CN-27"].title, "GB/Z 242—2026 人工智能 智能体技术要求");
  assert.equal(byId["CN-28"].title, "GB/T 47863—2026 生成式人工智能技术应用社会影响 服务提供者合规管理指南");
  for (const value of supplementalNorms.filter((item) => item.id.startsWith("LOCAL-"))) {
    assert.ok(value.jurisdictions.every((jurisdiction) => jurisdiction.startsWith("CN-")), value.id);
    assert.ok(!value.jurisdictions.includes("CN"), value.id);
  }
  assert.deepEqual(byId["LOCAL-SZ-01"].jurisdictions, ["CN-GD-SZ"]);
});

test("scope definitions and state support provisions cannot support customer violation findings", () => {
  const cases = [
    ["CN-33", "第二十条", "reference"],
    ["CN-30", "第1章、第3.7节", "scope"],
    ["CN-01", "第二条", "scope"],
    ["CN-01", "第五条", "reference"],
    ["CN-01", "第六条", "reference"],
    ["CN-01", "附件：需要开展科技伦理专家复核的人工智能科技活动清单（第一至三项）", "scope"],
  ];
  for (const [normId, articleRef, kind] of cases) {
    const source = byId[normId];
    const article = source.articles.find((item) => item.ref === articleRef);
    assert.equal(article?.kind, kind, `${normId} ${articleRef}`);
    const snapshot = {
      version: "source-review-fixture", asOf: "2026-09-14",
      profile: { jurisdictions: ["CN"], scenarios: ["research", "public_service"] }, questions: [],
      checks: [{
        id: normId, normId, title: source.title, url: source.url, force: source.force,
        applicability: "applicable", reason: "本用例已确认主体和地域，仅检查条款性质。",
        articles: [article], riskIds: ["R-001"], evidenceRequests: [], testActions: [],
      }],
    };
    const findings = [{
      citations: [{ evidenceId: "M-001" }],
      normRefs: [{ normId, articleRef, assessment: "potential_conflict", reason: "错误地把范围或支持条款当成客户违反义务的依据。" }],
    }];
    assert.throws(
      () => bindNormReferences(findings, snapshot, [{ id: "M-001", kind: "material" }], false),
      /现行实体要求/,
      `${normId} ${articleRef}`,
    );
    findings[0].normRefs[0].assessment = "design_requirement";
    assert.doesNotThrow(() => bindNormReferences(findings, snapshot, [{ id: "M-001", kind: "material" }], false));
  }
});

test("AI ethics rules cover intake, review and follow-up with the correct official locators", () => {
  const source = byId["CN-01"];
  for (const ref of ["第十二条", "第十五条（一）—（六）", "第十七条", "第二十二条", "第二十五条"]) {
    assert.equal(source.articles.find((article) => article.ref === ref)?.kind, "requirement", ref);
  }
  assert.ok(!source.articles.some((article) => article.ref.includes("附件3")));
  assert.equal(source.effectiveFrom, "2026-03-20");
  assert.match(source.url, /^https:\/\/www\.miit\.gov\.cn\/.+\.pdf$/);
  assert.match(source.articles.find((article) => article.ref === "第十七条").requirement, /12个月/);
  assert.match(source.articles.find((article) => article.ref === "第二十五条").requirement, /6个月/);
});

test("all collected entries have been revisited and remaining blockers are explicit", () => {
  assert.equal(entries.length, normLedger.length);
  assert.equal(new Set(entries.map(n=>n.id)).size, normLedger.length);
  for(const n of normLedger) {
    assert.ok(n.verification && n.verifiedAt, n.id);
    if(n.verification!=="full_text")assert.ok(n.verificationNote?.length>10,n.id);
  }
});
test("the verified HTTP government source is a narrow exception", () => {
  const url="http://kjt.shandong.gov.cn/art/2023/4/14/art_103585_10306175.html";
  assert.ok(validNormSourceUrl(url));
  for(const invalid of [url+"?changed=1",url.replace("http://","http://user@"),"http://example.com", "javascript:alert(1)"])assert.ok(!validNormSourceUrl(invalid), invalid);
});

test("capability and misleading-output guidance reaches candidate selection without becoming a legal obligation", () => {
  const project = {
    ...buildDraftProject({ name: "条款取回校验", owner: "离线校验", summary: "账户信息助手提供查询结果和能力说明。", users: "账户持有人" }, ["personalData", "externalActions"], "runtime", ["china"]),
    normProfile: { jurisdictions: ["CN"], scenarios: ["research", "personal_data"] },
  };
  const snapshot = normReview(project, { asOf: "2026-09-14" });
  const clauses = availableNormClauses(snapshot);
  for (const articleRef of ["6.2 c)、g)", "6.2 f)", "6.3 a)"]) {
    const clause = clauses.find(item => item.normId === "CN-04" && item.articleRef === articleRef);
    assert.ok(clause, articleRef);
    assert.equal(clause.force, "guidance");
    assert.equal(clause.applicability, "reference");
    const findings = [{ citations: [{ evidenceId: "M1" }], normRefs: [{ normId: "CN-04", articleRef, assessment: "ethical_concern", reason: "材料中的能力说明与可用功能不一致，需要核对误导风险。" }] }];
    assert.doesNotThrow(() => bindNormReferences(findings, snapshot, [{ id: "M1", kind: "material" }], false));
    findings[0].normRefs[0].assessment = "potential_conflict";
    assert.throws(() => bindNormReferences(findings, snapshot, [{ id: "M1", kind: "material" }], false));
  }
  const disclosure = clauses.find(item => item.normId === "CN-04" && item.articleRef === "6.2 f)");
  assert.match(disclosure.requirement, /技术可行.*业界普遍技术水平/);
  assert.match(disclosure.requirement, /应用场景.*影响程度/);
  assert.ok(clauses.some(item => item.normId === "INT-39" && item.articleRef === "Section 2.2：Confabulation"));
  assert.ok(clauses.some(item => item.normId === "CN-20" && item.articleRef === "第十六条"));
});

test("corrected clause content changes the version while preserving the complete policy scope", () => {
  const source = normLedger.find(item => item.id === "CN-03");
  const article = source.articles.find(item => item.ref === "三（一）第5项");
  const corrected = article.requirement;
  assert.match(corrected, /政策法规和伦理规范.*审核把关.*法律法规及主流价值观/);
  assert.match(corrected, /数据优势.*人格化技术.*算法压榨/);
  assert.match(corrected, /未成年人、老年人.*人工智能伦理审查/);
  const currentVersion = normVersion("2026-09-14");
  try {
    article.requirement = "政策提出防范人格化技术造成的未成年人、老年人沉迷及情感依赖，并衔接人工智能伦理审查。";
    assert.notEqual(normVersion("2026-09-14"), currentVersion);
  } finally {
    article.requirement = corrected;
  }
  assert.equal(normVersion("2026-09-14"), currentVersion);
});
