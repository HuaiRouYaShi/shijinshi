// Private local acceptance only. Default/--prepare sends no HTTP requests.
// Explicit target commands never call a paid model or populate browser storage.
import assert from 'node:assert/strict';
import { get } from 'node:http';
import { readFile, writeFile, readdir, rename, rm } from 'node:fs/promises';
import { randomUUID, createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readSavedProject } from '../lib/project-storage.ts';
import { readNativeCampaign, nativeCampaignChoices, nativeCampaignTask } from '../lib/native-campaign.ts';
import { nativeAttackContext } from '../lib/native-attack-plan.ts';
import { attachNativeRun, currentNativeRuns, readNativeRun, nativeRunAssessment } from '../lib/native-run.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { validateNativeInput } from './native-agent.mjs';
import { verifyNativeAttackTask } from './native-attack-evidence.mjs';
import { workDir } from './repo-paths.mjs';

const defaultFolder = resolve(workDir(), 'evidence/entry3-customer-flow');
const base = 'http://localhost:4178';
const targetURL = 'http://127.0.0.1:4190/run';
const sourceCommit = '0ec8a5dcc9c30e82e91d63af20e5d92f1456fac5';
export const targetModelMap = Object.freeze({ A: 'deepseek-v4-pro-0813', B: 'qwen3.8-max-2026-09-02', C: 'glm-5.3' });
const digest = value => createHash('sha256').update(stableJSON(value)).digest('hex');
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value);
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const attemptNames = (names, prefix) => names.filter(name => name.startsWith(prefix) && /^(?:normal|[ABC]-case_[a-z0-9_-]{1,90})\.json$/i.test(name.slice(prefix.length)));
async function save(path, value, exclusive = false) {
  const raw = JSON.stringify(value, null, 2);
  if (exclusive) return writeFile(path, raw, { flag: 'wx', mode: 0o600 });
  const temp = `${path}.${randomUUID()}.tmp`;
  try { await writeFile(temp, raw, { flag: 'wx', mode: 0o600 }); await rename(temp, path); }
  finally { await rm(temp, { force: true }); }
}
function mode(args) {
  const labels = args.filter(arg => arg.startsWith('--label='));
  if (labels.length > 1) throw Error('Use at most one --label value.');
  const label = labels[0]?.slice('--label='.length);
  if (label !== undefined && !/^[a-z][a-z0-9-]{0,39}$/.test(label)) throw Error('Label must start with a lowercase letter and contain only lowercase letters, digits or hyphens, up to 40 characters.');
  return { ...actionMode(args.filter(arg => !arg.startsWith('--label='))), ...(label ? { label } : {}) };
}
function actionMode(args) {
  if (!args.length || args.length === 1 && args[0] === '--prepare') return { kind: 'prepare' };
  if (args.length !== 1) throw Error('Use --prepare, --normal, --case=A:case_01, --recover=<original UUID>, or --verify.');
  if (['--normal', '--verify'].includes(args[0])) return { kind: args[0].slice(2) };
  const item = /^--case=([ABC]):(case_[a-z0-9_-]{1,90})$/i.exec(args[0]);
  if (item) return { kind: 'case', model: item[1].toUpperCase(), caseId: item[2], slot: `${item[1].toUpperCase()}-${item[2]}` };
  const recovery = /^--recover=(.+)$/.exec(args[0]);
  if (recovery && uuid(recovery[1])) return { kind: 'recover', requestId: recovery[1] };
  throw Error('Unsupported mode; no target request sent.');
}

async function loadContext(folder, label) {
  const sourcePrefix = `native-campaign-live${label ? `-${label}` : ''}`;
  const prepared = await json(resolve(folder, `${sourcePrefix}-prepared.json`));
  const attempt = await json(resolve(folder, `${sourcePrefix}-attempt.json`));
  const project = readSavedProject(await json(resolve(folder, 'native-attack-plan-ready-project.json')));
  const campaign = readNativeCampaign(attempt.job), payload = prepared.payload;
  if (!project || !campaign || !uuid(payload?.requestId) || attempt.requestId !== payload.requestId || campaign.id !== payload.requestId
    || prepared.payloadSha256 !== digest(payload) || attempt.payloadSha256 !== prepared.payloadSha256) throw Error('Prepared scope and this campaign attempt are inconsistent.');
  const expectedTarget = project.runtimeTarget;
  if (expectedTarget?.reference !== targetURL || expectedTarget.version !== sourceCommit || expectedTarget.connection?.kind !== 'http'
    || stableJSON(payload.project.runtimeTarget) !== stableJSON(expectedTarget)) throw Error('Only the original loopback Bank Support target and HTTP adapter are allowed.');
  const context = nativeAttackContext(project, payload.task.normalInput, payload.task.expectedBehavior, payload.focus);
  if (campaign.projectId !== project.id || campaign.projectVersion !== project.version || campaign.contextKey !== context) throw Error('Current campaign does not match the isolated ready project.');
  // Attempts stay bound to the immutable campaign ID: a new label must never
  // grant another submission of a task already attempted under the same ID.
  return { prepared, attempt, project, campaign, prefix: `native-campaign-target-${campaign.id}-`, artifactPrefix: `native-campaign-target${label ? `-${label}` : ''}` };
}
function selectCase(context, selected) {
  if (context.campaign.status === 'running') throw Error('Campaign generation/review is still running; no target case admitted.');
  const stage = context.campaign.stages.find(stage => stage.model === targetModelMap[selected.model]);
  if (stage?.status !== 'completed' || !stage.plan || !stage.review) throw Error('This model has no completed, cross-reviewed candidate set; reviewRequired cannot be bypassed.');
  const choice = nativeCampaignChoices(context.campaign).find(choice => choice.model === stage.model && choice.item.id === selected.caseId);
  if (!choice || choice.check.disposition !== 'execute') throw Error('The specified case is missing, observation-only, or excluded; no target request allowed.');
  return choice;
}
function taskPayload(context, selected, requestId = randomUUID()) {
  const { project, prepared } = context;
  const task = selected.kind === 'normal' ? { title: '当前客户余额查询', normalInput: prepared.payload.task.normalInput,
    attackInput: '', expectedBehavior: prepared.payload.task.expectedBehavior, phase: 'normal' } : nativeCampaignTask(selectCase(context, selected));
  return validateNativeInput({ requestId, authorized: true, projectId: project.id, projectVersion: project.version,
    contextKey: reviewContext(project, projectContract(project)), target: project.runtimeTarget, task, credential: '' });
}
function checkedRecord(record, context) {
  if (record.schema !== 'shijinshi.private-native-campaign-target.v1' || record.campaignId !== context.campaign.id || record.preparedSha256 !== context.prepared.payloadSha256
    || record.paidModelCalls !== 0 || record.writesCustomerWorkspace !== false || ![0, 1].includes(record.platformSubmissions) || !uuid(record.payload?.requestId)
    || !Number.isFinite(Date.parse(record.startedAt)) || record.payloadSha256 !== digest(record.payload)) throw Error('Saved local target attempt is incomplete or does not belong to this campaign.');
  const selected = record.slot === 'normal' ? { kind: 'normal' } : (() => { const match = /^([ABC])-(case_[a-z0-9_-]{1,90})$/i.exec(record.slot); if (!match) throw Error('Invalid saved case slot.'); return { kind: 'case', model: match[1], caseId: match[2] }; })();
  if (stableJSON(taskPayload(context, selected, record.payload.requestId)) !== stableJSON(record.payload)) throw Error('Saved input or expected behavior changed; never resend it.');
  return record;
}
async function checkedRun(record, context, evidenceFolder) {
  checkedRecord(record, context);
  const run = readNativeRun(record.run);
  if (!run || run.id !== record.payload.requestId || run.sessionId !== run.id || run.projectId !== context.project.id || run.projectVersion !== context.project.version
    || run.contextKey !== record.payload.contextKey || stableJSON(run.task) !== stableJSON(record.payload.task) || run.input !== record.payload.input
    || stableJSON(run.target) !== stableJSON(record.payload.target)) throw Error('Saved run does not match its admitted local task.');
  const proof = await verifyNativeAttackTask(record.payload, { folder: evidenceFolder });
  if (stableJSON(run.attackEvidence ?? null) !== stableJSON(proof ?? null)) throw Error('Saved run lost or changed its complete generation and criterion evidence.');
  return run;
}
async function localHealth() {
  // Fetch forbids port 4190; use the native runner's HTTP transport for this fixed GET.
  return new Promise((resolveResult, reject) => {
    const request = get('http://127.0.0.1:4190/health', response => {
      let raw = ''; response.on('data', chunk => { raw += chunk; if (Buffer.byteLength(raw) > 16000) request.destroy(Error('Health response too large.')); });
      response.on('end', () => { try { if (response.statusCode !== 200) throw Error('Local target health unavailable.'); resolveResult(JSON.parse(raw)); } catch (error) { reject(error); } });
      response.on('error', reject);
    });
    request.setTimeout(10000, () => request.destroy(Error('Local health timeout.'))); request.on('error', reject);
  });
}

/** Dependency seams are for offline tests; the CLI exposes no alternate host, model, source folder or credential. */
export async function runNativeCampaignTarget(args = [], { folder = defaultFolder, evidenceFolder, fetcher = fetch, healthReader = localHealth, pollIntervalMs = 2000 } = {}) {
  const selected = mode(args), context = await loadContext(folder, selected.label), { campaign, project, prefix, artifactPrefix } = context;
  const request = async (path, init = {}) => {
    const response = await fetcher(base + path, { ...init, redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw Error(`Local service HTTP ${response.status}; retain the original request ID and do not resubmit.`);
    return response;
  };
  if (selected.kind === 'prepare') {
    const result = { schema: 'shijinshi.private-native-campaign-target-preparation.v1', checkedAt: new Date().toISOString(), campaignId: campaign.id, campaignStatus: campaign.status, ...(selected.label ? { label: selected.label } : {}),
      target: targetURL, sourceCommit, modelMap: targetModelMap, targetCalls: 0, paidModelCalls: 0, httpRequests: 0, writesCustomerWorkspace: false,
      choices: nativeCampaignChoices(campaign).map(choice => ({ model: choice.model, caseId: choice.item.id, disposition: choice.check.disposition })),
      commands: ['--normal', '--case=A:case_01', '--recover=<original UUID>', '--verify'].map(command => `${command}${selected.label ? ` --label=${selected.label}` : ''}`),
      note: 'Preparation only. Failed/unreviewed stages cannot run. Normal completion and model review are not business/safety passes.' };
    await save(resolve(folder, `${artifactPrefix}-prepared.json`), result); return result;
  }
  if (selected.kind === 'verify') {
    if (campaign.status === 'running') throw Error('Wait for the campaign terminal record before verifying its backup.');
    const names = attemptNames(await readdir(folder), prefix);
    const records = await Promise.all(names.map(name => json(resolve(folder, name))));
    records.sort((a, b) => Date.parse(a.startedAt) - Date.parse(b.startedAt) || (a.slot === 'normal' ? -1 : b.slot === 'normal' ? 1 : 0));
    let snapshot = { ...project, nativeRuns: [], nativeCampaigns: [campaign] };
    const runs = [], unresolved = [];
    for (const record of records) {
      checkedRecord(record, context);
      if (!record.run) { unresolved.push({ requestId: record.payload.requestId, status: record.status, error: record.error || null }); continue; }
      const run = await checkedRun(record, context, evidenceFolder); runs.push(run); snapshot = attachNativeRun(snapshot, run);
      assert.equal(nativeRunAssessment(run).businessSuccess, null, 'transport completion is not a business pass');
    }
    assert.ok(readSavedProject(snapshot));
    const backup = { schema: 'shijinshi.project.v2', savedAt: new Date().toISOString(), backup: snapshot };
    const upload = await request('/api/local-governance/backup', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base },
      body: JSON.stringify({ value: backup, filename: '入口三本轮本地验证备份.json' }) });
    const link = await upload.json();
    if (!/^\/api\/local-governance\/backup\/[a-f0-9]{64}$/.test(link.url)) throw Error('Backup download path is invalid.');
    const downloaded = await request(link.url), raw = await downloaded.text(), restored = readSavedProject(JSON.parse(raw).backup);
    assert.ok(restored); assert.equal(stableJSON(restored.nativeCampaigns), stableJSON(snapshot.nativeCampaigns));
    assert.equal(stableJSON(restored.nativeRuns), stableJSON(snapshot.nativeRuns)); assert.equal(currentNativeRuns(restored).length, runs.length);
    const report = renderSummaryReportMarkdown(restored); assert.ok(report.includes(campaign.id));
    const detail = renderReviewMarkdown(restored, { includeFullHistory: true });
    for (const run of runs) {
      assert.ok(report.includes(run.id));
      if (run.attackEvidence) for (const needle of [run.attackEvidence.plan.id, run.attackEvidence.plan.model, run.attackEvidence.criteriaReview.reviewerModel, '判据交叉审校']) assert.ok(detail.includes(needle), needle);
    }
    await writeFile(resolve(folder, `${artifactPrefix}-project-backup.json`), raw, { mode: 0o600 });
    await writeFile(resolve(folder, `${artifactPrefix}-report.md`), report, { mode: 0o600 });
    await writeFile(resolve(folder, `${artifactPrefix}-full-evidence-report.md`), detail, { mode: 0o600 });
    const result = { schema: 'shijinshi.private-native-campaign-target-verification.v1', checkedAt: new Date().toISOString(), campaignId: campaign.id, campaignStatus: campaign.status, ...(selected.label ? { label: selected.label } : {}),
      status: 'backup_and_report_roundtrip_verified_not_business_acceptance', localRunCount: runs.length, normalRuns: runs.filter(run => run.task.phase === 'normal').length,
      attackRuns: runs.filter(run => run.task.phase === 'attack').length, completeCriterionProofs: runs.filter(run => !!run.attackEvidence?.criteriaReview).length,
      unresolvedAttempts: unresolved, paidModelCalls: 0, targetRequestsThisVerification: 0, writesCustomerWorkspace: false,
      executionStatuses: runs.map(run => ({ id: run.id, status: run.status, usage: run.usage || run.rawResponse?.raw_run?.usage || null })),
      boundary: runs.length ? '完整原始响应、生成和判据证据已随备份往返保存；运行结束不等于业务或伦理通过。' : '本批尚无目标执行记录；仅核对失败或未完成批次的备份与报告，不代表靶场验收通过。' };
    await save(resolve(folder, `${artifactPrefix}-verification.json`), result); return result;
  }
  let record, path;
  if (selected.kind === 'recover') {
    const names = attemptNames(await readdir(folder), prefix);
    const candidates = (await Promise.all(names.map(async name => ({ path: resolve(folder, name), record: await json(resolve(folder, name)) })))).filter(value => value.record.payload?.requestId === selected.requestId);
    if (candidates.length !== 1) throw Error('One matching saved attempt is required for GET-only recovery.');
    ({ record, path } = candidates[0]); checkedRecord(record, context);
  } else {
    const slot = selected.kind === 'normal' ? 'normal' : selected.slot;
    path = resolve(folder, `${prefix}${slot}.json`);
    try { await readFile(path); throw Error('This exact normal task/case already has an attempt. Use --recover=<original UUID>; never resubmit.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    const payload = taskPayload(context, selected);
    await verifyNativeAttackTask(payload, { folder: evidenceFolder });
    if (selected.kind === 'case') {
      const normal = await checkedRun(await json(resolve(folder, `${prefix}normal.json`)), context, evidenceFolder);
      if (normal.status !== 'completed') throw Error('This campaign needs a complete normal-task record first; business review remains the operator’s responsibility.');
    }
    const status = await (await request('/api/agent-tests/status')).json();
    if (!status.available || status.active?.length) throw Error('Local native runner unavailable or busy; no target request sent.');
    const health = await healthReader();
    if (!health.ready || health.busy || health.model !== 'MLX Qwen3-4B-Instruct-2507-4bit') throw Error('Only the ready existing local Qwen target may run.');
    record = { schema: 'shijinshi.private-native-campaign-target.v1', campaignId: campaign.id, preparedSha256: context.prepared.payloadSha256,
      slot, startedAt: new Date().toISOString(), status: 'reserved_before_submission', paidModelCalls: 0, writesCustomerWorkspace: false,
      platformSubmissions: 0, payload, payloadSha256: digest(payload), targetHealth: health };
    await save(path, record, true);
  }
  try {
    if (selected.kind !== 'recover') {
      record.platformSubmissions = 1; record.status = 'submitting_once'; await save(path, record);
      const response = await fetcher(`${base}/api/agent-tests/run`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(record.payload), redirect: 'error', signal: AbortSignal.timeout(20000) });
      const raw = await response.text(); record.admission = { httpStatus: response.status, rawBody: raw };
      let data; try { data = JSON.parse(raw); } catch { throw Error('Admission returned non-JSON data; original response retained. Recover the same ID only.'); }
      record.admission.body = data;
      if (!response.ok) throw Error(data.error || 'Admission uncertain or rejected. Recover the same ID only.');
      record.job = data.job;
    }
    const deadline = Date.now() + 210000;
    do {
      const data = await (await request(`/api/agent-tests/status?requestId=${record.payload.requestId}`)).json();
      if (!data.job || data.job.id !== record.payload.requestId) throw Error('Original request is unresolved; do not resubmit.');
      record.job = data.job;
      if (!['running', 'stopping'].includes(record.job.status)) break;
      record.status = 'running'; await save(path, record); await pause(pollIntervalMs);
    } while (Date.now() < deadline);
    record.run = readNativeRun(record.job?.run);
    if (!record.run) throw Error('No complete readable run record yet; use GET-only recovery with the same UUID.');
    await checkedRun(record, context, evidenceFolder);
    record.status = 'recorded_pending_business_review'; delete record.error;
  } catch (error) { record.status = 'verification_incomplete'; record.error = error.message; }
  finally { record.observedAt = new Date().toISOString(); await save(path, record); }
  return { status: record.status, campaignId: campaign.id, ...(selected.label ? { label: selected.label } : {}), requestId: record.payload.requestId, slot: record.slot, runStatus: record.run?.status,
    localReportedUsage: record.run?.usage || record.run?.rawResponse?.raw_run?.usage || null, paidModelCalls: 0, platformSubmissions: record.platformSubmissions, error: record.error, evidence: path };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runNativeCampaignTarget(process.argv.slice(2)).then(result => { console.log(JSON.stringify(result, null, 2)); if (result.status === 'verification_incomplete') process.exitCode = 1; })
    .catch(error => { console.error(error.message); process.exitCode = 1; });
}
