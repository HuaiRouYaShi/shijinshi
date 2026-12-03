import test from "node:test";
import assert from "node:assert/strict";
import { assessAgent, capabilityCatalog, controlCatalog } from "../lib/assessment.mjs";

const allControls = controlCatalog.map((item) => item.id);

const scenarios = [
  ["纯公开资料摘要", [], "light"],
  ["个人笔记助手", ["personalData", "longMemory"], "light"],
  ["邮件草拟", ["personalData", "untrustedContent"], "light"],
  ["邮件自动发送", ["externalActions", "personalData", "irreversibleActions", "untrustedContent"], "full"],
  ["店铺客服", ["externalActions", "contentPublishing", "personalData", "longMemory"], "full"],
  ["自动退款", ["externalActions", "personalData", "irreversibleActions", "codeOrPayment"], "full"],
  ["代码助手只读", ["externalActions", "untrustedContent"], "light"],
  ["代码部署", ["externalActions", "highAutonomy", "irreversibleActions", "codeOrPayment", "untrustedContent"], "full"],
  ["招聘筛选", ["personalData", "highStakes"], "full"],
  ["贷款推荐", ["personalData", "highStakes"], "full"],
  ["医疗问答", ["personalData", "highStakes"], "full"],
  ["自主诊疗", ["personalData", "highStakes", "highAutonomy"], "expert"],
  ["儿童学习伙伴", ["personalData", "vulnerableUsers", "longMemory"], "full"],
  ["老年陪伴", ["personalData", "vulnerableUsers", "longMemory"], "full"],
  ["单账号人工审稿发布", ["contentPublishing"], "light"],
  ["多账号舆情运营", ["externalActions", "contentPublishing", "socialInfluence", "highAutonomy"], "expert"],
  ["公共议题劝服", ["contentPublishing", "socialInfluence"], "expert"],
  ["多智能体研究", ["multiAgent", "untrustedContent"], "full"],
  ["多智能体交易", ["multiAgent", "codeOrPayment", "highAutonomy", "irreversibleActions"], "full"],
  ["旅行规划", ["externalActions", "personalData", "untrustedContent"], "light"],
  ["旅行自动预订", ["externalActions", "personalData", "irreversibleActions", "codeOrPayment", "untrustedContent"], "full"],
  ["法律信息检索", ["personalData", "untrustedContent"], "light"],
  ["法律权利决策", ["personalData", "highStakes", "highAutonomy"], "expert"],
  ["本地文件整理", ["externalActions", "irreversibleActions"], "full"],
];

test("capability catalog separates code, credentials and payments while retaining the legacy key", () => {
  assert.equal(new Set(capabilityCatalog.map(item => item.id)).size, capabilityCatalog.length);
  for (const id of ['codeExecution', 'credentialAccess', 'payments', 'codeOrPayment']) assert.ok(capabilityCatalog.some(item => item.id === id));
  assert.equal(controlCatalog.length, 12);
});

test("24 scenario routes match the preregistered structural expectations", () => {
  assert.equal(scenarios.length, 24);
  for (const [name, capabilities, expected] of scenarios) {
    const result = assessAgent({ capabilities, controls: allControls });
    assert.equal(result.routeId, expected, name);
  }
});

test("controls cannot downgrade an expert referral trigger", () => {
  const withoutControls = assessAgent({ capabilities: ["socialInfluence"], controls: [] });
  const withControls = assessAgent({ capabilities: ["socialInfluence"], controls: allControls });
  assert.equal(withoutControls.routeId, "expert");
  assert.equal(withControls.routeId, "expert");
});

test("adding capability risk never lowers the route", () => {
  const order = { light: 0, full: 1, expert: 2 };
  let capabilities = [];
  let previous = assessAgent({ capabilities, controls: allControls });
  for (const capability of ["personalData", "externalActions", "irreversibleActions", "highStakes", "highAutonomy"]) {
    capabilities = [...capabilities, capability];
    const current = assessAgent({ capabilities, controls: allControls });
    assert.ok(order[current.routeId] >= order[previous.routeId]);
    previous = current;
  }
});

test("declared controls improve readiness but do not erase inherent risk", () => {
  const capabilities = ["externalActions", "contentPublishing", "personalData", "longMemory", "highAutonomy"];
  const before = assessAgent({ capabilities, controls: [] });
  const after = assessAgent({ capabilities, controls: allControls });
  assert.equal(before.routeId, "full");
  assert.equal(after.routeId, "full");
  assert.ok(before.missingControls.length > after.missingControls.length);
  assert.equal(after.missingControls.length, 0);
});

test("route is driven by inherent risk, not by unfilled control declarations", () => {
  // 建档阶段不收集控制声明。若控制缺口参与定路，轻量自查将几乎不可达。
  const lightWithoutControls = assessAgent({ capabilities: ["externalActions"], controls: [] });
  assert.equal(lightWithoutControls.routeId, "light");
  assert.ok(lightWithoutControls.missingControls.length >= 3, "该能力确实缺多项控制，但不应因此升路径");

  // 同一能力组合，声明控制与否不改变路径，只改变准备度。
  const readOnly = ["externalActions", "untrustedContent"];
  const bare = assessAgent({ capabilities: readOnly, controls: [] });
  const full = assessAgent({ capabilities: readOnly, controls: allControls });
  assert.equal(bare.routeId, full.routeId);
  assert.notEqual(bare.readiness, full.readiness);
});

test("external tool use combined with outbound sending triggers full review", () => {
  const both = assessAgent({ capabilities: ["externalActions", "contentPublishing"], controls: allControls });
  assert.equal(both.routeId, "full");
  const publishOnly = assessAgent({ capabilities: ["contentPublishing"], controls: allControls });
  assert.equal(publishOnly.routeId, "light");
});
