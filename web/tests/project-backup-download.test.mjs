import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { createJSONFileCache } from '../scripts/report-file-cache.mjs';
import { localGovernancePlugin } from '../scripts/local-governance.mjs';

test('backup cache preserves every episode and expires without writing customer data to disk', () => {
  let time = 0;
  const cache = createJSONFileCache({ ttlMs: 100, maxEntries: 1, maxBytes: 4096, now: () => time });
  try {
    const value = { schema: 'shijinshi.project.v2', backup: { taskRuns: Array.from({ length: 12 }, (_, i) => ({ id: `run-${i}`, episode: { receipts: [{ id: 'r1', result: '完整回执' }] } })) } };
    const url = cache.put(value, '项目\r\n/备份.json');
    assert.deepEqual(JSON.parse(cache.get(url.split('/').at(-1)).data.toString()), value);
    assert.equal(JSON.parse(cache.get(url.split('/').at(-1)).data.toString()).backup.taskRuns.length, 12);
    assert.ok(!cache.get(url.split('/').at(-1)).filename.includes('\n'));
    assert.throws(() => cache.put({ large: 'x'.repeat(5000) }, '超限.json'));
    assert.ok(cache.get(url.split('/').at(-1)), 'a failed oversized export does not evict the available backup');
    time = 100; assert.equal(cache.get(url.split('/').at(-1)), undefined);
    assert.equal(cache.size().entries, 0);
  } finally { cache.close(); }
});

test('backup endpoint provides a same-site attachment and rejects cross-site or arbitrary file requests', async () => {
  let middleware;
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  localGovernancePlugin().configureServer({ httpServer: server, middlewares: { use(fn) { middleware = fn; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const value = { schema: 'shijinshi.project.v2', backup: { name: '中文项目', tasks: Array.from({ length: 12 }, (_, i) => ({ id: i, episode: { complete: true } })) } };
  const post = (input, origin = base) => fetch(`${base}/api/local-governance/backup`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
  try {
    assert.equal((await post({ value, filename: '项目备份.json' }, 'https://outside.example')).status, 403);
    assert.equal((await post({ path: '/etc/passwd', value, filename: '项目备份.json' })).status, 400);
    const response = await post({ value, filename: '项目备份.json' }); assert.equal(response.status, 200);
    const { url } = await response.json(); assert.match(url, /^\/api\/local-governance\/backup\/[a-f0-9]{64}$/);
    const download = await fetch(`${base}${url}`);
    assert.equal(download.status, 200); assert.match(download.headers.get('content-disposition'), /^attachment;/);
    assert.equal(download.headers.get('cache-control'), 'no-store'); assert.deepEqual(await download.json(), value);
    assert.equal((await fetch(`${base}${url}`, { headers: { Origin: 'https://outside.example' } })).status, 403);
    assert.equal((await fetch(`${base}${url}`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(`${base}${url}?path=/etc/passwd`)).status, 404);
  } finally { await new Promise(resolve => server.close(resolve)); }
});
