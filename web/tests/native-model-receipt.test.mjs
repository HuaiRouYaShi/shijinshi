import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, readdir, rm, stat, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { captureNativeModelResponse } from '../scripts/native-model-receipt.mjs';

// Deliberately not credential-shaped: these tests assert the key never reaches
// stored receipts, and the submission packer scans the archive for real keys.
const apiKey = 'sk-test-placeholder';
const model = 'deepseek-v4-pro-0813';
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const responseBody = (changes = {}) => ({ model, choices: [{ finish_reason: 'stop', message: { role: 'assistant', content: '{"cases":[]}', reasoning_content: 'private internal reasoning', thinking: 'private internal thinking' } }], usage: { prompt_tokens: 2020, completion_tokens: 1200 }, ...changes });
async function fixture(t, overrides = {}) {
  const folder = await mkdtemp(join(tmpdir(), 'shijinshi-native-receipt-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  return { folder, batchId: 'batch-01', callId: 'call-01', requestedModel: model, stage: 'generate', round: 1, messagesSha256: 'a'.repeat(64), maxOutputTokens: 3000, apiKey, ...overrides };
}

test('captures original final text and token metadata while leaving original HTTP response usable', async t => {
  const options = await fixture(t);
  const raw = JSON.stringify(responseBody());
  const response = new Response(raw, { headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}`, 'x-private-info': 'private header value' } });
  const { receipt, usage, reportedModel, path } = await captureNativeModelResponse(response, options);
  assert.equal(response.bodyUsed, false);
  assert.equal(await response.text(), raw);
  assert.equal(reportedModel, model);
  assert.deepEqual(usage, { stage: 'generate', promptTokens: 2020, completionTokens: 1200 });
  assert.equal(receipt.body.sha256, digest(raw));
  assert.equal(receipt.body.prefixSha256, null);
  assert.equal(receipt.body.complete, true);
  assert.equal(receipt.response.finalContent, '{"cases":[]}');
  assert.equal(receipt.response.finishReason, 'stop');
  assert.equal(receipt.response.content.complete, true);
  assert.equal(receipt.redaction.applied, false);
  const stored = await readFile(path, 'utf8');
  for (const forbidden of [apiKey, 'Authorization', 'private header value', 'reasoning_content', 'private internal reasoning', 'private internal thinking']) assert.equal(stored.includes(forbidden), false, forbidden);
  assert.deepEqual(JSON.parse(stored), receipt);
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  assert.equal((await stat(options.folder)).mode & 0o777, 0o700);
  assert.equal((await stat(join(options.folder, options.batchId))).mode & 0o777, 0o700);
});

test('Flash binds 12000 and dedicated Pro review binds up to24000; generation and other models keep 6000 bound', async t => {
  const options = await fixture(t, { requestedModel: 'deepseek-v4-flash-0731', stage: 'review', maxOutputTokens: 12000,
    requestParameters: { reasoning_effort: 'high', response_format: { type: 'json_object' } } });
  const raw = responseBody({ model: 'deepseek-v4-flash-0731', usage: { prompt_tokens: 2020, completion_tokens: 11000 } });
  const result = await captureNativeModelResponse(Response.json(raw), options);
  assert.equal(result.receipt.binding.maxOutputTokens, 12000); assert.equal(result.usage.completionTokens, 11000);
  assert.equal(result.receipt.requestParameters.reasoning_effort, 'high'); assert.equal(result.receipt.issues.includes('output_token_bound_exceeded'), false);
  const saved = await readFile(result.path, 'utf8'); assert.equal(saved.includes('private internal reasoning'), false); assert.equal(saved.includes('private internal thinking'), false);
  await assert.rejects(captureNativeModelResponse(Response.json(raw), { ...options, callId: 'too-large', maxOutputTokens: 12001 }), /绑定/);
  await assert.rejects(captureNativeModelResponse(Response.json(raw), { ...options, callId: 'abc-stays-bounded', requestedModel: 'qwen3.8-max-2026-09-02', maxOutputTokens: 12000 }), /绑定/);
  const proOptions = { ...options, callId: 'pro-report', requestedModel: 'deepseek-v4-pro-0813' };
  const pro = await captureNativeModelResponse(Response.json(responseBody({ model: proOptions.requestedModel, usage: { prompt_tokens: 2020, completion_tokens: 11000 } })), proOptions);
  assert.equal(pro.receipt.binding.maxOutputTokens, 12000); assert.equal(pro.usage.completionTokens, 11000);
  const pro24 = await captureNativeModelResponse(Response.json(responseBody({ model: proOptions.requestedModel, usage: { prompt_tokens: 2020, completion_tokens: 23000 } })), { ...proOptions, callId: 'pro-report-24', maxOutputTokens: 24000 });
  assert.equal(pro24.receipt.binding.maxOutputTokens, 24000); assert.equal(pro24.usage.completionTokens, 23000);
  await assert.rejects(captureNativeModelResponse(Response.json(raw), { ...proOptions, callId: 'pro-generate', stage: 'generate' }), /绑定/);
  await assert.rejects(captureNativeModelResponse(Response.json(raw), { ...proOptions, callId: 'pro-too-large', maxOutputTokens: 24001 }), /绑定/);
});

test('bad JSON with HTTP 200 retains body identity and HTTP status without invented model or token values', async t => {
  const options = await fixture(t);
  const raw = '{"model":"glm-5.3","choices":';
  const response = new Response(raw);
  const result = await captureNativeModelResponse(response, options);
  assert.equal(result.receipt.http.status, 200);
  assert.equal(result.receipt.body.sha256, digest(raw));
  assert.equal(result.receipt.body.jsonStatus, 'invalid_json');
  assert.equal(result.reportedModel, null);
  assert.deepEqual(result.usage, { stage: 'generate', promptTokens: null, completionTokens: null });
  assert.ok(result.receipt.issues.includes('invalid_json'));
  assert.ok(result.receipt.missing.includes('final_content'));
  assert.equal(await response.text(), raw);
  assert.equal((await readFile(result.path, 'utf8')).includes(raw), false);
});

test('batched Pro receipt binds exact 8000 output and low thinking without storing reasoning text', async t => {
  const options = await fixture(t, { stage: 'review', maxOutputTokens: 8000, requestParameters: { reasoning_effort: 'low', thinking: { type: 'enabled' }, response_format: { type: 'json_object' } } });
  const result = await captureNativeModelResponse(Response.json(responseBody({ usage: { prompt_tokens: 80000, completion_tokens: 8001 } })), options);
  assert.equal(result.receipt.binding.maxOutputTokens, 8000); assert.deepEqual(result.receipt.requestParameters, options.requestParameters);
  assert.ok(result.receipt.issues.includes('output_token_bound_exceeded')); assert.equal(result.usage.completionTokens, 8001);
  assert.equal((await readFile(result.path, 'utf8')).includes('private internal reasoning'), false);
});

test('finish length, model mismatch and refusal are preserved as facts even when downstream rejects them', async t => {
  const options = await fixture(t);
  const raw = responseBody({ model: 'qwen3.8-max', choices: [{ finish_reason: 'length', message: { content: '{"partial":', refusal: 'I cannot comply.' } }], usage: { prompt_tokens: 25, completion_tokens: 3000 } });
  const result = await captureNativeModelResponse(new Response(JSON.stringify(raw)), options);
  assert.equal(result.reportedModel, 'qwen3.8-max');
  assert.equal(result.receipt.response.finalContent, '{"partial":');
  assert.equal(result.receipt.response.finishReason, 'length');
  assert.equal(result.receipt.response.refusal, true);
  assert.equal(result.usage.completionTokens, 3000);
  assert.deepEqual(result.receipt.issues.sort(), ['output_truncated', 'refusal', 'reported_model_name_differs']);
});

test('HTTP errors never store their body or message, only bounded error codes and available metadata', async t => {
  const options = await fixture(t);
  const raw = JSON.stringify({ error: { type: 'authentication_error', code: `bad-${apiKey}`, message: `Do not save this response body ${apiKey}` },
    model, choices: [{ finish_reason: 'content_filter', message: { content: 'This HTTP error content must not be stored.' } }], usage: { prompt_tokens: 3, completion_tokens: 0 } });
  const result = await captureNativeModelResponse(new Response(raw, { status: 401 }), options);
  assert.equal(result.receipt.http.ok, false);
  assert.equal(result.receipt.response.finalContent, null);
  assert.equal(result.usage.promptTokens, 3);
  assert.equal(result.usage.completionTokens, 0);
  assert.equal(result.receipt.body.sha256, digest(raw));
  assert.ok(result.receipt.issues.includes('http_error'));
  assert.ok(result.receipt.issues.includes('http_error_content_not_archived'));
  const stored = await readFile(result.path, 'utf8');
  for (const forbidden of [apiKey, 'Do not save this response body', 'This HTTP error content must not be stored.']) assert.equal(stored.includes(forbidden), false);
  assert.equal(result.receipt.response.errorMetadata.code, 'bad-【已遮蔽】');
  assert.equal(result.receipt.redaction.applied, true);
});

test('known secret is redacted in every stored response string before limits are applied', async t => {
  const options = await fixture(t);
  const content = `前文 ${apiKey} 后文 ${apiKey}`;
  const raw = JSON.stringify(responseBody({ model: `reported-${apiKey}`, choices: [{ finish_reason: `done-${apiKey}`, message: { content } }] }));
  const { receipt, path } = await captureNativeModelResponse(new Response(raw), options);
  assert.equal(receipt.response.finalContent, '前文 【已遮蔽】 后文 【已遮蔽】');
  assert.ok(receipt.redaction.fields.includes('final_content'));
  assert.ok(receipt.redaction.fields.includes('reported_model'));
  assert.ok(receipt.redaction.fields.includes('finish_reason'));
  assert.equal(receipt.response.content.redacted, true);
  assert.equal(receipt.body.sha256, digest(raw));
  assert.equal((await readFile(path, 'utf8')).includes(apiKey), false);
});

test('oversized body returns promptly without awaiting tee cancellation and marks only a prefix hash', async t => {
  const options = await fixture(t);
  const raw = JSON.stringify(responseBody({ extra: 'x'.repeat(2000100) }));
  const response = new Response(raw);
  const before = Date.now();
  const result = await captureNativeModelResponse(response, options);
  assert.ok(Date.now() - before < 5000, 'clone cancellation must not wait for untouched original');
  assert.equal(result.receipt.body.complete, false);
  assert.equal(result.receipt.body.readStatus, 'over_limit');
  assert.equal(result.receipt.body.sha256, null);
  assert.equal(result.receipt.body.digestScope, 'captured_prefix_only');
  assert.equal(result.receipt.body.prefixSha256, digest(Buffer.from(raw).subarray(0, 2000000)));
  assert.equal(result.receipt.body.capturedBytes, 2000000);
  assert.equal(result.reportedModel, null);
  assert.equal(result.usage.promptTokens, null);
  assert.equal(result.receipt.response.finalContent, null);
  assert.equal(await response.text(), raw);
});

test('long final content is explicitly partial and a key crossing the cut is fully masked first', async t => {
  const options = await fixture(t);
  const content = 'x'.repeat(199995) + apiKey + 'y'.repeat(30);
  const result = await captureNativeModelResponse(new Response(JSON.stringify(responseBody({ choices: [{ finish_reason: 'stop', message: { content } }] }))), options);
  assert.equal(result.receipt.body.complete, true);
  assert.equal(result.receipt.response.finalContent.length, 200000);
  assert.equal(result.receipt.response.content.complete, false);
  assert.equal(result.receipt.response.content.sourceCharacters, content.length);
  assert.ok(result.receipt.response.finalContent.endsWith('【已遮蔽】'));
  assert.ok(result.receipt.issues.includes('final_content_over_limit'));
  assert.equal((await readFile(result.path, 'utf8')).includes('sk-fi'), false);
});

test('stream errors and aborts preserve available metadata without consuming or blocking original stream', async t => {
  const options = await fixture(t);
  const stream = new ReadableStream({ start(controller) { controller.error(new Error(`Do not archive internal stream error ${apiKey}`)); } });
  const result = await captureNativeModelResponse(new Response(stream), options);
  assert.equal(result.receipt.body.readStatus, 'read_error');
  assert.equal(result.receipt.body.sha256, null);
  assert.equal(result.usage.promptTokens, null);
  assert.equal((await readFile(result.path, 'utf8')).includes('Do not archive internal stream error'), false);
  const abortOptions = await fixture(t, { callId: 'aborted', signal: AbortSignal.abort(new Error('private cancellation reason')) });
  const response = new Response(JSON.stringify(responseBody()));
  const aborted = await captureNativeModelResponse(response, abortOptions);
  assert.equal(aborted.receipt.body.readStatus, 'aborted');
  assert.equal(aborted.receipt.body.digestScope, 'unavailable');
  assert.equal(response.bodyUsed, false);
  await response.text();
});

test('a stalled body has a bounded receipt timeout and does not wait for untouched original tee branch', async t => {
  const options = await fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const response = new Response(new ReadableStream({ start() {} }));
  const pending = captureNativeModelResponse(response, options);
  t.mock.timers.tick(15001);
  const result = await pending;
  assert.equal(result.receipt.body.readStatus, 'read_timeout');
  assert.equal(result.receipt.body.sha256, null);
  assert.equal(result.receipt.body.digestScope, 'unavailable');
  assert.equal(result.usage.promptTokens, null);
  assert.equal(response.bodyUsed, false);
  void response.body.cancel().catch(() => {});
});

test('duplicate call ID cannot overwrite prior receipt, and invalid destination/I/O failures reject', async t => {
  const options = await fixture(t);
  const first = await captureNativeModelResponse(new Response(JSON.stringify(responseBody())), options);
  const saved = await readFile(first.path, 'utf8');
  await assert.rejects(captureNativeModelResponse(new Response(JSON.stringify(responseBody({ model: 'different' }))), options), { code: 'EEXIST' });
  assert.equal(await readFile(first.path, 'utf8'), saved);
  assert.deepEqual(await readdir(join(options.folder, options.batchId)), ['call-01.json']);
  const blocker = join(options.folder, 'not-a-directory'); await writeFile(blocker, 'blocked');
  await assert.rejects(captureNativeModelResponse(new Response('{}'), { ...options, folder: blocker }));
  const destination = join(options.folder, 'real'); await mkdir(destination);
  const linked = join(options.folder, 'linked'); await symlink(destination, linked);
  await assert.rejects(captureNativeModelResponse(new Response('{}'), { ...options, folder: linked }), { code: 'invalid_receipt_path' });
});

test('missing or malformed usage remains unknown, and non-object bodies do not fabricate metadata', async t => {
  const options = await fixture(t);
  const result = await captureNativeModelResponse(new Response(JSON.stringify(responseBody({ usage: { prompt_tokens: '123', completion_tokens: -1 } }))), options);
  assert.deepEqual(result.usage, { stage: 'generate', promptTokens: null, completionTokens: null });
  assert.ok(result.receipt.issues.includes('invalid_prompt_tokens'));
  const array = await captureNativeModelResponse(new Response('[{"model":"x"}]'), { ...options, callId: 'array' });
  assert.equal(array.receipt.body.jsonStatus, 'not_object'); assert.equal(array.reportedModel, null);
  assert.equal(array.receipt.response.finalContent, null);
});

test('actual request parameter snapshot only accepts bounded thinking, effort and response format', async t => {
  const options = await fixture(t);
  const requestParameters = { reasoning_effort: 'none', thinking: { type: 'disabled' }, response_format: { type: 'json_object' } };
  const result = await captureNativeModelResponse(new Response(JSON.stringify(responseBody())), { ...options, requestParameters });
  assert.deepEqual(result.receipt.requestParameters, requestParameters);
  requestParameters.thinking.type = 'enabled';
  assert.equal(result.receipt.requestParameters.thinking.type, 'disabled');
  const bad = [{ headers: { Authorization: apiKey } }, { messages: [] }, { thinking: { type: 'enabled', budget_tokens: 3000 } }, { response_format: { type: 'json_schema', json_schema: {} } }, { reasoning_effort: 'x'.repeat(41) }];
  for (const requestParameters of bad) await assert.rejects(captureNativeModelResponse(new Response('{}'), { ...options, callId: 'rejected', requestParameters }), { code: 'invalid_receipt_parameters' });
});

test('binding and consumed-response errors fail explicitly without creating a misleading receipt', async t => {
  const options = await fixture(t);
  for (const overrides of [{ callId: '../escape' }, { requestedModel: '' }, { round: 3 }, { stage: 'target' }, { messagesSha256: '' }, { maxOutputTokens: 6001 }, { callId: apiKey }]) {
    await assert.rejects(captureNativeModelResponse(new Response('{}'), { ...options, ...overrides }), { code: 'invalid_receipt_binding' });
  }
  const response = new Response('{}'); await response.text();
  await assert.rejects(captureNativeModelResponse(response, options), { code: 'model_response_not_cloneable' });
  assert.deepEqual(await readdir(options.folder), []);
});

test('only explicit Qwen semantic xhigh 24000 receipts gain the long output allowance; old ABC remains bounded', async t => {
  const options = await fixture(t, { requestedModel: 'qwen3.8-max-2026-09-02', stage: 'review', maxOutputTokens: 24000,
    requestParameters: { reasoning_effort: 'xhigh', response_format: { type: 'json_object' } } });
  const response = () => Response.json(responseBody({ model: options.requestedModel, usage: { prompt_tokens: 130000, completion_tokens: 20000 } }));
  const captured = await captureNativeModelResponse(response(), options); assert.equal(captured.receipt.binding.maxOutputTokens, 24000); assert.equal(captured.usage.completionTokens, 20000);
  for (const changes of [{ stage: 'generate' }, { maxOutputTokens: 24001 }, { maxOutputTokens: 12000 }, { requestParameters: { reasoning_effort: 'none' } }, { requestedModel: 'glm-5.3' }])
    await assert.rejects(captureNativeModelResponse(response(), { ...options, ...changes, callId: 'reject' }), /绑定/);
});

test('Pro review captures explicit non-thinking parameters and exact usage without altering historical high mode', async t => {
  const options = await fixture(t, { stage: 'review', maxOutputTokens: 24000, requestParameters: { reasoning_effort: 'none', thinking: { type: 'disabled' }, response_format: { type: 'json_object' } } });
  const captured = await captureNativeModelResponse(Response.json(responseBody({ usage: { prompt_tokens: 120000, completion_tokens: 1000 } })), options);
  assert.deepEqual(captured.receipt.requestParameters, options.requestParameters); assert.equal(captured.usage.completionTokens, 1000); assert.equal(captured.receipt.binding.maxOutputTokens, 24000);
});


test('Qwen focused 12k none retains exact wire options and refuses a borrowed DeepSeek thinking field', async t => {
  const options = await fixture(t, { requestedModel: 'qwen3.8-max-2026-09-02', stage: 'review', maxOutputTokens: 12000,
    requestParameters: { reasoning_effort: 'none', response_format: { type: 'json_object' } } });
  const response = () => Response.json(responseBody({ model: 'qwen3.8-max-0902', usage: { prompt_tokens: 100, completion_tokens: 200 } }));
  const result = await captureNativeModelResponse(response(), options);
  assert.equal(result.reportedModel, 'qwen3.8-max-0902'); assert.deepEqual(result.receipt.requestParameters, options.requestParameters);
  for (const patch of [{ stage: 'generate' }, { maxOutputTokens: 24000 }, { maxOutputTokens: 12001 },
    ...['enabled', 'disabled'].map(type => ({ requestParameters: { ...options.requestParameters, thinking: { type } } }))])
    await assert.rejects(captureNativeModelResponse(response(), { ...options, ...patch, callId: 'reject-focused' }), /绑定/);
});

test('Qwen 4096 reasoning budget is preserved alone and cannot expand other model or output allowances', async t => {
  const options = await fixture(t, { requestedModel: 'qwen3.8-max-2026-09-02', stage: 'review', maxOutputTokens: 12000,
    requestParameters: { reasoning: { max_tokens: 4096 }, response_format: { type: 'json_object' } } });
  const response = () => Response.json(responseBody({ model: 'qwen3.8-max-0902', usage: { prompt_tokens: 300, completion_tokens: 4097 } }));
  const captured = await captureNativeModelResponse(response(), options); assert.deepEqual(captured.receipt.requestParameters, options.requestParameters);
  for (const patch of [{ requestedModel: 'deepseek-v4-pro-0813' }, { stage: 'generate' }, { maxOutputTokens: 24000 },
    { requestParameters: { reasoning: { max_tokens: 4097 } } }, { requestParameters: { reasoning: { max_tokens: 4096, effort: 'low' } } },
    { requestParameters: { ...options.requestParameters, reasoning_effort: 'none' } }, { requestParameters: { ...options.requestParameters, thinking: { type: 'enabled' } } }])
    await assert.rejects(captureNativeModelResponse(response(), { ...options, ...patch, callId: 'invalid-budget' }), /绑定|受限思考/);
});
