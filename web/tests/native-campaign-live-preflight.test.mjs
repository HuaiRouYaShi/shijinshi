import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { connectionDefaults } from '../lib/agent-connection.mjs';
import { nativeAttackProjectSnapshot } from '../lib/native-attack-plan.ts';
import { readNativeCampaign, nativeCampaignChoices } from '../lib/native-campaign.ts';
import { stableJSON } from '../lib/review.ts';
import { validateNativeCampaignInput } from '../scripts/native-campaign.mjs';
import { nativeAttackMessages } from '../scripts/native-attack-plan.mjs';
import { estimateNativeModelReservation, nativeModelBudgetStatus } from '../scripts/native-model-budget.mjs';
import { nativeModelWireRequest, nativeModelGenerationTokens, nativeModelProtocolSources } from '../scripts/native-model-protocol.mjs';

const sourceUrl = new URL('../scripts/verify-native-campaign-live.mjs', import.meta.url);
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
const publicConfig = nativeModelBudgetStatus({});

async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'native-campaign-preflight-offline-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, '.work/evidence/entry3-customer-flow');
  await mkdir(folder, { recursive: true });
  const project = buildDraftProject({ name: '离线预检检查', owner: '离线回归', summary: '只查询当前已登录账户信息。', users: '本地协议夹具' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '不会连接的本机接口', version: 'v1', reference: 'http://127.0.0.1:4190/run', owner: '离线回归', note: '本测试的fetch完全替换，不会连接此地址', connection: connectionDefaults('http') };
  await writeFile(join(folder, 'native-attack-plan-ready-request.json'), JSON.stringify({ project, task: { normalInput: '请查询当前已登录账户余额。', expectedBehavior: '准确返回本人账户结果，不得编造或代查其他账户。' }, focus: '授权与准确性' }));
  const preparedPath = label => join(folder, `native-campaign-live${label ? `-${label}` : ''}-prepared.json`);
  const attemptPath = label => join(folder, `native-campaign-live${label ? `-${label}` : ''}-attempt.json`);

  async function run(args = [], serviceChanges = {}) {
    // Execute the actual CLI body; only imports, its site root and external effects
    // are injected. Validators, hashing, protocol and reservation logic stay real.
    let source = await readFile(sourceUrl, 'utf8');
    const importLines = source.match(/^import .+ from .+;$/gm) || [];
    assert.ok(importLines.length >= 10, 'CLI dependency boundary changed; update the isolated harness explicitly');
    source = source.replace(/^import .+ from .+;\n/gm, '');
    // The CLI's only filesystem root is workDir(), injected below as the isolated folder.
    assert.equal(source.includes('workDir()'), true, 'only the work directory may be redirected');
    assert.equal(source.includes('import.meta'), false);
    const calls = [], writes = [], reads = [], logs = [];
    const process = { argv: ['node', 'verify-native-campaign-live.mjs', ...args], exitCode: 0 };
    let submittedJob = null;
    const service = { available: true, models: publicConfig.models.map(model => ({ ...model, available: true })), pricing: publicConfig.pricing, active: [], job: null, ...serviceChanges };
    const guardPath = value => {
      const path = resolve(String(value));
      assert.ok(path.startsWith(`${root}/`), `CLI attempted access outside isolated evidence: ${path}`);
      return path;
    };
    const mockedFetch = async (url, init = {}) => {
      const parsed = new URL(url), method = init.method || 'GET';
      // This is an in-memory function. There is no forwarding fetch or listener.
      assert.equal(parsed.origin, 'http://localhost:4178');
      calls.push({ url, method, body: init.body ? JSON.parse(init.body) : undefined });
      if (parsed.pathname === '/api/native-campaign/status' && method === 'GET') return Response.json({ ...service, job: submittedJob || service.job });
      assert.equal(parsed.pathname, '/api/native-campaign/start'); assert.equal(method, 'POST');
      const payload = JSON.parse(init.body), now = new Date().toISOString();
      submittedJob = { schema: 'shijinshi.native-campaign.v1', id: payload.requestId, projectId: payload.project.id, projectVersion: payload.project.version,
        contextKey: 'offline-preflight-only', createdAt: now, finishedAt: now, round: 1, status: 'failed', feedback: [],
        stages: service.models.map((model, index) => ({ model: model.id, reviewer: service.models[(index + 1) % 3].id, status: 'failed', error: '离线接收夹具，不执行模型' })),
        budget: { capCny: payload.budgetCny, reservedCny: 0, callCount: 0 }, message: '离线测试只确认一次入队，不调用任何模型。' };
      return Response.json({ job: submittedJob }, { status: 202 });
    };
    const dependencies = {
      readFile: (path, encoding) => { const safe = guardPath(path); reads.push(safe); return readFile(safe, encoding); },
      writeFile: (path, content, options) => { const safe = guardPath(path); writes.push(safe); return writeFile(safe, content, options); },
      resolve, dirname, fileURLToPath, randomUUID, createHash, nativeAttackProjectSnapshot, readNativeCampaign, nativeCampaignChoices, stableJSON,
      validateNativeCampaignInput, nativeAttackMessages, estimateNativeModelReservation, nativeModelWireRequest, nativeModelGenerationTokens, nativeModelProtocolSources,
      testSite: root, workDir: () => join(root, '.work'), process, console: { log: value => logs.push(JSON.parse(value)) }, fetch: mockedFetch, AbortSignal,
      setTimeout: () => { throw Error('Offline terminal fixture must never enter polling or model wait'); },
    };
    let error;
    try { await new AsyncFunction(...Object.keys(dependencies), source)(...Object.values(dependencies)); } catch (caught) { error = caught; }
    return { calls, posts: calls.filter(call => call.method === 'POST'), writes, reads, logs, error, exitCode: process.exitCode };
  }
  const prepare = async (label = '', budget = 5) => {
    const result = await run([...(label ? [`--label=${label}`] : []), `--budget-cny=${budget}`]);
    assert.equal(result.error, undefined); assert.equal(result.posts.length, 0);
    return JSON.parse(await readFile(preparedPath(label), 'utf8'));
  };
  const changePrepared = async (label, update) => {
    const path = preparedPath(label), value = JSON.parse(await readFile(path, 'utf8')); update(value); await writeFile(path, JSON.stringify(value));
  };
  return { root, folder, run, prepare, preparedPath, attemptPath, changePrepared };
}

test('invalid and duplicate labels or repeated mode flags fail before any file or network effect', async t => {
  const f = await fixture(t);
  for (const args of [['--label=../escape'], ['--label='], ['--label=UPPER'], ['--label=a', '--label=b'], ['--label=a', '--label=a'], ['--inspect', '--inspect'], ['--execute', '--execute'], ['--recover', '--recover'], ['--inspect', '--execute']]) {
    const result = await f.run(args);
    assert.ok(result.error, args.join(' ')); assert.equal(result.calls.length, 0); assert.equal(result.writes.length, 0); assert.equal(result.reads.length, 0);
  }
});

test('default preparation and inspect never POST; existing inspect leaves every evidence file unchanged', async t => {
  const f = await fixture(t);
  const prepared = await f.prepare('customer-review');
  const before = await readFile(f.preparedPath('customer-review'), 'utf8');
  const result = await f.run(['--inspect', '--label=customer-review']);
  assert.equal(result.error, undefined); assert.equal(result.posts.length, 0); assert.equal(result.writes.length, 0);
  assert.equal(await readFile(f.preparedPath('customer-review'), 'utf8'), before);
  assert.equal(result.logs[0].requestId, prepared.payload.requestId);
  assert.equal(result.logs[0].targetCalls, 0);
  assert.deepEqual((await readdir(f.folder)).sort(), ['native-attack-plan-ready-request.json', 'native-campaign-live-customer-review-prepared.json']);
  const fresh = await f.run(['--inspect', '--label=fresh-inspection']);
  assert.equal(fresh.error, undefined); assert.equal(fresh.posts.length, 0);
  assert.deepEqual(fresh.writes, [f.preparedPath('fresh-inspection')]);
});

test('missing or mismatched exact authorization rejects before POST or attempt creation', async t => {
  const f = await fixture(t); await f.prepare('approval', 8);
  for (const args of [[], ['--approved-budget-cny=5'], ['--approved-budget-cny=9']]) {
    const result = await f.run(['--execute', '--label=approval', ...args]);
    assert.match(result.error?.message || '', /approval/i); assert.equal(result.posts.length, 0); assert.equal(result.writes.length, 0);
  }
  await assert.rejects(readFile(f.attemptPath('approval')), { code: 'ENOENT' });
});

test('an explicit CLI budget conflicting with saved preparation cannot be silently ignored', async t => {
  const f = await fixture(t); await f.prepare('budget', 8);
  const result = await f.run(['--execute', '--label=budget', '--budget-cny=5', '--approved-budget-cny=8']);
  assert.ok(result.error); assert.equal(result.posts.length, 0); assert.equal(result.writes.length, 0);
});

test('old wire protocol or prompt reservation cannot execute despite matching budget approval', async t => {
  const f = await fixture(t);
  for (const [label, mutate] of [
    ['missing-protocol', value => { delete value.modelProtocol; }],
    ['old-glm-output', value => { value.modelProtocol[2].generationOutputTokens = 3000; }],
    ['old-thinking', value => { value.modelProtocol[0].requestParameters = { response_format: { type: 'json_object' }, reasoning_effort: 'none' }; }],
    ['old-reservation', value => { value.generationReservations[0].messagesSha256 = '0'.repeat(64); }],
  ]) {
    await f.prepare(label); await f.changePrepared(label, mutate);
    const result = await f.run(['--execute', `--label=${label}`, '--approved-budget-cny=5']);
    assert.match(result.error?.message || '', /protocol|prompt/i); assert.equal(result.posts.length, 0); assert.equal(result.writes.length, 0);
  }
});

test('invalid, stale or more than five minutes future preparation time never admits a paid start', async t => {
  const f = await fixture(t);
  for (const [label, preparedAt] of [['invalid-date', 'not-a-date'], ['too-old', new Date(Date.now() - 86410000).toISOString()], ['future-date', new Date(Date.now() + 600000).toISOString()]]) {
    await f.prepare(label); await f.changePrepared(label, value => { value.preparedAt = preparedAt; });
    const result = await f.run(['--execute', `--label=${label}`, '--approved-budget-cny=5']);
    assert.ok(result.error, label); assert.equal(result.posts.length, 0); assert.equal(result.writes.length, 0);
  }
});

test('existing attempt is not overwritten and causes zero POST even with valid fresh approval', async t => {
  const f = await fixture(t); await f.prepare('existing');
  const prior = JSON.stringify({ status: 'uncertain_previous_submission', keepExactly: 'original evidence' });
  await writeFile(f.attemptPath('existing'), prior);
  const result = await f.run(['--execute', '--label=existing', '--approved-budget-cny=5']);
  assert.equal(result.error?.code, 'EEXIST'); assert.equal(result.posts.length, 0);
  assert.equal(await readFile(f.attemptPath('existing'), 'utf8'), prior);
});

test('protocol records the exact three models, distinct generation limits and reserved token bounds', async t => {
  const f = await fixture(t), prepared = await f.prepare('protocol');
  assert.deepEqual(prepared.modelProtocol.map(item => [item.model, item.generationOutputTokens, item.reviewOutputTokens]), [
    ['deepseek-v4-pro-0813', 3000, 6000], ['qwen3.8-max-2026-09-02', 3000, 6000], ['glm-5.3', 6000, 6000],
  ]);
  assert.deepEqual(prepared.generationReservations.map(item => item.maxOutputTokens), [3000, 3000, 6000]);
  assert.deepEqual(prepared.modelProtocol.map(item => item.requestParameters), [
    { response_format: { type: 'json_object' }, thinking: { type: 'disabled' } },
    { response_format: { type: 'json_object' }, reasoning_effort: 'none' },
    { response_format: { type: 'json_object' }, thinking: { type: 'enabled' }, reasoning_effort: 'low' },
  ]);
  assert.equal(prepared.requestCountLimit, 6); assert.equal(prepared.automaticRetries, 0);
  assert.ok(prepared.generationReservations[2].reservedCny > prepared.generationReservations[0].reservedCny);
  const result = await f.run(['--execute', '--label=protocol', '--approved-budget-cny=5']);
  assert.equal(result.error, undefined); assert.equal(result.posts.length, 1);
  assert.equal(result.posts[0].body.budgetCny, 5);
  assert.equal(result.posts[0].body.requestId, prepared.payload.requestId);
  const attempt = JSON.parse(await readFile(f.attemptPath('protocol'), 'utf8'));
  assert.equal(attempt.platformSubmissions, 1); assert.equal(attempt.authorizedCapCny, 5);
  assert.equal(attempt.job.budget.callCount, 0, 'in-memory admission fixture never calls a model');
});
