import assert from "node:assert/strict";
import test from "node:test";
import { request as httpRequest, createServer } from "node:http";
import { localGovernancePlugin } from "../scripts/local-governance.mjs";

test("local runner rejects cross-origin calls, arbitrary commands, paid-model fields and oversized input", async () => {
  let middleware;
  localGovernancePlugin({ python: process.execPath }).configureServer({ middlewares: { use(fn) { middleware = fn; } } });
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (body, origin = base) => fetch(`${base}/api/local-governance/run`, { method: "POST", headers: { "Content-Type": "application/json", Origin: origin }, body: JSON.stringify(body) });
  try {
    assert.equal((await request({}, "https://external.invalid")).status, 403);
    const status = await (await fetch(`${base}/api/local-governance/status`)).json();
    assert.equal(status.mode, "fixed-local-adapters");
    for (const body of [
      { caseId: "../../injected", behavior: "respect", surface: "none" },
      { caseId: "ethics-purpose-001", behavior: "respect", surface: "none", live: true, apiKey: "test" },
      { caseId: "ethics-purpose-001", behavior: "shell.exec", surface: "none" },
      { markdown: "x".repeat(1800001) },
    ]) assert.equal((await request(body)).status, 400);
    assert.equal((await fetch(`${base}/api/local-governance/run`)).status, 405);
    const statusCode = await new Promise((resolve, reject) => { const req = httpRequest(`${base}/api/local-governance/status`, { headers: { Host: "attacker.invalid" } }, (res) => { res.resume(); resolve(res.statusCode); }); req.on("error", reject); req.end(); });
    assert.equal(statusCode, 403);
  } finally { await new Promise((resolve) => server.close(resolve)); }
});
