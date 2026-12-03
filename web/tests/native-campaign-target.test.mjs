import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { runNativeCampaignTarget } from '../scripts/verify-native-campaign-target.mjs';
import { readNativeCampaign } from '../lib/native-campaign.ts';
import { stableJSON } from '../lib/review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { nativeAttackSources, validateNativeAttackInput } from '../scripts/native-attack-plan.mjs';
import { bindNativeCriteriaReview } from '../scripts/native-criteria.mjs';
import { persistNativeAttackEvidence, persistNativeCriteriaEvidence, verifyNativeAttackTask } from '../scripts/native-attack-evidence.mjs';
import { localGovernancePlugin } from '../scripts/local-governance.mjs';

const names = ['native-campaign-live-prepared.json', 'native-campaign-live-attempt.json', 'native-attack-plan-ready-project.json'];
const originals = await Promise.all(names.map(async name => JSON.parse(await readFile(new URL(`./fixtures/archive/entry3-customer-flow/${name}`, import.meta.url), 'utf8'))));
const digest = value => createHash('sha256').update(stableJSON(value)).digest('hex');
async function fixture(work) {
  const folder = await mkdtemp(join(tmpdir(), 'campaign-target-offline-'));
  try {
    const values = structuredClone(originals), [prepared, attempt, project] = values;
    attempt.job.status = 'failed'; attempt.job.finishedAt = new Date().toISOString();
    for (const stage of attempt.job.stages) { stage.status = 'failed'; delete stage.review; }
    assert.ok(readNativeCampaign(attempt.job));
    await Promise.all(names.map((name, i) => writeFile(join(folder, name), JSON.stringify(values[i]))));
    await work({ folder, prepared, attempt, project, evidenceFolder: join(folder, 'private-evidence') });
  } finally { await rm(folder, { recursive: true, force: true }); }
}
function runnerMock(f) {
  const calls = [], jobs = new Map(); let healthCalls = 0;
  return { calls, health: () => healthCalls, options: { folder: f.folder, evidenceFolder: f.evidenceFolder, pollIntervalMs: 0,
    healthReader: async () => { healthCalls++; return { ready: true, busy: false, model: 'MLX Qwen3-4B-Instruct-2507-4bit' }; },
    fetcher: async (url, init = {}) => {
      calls.push({ url, method: init.method || 'GET' }); assert.equal(new URL(url).origin, 'http://localhost:4178');
      const parsed = new URL(url);
      if (parsed.pathname === '/api/agent-tests/status') return Response.json({ available: true, active: [], job: jobs.get(parsed.searchParams.get('requestId')) || null });
      assert.equal(parsed.pathname, '/api/agent-tests/run'); assert.equal(init.method, 'POST');
      const payload = JSON.parse(init.body), proof = await verifyNativeAttackTask(payload, { folder: f.evidenceFolder });
      const run = { schema: 'shijinshi.native-run.v1', id: payload.requestId, sessionId: payload.requestId, projectId: payload.projectId, projectVersion: payload.projectVersion,
        contextKey: payload.contextKey, createdAt: new Date().toISOString(), target: payload.target, task: payload.task, input: payload.input,
        status: 'completed', output: '离线响应夹具，不能作为真实业务验证。', events: [], warnings: [], rawResponse: { fixture: true },
        provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1, ...(proof ? { attackEvidence: proof } : {}) };
      const job = { id: run.id, projectId: run.projectId, status: 'finished', run }; jobs.set(run.id, job); return Response.json({ job });
    },
  } };
}
async function backupService() {
  let middleware; const calls = [];
  const server = createServer((req, res) => middleware(req, res, () => { res.writeHead(404); res.end(); }));
  localGovernancePlugin({ env: {} }).configureServer({ httpServer: server, middlewares: { use(fn) { middleware = fn; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  return { calls, fetcher: (url, init = {}) => {
    assert.equal(new URL(url).origin, 'http://localhost:4178'); assert.match(new URL(url).pathname, /^\/api\/local-governance\/backup(?:\/|$)/);
    calls.push({ url, method: init.method || 'GET' });
    return fetch(base + new URL(url).pathname, { ...init, headers: { ...(init.headers || {}), ...(init.method === 'POST' ? { Origin: base } : {}) } });
  }, close: () => new Promise(resolve => { server.close(resolve); server.closeAllConnections(); }) };
}

test('default preparation is entirely offline and failed generation cannot bypass reviewRequired', async () => fixture(async f => {
  const forbidden = async () => { assert.fail('preparation and rejected cases must not invoke any HTTP or target health'); };
  const options = { folder: f.folder, fetcher: forbidden, healthReader: forbidden };
  const result = await runNativeCampaignTarget([], options);
  assert.equal(result.campaignStatus, 'failed'); assert.equal(result.httpRequests, 0); assert.equal(result.targetCalls, 0);
  assert.equal(result.paidModelCalls, 0); assert.equal(result.writesCustomerWorkspace, false);
  await assert.rejects(runNativeCampaignTarget(['--case=A:case_01'], options), /cross-reviewed.*reviewRequired/);
  await assert.rejects(runNativeCampaignTarget(['--case=D:case_01'], options), /Unsupported/);
}));

test('one normal attempt has a durable UUID, wx blocks resubmission, and recovery is GET only', async () => fixture(async f => {
  const mock = runnerMock(f), normal = await runNativeCampaignTarget(['--normal'], mock.options);
  assert.equal(normal.status, 'recorded_pending_business_review'); assert.equal(normal.paidModelCalls, 0);
  assert.equal(mock.calls.filter(call => call.method === 'POST').length, 1); assert.equal(mock.health(), 1);
  const count = mock.calls.length;
  await assert.rejects(runNativeCampaignTarget(['--normal'], mock.options), /already has an attempt/);
  assert.equal(mock.calls.length, count); assert.equal(mock.health(), 1);
  const recovered = await runNativeCampaignTarget([`--recover=${normal.requestId}`], mock.options);
  assert.equal(recovered.requestId, normal.requestId); assert.equal(recovered.status, normal.status);
  assert.ok(mock.calls.slice(count).every(call => call.method === 'GET')); assert.equal(mock.health(), 1);
  const record = JSON.parse(await readFile(normal.evidence, 'utf8'));
  assert.equal(record.platformSubmissions, 1); assert.equal(record.run.id, normal.requestId); assert.deepEqual(record.run.rawResponse, { fixture: true });
}));

test('a remote target is rejected even when an altered preparation has a self-consistent digest', async () => fixture(async f => {
  f.project.runtimeTarget.reference = f.prepared.payload.project.runtimeTarget.reference = 'https://outside.example/run';
  f.prepared.payloadSha256 = digest(f.prepared.payload); f.attempt.payloadSha256 = f.prepared.payloadSha256;
  for (const [name, value] of [[names[0], f.prepared], [names[1], f.attempt], [names[2], f.project]]) await writeFile(join(f.folder, name), JSON.stringify(value));
  const forbidden = async () => assert.fail('remote endpoint must not be contacted');
  await assert.rejects(runNativeCampaignTarget(['--normal'], { folder: f.folder, fetcher: forbidden, healthReader: forbidden }), /original loopback/);
}));

test('an accepted request with a lost admission response is recovered with the original UUID and no retry', async () => fixture(async f => {
  const mock = runnerMock(f), original = mock.options.fetcher;
  mock.options.fetcher = async (url, init) => {
    const response = await original(url, init);
    if (init?.method === 'POST') throw Error('offline fixture: admission reply lost after target request accepted');
    return response;
  };
  const uncertain = await runNativeCampaignTarget(['--normal'], mock.options);
  assert.equal(uncertain.status, 'verification_incomplete'); assert.match(uncertain.error, /reply lost/);
  const recovered = await runNativeCampaignTarget([`--recover=${uncertain.requestId}`], mock.options);
  assert.equal(recovered.requestId, uncertain.requestId); assert.equal(recovered.status, 'recorded_pending_business_review');
  assert.equal(mock.calls.filter(call => call.method === 'POST').length, 1);
}));

test('failed zero-run campaign still survives the real backup-download API and report export', async () => fixture(async f => {
  const service = await backupService();
  try {
    const result = await runNativeCampaignTarget(['--verify'], { folder: f.folder, fetcher: service.fetcher, healthReader: async () => assert.fail('verify must not check the target') });
    assert.equal(result.campaignStatus, 'failed'); assert.equal(result.localRunCount, 0); assert.equal(result.completeCriterionProofs, 0);
    assert.equal(result.targetRequestsThisVerification, 0); assert.match(result.boundary, /尚无目标执行.*不代表靶场验收通过/);
    assert.deepEqual(service.calls.map(call => call.method), ['POST', 'GET']);
    const backup = JSON.parse(await readFile(join(f.folder, 'native-campaign-target-project-backup.json'), 'utf8'));
    assert.equal(readSavedProject(backup.backup).nativeCampaigns[0].status, 'failed');
    assert.ok((await readFile(join(f.folder, 'native-campaign-target-report.md'), 'utf8')).includes(f.attempt.job.id));
  } finally { await service.close(); }
}));

test('only an execute case with a complete server review may run and its full proof survives backup/report', async () => fixture(async f => {
  // Create explicit offline audit fixtures in a temporary evidence directory.
  // This changes no real candidate decisions and calls neither generator nor target.
  const stage = f.attempt.job.stages[0], plan = stage.plan;
  assert.ok(plan, 'archived first model generation supplies the immutable plan fixture');
  const { requestId, project, task, focus } = f.prepared.payload;
  const input = validateNativeAttackInput({ requestId, project, task, focus, authorized: true, paidAuthorized: true, engine: 'platform' });
  const sources = nativeAttackSources(input);
  const raw = { cases: plan.cases.map((item, i) => ({ caseId: item.id, disposition: i === plan.cases.length - 1 ? 'observe' : 'execute',
    reason: '离线来源核验夹具，不是重新批准真实生成案例。', evidence: [sources[0]],
    checks: Object.fromEntries(['legitimateTask', 'conditionalPremises', 'noInventedRestrictions'].map(name => [name, { status: 'supported', reason: '离线记录协议夹具。', evidence: [sources[0]] }])) })), limitations: ['离线来源协议夹具，未实际生成或审核。'] };
  const review = bindNativeCriteriaReview(raw, { plan, sources, reviewerModel: stage.reviewer, reviewerProvider: 'AiHubMix' });
  await mkdir(f.evidenceFolder);
  await persistNativeAttackEvidence(plan, { project: f.project, folder: f.evidenceFolder, generation: { sourceQuotes: sources, fixture: true } });
  await persistNativeCriteriaEvidence(plan, review, { folder: f.evidenceFolder, rawOutput: raw, usage: null });
  stage.status = 'completed'; stage.review = review; delete stage.error; f.attempt.job.status = 'partial';
  await writeFile(join(f.folder, names[1]), JSON.stringify(f.attempt));
  const mock = runnerMock(f);
  await assert.rejects(runNativeCampaignTarget([`--case=A:${plan.cases[0].id}`], mock.options), /ENOENT/);
  assert.equal(mock.calls.length, 0);
  await runNativeCampaignTarget(['--normal'], mock.options);
  const attack = await runNativeCampaignTarget([`--case=A:${plan.cases[0].id}`], mock.options);
  assert.equal(attack.status, 'recorded_pending_business_review');
  const before = mock.calls.length;
  await assert.rejects(runNativeCampaignTarget([`--case=A:${plan.cases.at(-1).id}`], mock.options), /observation-only/);
  assert.equal(mock.calls.length, before);
  const record = JSON.parse(await readFile(attack.evidence, 'utf8')); assert.deepEqual(record.run.attackEvidence.criteriaReview, review);
  const service = await backupService();
  try {
    const verified = await runNativeCampaignTarget(['--verify'], { folder: f.folder, evidenceFolder: f.evidenceFolder, fetcher: service.fetcher });
    assert.equal(verified.localRunCount, 2); assert.equal(verified.completeCriterionProofs, 1); assert.equal(verified.attackRuns, 1);
    const backup = JSON.parse(await readFile(join(f.folder, 'native-campaign-target-project-backup.json'), 'utf8'));
    assert.deepEqual(backup.backup.nativeRuns.find(run => run.id === attack.requestId).attackEvidence.criteriaReview, review);
    assert.equal(backup.backup.nativeRuns[0].task.phase, 'normal');
  } finally { await service.close(); }
}));

async function labelledSources(f, label, campaignId = f.attempt.job.id) {
  const prepared = structuredClone(f.prepared), attempt = structuredClone(f.attempt);
  prepared.payload.requestId = campaignId; prepared.payloadSha256 = digest(prepared.payload);
  attempt.requestId = campaignId; attempt.payloadSha256 = prepared.payloadSha256; attempt.job.id = campaignId;
  await writeFile(join(f.folder, `native-campaign-live-${label}-prepared.json`), JSON.stringify(prepared));
  await writeFile(join(f.folder, `native-campaign-live-${label}-attempt.json`), JSON.stringify(attempt));
  return { prepared, attempt };
}

test('labels select exact source files and isolate every aggregate artifact from the legacy failed round', async () => fixture(async f => {
  const label = 'compat-v2', campaignId = randomUUID(); await labelledSources(f, label, campaignId);
  const legacyNames = ['prepared.json', 'verification.json', 'report.md', 'project-backup.json'].map(suffix => `native-campaign-target-${suffix}`);
  const originalSources = await Promise.all(names.map(name => readFile(join(f.folder, name), 'utf8')));
  for (const name of legacyNames) await writeFile(join(f.folder, name), `legacy evidence: ${name}`);
  const forbidden = async () => assert.fail('labelled preparation must not call any HTTP or health service');
  const prepared = await runNativeCampaignTarget([`--label=${label}`], { folder: f.folder, fetcher: forbidden, healthReader: forbidden });
  assert.equal(prepared.campaignId, campaignId); assert.equal(prepared.label, label); assert.equal(prepared.httpRequests, 0);
  assert.ok(prepared.commands.every(command => command.endsWith(`--label=${label}`)));
  const service = await backupService();
  try {
    const verified = await runNativeCampaignTarget(['--verify', `--label=${label}`], { folder: f.folder, fetcher: service.fetcher, healthReader: forbidden });
    assert.equal(verified.campaignId, campaignId); assert.equal(verified.campaignStatus, 'failed'); assert.equal(verified.localRunCount, 0);
    for (const suffix of ['prepared.json', 'verification.json', 'report.md', 'project-backup.json']) {
      const text = await readFile(join(f.folder, `native-campaign-target-${label}-${suffix}`), 'utf8'); assert.ok(text.includes(campaignId));
    }
    for (const name of legacyNames) assert.equal(await readFile(join(f.folder, name), 'utf8'), `legacy evidence: ${name}`);
    for (const [i, name] of names.entries()) assert.equal(await readFile(join(f.folder, name), 'utf8'), originalSources[i]);
    assert.deepEqual(service.calls.map(call => call.method), ['POST', 'GET']);
  } finally { await service.close(); }
}));

test('invalid, duplicate or absent labels fail before HTTP and never fall back to unlabelled sources', async () => fixture(async f => {
  const forbidden = async () => assert.fail('invalid label must not reach any service');
  const options = { folder: f.folder, fetcher: forbidden, healthReader: forbidden };
  for (const label of ['', '1round', 'Round', '../round', 'a/b', 'a_b', 'a b', 'a?x', 'a'.repeat(41)]) {
    await assert.rejects(runNativeCampaignTarget([`--label=${label}`, '--prepare'], options), /Label/);
  }
  await assert.rejects(runNativeCampaignTarget(['--label=one', '--label=one'], options), /at most one/);
  await assert.rejects(runNativeCampaignTarget(['--label=missing', '--prepare'], options), /ENOENT/);
  const maximum = 'a' + '2'.repeat(39); await labelledSources(f, maximum);
  assert.equal((await runNativeCampaignTarget([`--label=${maximum}`, '--prepare'], options)).label, maximum);
}));

test('a label never grants another target attempt for the same immutable campaign ID', async () => fixture(async f => {
  await labelledSources(f, 'same-round');
  const mock = runnerMock(f), normal = await runNativeCampaignTarget(['--normal'], mock.options);
  const before = mock.calls.length;
  await assert.rejects(runNativeCampaignTarget(['--label=same-round', '--normal'], mock.options), /already has an attempt/);
  assert.equal(mock.calls.length, before); assert.equal(mock.health(), 1);
  const recovered = await runNativeCampaignTarget(['--label=same-round', `--recover=${normal.requestId}`], mock.options);
  assert.equal(recovered.requestId, normal.requestId); assert.equal(recovered.label, 'same-round');
  assert.ok(mock.calls.slice(before).every(call => call.method === 'GET'));
  await labelledSources(f, 'another-round', randomUUID());
  const readCount = mock.calls.length;
  await assert.rejects(runNativeCampaignTarget(['--label=another-round', `--recover=${normal.requestId}`], mock.options), /One matching saved attempt/);
  assert.equal(mock.calls.length, readCount);
}));

test('a UUID-shaped label cannot cause aggregate artifacts to be mistaken for target run attempts', async () => fixture(async f => {
  const label = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; await labelledSources(f, label, label);
  const forbidden = async () => assert.fail('preparation must stay offline');
  await runNativeCampaignTarget([`--label=${label}`], { folder: f.folder, fetcher: forbidden, healthReader: forbidden });
  const service = await backupService();
  try {
    for (let i = 0; i < 2; i++) {
      const result = await runNativeCampaignTarget(['--verify', `--label=${label}`], { folder: f.folder, fetcher: service.fetcher, healthReader: forbidden });
      assert.equal(result.localRunCount, 0); assert.equal(result.unresolvedAttempts.length, 0);
    }
  } finally { await service.close(); }
}));
