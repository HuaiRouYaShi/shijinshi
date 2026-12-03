import test from "node:test";
import assert from "node:assert/strict";
import { parseRoute, routeHash } from "../app/screens/route.ts";

test("hash routes round-trip and unknown or anchor hashes fall back safely", () => {
  for (const route of [
    { screen: "home" },
    { screen: "method" },
    { screen: "about" },
    { screen: "library" },
    { screen: "cases" },
    { screen: "workspace", projectId: "LOCAL-test", view: "tasks" },
    { screen: "intake", mode: "documents" },
    { screen: "workspace", projectId: "SJS-DEMO-IDEA", view: "report" },
    { screen: "workspace", projectId: "LOCAL-1756800000000", view: "authorization" },
  ]) {
    assert.deepEqual(parseRoute(routeHash(route)), route);
  }
  assert.deepEqual(parseRoute(""), { screen: "home" });
  assert.deepEqual(parseRoute("#product"), { screen: "home" }, "首页锚点不是路由");
  assert.deepEqual(parseRoute("#/nowhere/at/all"), { screen: "home" });
  assert.deepEqual(parseRoute("#/intake/unknown-mode"), { screen: "intake", mode: "guided" });
  assert.deepEqual(parseRoute("#/p/SJS-DEMO-IDEA/not-a-view"), { screen: "workspace", projectId: "SJS-DEMO-IDEA", view: "overview" });
  assert.deepEqual(parseRoute("#/p/"), { screen: "home" }, "没有项目标识时回首页");
  assert.equal(routeHash({ screen: "workspace", projectId: "带 空格/斜杠", view: "plan" }), "#/p/%E5%B8%A6%20%E7%A9%BA%E6%A0%BC%2F%E6%96%9C%E6%9D%A0/plan");
});

test("retired demo links return to the current workspace instead of reviving synthetic cases", () => {
  for (const id of ["SJS-CASE-001", "SJS-CASE-004", "SJS-DEMO-RUNTIME"]) {
    assert.deepEqual(parseRoute(`#/p/${id}/report`), {screen:"workspace",projectId:"SJS-DEMO-IDEA",view:"dashboard"});
  }
});
