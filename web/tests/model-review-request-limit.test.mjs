import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { modelReviewPlugin } from '../scripts/model-review-service.mjs';

async function serve(t) {
  let handler, calls = 0;
  modelReviewPlugin({ env: { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731', SHIJINSHI_REVIEW_API_KEY: 'offline-limit-key' },
    fetcher: () => { calls++; throw Error('No model call expected'); } })
    .configureServer({ middlewares: { use(fn) { handler = fn; } } });
  const server = createServer((req, res) => handler(req, res, () => res.end()));
  server.listen(0, '127.0.0.1'); await once(server, 'listening');
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return { url: `http://127.0.0.1:${server.address().port}`, calls: () => calls };
}
for (const chunked of [false, true]) test(`oversized ${chunked ? 'unfinished chunked' : 'content-length'} upload returns complete 413 and releases the service`, async t => {
  const s = await serve(t);
  const result = await new Promise((resolve, reject) => {
    let replied = false;
    const req = request(`${s.url}/api/model-review/analyze`, { method: 'POST', headers: { Origin: s.url, 'Content-Type': 'application/json',
      ...(chunked ? {} : { 'Content-Length': '2200000' }) } }, res => {
      replied = true;
      const chunks = []; res.on('data', c => chunks.push(c)); res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString()), connection: res.headers.connection }));
    });
    req.setTimeout(5000, () => req.destroy(Error('oversized response did not finish')));
    req.on('error', error => { if (!replied) reject(error); });
    // Keep the request incomplete so the server cannot depend on the client's EOF.
    if (chunked) { for (let i = 0; i < 33; i++) req.write('x'.repeat(65536)); }
    else req.flushHeaders();
  });
  assert.equal(result.status, 413); assert.match(result.body.error, /请求过大/);
  assert.equal(s.calls(), 0);
  const response = await fetch(`${s.url}/api/model-review/status`);
  assert.equal((await response.json()).busy, false);
});
