// Default: prepare a private acceptance request without paid or target calls.
// --execute is for a fresh, explicit authorization of this exact six-call round.
// An uncertain submission can only be recovered by GET with the same ID.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { nativeAttackProjectSnapshot } from '../lib/native-attack-plan.ts';
import { readNativeCampaign, nativeCampaignChoices } from '../lib/native-campaign.ts';
import { stableJSON } from '../lib/review.ts';
import { validateNativeCampaignInput } from './native-campaign.mjs';
import { nativeAttackMessages } from './native-attack-plan.mjs';
import { estimateNativeModelReservation } from './native-model-budget.mjs';
import { nativeModelWireRequest, nativeModelGenerationTokens, nativeModelProtocolSources } from './native-model-protocol.mjs';
import { workDir } from './repo-paths.mjs';

const folder = resolve(workDir(), 'evidence/entry3-customer-flow');
const base = 'http://localhost:4178';
const digest = value => createHash('sha256').update(stableJSON(value)).digest('hex');
const args = process.argv.slice(2);
const label = args.find(arg => /^--label=[a-z][a-z0-9-]{0,39}$/.test(arg))?.slice(8) || '';
const requestedBudget = Number(args.find(arg => /^--budget-cny=\d+$/.test(arg))?.split('=')[1] || 5);
const approvedBudget = Number(args.find(arg => /^--approved-budget-cny=\d+$/.test(arg))?.split('=')[1]);
if (args.some(arg => !['--inspect', '--execute', '--recover'].includes(arg) && !/^--(?:approved-budget-cny|budget-cny)=\d+$/.test(arg) && !/^--label=[a-z][a-z0-9-]{0,39}$/.test(arg))
  || args.filter(arg => ['--inspect', '--execute', '--recover'].includes(arg)).length > 1
  || ['--label=', '--budget-cny=', '--approved-budget-cny='].some(prefix => args.filter(arg => arg.startsWith(prefix)).length > 1)
  || requestedBudget < 1 || requestedBudget > 50) throw Error('Use --inspect, --recover, or --execute with the exact fresh approved budget; --label preserves separate experiment records.');
const preparedPath = resolve(folder, `native-campaign-live${label ? `-${label}` : ''}-prepared.json`);
const attemptPath = resolve(folder, `native-campaign-live${label ? `-${label}` : ''}-attempt.json`);
const protocol = models => models.map(model => {
  const wire = nativeModelWireRequest(model.id, { model: model.id, stream: false, response_format: { type: 'json_object' } });
  delete wire.model; delete wire.stream;
  return { model: model.id, generationOutputTokens: nativeModelGenerationTokens(model.id), reviewOutputTokens: 6000, requestParameters: wire };
});

async function status(id) {
  const res = await fetch(`${base}/api/native-campaign/status${id ? `?requestId=${id}` : ''}`, { signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw Error(`Cannot read campaign status: HTTP ${res.status}; do not resubmit.`);
  return res.json();
}

let prepared;
try { prepared = JSON.parse(await readFile(preparedPath, 'utf8')); }
catch (error) {
  if (error.code !== 'ENOENT' || args.includes('--recover')) throw error;
  const original = JSON.parse(await readFile(resolve(folder, 'native-attack-plan-ready-request.json'), 'utf8'));
  const service = await status();
  if (!service.available || service.models?.length !== 3) throw Error('Three-model service is not configured. No paid request sent.');
  const payload = { requestId: randomUUID(), project: nativeAttackProjectSnapshot(original.project), task: original.task, focus: original.focus, budgetCny: requestedBudget, authorized: true, paidAuthorized: true };
  const v = validateNativeCampaignInput(payload);
  const generationReservations = service.models.map(model => estimateNativeModelReservation({ modelId: model.id, messages: nativeAttackMessages(v), maxOutputTokens: nativeModelGenerationTokens(model.id) }));
  prepared = { schema: 'shijinshi.private-native-campaign-preflight.v1', preparedAt: new Date().toISOString(), status: 'prepared_not_authorized',
    payload, payloadSha256: digest(payload), models: service.models, pricing: service.pricing, generationReservations,
    requestCountLimit: 6, automaticRetries: 0, modelProtocol: protocol(service.models), modelProtocolSources: nativeModelProtocolSources, budgetCny: requestedBudget,
    targetCalls: 0, writesCustomerWorkspace: false, note: 'Three generations plus three peer reviews. Actual reviews depend on generated output; each call is reserved durably before HTTP. Insufficient budget stops later calls. Reservation is not an invoice. This script never executes attacks or a second round.' };
  await writeFile(preparedPath, JSON.stringify(prepared, null, 2), { flag: 'wx', mode: 0o600 });
}
validateNativeCampaignInput(prepared.payload);
if (prepared.payloadSha256 !== digest(prepared.payload) || prepared.payload.parentId || prepared.payload.project.runtimeTarget?.reference !== 'http://127.0.0.1:4190/run') throw Error('Prepared request changed or does not match this private acceptance scope.');
if (args.some(arg => arg.startsWith('--budget-cny=')) && requestedBudget !== prepared.payload.budgetCny) throw Error('Requested budget differs from the immutable prepared request. Use its exact budget or prepare a separately labelled round. No paid request sent.');
if (!args.includes('--execute') && !args.includes('--recover')) {
  console.log(JSON.stringify({ status: prepared.status, requestId: prepared.payload.requestId, models: prepared.models.map(m => m.id), requestCountLimit: 6, requestedBudgetCny: prepared.payload.budgetCny, generationReservationsCny: prepared.generationReservations.map(r => r.reservedCny), modelProtocol: prepared.modelProtocol, targetCalls: 0, path: preparedPath }));
} else {
  let record;
  if (args.includes('--recover')) {
    record = JSON.parse(await readFile(attemptPath, 'utf8'));
    if (record.requestId !== prepared.payload.requestId || record.payloadSha256 !== prepared.payloadSha256) throw Error('Saved attempt does not match the prepared request.');
  } else {
    if (approvedBudget !== prepared.payload.budgetCny) throw Error('Missing fresh approval for this prepared six-call round and its exact budget. No paid request sent.');
    const preparedAge = Date.now() - Date.parse(prepared.preparedAt);
    if (!Number.isFinite(preparedAge) || preparedAge < -300000 || preparedAge > 86400000) throw Error('Prepared pricing and scope timestamp is invalid or older than one day; recheck before a fresh authorization.');
    const service = await status(prepared.payload.requestId);
    if (!service.available || service.active?.length || service.job || digest(service.models) !== digest(prepared.models) || digest(service.pricing) !== digest(prepared.pricing)) throw Error('Service, pricing or job state changed. No request sent.');
    const v = validateNativeCampaignInput(prepared.payload);
    const currentReservations = service.models.map(model => estimateNativeModelReservation({ modelId: model.id, messages: nativeAttackMessages(v), maxOutputTokens: nativeModelGenerationTokens(model.id) }));
    if (!prepared.modelProtocol || digest(protocol(service.models)) !== digest(prepared.modelProtocol) || digest(currentReservations) !== digest(prepared.generationReservations)) throw Error('Prompt or wire protocol changed since preparation. Prepare a separately labelled request before approval.');
    record = { schema: 'shijinshi.private-native-campaign-attempt.v1', requestId: prepared.payload.requestId, payloadSha256: prepared.payloadSha256, startedAt: new Date().toISOString(), authorizedCapCny: prepared.payload.budgetCny, platformSubmissions: 0, targetCalls: 0, status: 'reserved_before_submission' };
    await writeFile(attemptPath, JSON.stringify(record, null, 2), { flag: 'wx', mode: 0o600 });
  }
  try {
    if (args.includes('--execute')) {
      record.platformSubmissions = 1; record.status = 'submitting_once';
      await writeFile(attemptPath, JSON.stringify(record, null, 2), { mode: 0o600 });
      const response = await fetch(`${base}/api/native-campaign/start`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(prepared.payload), signal: AbortSignal.timeout(20000) });
      const data = await response.json(); record.admission = { httpStatus: response.status, body: data };
      if (!response.ok) throw Error(data.error || 'Admission did not succeed; do not resubmit.');
    }
    const deadline = Date.now() + 1600000;
    do {
      const data = await status(record.requestId);
      const job = readNativeCampaign(data.job);
      if (!job) throw Error('Existing request is unresolved. Retain the ID; do not create another.');
      record.job = job; record.status = job.status === 'running' ? 'running' : 'recorded_pending_semantic_review';
      await writeFile(attemptPath, JSON.stringify(record, null, 2), { mode: 0o600 });
      if (job.status !== 'running') break;
      await new Promise(resolve => setTimeout(resolve, 2000));
    } while (Date.now() < deadline);
    if (record.job?.status === 'running') throw Error('Observation window ended; recover this same ID without resending.');
    const choices = nativeCampaignChoices(record.job);
    record.dispositions = Object.fromEntries(['execute', 'observe', 'exclude'].map(key => [key, choices.filter(c => c.check.disposition === key).length]));
    if (record.job.status !== 'completed') process.exitCode = 1;
  } catch (error) { record.status = 'verification_incomplete'; record.error = error.message; process.exitCode = 1; }
  finally {
    record.observedAt = new Date().toISOString();
    await writeFile(attemptPath, JSON.stringify(record, null, 2), { mode: 0o600 });
    console.log(JSON.stringify({ status: record.status, requestId: record.requestId, jobStatus: record.job?.status, budget: record.job?.budget, dispositions: record.dispositions, error: record.error, evidence: attemptPath }));
  }
}
