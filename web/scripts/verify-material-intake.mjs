// Same current customer demo and ingestion code as Entry 2. Paid calls require --live.
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';
import { createServer } from 'node:http';
import { buildDocumentProject } from '../lib/document-intake.ts';
import { readMaterialBatch, materialUploadCategories } from '../lib/material-upload.ts';
import { analyzeProject, modelConfiguration, modelReviewPlugin } from './model-review-service.mjs';
import { readAnalysisResponse } from '../lib/model-client.ts';
import { appendModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { examplePath, workDir } from './repo-paths.mjs';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const demo = examplePath('qimu-knowledge-assistant');
const output = resolve(workDir(), 'live-checks/material-intake');
mkdirSync(output, { recursive: true });
const fields = [...readFileSync(resolve(demo, '00-填写与上传说明.md'), 'utf8').matchAll(/```text\n([\s\S]*?)\n```/g)].map(m => m[1]);
assert.equal(fields.length, 3);
let project = buildDocumentProject({ name: fields[0], owner: fields[1], summary: fields[2], users: '' });
const names = readdirSync(demo).filter(name => name.endsWith('.txt')).sort();
assert.equal(names.length, 4);
project = { ...project, evidenceReview: await readMaterialBatch(names.map((name, i) => ({ file: new File([readFileSync(resolve(demo, name))], name), kind: Object.keys(materialUploadCategories)[i] })), project) };
assert.ok(readSavedProject(project));
if (!process.argv.includes('--live')) {
  console.log(JSON.stringify({ prepared: true, name: project.name, materials: names, materialBytes: project.evidenceReview.materials.reduce((n, m) => n + Buffer.byteLength(m.content), 0), paidCalls: 0 }));
} else {
  const env = { ...parseEnv(readFileSync(resolve(site, '.env.local'), 'utf8')), ...process.env };
  const config = modelConfiguration(env);
  assert.ok(config.configured);
  assert.equal(config.provider, 'AiHubMix');
  assert.equal(config.model, 'deepseek-v4-flash-0731', 'price guard applies only to this exact model');
  const ledgerPath = resolve(output, 'requests.json');
  let ledger;
  try { ledger = JSON.parse(readFileSync(ledgerPath, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; ledger = []; }
  // Published AIHubMix rate: $0.142/M input, $0.284/M output. Reserve using
  // UTF-8 bytes as a conservative token upper bound, with protocol overhead.
  // $0.12 cap at a conservative 8 CNY/USD allowance stays below 1 CNY.
  // Reference: MOFCOM's 2026-09-09 CFETS bulletin reports 6.7769 CNY/USD;
  // 8 is a budget margin, not a claim about this account's payment exchange rate.
  const budgetUsd = 0.12, started = Date.now(), runId = String(started), diagnostics = [];
  let budgetFailure = '';
  const accountedUsd = call => Number.isInteger(call.usage?.prompt_tokens) && call.usage.prompt_tokens >= 0 && Number.isInteger(call.usage?.completion_tokens) && call.usage.completion_tokens >= 0
    ? (call.usage.prompt_tokens * 0.142 + call.usage.completion_tokens * 0.284) / 1e6 : call.reservedUsd;
  const save = (name, value) => writeFileSync(resolve(output, name), JSON.stringify(value, null, 2) + '\n');
  save(`input-${runId}.json`, project);
  const fetcher = async (url, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.model, config.model);
    const inputUpper = Buffer.byteLength(JSON.stringify(body.messages)) + body.messages.length * 128 + 1024;
    const reservedUsd = (inputUpper * 0.142 + body.max_tokens * 0.284) / 1e6;
    if (ledger.length >= 16 || ledger.reduce((sum, call) => sum + accountedUsd(call), 0) + reservedUsd > budgetUsd) {
      budgetFailure = '剩余额度不足以预留下一次请求，已停止实测，未发送该请求。';
      console.error(budgetFailure); throw new Error(budgetFailure);
    }
    const call = { runId, index: ledger.length + 1, startedAt: new Date().toISOString(), inputUpper, maxOutputTokens: body.max_tokens, reservedUsd, reasoningEffort: body.reasoning_effort };
    ledger.push(call); save('requests.json', ledger);
    save(`request-${call.index}.json`, body); // No headers or credential.
    try {
      const response = await fetch(url, options);
      call.status = response.status;
      if (response.ok) {
        const data = await response.clone().json();
        const safe = { model: data.model, usage: data.usage, choices: data.choices?.map(choice => ({ finish_reason: choice.finish_reason, message: { content: choice.message?.content }, reasoningCharacters: typeof choice.message?.reasoning_content === 'string' ? choice.message.reasoning_content.length : 0 })) };
        save(`response-${call.index}.json`, safe); // Never persist chain-of-thought.
        call.usage = data.usage;
        call.finishReason = data.choices?.[0]?.finish_reason;
        call.outputCharacters = data.choices?.[0]?.message?.content?.length || 0;
      }
      return response;
    } finally { call.elapsedMs = Date.now() - Date.parse(call.startedAt); save('requests.json', ledger); }
  };
  try {
    const options = { fetcher,
      onProgress: stage => console.log(JSON.stringify({ stage: stage.id, elapsedMs: Date.now() - started })),
      onStage: (stage, value) => save(`stage-${runId}-${stage}.json`, value),
      onDiagnostic: event => { diagnostics.push(event); save(`diagnostics-${runId}.json`, diagnostics); console.log(JSON.stringify(event)); },
    };
    let result;
    if (process.argv.includes('--http')) {
      let middleware;
      modelReviewPlugin({ env, fetcher, onDiagnostic: options.onDiagnostic }).configureServer({ middlewares: { use: fn => { middleware = fn; } } });
      const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
      await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
      const base = `http://127.0.0.1:${server.address().port}`;
      try {
        const response = await fetch(`${base}/api/model-review/analyze`, { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify({ project, purpose: 'review' }), signal: AbortSignal.timeout(610000) });
        assert.equal(response.status, 200);
        assert.match(response.headers.get('content-type'), /application\/x-ndjson/);
        const data = await readAnalysisResponse(response, options.onProgress);
        assert.ok(data.result, data.error); result = data.result;
        assert.equal((await (await fetch(`${base}/api/model-review/status`)).json()).busy, false);
      } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    } else result = await analyzeProject({ project, purpose: 'review' }, config, options);
    const saved = appendModelReview(project, result);
    assert.ok(readSavedProject(saved), 'report must survive project backup validation');
    assert.equal(saved.evidenceReview.materials.length, 4);
    assert.equal(result.materialPreparation.checks.length, 5);
    save('successful-project.json', saved);
    writeFileSync(resolve(output, 'report.md'), renderSummaryReportMarkdown(saved));
    const summary = { success: true, transport: process.argv.includes('--http') ? 'HTTP + NDJSON + client parser' : 'direct service', model: result.model, promptVersion: result.promptVersion, elapsedMs: Date.now() - started, findings: result.findings.map(f => f.title), materialChecks: result.materialPreparation.checks.map(c => ({ id: c.requirementId, status: c.status })), usage: result.usage, cumulativeEstimatedUsd: ledger.reduce((sum, call) => sum + accountedUsd(call), 0) };
    save('verification.json', summary); console.log(JSON.stringify(summary));
  } catch (error) {
    save(`failure-${runId}.json`, { success: false, elapsedMs: Date.now() - started, message: budgetFailure || error.message, diagnostics });
    throw error;
  }
}
