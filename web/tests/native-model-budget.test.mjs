import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, readFile, rm, stat, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import test from 'node:test';
import { nativeModelIds, nativeModelBudgetStatus, nativeModelConfiguration, estimateNativeModelReservation, openNativeModelBudget } from '../scripts/native-model-budget.mjs';

const moduleUrl = new URL('../scripts/native-model-budget.mjs', import.meta.url).href;
const key = 'budget-fixture-key-not-a-real-credential';
const env = { SHIJINSHI_ARENA_API_KEY: key };
const messages = [{ role: 'system', content: '输出 JSON。' }, { role: 'user', content: '请核对账户查询边界 😀' }];
const call = (overrides = {}) => ({ callId: 'call_01', modelId: nativeModelIds[0], stage: 'generate', round: 1, messages, maxOutputTokens: 3000, ...overrides });
const rejectsCode = (promise, code) => assert.rejects(promise, error => error.code === code);
async function fixture(t, options = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'shijinshi-native-budget-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const config = { folder, batchId: 'batch-01', budgetCny: 5, ...options };
  const budget = await openNativeModelBudget(config);
  const path = join(folder, config.batchId, 'model-budget.json');
  return { folder, path, config, budget };
}

test('status exposes exact ABC, dated primary sources and no credential; it never calls a network', () => {
  assert.deepEqual(nativeModelIds, ['deepseek-v4-pro-0813', 'qwen3.8-max-2026-09-02', 'glm-5.3']);
  const output = nativeModelBudgetStatus(env);
  assert.equal(output.configured, true);
  assert.equal(JSON.stringify(output).includes(key), false);
  assert.equal(output.httpRetries, 0);
  assert.equal(output.pricing.checkedAt, '2026-09-14');
  assert.equal(output.pricing.live, false);
  assert.equal(output.pricing.reservationInputUsdPerMillion, 3);
  assert.equal(output.pricing.reservationOutputUsdPerMillion, 8);
  assert.equal(output.maxCalls, 6);
  assert.equal(output.maxCampaignCalls, 12);
  assert.deepEqual(output.customerApiCost.estimatedCny, null);
  assert.equal(output.customerApiCost.included, false);
  for (const model of output.models) {
    assert.equal(model.source, `https://aihubmix.com/model/${model.id}`);
    assert.ok(model.inputUsdPerMillion < 3 && model.outputUsdPerMillion < 8);
  }
  output.models[0].inputUsdPerMillion = 0;
  assert.notEqual(nativeModelBudgetStatus(env).models[0].inputUsdPerMillion, 0);
  assert.throws(() => nativeModelIds.push('other'), TypeError);
});

test('model config follows the configured route and never changes selected exact model', () => {
  for (const model of nativeModelIds) {
    const config = nativeModelConfiguration(model, { ...env, SHIJINSHI_REVIEW_MODEL: 'another-model' }, { maxOutputTokens: 4000 });
    assert.equal(config.model, model); assert.equal(config.maxTokens, 4000);
    assert.equal(config.base, 'https://aihubmix.com/v1'); assert.equal(config.apiKey, key);
    assert.equal(config.thinking, 'disabled'); assert.equal(config.maxRetries, 0); assert.equal(config.retries, 0);
  }
  const fallback = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1/', SHIJINSHI_REVIEW_API_KEY: key };
  assert.equal(nativeModelConfiguration(nativeModelIds[0], fallback).configured, true);
  for (const badEnv of [{}, { ...fallback, SHIJINSHI_REVIEW_BASE_URL: 'http://router.example.com/v1' }, { ...fallback, SHIJINSHI_REVIEW_BASE_URL: 'https://user:pass@router.example.com/v1' }, { ...fallback, SHIJINSHI_REVIEW_BASE_URL: 'not a url' }, { ...fallback, SHIJINSHI_REVIEW_API_KEY: '' }, { ...env, SHIJINSHI_ARENA_API_KEY: `${key}\n` }]) {
    assert.equal(nativeModelBudgetStatus(badEnv).configured, false);
    assert.equal(/AiHubMix|aihubmix/.test(nativeModelBudgetStatus(badEnv).message), false);
  }
  assert.throws(() => nativeModelConfiguration('deepseek-v4-pro', env), { code: 'unpriced_model' });
  assert.throws(() => nativeModelConfiguration(nativeModelIds[0], env, { retries: 1 }), { code: 'configuration_override' });
});

test('any configured OpenAI-compatible service is accepted; unknown prices are never invented', async t => {
  const router = { SHIJINSHI_REVIEW_BASE_URL: 'https://router.example.com/v1/', SHIJINSHI_REVIEW_API_KEY: key };
  const status = nativeModelBudgetStatus(router);
  assert.equal(status.configured, true);
  assert.equal(status.base, 'https://router.example.com/v1');
  assert.equal(status.pricing.known, false);
  assert.equal(status.pricing.maxTotalInputTokens, 64000 * 6); assert.equal(status.pricing.maxTotalOutputTokens, 6000 * 6);
  assert.equal(JSON.stringify(status).includes(key), false);
  for (const model of status.models) assert.deepEqual(Object.keys(model).sort(), ['id', 'label'], 'legacy list prices must not be shown for another route');
  const config = nativeModelConfiguration(nativeModelIds[0], router, { maxOutputTokens: 3000 });
  assert.equal(config.base, 'https://router.example.com/v1'); assert.equal(config.provider, 'router.example.com'); assert.equal(config.model, nativeModelIds[0]);
  assert.equal(nativeModelBudgetStatus({ ...router, SHIJINSHI_REVIEW_BASE_URL: 'http://127.0.0.1:8080/v1' }).configured, true);
  const arena = nativeModelConfiguration(nativeModelIds[1], { SHIJINSHI_ARENA_API_KEY: key, SHIJINSHI_ARENA_BASE_URL: 'https://router.example.com/v1' });
  assert.equal(arena.base, 'https://router.example.com/v1');

  // Unknown price: user-confirmed cap, enforced only by call count and token bounds.
  const folder = await mkdtemp(join(tmpdir(), 'shijinshi-native-budget-unpriced-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const unpriced = await openNativeModelBudget({ folder, batchId: 'unpriced', budgetCny: 1, env: router });
  for (const stage of ['generate', 'review']) for (const modelId of nativeModelIds) {
    const record = await unpriced.reserveCall(call({ callId: `${stage}_${modelId}`, stage, modelId, messages: [{ role: 'user', content: 'x'.repeat(18000) }] }));
    assert.equal(record.reservedMicros, 0); assert.equal(record.pricingVersion, 'unpriced-user-confirmed-cap');
  }
  await rejectsCode(unpriced.reserveCall(call({ callId: 'seventh', round: 1 })), 'duplicate_model_stage');
  let snapshot = await unpriced.recordOutcome({ callId: `generate_${nativeModelIds[0]}`, status: 'completed', usage: { promptTokens: 10, completionTokens: 5 } });
  assert.equal(snapshot.priced, false); assert.equal(snapshot.requests, 6); assert.equal(snapshot.calls[0].usage.estimatedCny, null);
  // A price configured later cannot silently re-price an existing unpriced batch.
  await rejectsCode(openNativeModelBudget({ folder, batchId: 'unpriced', budgetCny: 1, env: { ...router, SHIJINSHI_ARENA_INPUT_CNY_PER_MILLION: '2', SHIJINSHI_ARENA_OUTPUT_CNY_PER_MILLION: '8' } }), 'budget_configuration_changed');

  // Configured price (CNY per million tokens) is reserved conservatively and enforces the cap.
  const priced = { ...router, SHIJINSHI_ARENA_INPUT_CNY_PER_MILLION: '2.5', SHIJINSHI_ARENA_OUTPUT_CNY_PER_MILLION: '8' };
  assert.equal(nativeModelBudgetStatus(priced).pricing.known, true);
  assert.equal(nativeModelBudgetStatus(priced).pricing.reservationInputCnyPerMillion, 2.5);
  for (const bad of ['0', '-1', 'abc', '1e3', '1001']) assert.equal(nativeModelBudgetStatus({ ...router, SHIJINSHI_ARENA_INPUT_CNY_PER_MILLION: bad, SHIJINSHI_ARENA_OUTPUT_CNY_PER_MILLION: '8' }).pricing.known, false);
  const budget = await openNativeModelBudget({ folder, batchId: 'priced', budgetCny: 1, env: priced });
  const record = await budget.reserveCall(call({ maxOutputTokens: 3000 }));
  assert.equal(record.reservedMicros, Math.ceil(record.inputTokenBound * 2.5 + 3000 * 8));
  snapshot = await budget.snapshot(); assert.equal(snapshot.priced, true);
  await rejectsCode(openNativeModelBudget({ folder, batchId: 'priced', budgetCny: 1, env: router }), 'budget_configuration_changed');
  const capped = await openNativeModelBudget({ folder, batchId: 'priced-cap', budgetCny: 1, env: { ...router, SHIJINSHI_ARENA_INPUT_CNY_PER_MILLION: '20', SHIJINSHI_ARENA_OUTPUT_CNY_PER_MILLION: '80' } });
  await capped.reserveCall(call());
  await rejectsCode(capped.reserveCall(call({ callId: 'b', modelId: nativeModelIds[1], messages: [{ role: 'user', content: 'x'.repeat(55000) }], maxOutputTokens: 6000 })), 'request_budget_exhausted');
  assert.equal((await capped.snapshot()).requests, 1);
  await rejectsCode(openNativeModelBudget({ folder, batchId: 'other', budgetCny: 1, env: 'x' }), 'configuration_override');
});

test('reservation counts exact UTF-8 JSON bytes plus framing, never character count or caller prices', () => {
  const estimate = estimateNativeModelReservation({ modelId: nativeModelIds[0], messages, maxOutputTokens: 3000 });
  assert.equal(estimate.inputBytes, Buffer.byteLength(JSON.stringify(messages), 'utf8'));
  assert.ok(estimate.inputBytes > JSON.stringify(messages).length);
  assert.equal(estimate.inputTokenBound, estimate.inputBytes + 4096);
  assert.equal(estimate.reservedMicros, (estimate.inputTokenBound * 3 + 3000 * 8) * 10);
  assert.equal(estimate.reservedCny, estimate.reservedMicros / 1000000);
  assert.match(estimate.messagesSha256, /^[a-f0-9]{64}$/);
  assert.throws(() => estimateNativeModelReservation({ modelId: nativeModelIds[0], messages, maxOutputTokens: 1, inputRate: 0 }), { code: 'configuration_override' });
  for (const invalid of [0, -1, 6001, Infinity, '1000']) assert.throws(() => estimateNativeModelReservation({ modelId: nativeModelIds[0], messages, maxOutputTokens: invalid }), { code: 'unbounded_request' });
  for (const invalid of [[], [{ role: 'tool', content: 'x' }], [{ role: 'user', content: [{ type: 'image_url', image_url: 'x' }] }], [{ role: 'user', content: 'x'.repeat(64000) }]]) {
    assert.throws(() => estimateNativeModelReservation({ modelId: nativeModelIds[0], messages: invalid, maxOutputTokens: 1 }), { code: 'unbounded_request' });
  }
});

test('reserve is durable before permission returns, and terminal token receipt never returns money', async t => {
  const { path, config, budget } = await fixture(t);
  const reservation = await budget.reserveCall(call());
  assert.equal(JSON.parse(await readFile(path, 'utf8')).calls[0].status, 'reserved');
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(join(config.folder, config.batchId))).mode & 0o777, 0o700);
  await budget.recordOutcome({ callId: 'call_01', status: 'completed', usage: { stage: 'generation', promptTokens: 10, completionTokens: 5 } });
  const resumed = await openNativeModelBudget(config), snapshot = await resumed.snapshot();
  assert.equal(snapshot.requests, 1); assert.equal(snapshot.reservedCny, reservation.reservedCny);
  assert.ok(snapshot.calls[0].usage.estimatedCny < snapshot.reservedCny);
  assert.equal(snapshot.billedCny, null);
  assert.equal((await readFile(path, 'utf8')).includes('账户查询'), false);
  snapshot.calls.length = 0;
  assert.equal((await resumed.snapshot()).requests, 1);
  await rejectsCode(resumed.reserveCall(call()), 'duplicate_call');
  await rejectsCode(resumed.reserveCall(call({ callId: 'another-id' })), 'duplicate_model_stage');
  await rejectsCode(resumed.recordOutcome({ callId: 'call_01', status: 'completed' }), 'outcome_already_recorded');
});

test('failed, cancelled, timeout and interrupted reservations remain charged after restart', async t => {
  const { config, budget } = await fixture(t);
  let expected = 0;
  const slots = [
    { modelId: nativeModelIds[0], stage: 'generate' }, { modelId: nativeModelIds[1], stage: 'generate' },
    { modelId: nativeModelIds[2], stage: 'generate' }, { modelId: nativeModelIds[0], stage: 'review' },
  ];
  for (let index = 0; index < slots.length; index++) {
    const callId = `call_${index}`, record = await budget.reserveCall(call({ ...slots[index], callId }));
    expected += record.reservedMicros;
    if (index < 3) await budget.recordOutcome({ callId, status: ['failed', 'cancelled', 'timeout'][index] });
  }
  const snapshot = await (await openNativeModelBudget(config)).snapshot();
  assert.equal(snapshot.reservedCny, expected / 1000000);
  assert.deepEqual(snapshot.calls.map(record => record.status), ['failed', 'cancelled', 'timeout', 'reserved']);
});

test('fixed cap rejects admission before a model callback can run; caller cannot enlarge or reset it', async t => {
  const { config, budget } = await fixture(t, { budgetCny: 1 });
  const input = call({ messages: [{ role: 'user', content: 'x'.repeat(18000) }], maxOutputTokens: 1 });
  await budget.reserveCall(input);
  let modelCalls = 0;
  await rejectsCode((async () => { await budget.reserveCall({ ...input, callId: 'second', modelId: nativeModelIds[1] }); modelCalls++; })(), 'request_budget_exhausted');
  assert.equal(modelCalls, 0); assert.equal((await budget.snapshot()).requests, 1);
  await rejectsCode(openNativeModelBudget({ ...config, budgetCny: 50 }), 'budget_configuration_changed');
  await rejectsCode(openNativeModelBudget({ ...config, rounds: 2 }), 'budget_configuration_changed');
  await rejectsCode(openNativeModelBudget({ ...config, prices: [0, 0] }), 'configuration_override');
  await rejectsCode(openNativeModelBudget({ ...config, maxCalls: 100 }), 'configuration_override');
});

test('batch has six unique calls only; second round is separately authorized and cannot run first-round slots', async t => {
  const { budget, folder } = await fixture(t, { budgetCny: 50 });
  for (const stage of ['generate', 'review']) for (const modelId of nativeModelIds) await budget.reserveCall(call({ callId: `${stage}_${modelId}`, stage, modelId, maxOutputTokens: 1 }));
  assert.equal((await budget.snapshot()).requests, 6);
  await rejectsCode(budget.reserveCall(call({ round: 2, callId: 'round2' })), 'invalid_call');
  const second = await openNativeModelBudget({ folder, batchId: 'batch-second-round', budgetCny: 1, rounds: 2, activeRound: 2 });
  assert.equal((await second.snapshot()).maxCalls, 6);
  await rejectsCode(second.reserveCall(call()), 'invalid_call');
  await second.reserveCall(call({ round: 2 }));
  assert.equal((await second.snapshot()).activeRound, 2);
  assert.equal((await budget.snapshot()).requests, 6);
});

test('invalid cap, stage, round and missing reservation never authorize a call', async t => {
  const { config, budget } = await fixture(t);
  for (const budgetCny of [0, 0.99, 50.1, NaN, Infinity, '1']) await rejectsCode(openNativeModelBudget({ ...config, budgetCny }), 'invalid_budget');
  for (const overrides of [{ stage: 'target' }, { round: 0 }, { callId: '../escape' }, { round: 3 }, { retries: 1 }]) await rejectsCode(budget.reserveCall(call(overrides)), 'invalid_call');
  await rejectsCode(budget.recordOutcome({ callId: 'not-reserved', status: 'completed' }), 'reservation_missing');
  assert.equal((await budget.snapshot()).requests, 0);
});

test('two handles cannot overbook a batch when admission races', async t => {
  const { config, budget } = await fixture(t, { budgetCny: 1 });
  const other = await openNativeModelBudget(config);
  const messages = [{ role: 'user', content: 'x'.repeat(18000) }];
  const results = await Promise.allSettled([budget.reserveCall(call({ messages, maxOutputTokens: 1 })), other.reserveCall(call({ messages, maxOutputTokens: 1, modelId: nativeModelIds[1], callId: 'racer' }))]);
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal(results.find(result => result.status === 'rejected').reason.code, 'request_budget_exhausted');
  assert.equal((await budget.snapshot()).requests, 1);
});

test('separate processes cannot double-admit the same model stage or lose reservations', async t => {
  const { config, budget } = await fixture(t);
  const source = `import {openNativeModelBudget} from ${JSON.stringify(moduleUrl)};\nconst config=JSON.parse(process.argv[1]);const input=JSON.parse(process.argv[2]);\ntry {const budget=await openNativeModelBudget(config);await budget.reserveCall(input);process.stdout.write('reserved');} catch(error){process.stdout.write(error.code||'unknown');}`;
  const execute = promisify(execFile);
  const results = await Promise.all([0, 1].map(index => execute(process.execPath, ['--input-type=module', '-e', source, JSON.stringify(config), JSON.stringify(call({ callId: `process_${index}` }))])));
  const values = results.map(result => result.stdout);
  assert.equal(values.filter(value => value === 'reserved').length, 1);
  assert.ok(values.some(value => ['budget_locked', 'duplicate_model_stage'].includes(value)));
  assert.equal((await budget.snapshot()).requests, 1);
});

test('corrupt, deleted, symlinked or ambiguously locked ledgers fail closed', async t => {
  const cases = ['corrupt', 'deleted', 'lock', 'symlink'];
  for (const kind of cases) {
    const { config, path, budget } = await fixture(t, { batchId: kind });
    await budget.reserveCall(call());
    if (kind === 'corrupt') {
      const ledger = JSON.parse(await readFile(path, 'utf8')); ledger.calls[0].reservedMicros = 0;
      await writeFile(path, JSON.stringify(ledger));
      await rejectsCode(openNativeModelBudget(config), 'budget_corrupt');
    } else if (kind === 'deleted') {
      await unlink(path);
      await rejectsCode(openNativeModelBudget(config), 'budget_missing');
    } else if (kind === 'lock') {
      await writeFile(`${path}.lock`, 'ambiguous previous write');
      await rejectsCode(openNativeModelBudget(config), 'budget_locked');
    } else {
      const saved = await readFile(path, 'utf8'), otherPath = `${path}.other`;
      await writeFile(otherPath, saved); await unlink(path); await symlink(otherPath, path);
      await assert.rejects(openNativeModelBudget(config));
    }
  }
  const { folder } = await fixture(t, { batchId: 'legitimate' });
  await mkdir(join(folder, 'unrelated')); await symlink(join(folder, 'unrelated'), join(folder, 'linked'));
  await rejectsCode(openNativeModelBudget({ folder, batchId: 'linked', budgetCny: 1 }), 'invalid_budget_path');
});

test('receipts exceeding the reserved token bounds stop later spending; malformed receipts cannot replace reservations', async t => {
  const { budget } = await fixture(t);
  const reservation = await budget.reserveCall(call());
  await rejectsCode(budget.recordOutcome({ callId: 'call_01', status: 'completed', usage: { promptTokens: -1, completionTokens: 1 } }), 'invalid_usage');
  assert.equal((await budget.snapshot()).calls[0].status, 'reserved');
  await budget.recordOutcome({ callId: 'call_01', status: 'completed', usage: { promptTokens: reservation.inputTokenBound + 1, completionTokens: 1 } });
  await rejectsCode(budget.reserveCall(call({ callId: 'second', modelId: nativeModelIds[1] })), 'usage_bound_exceeded');
  assert.equal((await budget.snapshot()).requests, 1);
});
