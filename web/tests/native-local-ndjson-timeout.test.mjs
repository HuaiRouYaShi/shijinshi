import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { consumeCompleteModelStream } from '../scripts/review-model-stream.mjs';
import { reviewModelFetch } from '../scripts/review-model-transport.mjs';
import { readAnalysisResponse } from '../lib/model-client.ts';

const event = value => new TextEncoder().encode(`data: ${typeof value === 'string' ? value : JSON.stringify(value)}\n\n`);
const chunk = (delta, finish_reason = null) => ({ model: 'deepseek-v4-pro-0813', choices: [{ index: 0, delta, finish_reason }] });
const causes = error => error ? [{ name: error.name, code: error.code ?? null, message: error.message }, ...causes(error.cause)] : [];

// No provider or target requests: this endpoint mirrors only the local NDJSON
// hop and a counting-only consumer of an in-memory synthetic upstream SSE.
async function fixture(t) {
  const observed = { upstreamEvents: 0, ndjsonWrites: 0, cancelled: false };
  let settle;
  const completed = new Promise(resolve => { settle = resolve; });
  const server = createServer(async (req, res) => {
    assert.equal(req.url, '/api/model-review/analyze');
    for await (const bytes of req) observed.requestBytes = (observed.requestBytes || 0) + bytes.length;
    const controller = new AbortController();
    const close = () => { if (!res.writableEnded) { observed.cancelled = true; controller.abort(); } };
    res.on('close', close);
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
    res.write(`${JSON.stringify({ type: 'progress', stage: { id: 'verify' } })}\n`); observed.ndjsonWrites++;
    observed.startedAt = Date.now();
    let tick, finish;
    const clear = () => { clearInterval(tick); clearTimeout(finish); };
    const synthetic = new Response(new ReadableStream({
      start(stream) {
        tick = setInterval(() => { observed.upstreamEvents++; stream.enqueue(event(chunk({ reasoning_content: 'offline reasoning counter' }))); }, 10);
        finish = setTimeout(() => {
          clear(); stream.enqueue(event(chunk({ content: '{"ok":true}' })));
          stream.enqueue(event({ ...chunk({}, 'stop'), usage: { prompt_tokens: 10, completion_tokens: 20 } }));
          stream.enqueue(event('[DONE]')); stream.close();
        }, 2200);
      }, cancel: clear,
    }), { headers: { 'Content-Type': 'text/event-stream' } });
    try {
      const consumed = await consumeCompleteModelStream(synthetic, { signal: controller.signal });
      observed.transport = consumed.transport;
      res.end(`${JSON.stringify({ type: 'result', result: { ok: true } })}\n`); observed.ndjsonWrites++;
    } catch (error) { observed.upstreamError = error.code; observed.transport = error.transport; }
    finally { clear(); res.off('close', close); observed.finishedAt = Date.now(); settle(); }
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return { url: `http://127.0.0.1:${server.address().port}/api/model-review/analyze`, observed, completed };
}
const init = signal => ({ method: 'POST', redirect: 'error', signal, headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: '{}' });

test('local Undici body inactivity cancels a still-active upstream SSE while the customer reader reports a connection interruption', async t => {
  const f = await fixture(t);
  // Initialize only the built-in dispatcher, without an HTTP request or a new dependency.
  await fetch('data:text/plain,offline');
  const base = globalThis[Symbol.for('undici.globalDispatcher.2')] || globalThis[Symbol.for('undici.globalDispatcher.1')];
  assert.ok(base?.dispatch, 'the Node runtime must expose its initialized built-in Undici dispatcher');
  const dispatcher = { dispatch(options, handler) { return base.dispatch({ ...options, bodyTimeout: 120 }, handler); } };
  const response = await fetch(f.url, { ...init(AbortSignal.timeout(5000)), dispatcher });
  let rawError;
  const reader = response.body.getReader();
  const measured = new ReadableStream({ async pull(controller) {
    try { const next = await reader.read(); if (next.done) controller.close(); else controller.enqueue(next.value); }
    catch (error) { rawError = error; controller.error(error); }
  }, cancel: () => reader.cancel().catch(() => {}) });
  await assert.rejects(readAnalysisResponse(new Response(measured, { headers: response.headers })), error => {
    assert.match(error.message, /分析连接中断/); assert.equal(error.cause, rawError);
    assert.ok(causes(error).some(cause => cause.code === 'UND_ERR_BODY_TIMEOUT')); return true;
  });
  await f.completed;
  assert.ok(causes(rawError).some(error => error.code === 'UND_ERR_BODY_TIMEOUT'));
  assert.equal(f.observed.cancelled, true); assert.equal(f.observed.upstreamError, 'model_stream_cancelled');
  assert.ok(f.observed.upstreamEvents > 5); assert.equal(f.observed.ndjsonWrites, 1);
  assert.equal(f.observed.transport.complete, false); assert.equal(f.observed.transport.contentCharacters, 0);
  assert.ok(f.observed.transport.reasoningCharacters > 0);
  t.diagnostic(JSON.stringify({ node: process.version, undici: process.versions.undici, injectedBodyTimeoutMs: 120,
    elapsedMs: f.observed.finishedAt - f.observed.startedAt, upstreamEvents: f.observed.upstreamEvents, ndjsonWrites: f.observed.ndjsonWrites, causes: causes(rawError) }));
});

test('the existing native HTTP adapter waits through the same NDJSON silence and keeps explicit cancellation effective', async t => {
  const f = await fixture(t);
  const response = await reviewModelFetch(f.url, init(AbortSignal.timeout(5000)));
  assert.deepEqual(await readAnalysisResponse(response), { result: { ok: true } }); await f.completed;
  assert.equal(f.observed.cancelled, false); assert.equal(f.observed.transport.complete, true);
  assert.ok(f.observed.upstreamEvents > 100); assert.equal(f.observed.ndjsonWrites, 2);
  t.diagnostic(JSON.stringify({ nativeTransport: true, elapsedMs: f.observed.finishedAt - f.observed.startedAt, complete: true }));
  const aborted = await fixture(t), controller = new AbortController();
  const pending = await reviewModelFetch(aborted.url, init(controller.signal));
  const reading = readAnalysisResponse(pending); controller.abort();
  await assert.rejects(reading, /aborted|分析连接中断/); await aborted.completed;
  assert.equal(aborted.observed.cancelled, true); assert.equal(aborted.observed.transport.complete, false);
});
