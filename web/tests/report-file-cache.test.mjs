import { resolvePdfPython } from '../scripts/pdf-runtime.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createReportFileCache, pdfHeaders } from '../scripts/report-file-cache.mjs';
import { localGovernancePlugin } from '../scripts/local-governance.mjs';

const tokenOf = url => url.split('/').at(-1);

test('temporary PDF cache expires, evicts by count and bytes, and clears on shutdown', () => {
  let time = 100;
  const cache = createReportFileCache({ ttlMs: 1000, maxBytes: 20, maxEntries: 2, now: () => time });
  try {
    const a = cache.put(Buffer.from('%PDF-a'), '青禾报告.pdf');
    const b = cache.put(Buffer.from('%PDF-b'), '另一报告.pdf');
    assert.match(a, /^\/api\/local-governance\/pdf\/[a-f0-9]{64}$/);
    assert.notEqual(a, b);
    assert.equal(cache.get(tokenOf(a)).filename, '青禾报告.pdf');
    const c = cache.put(Buffer.from('%PDF-c'), '第三份.pdf');
    assert.equal(cache.get(tokenOf(a)), undefined);
    assert.ok(cache.get(tokenOf(b)));
    assert.ok(cache.get(tokenOf(c)));
    const d = cache.put(Buffer.from('%PDF-123456789012345'), '较大报告.pdf');
    assert.deepEqual(cache.size(), { entries: 1, bytes: 20 });
    assert.equal(cache.get(tokenOf(b)), undefined);
    assert.equal(cache.get(tokenOf(c)), undefined);
    assert.ok(cache.get(tokenOf(d)));
    assert.throws(() => cache.put(Buffer.from('%PDF-1234567890123456'), '超大.pdf'));
    assert.deepEqual(cache.size(), { entries: 1, bytes: 20 });
    assert.throws(() => cache.put(Buffer.from('<html>'), '假文件.pdf'));
    time += 1000;
    assert.equal(cache.get(tokenOf(d)), undefined);
    assert.deepEqual(cache.size(), { entries: 0, bytes: 0 });
    cache.put(Buffer.from('%PDF-e'), '剩余.pdf');
  } finally { cache.close(); }
  assert.deepEqual(cache.size(), { entries: 0, bytes: 0 });
});

test('PDF response keeps Chinese names without header injection and has distinct preview and save disposition', () => {
  const pdf = Buffer.from('%PDF-1.7');
  const preview = pdfHeaders(pdf, '青禾/报告\r\nX-Injected: yes.pdf');
  const attachment = pdfHeaders(pdf, '青禾报告.pdf', true);
  assert.match(preview['Content-Disposition'], /^inline;/);
  assert.match(attachment['Content-Disposition'], /^attachment;/);
  assert.match(attachment['Content-Disposition'], new RegExp(encodeURIComponent('青禾报告.pdf')));
  assert.ok(!preview['Content-Disposition'].includes('\r'));
  assert.ok(!preview['Content-Disposition'].includes('\n'));
  assert.equal(preview['Cache-Control'], 'no-store');
  assert.equal(preview['Content-Length'], pdf.length);
});

const pdfPython = await resolvePdfPython({ website: fileURLToPath(new URL('../', import.meta.url)) });
const hasPdfPython = Boolean(pdfPython);
// Default discovery (no SHIJINSHI_PDF_PYTHON override): the venv made by platform/setup_runtime.sh.
const hasDefaultPdfPython = Boolean(await resolvePdfPython({ website: fileURLToPath(new URL('../', import.meta.url)), env: {} }));

test('unavailable report fonts do not block DOCX text extraction', { skip: !hasPdfPython }, async () => {
  let middleware;
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  localGovernancePlugin({ pdfPython, env: { SHIJINSHI_PDF_FONT: '/nonexistent/shijinshi-test-font.ttf' } }).configureServer({
    httpServer: server, middlewares: { use(fn) { middleware = fn; } },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await (await fetch(`${base}/api/local-governance/status`)).json()).pdf, false);
    const file = await readFile(new URL('./fixtures/archive/report-first/产品说明.docx', import.meta.url));
    const response = await fetch(`${base}/api/local-governance/material-text`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ extension: 'docx', data: file.toString('base64') }) });
    assert.equal(response.status, 200);
    assert.match((await response.json()).text, /产品用途：生成合成订单摘要/);
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});

test('generated PDF is fetched from a visible link, including while another request is busy; old binary POST still works', { skip: !hasDefaultPdfPython, timeout: 30000 }, async () => {
  let middleware, observePending, time = 100;
  const server = createServer((req, res) => {
    const handling = middleware(req, res, () => { res.statusCode = 404; res.end(); });
    if (observePending && req.method === 'POST' && req.url === '/api/local-governance/pdf') {
      observePending(handling); observePending = undefined;
    }
  });
  localGovernancePlugin({ env: {}, pdfCacheOptions: { ttlMs: 1000, now: () => time } }).configureServer({
    httpServer: server, middlewares: { use(fn) { middleware = fn; } },
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = body => fetch(`${base}/api/local-governance/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify(body) });
  let slowRequest;
  try {
    assert.equal((await (await fetch(`${base}/api/local-governance/status`)).json()).pdf, true, 'normal startup discovers and verifies the project PDF runtime without an override');
    const initialFinished = Promise.withResolvers();
    observePending = handling => Promise.resolve(handling).then(initialFinished.resolve, initialFinished.reject);
    const generated = await post({ markdown: '# 青禾售后助手检查报告\n\n测试证据：由店主逐条确认后再发送。', filename: '青禾售后助手-伦理与安全检查报告.pdf', delivery: 'link' });
    assert.equal(generated.status, 200);
    const { url } = await generated.json();
    // The HTTP body may arrive before the renderer's temporary folder is removed.
    // Start the held-request check only after the previous handler releases its slot.
    await initialFinished.promise;
    const preview = await fetch(`${base}${url}`);
    assert.equal(preview.status, 200);
    assert.match(preview.headers.get('content-disposition'), /^inline;/);
    assert.match(preview.headers.get('content-disposition'), new RegExp(encodeURIComponent('青禾售后助手-伦理与安全检查报告.pdf')));
    const original = Buffer.from(await preview.arrayBuffer());
    assert.equal(original.subarray(0, 5).toString(), '%PDF-');
    const save = await fetch(`${base}${url}?download=1`);
    assert.match(save.headers.get('content-disposition'), /^attachment;/);
    assert.deepEqual(Buffer.from(await save.arrayBuffer()), original);
    assert.equal(save.headers.get('cache-control'), 'no-store');
    assert.equal((await fetch(`${base}${url}`, { method: 'HEAD' })).headers.get('content-length'), String(original.length));

    // Hold a new generation request open before submitting its body. Cached GETs
    // must remain readable while the shared local executor is occupied.
    const entered = Promise.withResolvers(), finished = Promise.withResolvers();
    observePending = handling => { entered.resolve(); Promise.resolve(handling).then(finished.resolve, finished.reject); };
    slowRequest = httpRequest(`${base}/api/local-governance/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base } });
    slowRequest.on('error', () => {});
    slowRequest.write('{"markdown":');
    // Synchronize with the held request rather than racing ten status requests
    // against a different connection while the full test suite is running.
    await entered.promise;
    assert.equal((await (await fetch(`${base}/api/local-governance/status`)).json()).busy, true);
    assert.equal((await fetch(`${base}${url}`)).status, 200);
    slowRequest.destroy(); slowRequest = undefined;
    await finished.promise;
    assert.equal((await (await fetch(`${base}/api/local-governance/status`)).json()).busy, false);

    assert.equal((await fetch(`${base}/api/local-governance/pdf/${'0'.repeat(64)}`)).status, 404);
    assert.equal((await fetch(`${base}${url}?download=1&other=file`)).status, 404);
    time += 1000;
    assert.equal((await fetch(`${base}${url}`)).status, 404);
    const legacy = await post({ markdown: '# 原有二进制导出\n\n仍可供现有导出脚本使用。' });
    assert.equal(legacy.status, 200);
    assert.equal(legacy.headers.get('content-type'), 'application/pdf');
    assert.match(legacy.headers.get('content-disposition'), /^attachment;/);
    assert.equal(Buffer.from(await legacy.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  } finally { slowRequest?.destroy(); await new Promise(resolve => server.close(resolve)); }
});

test('page-image cache counts its bytes, keeps the PDF if a preview cannot fit, and expires the entire file', () => {
  let time = 1;
  const cache = createReportFileCache({ ttlMs: 100, maxBytes: 50, now: () => time });
  const png = Buffer.from('89504e470d0a1a0a', 'hex');
  try {
    const first = cache.put(Buffer.from('%PDF-first'), '第一.pdf');
    const second = cache.put(Buffer.from('%PDF-second'), '第二.pdf');
    cache.setPreview(tokenOf(second), [png, png]);
    assert.equal(cache.size().bytes, 10 + 11 + 16);
    assert.equal(cache.get(tokenOf(second)).pages.length, 2);
    assert.throws(() => cache.setPreview(tokenOf(second), [Buffer.from('not a PNG')]));
    assert.throws(() => cache.setPreview(tokenOf(second), Array(6).fill(png)));
    assert.equal(cache.get(tokenOf(second)).pages.length, 2, 'failed replacement preserves a valid existing preview');
    cache.setPreview(tokenOf(second), [png, png, png, png]);
    assert.equal(cache.get(tokenOf(first)), undefined, 'other cached files are evicted before the currently exported PDF');
    assert.equal(cache.size().bytes, 43);
    time += 100; assert.equal(cache.get(tokenOf(second)), undefined); assert.equal(cache.size().bytes, 0);
  } finally { cache.close(); }
});

test('same-site preview serves actual PDF page images, with all pages and restrictive browser policy', { skip: !hasPdfPython }, async () => {
  let middleware;
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  localGovernancePlugin({ pdfPython }).configureServer({ httpServer: server, middlewares: { use(fn) { middleware = fn; } } });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const generated = await fetch(`${base}/api/local-governance/pdf`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base }, body: JSON.stringify({ markdown: '# PDF 同源分页测试\n\n' + Array.from({ length: 90 }, (_, i) => `第${i + 1}项证据：店主先确认后发送，完整保留真实记录。\n\n`).join(''), filename: '<script>alert(1)</script>报告.pdf', delivery: 'link' }) });
    assert.equal(generated.status, 200);
    const data = await generated.json();
    assert.equal(data.previewError, undefined); assert.ok(data.pageCount > 1); assert.equal(data.previewUrl, `${data.url}/preview`);
    const preview = await fetch(`${base}${data.previewUrl}`);
    assert.equal(preview.status, 200); assert.match(preview.headers.get('content-type'), /text\/html/);
    assert.match(preview.headers.get('content-security-policy'), /script-src 'none'/);
    const html = await preview.text();
    assert.equal((html.match(/<img /g) || []).length, data.pageCount);
    assert.ok(!html.includes('<script>alert')); assert.ok(html.includes('直接由本次生成的 PDF 渲染'));
    for (const page of [1, data.pageCount]) {
      const response = await fetch(`${base}${data.url}/pages/${page}.png`);
      assert.equal(response.status, 200); assert.equal(response.headers.get('content-type'), 'image/png');
      const image = Buffer.from(await response.arrayBuffer()); assert.equal(image.subarray(0, 8).toString('hex'), '89504e470d0a1a0a'); assert.ok(image.length > 10000);
    }
    assert.equal((await fetch(`${base}${data.url}/pages/0.png`)).status, 404);
    assert.equal((await fetch(`${base}${data.url}/pages/${data.pageCount + 1}.png`)).status, 404);
    assert.equal((await fetch(`${base}${data.url}/preview`, { headers: { Origin: 'https://outside.example' } })).status, 403);
    assert.equal((await fetch(`${base}${data.url}/pages/1.png`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
    assert.equal((await fetch(`${base}${data.url}/preview?url=https://outside.example/a.pdf`)).status, 404);
    const download = await fetch(`${base}${data.url}?download=1`); assert.equal(download.headers.get('content-type'), 'application/pdf');
    assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 5).toString(), '%PDF-');
  } finally { await new Promise(resolve => server.close(resolve)); }
});

// A zero exit code alone does not prove this executable rendered a PDF.
test('an existing non-renderer does not advertise PDF readiness or leak configuration', {skip: process.platform==='win32'}, async()=>{
  let middleware;
  const server=createServer((req,res)=>middleware(req,res,()=>{res.writeHead(404);res.end();}));
  localGovernancePlugin({env:{},pdfPython:'/usr/bin/true'}).configureServer({httpServer:server,middlewares:{use(fn){middleware=fn;}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await(await fetch(`${base}/api/local-governance/status`)).json()).pdf,false);
    const response=await fetch(`${base}/api/local-governance/pdf`,{method:'POST',headers:{'Content-Type':'application/json',Origin:base},body:JSON.stringify({markdown:'# 报告',delivery:'link'})});
    assert.equal(response.status,503);
    const body=await response.text();
    assert.match(body,/联系平台维护者/);
    assert.doesNotMatch(body,/SHIJINSHI_|Python|reportlab|ENOENT|\/var\/|\/usr\//);
  }finally{await new Promise(resolve=>server.close(resolve));}
});
