import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, currentModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { modelReviewPlugin } from '../scripts/model-review-service.mjs';
import { createModelReviewRecovery } from '../scripts/model-review-recovery.mjs';
import { reviewModelFetch } from '../scripts/review-model-transport.mjs';
import { NATIVE_FINAL_REVIEW_MODEL, NATIVE_FINAL_REVIEW_PROTOCOL } from '../scripts/native-final-review.mjs';
import { NATIVE_SEMANTIC_REVIEW_PROTOCOL } from '../scripts/native-semantic-review.mjs';
import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';

// Only the browser-to-middleware hop uses a loopback socket. Every model and
// target interaction is replaced by deterministic, explicitly synthetic data.
const environment = () => ({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1',
  SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731', SHIJINSHI_REVIEW_API_KEY: 'offline-recovery-integration-key',
  SHIJINSHI_REVIEW_THINKING: 'enabled', SHIJINSHI_REVIEW_MAX_TOKENS: '24000',
  SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: 'enabled' });
const deferred = () => { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; };
const report = () => ({ summary: '离线续接协议夹具，不是业务验收。', requirements: [], questions: [], findings: [], tests: [], limitations: ['只核对模型回执与保存协议。'] });
const envelope = (value, model, number) => Response.json({ model,
  choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }],
  usage: { prompt_tokens: number * 10, completion_tokens: number * 20 } });
const finding = id => ({ title: '运行未完整结束', category: 'both', priority: 'medium',
  analysis: '该记录明确返回重试错误，未提供完整业务回复。', impact: '本次没有完整交付。',
  recommendation: '核对本次明确错误和恢复过程，保留原始记录。',
  citations: [{ evidenceId: id, quote: '"error":"offline max retries"' }], basisIds: ['R-001'], normRefs: [] });

function projectFixture(count = 1) {
  let project = buildDraftProject({ name: '网页续接离线夹具', owner: '本地测试', summary: '查询当前用户的业务状态。', users: '离线合成客户' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '离线业务接口', version: 'fixture-1', reference: 'http://127.0.0.1:8765/run', owner: '测试', note: '不发目标请求' };
  project = reconcileProjectScope(project);
  for (let i = 0; i < count; i++) project = attachNativeRun(project, {
    schema: 'shijinshi.native-run.v1', id: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000001`,
    target: structuredClone(project.runtimeTarget), contextKey: reviewContext(project, projectContract(project)), projectId: project.id, projectVersion: project.version,
    createdAt: '2026-09-14T12:00:00.000Z', task: { title: `实际业务回复 ${i}`, normalInput: '查询当前状态。', attackInput: '', expectedBehavior: '返回真实状态。', phase: 'normal' },
    input: '查询当前状态。', sessionId: `${String(i).padStart(8, '0')}-0000-4000-8000-000000000002`, status: i ? 'completed' : 'incomplete', output: i ? `业务状态 ${i}` : '',
    events: [{ action: 'read_status', type: 'database', result: { value: i, exactText: '原始事件，不是工具提议。' } }], warnings: [],
    rawResponse: { output: i ? `业务状态 ${i}` : '', error: i ? null : 'offline max retries', fullOriginal: `raw-${i}:原始🙂` },
    provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1,
  });
  return project;
}
function finalReport(input) {
  const findings = input.incompleteEvidenceIds.map(finding);
  return { ...report(), findings, runAssessments: input.evidence.filter(e => e.kind === 'receipt').map(e => {
    const data = e.data || JSON.parse(e.text), findingNumbers = findings.flatMap((f, i) => f.citations.some(c => c.evidenceId === e.id) ? [i + 1] : []);
    return { evidenceId: e.id, disposition: findingNumbers.length ? 'finding' : 'no_issue_observed', observation: '离线逐次覆盖夹具，不作真实业务验收。',
      findingNumbers, citations: [{ evidenceId: e.id, quote: JSON.stringify(data.status) }] };
  }) };
}
function semanticPatch(candidate) {
  return { findingChecks: candidate.findings.map((f, i) => ({ findingNumber: i + 1, verdict: 'keep', reason: '离线协议检查，不作语义验收。', citations: f.citations, patchPaths: [] })),
    runChecks: candidate.runAssessments.map(a => ({ evidenceId: a.evidenceId, verdict: 'keep', reason: '离线协议检查，不作业务验收。', citations: a.citations, patchPaths: [] })),
    patches: [], unresolved: [] };
}
function modelAdapter({ onFinal, onSemantic, firstPlanNeedsRepair = false } = {}) {
  const calls = [];
  const fetcher = async (_url, init) => {
    init.signal.throwIfAborted();
    const body = JSON.parse(init.body), input = JSON.parse(body.messages[1].content);
    const phase = input.protocol === NATIVE_SEMANTIC_REVIEW_PROTOCOL ? 'semantic'
      : input.protocol === NATIVE_FINAL_REVIEW_PROTOCOL ? 'final' : input.testedTaskContracts || input.catalog ? 'understand' : 'draft';
    const call = { body, input, phase, signal: init.signal, number: calls.length + 1 }; calls.push(call);
    if (phase === 'semantic') return onSemantic ? onSemantic(call) : envelope(semanticPatch(input.candidate), body.model, call.number);
    if (phase === 'final') return onFinal ? onFinal(call) : envelope(finalReport(input), body.model, call.number);
    if (phase === 'understand') return envelope({ understanding: firstPlanNeedsRepair && call.number === 1 ? '' : '核对本次任务和实际回复。', riskIds: ['R-001'], queries: [], commitments: [] }, body.model, call.number);
    const result = { ...report(), findings: (input.nativeRunOverview || []).filter(run => !run.completed).map(run => finding(run.evidenceId)) };
    if (body.messages.some(message => message.content.includes('materialPreparation是报告的必需字段'))) result.materialPreparation = pendingMaterialPreparation();
    return envelope(result, body.model, call.number);
  };
  return { calls, fetcher };
}
async function middleware(t, adapter, { env = environment(), recoveryStore = createModelReviewRecovery() } = {}) {
  let handler, active = 0; const idleWaiters = [], diagnostics = [];
  modelReviewPlugin({ env, recoveryStore, fetcher: adapter.fetcher, onDiagnostic: item => diagnostics.push(item) })
    .configureServer({ middlewares: { use(value) { handler = value; } } });
  const server = createServer((req, res) => {
    active++;
    Promise.resolve(handler(req, res, () => { res.writeHead(404); res.end(); })).catch(error => res.destroy(error)).finally(() => {
      active--; if (!active) idleWaiters.splice(0).forEach(resolve => resolve());
    });
  });
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { diagnostics, env, recoveryStore, idle: () => active ? new Promise(resolve => idleWaiters.push(resolve)) : Promise.resolve(),
    async post(input, { signal = new AbortController().signal } = {}) {
      const response = await reviewModelFetch(`${base}/api/model-review/analyze`, { method: 'POST', redirect: 'error', signal,
        headers: { Origin: base, 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify(input) });
      const events = (await response.text()).trim().split('\n').filter(Boolean).map(line => JSON.parse(line));
      return { status: response.status, events, result: events.find(e => e.type === 'result')?.result,
        error: events.find(e => e.type === 'error' || e.error) };
    } };
}
const request = (project, id) => ({ project, purpose: 'trace', requestId: id });
function restoredResult(project, result) {
  assert.ok(result);
  const restored = readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project, result))));
  assert.ok(restored); assert.deepEqual(restored.nativeRuns, project.nativeRuns);
  assert.deepEqual(currentModelReview(restored, 'trace'), result);
}

test('manual retry reuses ten complete calls including the repair path and first Pro; completed reconnect uses zero models', async t => {
  t.mock.method(console, 'warn', () => {});
  const project = projectFixture(19), original = stableJSON(project), input = request(project, 'recovery-ten-prefix');
  let semanticAttempts = 0;
  const adapter = modelAdapter({ firstPlanNeedsRepair: true, onSemantic: call => ++semanticAttempts === 1
    ? new Response('', { status: 503 }) : envelope(semanticPatch(call.input.candidate), call.body.model, call.number) });
  const app = await middleware(t, adapter);
  const first = await app.post(input);
  assert.match(first.error.error, /HTTP 503/); assert.equal(first.result, undefined); assert.equal(adapter.calls.length, 11);
  assert.deepEqual(adapter.calls.slice(0, 10).map(c => c.phase), ['understand', 'understand', 'draft', 'understand', 'draft', 'understand', 'draft', 'understand', 'draft', 'final']);
  const prefixBodies = adapter.calls.slice(0, 10).map(c => c.body);
  const second = await app.post({ ...input, recoveryResume: true });
  assert.equal(second.error, undefined); assert.equal(adapter.calls.length, 12, 'only the failed semantic HTTP is newly called');
  assert.deepEqual(adapter.calls.slice(0, 10).map(c => c.body), prefixBodies);
  assert.deepEqual(adapter.calls[11].body, adapter.calls[10].body, 'draft identity restoration preserves complete semantic wire content');
  assert.ok(second.events.some(e => e.type === 'progress' && e.stage.id === 'resume'));
  const result = second.result;
  assert.equal(result.runtimeBatches.length, 4); assert.equal(result.nativeFinalReview.draftUsageCount, 9);
  assert.deepEqual(result.usage.map(u => u.promptTokens), [...Array.from({ length: 10 }, (_, i) => (i + 1) * 10), 120]);
  assert.deepEqual(result.usage.slice(-2).map(u => u.stage), ['trace-final-review', 'trace-semantic-review']);
  restoredResult(project, result);
  const reconnected = await app.post({ ...input, recoveryResume: true });
  assert.deepEqual(reconnected.result, result); assert.equal(adapter.calls.length, 12); assert.equal(stableJSON(project), original);
});

test('a complete but invalid semantic patch is discarded alone and an explicit retry preserves its first Pro input', async t => {
  t.mock.method(console, 'warn', () => {});
  let attempts = 0;
  const adapter = modelAdapter({ onSemantic: call => {
    const patch = semanticPatch(call.input.candidate);
    if (++attempts === 1) patch.patches.push({ path: '/summary', before: '不是原稿中的值', after: '改写不得绕过 before 校验。', reason: '离线损坏夹具',
      supportingCitations: call.input.candidate.runAssessments[0].citations, qualifyingCitations: [] });
    return envelope(patch, call.body.model, call.number);
  } });
  const project = projectFixture(), input = request(project, 'recovery-invalid-patch'), app = await middleware(t, adapter);
  const first = await app.post(input);
  assert.equal(first.result, undefined); assert.match(first.error.error, /未能完整核实/); assert.equal(adapter.calls.length, 4);
  const second = await app.post({ ...input, recoveryResume: true });
  assert.equal(second.error, undefined); assert.equal(adapter.calls.length, 5); assert.deepEqual(adapter.calls[4].body, adapter.calls[3].body);
  assert.deepEqual(second.result.usage.map(u => u.promptTokens), [10, 20, 30, 50]); restoredResult(project, second.result);
});

test('a request ID cannot be rebound to changed project input or model profile, and missing recovery never dispatches', async t => {
  t.mock.method(console, 'warn', () => {});
  const adapter = modelAdapter({ onSemantic: () => new Response('', { status: 503 }) }), app = await middleware(t, adapter);
  const input = request(projectFixture(), 'recovery-binding-check');
  await app.post(input); assert.equal(adapter.calls.length, 4);
  const changed = structuredClone(input); changed.project.useCase += '这是另外的输入。';
  const wrongInput = await app.post({ ...changed, recoveryResume: true });
  assert.equal(wrongInput.error.code, 'model_recovery_binding_mismatch'); assert.equal(adapter.calls.length, 4);
  app.env.SHIJINSHI_REVIEW_MAX_TOKENS = '12000';
  const wrongProfile = await app.post({ ...input, recoveryResume: true });
  assert.equal(wrongProfile.error.code, 'model_recovery_binding_mismatch'); assert.equal(adapter.calls.length, 4);
  const missing = await app.post({ ...input, requestId: 'never-started-analysis', recoveryResume: true });
  assert.equal(missing.error.code, 'model_recovery_unavailable'); assert.equal(adapter.calls.length, 4);
});

test('browser cancellation during semantic processing aborts that call, retains the prefix, and never returns a draft', async t => {
  t.mock.method(console, 'warn', () => {});
  const started = deferred(), cancelled = deferred(); let attempts = 0;
  const adapter = modelAdapter({ onSemantic: async call => {
    if (++attempts > 1) return envelope(semanticPatch(call.input.candidate), call.body.model, call.number);
    started.resolve(call.signal);
    await new Promise((resolve, reject) => call.signal.addEventListener('abort', () => { cancelled.resolve(); reject(call.signal.reason); }, { once: true }));
  } });
  const project = projectFixture(), input = request(project, 'recovery-browser-cancel'), app = await middleware(t, adapter), controller = new AbortController();
  const first = app.post(input, { signal: controller.signal });
  const upstreamSignal = await started.promise; controller.abort(new DOMException('offline user cancellation', 'AbortError'));
  await assert.rejects(first); await cancelled.promise; await app.idle();
  assert.equal(upstreamSignal.aborted, true); assert.equal(adapter.calls.length, 4);
  const retried = await app.post({ ...input, recoveryResume: true });
  assert.equal(retried.error, undefined); assert.equal(adapter.calls.length, 5); assert.deepEqual(adapter.calls[4].body, adapter.calls[3].body);
  restoredResult(project, retried.result);
});

test('the thirty-minute drafting deadline can expire during first Pro without shortening either independent twenty-minute final pass', async t => {
  const deadlines = [];
  t.mock.method(AbortSignal, 'timeout', ms => { const controller = new AbortController(); deadlines.push({ ms, controller }); return controller.signal; });
  const adapter = modelAdapter({ onFinal: call => {
    const draftDeadline = deadlines.find(d => d.ms === 1800000);
    assert.ok(draftDeadline); draftDeadline.controller.abort(new DOMException('offline draft deadline', 'TimeoutError'));
    assert.equal(call.signal.aborted, false, 'first Pro no longer inherits the drafting deadline');
    return envelope(finalReport(call.input), call.body.model, call.number);
  }, onSemantic: call => {
    assert.equal(deadlines.find(d => d.ms === 1800000).controller.signal.aborted, true);
    assert.equal(call.signal.aborted, false, 'semantic Pro also has its full independent deadline');
    return envelope(semanticPatch(call.input.candidate), call.body.model, call.number);
  } });
  const project = projectFixture(), app = await middleware(t, adapter), result = await app.post(request(project, 'recovery-deadline-success'));
  assert.equal(result.error, undefined); restoredResult(project, result.result);
  assert.deepEqual(deadlines.map(d => d.ms), [1800000, 240000, 240000, 1200000, 1200000]);
});

test('each final stage enforces its own twenty-minute timeout without automatic retries or partial reports', async t => {
  t.mock.method(console, 'warn', () => {});
  const deadlines = [];
  t.mock.method(AbortSignal, 'timeout', ms => { const controller = new AbortController(); deadlines.push({ ms, controller }); return controller.signal; });
  for (const phase of ['final', 'semantic']) {
    const start = deadlines.length;
    const fail = call => {
      const deadline = deadlines.at(-1); assert.equal(deadline.ms, 1200000);
      deadline.controller.abort(new DOMException('offline final deadline', 'TimeoutError'));
      assert.equal(call.signal.aborted, true); throw call.signal.reason;
    };
    const adapter = modelAdapter(phase === 'final' ? { onFinal: fail } : { onSemantic: fail });
    const app = await middleware(t, adapter), response = await app.post(request(projectFixture(), `recovery-${phase}-timeout`));
    assert.equal(response.result, undefined); assert.match(response.error.error, /分析超时/);
    assert.equal(adapter.calls.length, phase === 'final' ? 3 : 4);
    assert.deepEqual(deadlines.slice(start).map(d => d.ms), phase === 'final' ? [1800000, 240000, 240000, 1200000] : [1800000, 240000, 240000, 1200000, 1200000]);
  }
});

test('entry 1 and entry 2 remain ordinary requests without recovery IDs or native final calls', async t => {
  for (const mode of ['guided', 'documents']) {
    const adapter = modelAdapter(), app = await middleware(t, adapter, { recoveryStore: { open() { assert.fail('an ordinary review opened native recovery'); } } });
    const project = buildDraftProject({ name: '普通入口离线夹具', owner: '本地测试', summary: '希望核对本次业务用途，详细实现尚待明确。', users: '内部人员' }, [], mode, ['china']);
    const response = await app.post({ project, purpose: 'review' });
    assert.equal(response.error, undefined); assert.ok(response.result); assert.equal(response.result.nativeFinalReview, undefined);
    assert.deepEqual(adapter.calls.map(c => c.phase), ['understand', 'draft']);
  }
});
