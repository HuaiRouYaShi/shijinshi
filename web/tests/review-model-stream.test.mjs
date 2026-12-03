import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { consumeCompleteModelStream, MODEL_STREAM_LIMITS, modelStreamFailureMessage } from '../scripts/review-model-stream.mjs';
import { callReviewModel } from '../scripts/model-review-service.mjs';

const model = 'deepseek-v4-pro-0813';
const usage = { prompt_tokens: 150000, completion_tokens: 2000, total_tokens: 152000, completion_tokens_details: { reasoning_tokens: 1000 } };
const part = (delta = {}, finish_reason = null, extra = {}) => ({ id: 'offline-completion-id', object: 'chat.completion.chunk', created: 1789372800,
  model, choices: [{ index: 0, delta, finish_reason }], ...extra });
const event = value => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`;
const finalText = '{"summary":"完整中文🙂，不能删除条件。","findings":[]}';
const wire = ({ inlineUsage = false, content = finalText, finish = 'stop' } = {}) => event(part({ role: 'assistant', reasoning_content: 'private-reasoning-not-a-report', reasoning_details: { thinking: 'private-reasoning-not-a-report' } }))
  + event(part({ content: content.slice(0, 15) })) + event(part({ content: content.slice(15) }))
  + event(part({}, finish, inlineUsage ? { usage } : {})) + (inlineUsage ? '' : event({ model, choices: [], usage })) + event('[DONE]');
const hash = value => createHash('sha256').update(value).digest('hex');
function response(value, { chunks, contentType = 'text/event-stream; charset=utf-8' } = {}) {
  const bytes = Buffer.isBuffer(value) ? value : Buffer.from(value);
  const pieces = chunks || [bytes];
  return new Response(new ReadableStream({ start(controller) { for (const chunk of pieces) controller.enqueue(chunk); controller.close(); } }),
    { headers: { 'Content-Type': contentType, 'X-Aihubmix-Request-Id': 'offline-gateway-request' } });
}
const consume = (value, options = {}) => consumeCompleteModelStream(response(value), { signal: AbortSignal.timeout(1000), ...options });

test('both official terminal-usage forms retain the complete JSON, exact raw hash and actual usage without reasoning text', async () => {
  for (const inlineUsage of [false, true]) {
    const raw = wire({ inlineUsage }), progress = [];
    const { response: normalized, transport } = await consume(raw, { onProgress: value => progress.push(value) });
    const body = await normalized.text(), value = JSON.parse(body);
    assert.equal(value.model, model); assert.equal(value.choices[0].message.content, finalText);
    assert.equal(value.choices[0].finish_reason, 'stop'); assert.deepEqual(value.usage, usage);
    assert.equal(transport.requestId, 'offline-gateway-request'); assert.equal(transport.actualModel, model);
    assert.equal(transport.complete, true); assert.equal(transport.done, true); assert.equal(transport.rawHashScope, 'complete_stream');
    assert.equal(transport.rawBytes, Buffer.byteLength(raw)); assert.equal(transport.rawSha256, hash(raw));
    assert.equal(transport.normalizedBodySha256, hash(body)); assert.notEqual(transport.normalizedBodySha256, transport.rawSha256);
    assert.equal(transport.reasoningCharacters, 'private-reasoning-not-a-report'.length, 'mirrored reasoning metadata is counted once');
    assert.equal(transport.contentCharacters, finalText.length); assert.deepEqual(transport.usage, { promptTokens: 150000, completionTokens: 2000, totalTokens: 152000 });
    assert.ok(transport.firstEventAt); assert.ok(transport.finishedAt);
    assert.equal(normalized.headers.get('content-type'), 'application/json');
    assert.equal(normalized.headers.get('x-shijinshi-reconstructed-from'), 'text/event-stream');
    assert.ok(!JSON.stringify({ body, transport, progress }).includes('private-reasoning-not-a-report'));
    assert.equal(progress.at(-1).complete, true);
  }
});

test('SSE handles split UTF-8, BOM, CRLF, standalone CR, comments and multiline data without changing content', async () => {
  const pretty = JSON.stringify(part({ content: finalText }), null, 2).split('\n').map(line => `data: ${line}`).join('\r');
  const raw = '\uFEFF: keep-alive\r\n\r\nid: ignored\rretry: 1000\runrecognized: value\r\r'
    + pretty + '\r\r' + event(part({}, 'stop', { usage })).replaceAll('\n', '\r\n') + 'data: [DONE]\r\r';
  const bytes = Buffer.from(raw), chunks = Array.from(bytes, byte => Uint8Array.of(byte));
  const { response: normalized, transport } = await consumeCompleteModelStream(response(bytes, { chunks }), { signal: AbortSignal.timeout(3000) });
  assert.equal((await normalized.json()).choices[0].message.content, finalText);
  assert.equal(transport.rawSha256, hash(bytes)); assert.equal(transport.eventCount, 3);
});

test('missing terminal markers, malformed events, invalid UTF-8 and data after DONE never return a partial response', async () => {
  const cases = [wire().replace(event('[DONE]'), ''), wire().replace('data: [DONE]\n\n', 'data: [DONE]'),
    wire().replace(event(part({}, 'stop')), ''), wire() + event(part({ content: 'later' })),
    Buffer.concat([Buffer.from(wire()), Buffer.from([0xc3])]), 'data: {bad}\n\n', event({ error: { message: 'private-provider-message' } })];
  for (const raw of cases) await assert.rejects(() => consume(raw), error => {
    assert.match(error.code, /^model_stream_/); assert.equal(error.transport.complete, false);
    assert.equal(error.transport.normalizedBodySha256, null); assert.equal(error.transport.rawSha256, hash(raw));
    assert.ok(!error.message.includes('private-provider-message')); return true;
  });
});

test('complete wire with invalid final JSON still throws, but exposes an exact final-content-only diagnostic response', async () => {
  const raw = wire({ content: '{broken' }); let error;
  try { await consume(raw); assert.fail('Invalid final JSON must not be accepted'); } catch (caught) { error = caught; }
  assert.equal(error.code, 'model_stream_invalid'); assert.equal(error.transport.complete, false); assert.equal(error.transport.wireComplete, true);
  assert.equal(error.transport.done, true); assert.equal(error.transport.finishReason, 'stop'); assert.equal(error.transport.rawSha256, hash(raw));
  const body = await error.response.text(), value = JSON.parse(body);
  assert.equal(value.choices[0].message.content, '{broken'); assert.equal(value.model, model); assert.deepEqual(value.usage, usage);
  assert.equal(error.transport.normalizedBodySha256, hash(body));
  assert.ok(!body.includes('private-reasoning-not-a-report')); assert.ok(!JSON.stringify(error.transport).includes('private-reasoning-not-a-report'));
});

test('truncation still receives later usage, but cannot be reported as successful completion', async () => {
  const raw = wire({ finish: 'length' });
  await assert.rejects(() => consume(raw), error => {
    assert.equal(error.code, 'model_stream_output_limit'); assert.equal(error.transport.finishReason, 'length');
    assert.deepEqual(error.transport.providerUsage, usage); assert.equal(error.transport.done, true);
    assert.equal(error.transport.complete, false); assert.equal(error.transport.wireComplete, true);
    assert.equal(error.transport.rawHashScope, 'complete_stream');
    assert.equal(error.transport.rawSha256, hash(raw)); return true;
  });
});

test('terminal output limits, filtered and empty replies remain distinct from network errors in both service transports', async () => {
  const config = { configured: true, base: 'https://aihubmix.com/v1', provider: 'AiHubMix', apiKey: 'offline', model, maxTokens: 8000, thinking: 'disabled', reasoningEffort: 'none' };
  for (const [finish, content, code, wording] of [
    ['length', '', 'model_stream_output_limit', /输出上限/],
    ['content_filter', '', 'model_stream_filtered', /拦截了本次输出/],
    ['stop', '', 'model_stream_output_empty', /没有返回报告正文/],
  ]) {
    const raw = wire({ finish, content });
    for (const wrapped of [false, true]) {
      let calls = 0;
      const fetcher = async (_url, init) => {
        calls++;
        const upstream = response(raw);
        return wrapped ? (await consumeCompleteModelStream(upstream, { signal: init.signal })).response : upstream;
      };
      await assert.rejects(callReviewModel(config, [{ role: 'user', content: 'offline' }], { stage: 'trace-semantic-facts-1', fetcher }), error => {
        assert.equal(error.code, code); assert.match(error.message, wording); assert.doesNotMatch(error.message, /连接中断/);
        assert.equal(error.transport.wireComplete, true); assert.equal(error.transport.complete, false);
        assert.equal(error.usage.promptTokens, usage.prompt_tokens); assert.equal(error.usage.completionTokens, usage.completion_tokens);
        return true;
      });
      assert.equal(calls, 1);
    }
  }
  assert.match(modelStreamFailureMessage('model_stream_transport_error'), /连接中断/);
  await assert.rejects(consume(wire({ finish: 'length' }).replace(event('[DONE]'), '')), error => {
    assert.equal(error.code, 'model_stream_incomplete'); assert.equal(error.transport.wireComplete, false); return true;
  });
});

test('actual identity and usage must be present, coherent, non-negative safe integers', async () => {
  const absentModel = wire().split('\n').map(line => {
    if (!line.startsWith('data: {')) return line;
    const value = JSON.parse(line.slice(6)); delete value.model; return `data: ${JSON.stringify(value)}`;
  }).join('\n');
  const cases = [absentModel, wire().replace('"model":"deepseek-v4-pro-0813"', '"model":"other-model"'),
    wire().replace(event({ model, choices: [], usage }), ''), wire().replace('"prompt_tokens":150000', '"prompt_tokens":-1'),
    wire().replace('"completion_tokens":2000', '"completion_tokens":9007199254740992'),
    wire().replace(event('[DONE]'), event({ model, choices: [], usage: { ...usage, completion_tokens: 2001 } }) + event('[DONE]'))];
  for (const raw of cases) await assert.rejects(() => consume(raw), error => /model_stream_(identity|usage)_invalid/.test(error.code));
});

test('raw, event and final-content limits fail explicitly without silently slicing text', async () => {
  const cases = [Buffer.alloc(MODEL_STREAM_LIMITS.rawBytes + 1, 32), `data: ${'x'.repeat(MODEL_STREAM_LIMITS.eventBytes + 1)}\n\n`,
    wire({ content: JSON.stringify({ text: 'x'.repeat(MODEL_STREAM_LIMITS.contentCharacters) }) })];
  for (const raw of cases) await assert.rejects(() => consume(raw), error => error.code === 'model_stream_too_large' && error.transport.complete === false);
});

test('cancellation interrupts a pending reader and retains only received-prefix metadata', async () => {
  const controller = new AbortController(), prefix = Buffer.from(event(part({ reasoning_content: 'private-partial-reasoning' })));
  let cancelled = false;
  const upstream = new Response(new ReadableStream({ start(stream) { stream.enqueue(prefix); }, cancel() { cancelled = true; } }), { headers: { 'content-type': 'text/event-stream' } });
  const pending = consumeCompleteModelStream(upstream, { signal: controller.signal, onProgress: value => { if (value.rawBytes) controller.abort(); } });
  // A cancellation need not wait for another provider byte or a progress tick.
  setTimeout(() => controller.abort(), 5);
  await assert.rejects(pending, error => {
    assert.equal(error.code, 'model_stream_cancelled'); assert.equal(error.transport.complete, false);
    assert.equal(error.transport.rawBytes, prefix.length); assert.equal(error.transport.rawSha256, hash(prefix));
    assert.ok(!JSON.stringify(error.transport).includes('private-partial-reasoning')); return true;
  });
  assert.equal(cancelled, true);
});

test('non-SSE and failed HTTP responses are not mislabeled as reconstructed stream success', async () => {
  for (const upstream of [Response.json({ error: 'not SSE' }), new Response('data: [DONE]\n\n', { status: 503, headers: { 'content-type': 'text/event-stream' } })]) {
    await assert.rejects(() => consumeCompleteModelStream(upstream, { signal: AbortSignal.timeout(1000) }), error => error.code === 'model_stream_invalid' && !error.transport.complete);
  }
});

test('failure metadata distinguishes clean EOF, socket failure and cancellation without persisting error text or secrets', async () => {
  const prefix = Buffer.from(event(part({ reasoning_content: 'PRIVATE_REASONING_OR_KEY' })));
  await assert.rejects(consume(prefix), error => {
    assert.equal(error.transport.failure.code, 'model_stream_incomplete');
    assert.equal(error.transport.failure.signal.aborted, false); return true;
  });
  let reads = 0;
  const rawFailure = Object.assign(new Error('PRIVATE_REASONING_OR_KEY request headers and body', { cause: Object.assign(new Error('PRIVATE_REASONING_OR_KEY'), { code: 'EPIPE' }) }), { code: 'ECONNRESET' });
  const socket = new Response(new ReadableStream({ pull(stream) { if (!reads++) stream.enqueue(prefix); else stream.error(rawFailure); } }), { headers: { 'Content-Type': 'text/event-stream' } });
  await assert.rejects(consumeCompleteModelStream(socket, { signal: AbortSignal.timeout(1000) }), error => {
    assert.equal(error.code, 'model_stream_transport_error'); assert.equal(error.transport.rawSha256, hash(prefix));
    assert.deepEqual(error.transport.failure, { code: 'model_stream_transport_error', error: { name: 'Error', code: 'model_stream_transport_error',
      cause: { name: 'Error', code: 'ECONNRESET', cause: { name: 'Error', code: 'EPIPE' } } }, signal: { aborted: false, reason: null } });
    assert.ok(!JSON.stringify(error.transport).includes('PRIVATE_REASONING_OR_KEY')); return true;
  });
  const controller = new AbortController(); controller.abort(new DOMException('PRIVATE_REASONING_OR_KEY', 'AbortError'));
  await assert.rejects(consumeCompleteModelStream(response(prefix), { signal: controller.signal }), error => {
    assert.equal(error.transport.failure.code, 'model_stream_cancelled');
    assert.deepEqual(error.transport.failure.signal, { aborted: true, reason: { name: 'AbortError', code: null } });
    assert.ok(!JSON.stringify(error.transport).includes('PRIVATE_REASONING_OR_KEY')); return true;
  });
});
