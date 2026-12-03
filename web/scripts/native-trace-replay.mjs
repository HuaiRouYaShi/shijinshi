import { archivedWorkspacePath } from './archived-workspace-path.mjs';
import { createHash } from 'node:crypto';
import { lstat, readFile as readOriginalFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { nativeModelIdentityMatches } from '../lib/native-model-identity.ts';
import { stableJSON } from '../lib/review.ts';

const digest = value => createHash('sha256').update(value).digest('hex');
const hashJSON = value => digest(stableJSON(value));
const hash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const integer = value => Number.isSafeInteger(value) && value >= 0;
const plain = value => value && typeof value === 'object' && !Array.isArray(value);
const fail = message => { throw Object.assign(Error(message), { code: 'model_response_integrity_failed', replayFailure: true }); };
async function archive(path) {
  const info = await lstat(path);
  if (!info.isFile() || info.isSymbolicLink() || info.size > 20000000) fail('Replay archive is not a bounded regular file.');
  const bytes = await readFile(path);
  return { path: resolve(path), sha256: digest(bytes), value: JSON.parse(bytes.toString('utf8')) };
}
const binding = prepared => ({ sourcePath: prepared.sourcePath, sourceSha256: prepared.sourceSha256, nativeRunIds: prepared.nativeRunIds,
  serviceFiles: prepared.serviceFiles, model: prepared.model, base: prepared.base, promptVersion: prepared.promptVersion,
  maxOutputTokens: prepared.maxOutputTokens, thinking: prepared.thinking || 'disabled', phaseProtocol: prepared.phaseProtocol });
async function verifyCurrent(current) {
  if (!hash(current.sourceSha256) || !Array.isArray(current.nativeRunIds) || current.nativeRunIds.length !== 19 || new Set(current.nativeRunIds).size !== 19
    || !Array.isArray(current.serviceFiles) || !current.serviceFiles.length || new Set(current.serviceFiles.map(file => file.path)).size !== current.serviceFiles.length) fail('Replay requires the complete 19-run source and explicit service hashes.');
  const source = await readFile(current.sourcePath);
  if (digest(source) !== current.sourceSha256) fail('Replay source bytes changed.');
  const runs = JSON.parse(source.toString('utf8'))?.backup?.nativeRuns;
  if (!Array.isArray(runs) || runs.length !== 19 || stableJSON(runs.map(run => run.id)) !== stableJSON(current.nativeRunIds)) fail('Replay source does not contain the same ordered 19 original runs.');
  for (const file of current.serviceFiles) {
    if (!hash(file.sha256) || !/\.(?:ts|mjs)$/.test(file.path) || digest(await readFile(file.path)) !== file.sha256) fail('Replay service file changed.');
  }
}
function validateReceipt(receipt, call, requestId, model) {
  const b = receipt.binding, body = receipt.body, response = receipt.response, content = response?.content;
  if (receipt.schema !== 'shijinshi.native-model-receipt.v1' || !b || b.batchId !== requestId || b.callId !== call.callId
    || b.requestedModel !== model || b.messagesSha256 !== call.messagesSha256 || b.maxOutputTokens !== call.maxOutputTokens || b.stage !== call.stage || b.round !== call.round
    || receipt.http?.status !== 200 || receipt.http?.ok !== true || call.httpStatus !== 200 || !call.httpDispatched
    || !body?.complete || body.readStatus !== 'complete' || body.digestScope !== 'full_http_body' || body.jsonStatus !== 'valid_object' || !hash(body.sha256)
    || !integer(body.byteLength) || body.byteLength === 0 || body.byteLength !== body.capturedBytes || body.byteLength !== body.observedBytes
    || !content?.complete || content.redacted !== false || receipt.redaction?.applied !== false || receipt.redaction.fields?.length !== 0
    || response.finishReason !== 'stop' || call.finishReason !== 'stop' || response.refusal !== false
    || typeof response.finalContent !== 'string' || !response.finalContent.trim() || response.finalContent.length > 200000
    || response.finalContent.length !== content.storedCharacters || content.storedCharacters !== content.sourceCharacters
    || !nativeModelIdentityMatches(model, response.reportedModel) || response.reportedModel !== call.reportedModel
    || !Array.isArray(receipt.missing) || receipt.missing.length || !Array.isArray(receipt.issues) || receipt.issues.some(issue => issue !== 'reported_model_name_differs')
    || !plain(receipt.requestParameters) || Object.keys(receipt.requestParameters).some(key => !['reasoning_effort', 'response_format'].includes(key))
    || !['none', 'high'].includes(receipt.requestParameters.reasoning_effort) || stableJSON(receipt.requestParameters.response_format) !== stableJSON({ type: 'json_object' })) fail('Replay receipt identity, completeness or credential handling did not verify.');
  let parsed; try { parsed = JSON.parse(response.finalContent); } catch { fail('Replay final content is not complete JSON.'); }
  if (!plain(parsed)) fail('Replay final content must be an object; its analysis is revalidated by the service.');
  const usage = response.usage;
  if (!integer(usage?.promptTokens) || !integer(usage?.completionTokens) || usage.promptTokens !== call.usage?.promptTokens
    || usage.completionTokens !== call.usage?.completionTokens || usage.promptTokens > call.inputTokenBound || usage.completionTokens > call.maxOutputTokens) fail('Replay usage does not match the original receipt and reservation.');
}

/** Read-only preparation. No old acceptance flag is promoted or changed. */
export async function prepareNativeTraceReplay({ preparedPath, attemptPath, budgetPath, current, approvedServiceChanges = [], responseCount = 6 }) {
  if (!Number.isSafeInteger(responseCount) || responseCount < 1 || responseCount > 6) fail('Replay is limited to an explicit prefix of at most six responses.');
  const prepared = await archive(preparedPath), attempt = await archive(attemptPath), budget = await archive(budgetPath);
  const p = prepared.value, a = attempt.value, book = budget.value;
  if (!uuid(p.requestId) || p.preparedSha256 !== hashJSON(Object.fromEntries(Object.entries(p).filter(([key]) => key !== 'preparedSha256')))
    || a.requestId !== p.requestId || a.preparedSha256 !== p.preparedSha256 || a.sourceSha256 !== p.sourceSha256
    || a.status !== 'failed' || !a.finishedAt || a.analysisCompleted !== false || a.sourceRunCount !== 19
    || book.batchId !== p.requestId || book.model !== p.model || !Array.isArray(book.calls) || book.calls.length < responseCount
    || a.paidHttpRequests !== book.calls.filter(call => call.httpDispatched).length || new Set(book.calls.map(call => call.callId)).size !== book.calls.length) fail('Replay source attempt or budget binding is incomplete.');
  const old = binding(p), now = binding(current);
  const { serviceFiles: oldFiles, sourcePath: oldPath, ...oldFacts } = old;
  const { serviceFiles: newFiles, sourcePath: newPath, ...newFacts } = now;
  if (!oldPath || !newPath || stableJSON(oldFacts) !== stableJSON(newFacts) || oldFiles.length !== newFiles.length) fail('Replay source, model, protocol or evidence set changed.');
  const changes = [];
  for (const [index, file] of oldFiles.entries()) {
    const fresh = newFiles[index];
    if (archivedWorkspacePath(file.path) !== archivedWorkspacePath(fresh.path)) fail('Replay service file list changed.');
    if (file.sha256 === fresh.sha256) continue;
    const approval = approvedServiceChanges.find(item => archivedWorkspacePath(item.path) === archivedWorkspacePath(file.path) && item.previousSha256 === file.sha256 && item.currentSha256 === fresh.sha256);
    if (!approval || typeof approval.reason !== 'string' || !approval.reason.trim() || typeof approval.approvalSource !== 'string' || !approval.approvalSource.trim()) fail('Replay requires explicit approval for each exact service hash change.');
    changes.push(structuredClone(approval));
  }
  if (approvedServiceChanges.length !== changes.length) fail('Replay service-change approval does not exactly match the changed files.');
  await verifyCurrent(now);
  const receipts = [];
  for (const [index, call] of book.calls.slice(0, responseCount).entries()) {
    if (!uuid(call.callId) || !hash(call.messagesSha256) || !integer(call.inputBytes) || !integer(call.inputTokenBound) || call.inputTokenBound !== call.inputBytes + 4096
      || !integer(call.maxOutputTokens) || !['received', 'failed'].includes(call.status) || !['accepted', 'rejected', 'unavailable'].includes(call.analysisState)) fail('Replay prefix contains an unresolved or invalid original call.');
    const expectedPath = resolve(dirname(dirname(dirname(budgetPath))), 'responses', p.requestId, `${call.callId}.json`);
    if (resolve(call.receiptPath || '.') !== expectedPath) fail('Replay receipt path is outside its original call archive.');
    const saved = await archive(expectedPath); validateReceipt(saved.value, call, p.requestId, p.model);
    receipts.push({ index: index + 1, sourceRequestId: p.requestId, sourceCallId: call.callId, receiptPath: saved.path, receiptSha256: saved.sha256,
      originalHttpBodySha256: saved.value.body.sha256, messagesSha256: call.messagesSha256, inputBytes: call.inputBytes,
      maxOutputTokens: call.maxOutputTokens, requestParameters: saved.value.requestParameters,
      reportedModel: saved.value.response.reportedModel, usage: { promptTokens: call.usage.promptTokens, completionTokens: call.usage.completionTokens },
      originalServiceStage: call.serviceStage, originalStatus: call.status, originalAnalysisState: call.analysisState,
      originalErrorCode: call.errorCode, capturedAt: saved.value.capturedAt, originalCall: call });
  }
  const manifest = { schema: 'shijinshi.native-trace-replay.v1', sourceRequestId: p.requestId,
    sourcePrepared: { path: prepared.path, sha256: prepared.sha256 }, sourceAttempt: { path: attempt.path, sha256: attempt.sha256 }, sourceBudget: { path: budget.path, sha256: budget.sha256 },
    currentBinding: now, originalBinding: old, approvedServiceChanges: changes, responseCount, receipts,
    reconstruction: { kind: 'saved_parser_fields', originalHttpBodyBytesAvailable: false,
      note: 'Reconstruct the transport envelope from archived finalContent, reportedModel, finishReason and usage. Original HTTP body bytes were not stored; the reconstructed envelope is not a byte replay or a new model response. Original rejected/unavailable analysis is revalidated, not retroactively accepted.' },
    paidHttpRequests: 0, targetCalls: 0, modifiesSourceArchives: false };
  return { ...manifest, manifestSha256: hashJSON(manifest) };
}

/** Exact sequential match; a mismatch fails instead of silently sending a paid replacement. */
export async function openNativeTraceReplay(manifest) {
  if (!manifest || manifest.schema !== 'shijinshi.native-trace-replay.v1' || manifest.manifestSha256 !== hashJSON(Object.fromEntries(Object.entries(manifest).filter(([key]) => key !== 'manifestSha256')))) fail('Replay manifest integrity failed.');
  await verifyCurrent(manifest.currentBinding);
  for (const source of [manifest.sourcePrepared, manifest.sourceAttempt, manifest.sourceBudget]) if ((await archive(source.path)).sha256 !== source.sha256) fail('Original replay source changed after preparation.');
  let used = 0;
  return {
    consumed: () => used,
    assertConsumed() { if (used !== manifest.responseCount) fail('The service did not consume the complete declared replay prefix.'); },
    async take(body) {
      if (used === manifest.responseCount) return null;
      const item = manifest.receipts[used];
      if (Object.keys(body).some(key => !['model', 'messages', 'max_tokens', 'stream', 'response_format', 'reasoning_effort'].includes(key))
        || body.model !== manifest.currentBinding.model || body.stream !== false || body.max_tokens !== item.maxOutputTokens
        || digest(JSON.stringify(body.messages)) !== item.messagesSha256 || Buffer.byteLength(JSON.stringify(body.messages)) !== item.inputBytes
        || stableJSON({ reasoning_effort: body.reasoning_effort, response_format: body.response_format }) !== stableJSON(item.requestParameters)) fail(`Replay request ${used + 1} differs from its original model/messages/parameters; no replacement request was sent.`);
      const saved = await archive(item.receiptPath);
      if (saved.sha256 !== item.receiptSha256) fail('Replay receipt bytes changed after preparation.');
      validateReceipt(saved.value, item.originalCall, item.sourceRequestId, manifest.currentBinding.model);
      const response = saved.value.response;
      used++;
      return { response: Response.json({ model: response.reportedModel, choices: [{ finish_reason: response.finishReason, message: { content: response.finalContent } }],
        usage: { prompt_tokens: response.usage.promptTokens, completion_tokens: response.usage.completionTokens } }),
      provenance: { source: 'replayed_archived_receipt', reconstructedTransport: true, newPaidHttpRequest: false,
        sourceRequestId: item.sourceRequestId, sourceCallId: item.sourceCallId, receiptPath: item.receiptPath, receiptSha256: item.receiptSha256,
        originalHttpBodySha256: item.originalHttpBodySha256, reportedModel: item.reportedModel, usage: structuredClone(item.usage),
        originalServiceStage: item.originalServiceStage, originalStatus: item.originalStatus, originalAnalysisState: item.originalAnalysisState,
        note: manifest.reconstruction.note } };
    },
  };
}

function readFile(path, ...options) { return readOriginalFile(archivedWorkspacePath(path), ...options); }
