import assert from 'node:assert/strict';
import test from 'node:test';
import { createModelReviewRecovery } from '../scripts/model-review-recovery.mjs';

const config = { provider: 'AiHubMix', model: 'deepseek-v4-pro-0813', apiKey: 'offline-secret-DO-NOT-PERSIST', base: 'https://example.invalid/v1', protocol: 'offline-v1' };
const identity = { requestId: 'offline-request-0001', input: { project: { id: 'LOCAL-test', original: '完整原始业务内容' }, purpose: 'trace' }, config };
const request = (stage, change = {}) => ({ stage, model: config.model, provider: config.provider, profile: { maxTokens: 24000, thinking: 'enabled', responseFormat: 'json_object' }, messages: [{ role: 'user', content: `完整${stage}消息` }], ...change });
const response = (stage, value = { summary: '完整模型输出' }) => ({ value, model: config.model, usage: { stage, promptTokens: 12, completionTokens: 4 }, transport: { complete: true, done: true, finishReason: 'stop' } });
const draft = (id = 'MODEL-original', createdAt = '2026-09-14T00:00:00.000Z') => ({ id, createdAt, model: config.model, provider: config.provider, purpose: 'trace', evidence: [{ id: 'run-original', text: '原始完整回执' }], findings: [] });

test('accepted exact prefix and complete final result survive a disconnect without another perform or shared mutation', async () => {
  const store = createModelReviewRecovery(), first = store.open(identity); let paid = 0;
  const result = await first.perform(request('trace-final-review'), async () => { paid++; return response('trace-final-review'); });
  first.acceptCurrent(); result.value.summary = '调用者修改不影响原回执';
  const originalIdentity = first.nativeDraftIdentity({ record: draft(), kind: 'merged' }); first.close();
  const resumed = store.open({ ...identity, resume: true });
  const saved = await resumed.perform(request('trace-final-review'), async () => { paid++; throw Error('不得执行'); });
  assert.equal(saved.value.summary, '完整模型输出'); assert.equal(paid, 1);
  assert.deepEqual(resumed.nativeDraftIdentity({ record: draft('MODEL-new', '2026-09-14T01:00:00.000Z'), kind: 'merged' }), originalIdentity);
  const final = { id: 'MODEL-result', originalEvidence: '全部证据', usage: [saved.usage] };
  assert.equal(resumed.complete(final), true); assert.equal(resumed.complete(final), true); resumed.close();
  const delivery = store.open({ ...identity, resume: true }); assert.deepEqual(delivery.result(), final);
  const local = delivery.result(); local.originalEvidence = 'mutated'; assert.deepEqual(delivery.result(), final); delivery.close();
  assert.equal(paid, 1);
});

test('downstream rejection removes only the current semantic receipt; exact retry pays only that last stage', async () => {
  const store = createModelReviewRecovery(), first = store.open(identity); let firstPro = 0, semantic = 0;
  await first.perform(request('trace-final-review'), async () => { firstPro++; return response('trace-final-review'); }); first.acceptCurrent();
  await first.perform(request('trace-semantic-review'), async () => { semantic++; return response('trace-semantic-review', { invalidPatch: true }); });
  first.rejectCurrent(); assert.equal(first.snapshot().acceptedCalls, 1); first.close();
  const retry = store.open({ ...identity, resume: true });
  await retry.perform(request('trace-final-review'), async () => { firstPro++; return response('trace-final-review'); });
  await retry.perform(request('trace-semantic-review'), async () => { semantic++; return response('trace-semantic-review', { patches: [] }); }); retry.acceptCurrent();
  assert.equal(firstPro, 1); assert.equal(semantic, 2); assert.equal(retry.snapshot().acceptedCalls, 2); retry.close();
});

test('transport failure, partial stream and unknown usage never become reusable, and rejection keeps the good prefix', async () => {
  for (const failed of [() => { throw Object.assign(Error('socket failed'), { code: 'ECONNRESET' }); }, () => ({ ...response('trace-semantic-review'), transport: { complete: false, done: false } }), () => ({ ...response('trace-semantic-review'), usage: { stage: 'trace-semantic-review', promptTokens: 12, completionTokens: null } })]) {
    const store = createModelReviewRecovery(), session = store.open(identity);
    await session.perform(request('trace-final-review'), async () => response('trace-final-review')); session.acceptCurrent();
    try { await session.perform(request('trace-semantic-review'), async () => failed()); } catch (error) { assert.equal(error.code, 'ECONNRESET'); }
    assert.equal(session.acceptCurrent(), false); session.rejectCurrent(); assert.equal(session.snapshot().acceptedCalls, 1); session.close();
    const next = store.open({ ...identity, resume: true }); await next.perform(request('trace-final-review'), () => { throw Error('good prefix was lost'); }); next.close();
  }
});

test('complete invalid draft replies can replay through the same repair sequence without being declared valid reports', async () => {
  const store = createModelReviewRecovery(); let calls = 0;
  const stages = ['understand', 'understand-repair', 'trace', 'trace-repair'];
  const first = store.open(identity);
  for (const stage of stages) { await first.perform(request(stage), async () => { calls++; return response(stage, { schemaUnconfirmed: true }); }); first.acceptCurrent(); }
  first.nativeDraftIdentity({ record: draft(), kind: 'batch', index: 0 }); first.close();
  const second = store.open({ ...identity, resume: true });
  for (const stage of stages) await second.perform(request(stage), () => { throw Error('repair path must replay exactly'); });
  second.nativeDraftIdentity({ record: draft('MODEL-new'), kind: 'batch', index: 0 }); second.close(); assert.equal(calls, 4);
});

test('same ID rejects input/config changes; message/profile/order/model mismatch fails before new work; draft content cannot be disguised as a new identity', async () => {
  const store = createModelReviewRecovery(), first = store.open(identity);
  await first.perform(request('trace'), async () => response('trace')); first.acceptCurrent(); first.nativeDraftIdentity({ record: draft(), kind: 'batch', index: 0 }); first.close();
  for (const changed of [{ ...identity, input: { ...identity.input, purpose: 'review' } }, { ...identity, config: { ...config, apiKey: 'different-key' } }]) assert.throws(() => store.open(changed), { code: 'model_recovery_binding_mismatch' });
  for (const changed of [request('different-stage'), request('trace', { profile: { maxTokens: 12000 } }), request('trace', { model: 'different-model' }), request('trace', { messages: [{ role: 'user', content: 'changed' }] })]) {
    const session = store.open({ ...identity, resume: true }); await assert.rejects(session.perform(changed, () => { throw Error('must not dispatch'); }), { code: 'model_recovery_message_mismatch' }); session.close();
  }
  const session = store.open({ ...identity, resume: true });
  assert.throws(() => session.nativeDraftIdentity({ record: { ...draft('MODEL-new'), findings: [{ title: 'changed' }] }, kind: 'batch', index: 0 }), { code: 'model_recovery_draft_mismatch' }); session.close();
});

test('TTL, byte/count limits and busy admission are deterministic; restart or expiration never silently resends a requested resume', async () => {
  let time = 0; const store = createModelReviewRecovery({ ttlMs: 30, maxEntries: 1, maxBytes: 500, now: () => time });
  const first = store.open(identity); assert.throws(() => store.open(identity), { code: 'model_recovery_busy' });
  assert.throws(() => store.open({ ...identity, requestId: 'other-request-0002' }), { code: 'model_recovery_capacity' });
  await first.perform(request('trace'), async () => response('trace', { large: 'x'.repeat(1000) })); assert.equal(first.acceptCurrent(), false);
  first.close(); assert.ok(store.snapshot().bytes <= 500); time = 31;
  assert.throws(() => store.open({ ...identity, resume: true }), { code: 'model_recovery_unavailable' }); assert.equal(store.snapshot().entries, 0);
  assert.throws(() => createModelReviewRecovery().open({ ...identity, resume: true }), { code: 'model_recovery_unavailable' });
});

test('secret-bearing responses are not cached and diagnostics expose fingerprints only', async () => {
  const store = createModelReviewRecovery(), session = store.open(identity);
  await session.perform(request('trace'), async () => response('trace', { echoed: `prefix ${config.apiKey} suffix` }));
  assert.equal(session.acceptCurrent(), false); assert.equal(session.complete({ id: 'MODEL-result' }), false);
  assert.ok(!JSON.stringify(session.snapshot()).includes(config.apiKey)); assert.ok(!JSON.stringify(store.snapshot()).includes(config.apiKey)); session.close();
});

test('an uncacheable earlier response is never skipped by caching later successful stages or the final report', async () => {
  const store = createModelReviewRecovery(), session = store.open(identity);
  await session.perform(request('understand'), async () => ({ ...response('understand'), usage: { stage: 'understand', promptTokens: null, completionTokens: null } }));
  assert.equal(session.acceptCurrent(), false);
  await session.perform(request('trace'), async () => response('trace')); assert.equal(session.acceptCurrent(), false);
  assert.equal(session.complete({ id: 'MODEL-result' }), false); session.close();
  const retry = store.open({ ...identity, resume: true }); let called = 0;
  await retry.perform(request('understand'), async () => { called++; return response('understand'); });
  assert.equal(called, 1); retry.acceptCurrent(); retry.close();
});

test('unaccepted success is discarded on close and cancellation rejection cannot poison an accepted earlier receipt', async () => {
  const store = createModelReviewRecovery(), session = store.open(identity); let calls = 0;
  await session.perform(request('trace'), async () => { calls++; return response('trace'); }); session.close();
  const next = store.open({ ...identity, resume: true }); await next.perform(request('trace'), async () => { calls++; return response('trace'); }); next.acceptCurrent();
  await assert.rejects(next.perform(request('trace-semantic-review'), async () => { throw new DOMException('cancelled', 'AbortError'); }), { name: 'AbortError' });
  next.rejectCurrent(); assert.equal(next.snapshot().acceptedCalls, 1); next.close(); assert.equal(calls, 2);
});

test('run checkpoint invalidates accepted suffix and derived identities, while preserving exact prefix and byte accounting', async () => {
  const store = createModelReviewRecovery(), first = store.open(identity), received = []; let calls = 0;
  for (const stage of ['facts-1', 'check-1']) {
    const result = await first.perform(request(stage), async () => { calls++; return response(stage); });
    first.acceptCurrent(); received.push(structuredClone(result));
  }
  const prefixDraft = first.nativeDraftIdentity({ record: draft('MODEL-prefix'), kind: 'batch', index: 0 });
  const prefixBytes = first.snapshot().bytes, mark = first.checkpoint();
  for (const stage of ['facts-2', 'check-2']) {
    const result = await first.perform(request(stage), async () => { calls++; return response(stage, { needsFactRecheck: true }); });
    first.acceptCurrent(); received.push(structuredClone(result));
  }
  first.nativeDraftIdentity({ record: draft('MODEL-rejected'), kind: 'batch', index: 1 });
  assert.equal(first.complete({ id: 'MODEL-old-result', usage: received.map(r => r.usage) }), true);
  assert.deepEqual(first.invalidateFrom(mark), { invalidatedCalls: 2, retainedCalls: 2 });
  assert.equal(first.snapshot().bytes, prefixBytes); assert.equal(store.snapshot().bytes, prefixBytes);
  assert.equal(first.snapshot().draftIdentities, 1); assert.equal(first.result(), null);
  assert.throws(() => first.invalidateFrom(mark), { code: 'model_recovery_checkpoint_invalid' });
  first.rejectCurrent(); first.close(); assert.equal(calls, 4, 'invalidation never calls a model');
  const next = store.open({ ...identity, resume: true });
  assert.throws(() => next.invalidateFrom(mark), { code: 'model_recovery_checkpoint_invalid' });
  assert.throws(() => next.invalidateFrom({ callIndex: 0 }), { code: 'model_recovery_checkpoint_invalid' });
  for (const [index, stage] of ['facts-1', 'check-1'].entries()) {
    assert.deepEqual(await next.perform(request(stage), () => assert.fail('prefix must replay')), received[index]);
  }
  assert.deepEqual(next.nativeDraftIdentity({ record: draft('MODEL-new-prefix'), kind: 'batch', index: 0 }), prefixDraft);
  for (const stage of ['facts-2', 'check-2']) { await next.perform(request(stage), async () => { calls++; return response(stage, { corrected: true }); }); next.acceptCurrent(); }
  const changed = { ...draft('MODEL-replacement'), findings: [{ title: 'Replacement after explicit fact rejection' }] };
  assert.equal(next.nativeDraftIdentity({ record: changed, kind: 'batch', index: 1 }).id, 'MODEL-replacement');
  next.close(); assert.equal(calls, 6);
  assert.equal(received[2].value.needsFactRecheck, true, 'previously delivered raw response and usage are not mutated');
  assert.deepEqual(received[2].usage, response('facts-2').usage);
});

test('checkpoint does not turn unknown usage into a cache hit or block later uncached runs', async () => {
  const store = createModelReviewRecovery(), session = store.open(identity); let calls = 0;
  await session.perform(request('facts-1'), async () => { calls++; return { ...response('facts-1'), usage: { stage: 'facts-1', promptTokens: null, completionTokens: null } }; });
  assert.equal(session.acceptCurrent(), false);
  const mark = session.checkpoint();
  await session.perform(request('check-1'), async () => { calls++; return response('check-1'); });
  session.invalidateFrom(mark); assert.equal(session.snapshot().acceptedCalls, 0); session.close();
  assert.equal(calls, 2);
});
