import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { chmod, link, lstat, mkdir, open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const BODY_LIMIT = 2000000, CONTENT_LIMIT = 200000, READ_TIMEOUT_MS = 15000;
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const fields = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));
const id = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,149}$/.test(value);
const short = (value, max) => typeof value === 'string' && value.length > 0 && value.length <= max;
const failure = (message, code) => Object.assign(new Error(message), { code });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const mask = '【已遮蔽】';

function parameters(value) {
  if (value === undefined) return undefined;
  if (!fields(value, ['reasoning_effort', 'thinking', 'response_format', 'reasoning'])
    || (value.reasoning_effort !== undefined && (typeof value.reasoning_effort !== 'string' || !/^[a-z][a-z0-9_-]{0,39}$/.test(value.reasoning_effort)))
    || (value.reasoning !== undefined && (!fields(value.reasoning, ['max_tokens']) || value.reasoning.max_tokens !== 4096 || Object.hasOwn(value, 'reasoning_effort') || Object.hasOwn(value, 'thinking')))
    || (value.thinking !== undefined && (!fields(value.thinking, ['type']) || !['enabled', 'disabled'].includes(value.thinking.type)))
    || (value.response_format !== undefined && (!fields(value.response_format, ['type']) || !['json_object', 'text'].includes(value.response_format.type)))) {
    throw failure('模型回执只接受已发送的思考与 JSON 格式选项，不能传入消息、请求头或其他配置。', 'invalid_receipt_parameters');
  }
  return structuredClone(value);
}

function validate(options) {
  const budgeted = fields(options.requestParameters?.reasoning, ['max_tokens']) && options.requestParameters.reasoning.max_tokens === 4096
    && !Object.hasOwn(options.requestParameters || {}, 'reasoning_effort') && !Object.hasOwn(options.requestParameters || {}, 'thinking');
  const qwenFocused = options.requestedModel === 'qwen3.8-max-2026-09-02' && options.stage === 'review'
    && options.maxOutputTokens === 12000 && (options.requestParameters?.reasoning_effort === 'none' && !Object.hasOwn(options.requestParameters, 'reasoning') || budgeted)
    && !Object.hasOwn(options.requestParameters || {}, 'thinking');
  if (Object.hasOwn(options.requestParameters || {}, 'reasoning') && (!qwenFocused || !budgeted)) throw failure('受限思考回执必须绑定 Qwen 的 4096/12000 专用参数。', 'invalid_receipt_binding');
  if (!fields(options, ['folder', 'batchId', 'callId', 'requestedModel', 'stage', 'round', 'messagesSha256', 'maxOutputTokens', 'apiKey', 'signal', 'requestParameters'])
    || typeof options.folder !== 'string' || !options.folder.trim() || !id(options.batchId) || !id(options.callId)
    || !short(options.requestedModel, 200) || !['generate', 'review'].includes(options.stage) || ![1, 2].includes(options.round)
    || !/^[a-f0-9]{64}$/.test(options.messagesSha256) || !Number.isInteger(options.maxOutputTokens) || options.maxOutputTokens < 1
    || options.maxOutputTokens > (options.stage === 'review' && (options.requestedModel === 'deepseek-v4-pro-0813' || options.requestedModel === 'qwen3.8-max-2026-09-02' && options.maxOutputTokens === 24000 && options.requestParameters?.reasoning_effort === 'xhigh') ? 24000 : options.stage === 'review' && options.requestedModel === 'deepseek-v4-flash-0731' ? 12000 : qwenFocused ? 12000 : 6000)
    || typeof options.apiKey !== 'string' || options.apiKey.length > 4000 || /[^\x21-\x7e]/.test(options.apiKey)
    || (options.signal !== undefined && !(options.signal instanceof AbortSignal))) {
    throw failure('模型回执的调用绑定不完整，已停止记录。', 'invalid_receipt_binding');
  }
  // IDs form paths. Reject, rather than place a known credential in a filename.
  if (options.apiKey && [options.folder, options.batchId, options.callId].some(value => value.includes(options.apiKey))) throw failure('模型回执路径不能包含凭证。', 'invalid_receipt_binding');
  return parameters(options.requestParameters);
}

/** Reads only the clone. A tee branch's cancel promise may wait on the original. */
async function boundedBody(copy, signal) {
  const chunks = [];
  let bytes = 0, observedBytes = 0, complete = false, readStatus = 'complete';
  const reader = copy.body?.getReader();
  if (!reader) return { bytes: Buffer.alloc(0), observedBytes: 0, complete: true, readStatus: 'no_body' };
  let timer, abort, stopped = false;
  const interruption = new Promise(resolve => {
    timer = setTimeout(() => resolve({ interrupt: 'read_timeout' }), READ_TIMEOUT_MS);
    abort = () => resolve({ interrupt: 'aborted' });
    if (signal?.aborted) abort(); else signal?.addEventListener('abort', abort, { once: true });
  });
  try {
    for (;;) {
      if (signal?.aborted) { readStatus = 'aborted'; break; }
      const next = await Promise.race([reader.read(), interruption]);
      if (next.interrupt) { readStatus = next.interrupt; break; }
      if (next.done) { complete = true; break; }
      if (!(next.value instanceof Uint8Array)) { readStatus = 'read_error'; break; }
      observedBytes += next.value.byteLength;
      const available = Math.min(BODY_LIMIT - bytes, next.value.byteLength);
      if (available > 0) { chunks.push(Buffer.from(next.value.subarray(0, available))); bytes += available; }
      if (observedBytes > BODY_LIMIT) { readStatus = 'over_limit'; break; }
    }
  } catch { readStatus = signal?.aborted ? 'aborted' : 'read_error'; }
  finally {
    stopped = !complete;
    clearTimeout(timer); signal?.removeEventListener('abort', abort);
    if (stopped) {
      // Do not await: original Response has not been consumed by the shared parser.
      void reader.cancel().catch(() => {});
    }
    try { reader.releaseLock(); } catch { /* An interrupted pending read will settle through cancellation. */ }
  }
  return { bytes: Buffer.concat(chunks), observedBytes, complete, readStatus };
}

async function privateDirectory(folder) {
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const info = await lstat(folder);
  if (!info.isDirectory() || info.isSymbolicLink()) throw failure('模型回执目录无效，已停止后续调用。', 'invalid_receipt_path');
  await chmod(folder, 0o700);
}

async function storeReceipt(folder, batchId, callId, receipt) {
  const root = resolve(folder), batch = resolve(root, batchId), path = resolve(batch, `${callId}.json`);
  await privateDirectory(root); await privateDirectory(batch);
  const temporary = resolve(batch, `.${callId}.${randomUUID()}.tmp`);
  let handle;
  try {
    handle = await open(temporary, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    await handle.writeFile(`${JSON.stringify(receipt, null, 2)}\n`, 'utf8');
    await handle.sync(); await handle.close(); handle = null;
    // Atomic publication with no replacement, including a duplicate symlink target.
    await link(temporary, path);
    const directory = await open(batch, constants.O_RDONLY);
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await handle?.close(); await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
  return path;
}

/**
 * Preserve final-output/token evidence before downstream parsing can fail.
 * This never fetches, retries, edits the budget, or consumes the original Response.
 */
export async function captureNativeModelResponse(response, options) {
  const requestParameters = validate(options);
  if (!(response instanceof Response)) throw failure('无法读取模型 HTTP 回执，已停止后续调用。', 'invalid_model_response');
  let copy;
  try { copy = response.clone(); } catch { throw failure('模型 HTTP 回执已被消费，无法独立保存。', 'model_response_not_cloneable'); }
  const captured = await boundedBody(copy, options.signal);
  const issues = [], missing = [], redactedFields = [];
  const scrub = (value, field) => {
    if (!options.apiKey || !value.includes(options.apiKey)) return value;
    if (!redactedFields.includes(field)) redactedFields.push(field);
    return value.split(options.apiKey).join(mask);
  };
  const readText = (value, field, limit) => {
    if (!short(value, limit)) { missing.push(field); if (value !== undefined && value !== null) issues.push(`invalid_${field}`); return null; }
    return scrub(value, field);
  };
  let data = null, jsonStatus = 'not_read_complete';
  if (captured.complete) {
    try {
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(captured.bytes));
      if (plain(value)) { data = value; jsonStatus = 'valid_object'; }
      else { jsonStatus = 'not_object'; issues.push('json_not_object'); }
    } catch { jsonStatus = 'invalid_json'; issues.push('invalid_json'); }
  } else issues.push(captured.readStatus);
  if (!response.ok) issues.push('http_error');
  const choice = plain(data?.choices?.[0]) ? data.choices[0] : null;
  const message = plain(choice?.message) ? choice.message : null;
  const reportedModel = readText(data?.model, 'reported_model', 200);
  const finishReason = readText(choice?.finish_reason, 'finish_reason', 80);
  // A differing string may be a documented snapshot alias. Identity acceptance
  // belongs to the caller; this receipt records only the observed difference.
  if (reportedModel !== null && reportedModel !== scrub(options.requestedModel, 'requested_model')) issues.push('reported_model_name_differs');
  if (finishReason === 'length') issues.push('output_truncated');
  else if (finishReason === 'content_filter') issues.push('content_filter');
  else if (finishReason !== null && finishReason !== 'stop') issues.push('non_stop_finish');
  const token = (value, field) => {
    if (!Number.isSafeInteger(value) || value < 0) { missing.push(field); if (value !== undefined && value !== null) issues.push(`invalid_${field}`); return null; }
    return value;
  };
  const usage = { stage: options.stage, promptTokens: token(data?.usage?.prompt_tokens, 'prompt_tokens'), completionTokens: token(data?.usage?.completion_tokens, 'completion_tokens') };
  if (usage.completionTokens > options.maxOutputTokens) issues.push('output_token_bound_exceeded');
  let finalContent = null, sourceCharacters = null, contentComplete = false;
  if (response.ok && typeof message?.content === 'string') {
    sourceCharacters = message.content.length;
    const redacted = scrub(message.content, 'final_content');
    finalContent = redacted.slice(0, CONTENT_LIMIT);
    contentComplete = redacted.length <= CONTENT_LIMIT;
    if (!contentComplete) issues.push('final_content_over_limit');
    if (!message.content.trim()) issues.push('empty_final_content');
  } else {
    missing.push('final_content');
    if (!response.ok) issues.push('http_error_content_not_archived');
    else if (message?.content !== undefined && message?.content !== null) issues.push('non_text_final_content');
  }
  const refusal = message ? typeof message.refusal === 'string' ? !!message.refusal.trim() : message.refusal === null || message.refusal === undefined ? false : null : null;
  if (refusal === true) issues.push('refusal');
  const errorMetadata = !response.ok && plain(data?.error) ? {
    type: typeof data.error.type === 'string' ? scrub(data.error.type, 'error_type').slice(0, 100) : null,
    code: typeof data.error.code === 'string' ? scrub(data.error.code, 'error_code').slice(0, 100) : null,
  } : undefined;
  const storedParameters = requestParameters === undefined ? undefined : Object.fromEntries(Object.entries(requestParameters).map(([key, value]) => [key,
    key === 'reasoning' ? { max_tokens: value.max_tokens } : typeof value === 'string' ? scrub(value, `request_parameters.${key}`) : { type: scrub(value.type, `request_parameters.${key}.type`) }]));
  const receipt = {
    schema: 'shijinshi.native-model-receipt.v1', capturedAt: new Date().toISOString(),
    binding: { batchId: options.batchId, callId: options.callId, requestedModel: scrub(options.requestedModel, 'requested_model'),
      stage: options.stage, round: options.round, messagesSha256: options.messagesSha256, maxOutputTokens: options.maxOutputTokens },
    ...(storedParameters ? { requestParameters: storedParameters } : {}),
    http: { status: response.status, ok: response.ok },
    body: { complete: captured.complete, readStatus: captured.readStatus, limitBytes: BODY_LIMIT,
      capturedBytes: captured.bytes.byteLength, observedBytes: captured.observedBytes,
      byteLength: captured.complete ? captured.bytes.byteLength : null,
      sha256: captured.complete ? hash(captured.bytes) : null,
      prefixSha256: captured.complete || !captured.bytes.byteLength ? null : hash(captured.bytes),
      digestScope: captured.complete ? 'full_http_body' : captured.bytes.byteLength ? 'captured_prefix_only' : 'unavailable', jsonStatus },
    response: { reportedModel, finishReason, usage, finalContent, refusal,
      content: { complete: contentComplete, sourceCharacters, storedCharacters: finalContent?.length ?? 0, redacted: redactedFields.includes('final_content') },
      ...(errorMetadata ? { errorMetadata } : {}) },
    issues, missing,
    redaction: { applied: redactedFields.length > 0, fields: redactedFields },
  };
  if (receipt.redaction.applied) issues.push('api_key_redacted');
  const path = await storeReceipt(options.folder, options.batchId, options.callId, receipt);
  return { receipt, usage, reportedModel, path };
}
