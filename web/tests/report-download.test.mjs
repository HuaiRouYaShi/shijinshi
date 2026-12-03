import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import ts from 'typescript';
import { readReportFile } from '../lib/report-download.ts';

async function downloadComponent() {
  // Inspect the real component's React boundary without a browser or a mocked
  // report. React remounts this child (and clears its links/request) when its key changes.
  const source = await readFile(new URL('../app/components/ReportDownload.tsx', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, { compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } });
  const require = createRequire(import.meta.url);
  const exports = {};
  new Function('require', 'exports', outputText)(name => name === '../../lib/report-download' ? { readReportFile } : require(name), exports);
  return exports.default;
}

test('same-name report edits clear the old download boundary; a new callback with unchanged content preserves it', async () => {
  const ReportDownload = await downloadComponent();
  const initial = ReportDownload({ filename: '青禾报告', markdown: () => '# 青禾报告\n尚未补充保存期限。' });
  const rerender = ReportDownload({ filename: '青禾报告', markdown: () => '# 青禾报告\n尚未补充保存期限。' });
  const reanalysis = ReportDownload({ filename: '青禾报告', markdown: () => '# 青禾报告\n已补充：保存30天，到期删除。' });
  assert.equal(initial.type, reanalysis.type);
  assert.equal(initial.key, rerender.key);
  assert.notEqual(initial.key, reanalysis.key);
  assert.equal(reanalysis.props.markdown, '# 青禾报告\n已补充：保存30天，到期删除。');

  let currentText = '# 第一版';
  const stableCallback = () => currentText;
  const before = ReportDownload({ filename: '同名项目', markdown: stableCallback });
  currentText = '# 补充材料后的版本';
  const after = ReportDownload({ filename: '同名项目', markdown: stableCallback });
  assert.notEqual(before.key, after.key);
  assert.equal(before.props.markdown, '# 第一版', 'the pending export keeps its original immutable request body');
  assert.equal(after.props.markdown, currentText);
});

test('a generated report has repeatable same-site preview and attachment links', async () => {
  const response = Response.json({ url: '/api/local-governance/pdf/abc-123' });
  const file = await readReportFile(response, '客户报告.pdf');
  assert.equal(file.previewUrl, '/api/local-governance/pdf/abc-123');
  assert.equal(file.downloadUrl, '/api/local-governance/pdf/abc-123?download=1');
  assert.equal(file.filename, '客户报告.pdf');
  file.dispose();
  assert.equal(file.previewUrl, '/api/local-governance/pdf/abc-123');
});

test('legacy PDF blobs survive until explicitly replaced or unmounted', async () => {
  const revoked = [];
  const file = await readReportFile(new Response('%PDF-1.7\nmock', { headers: { 'content-type': 'application/pdf' } }), '报告.pdf', {
    createObjectURL: blob => { assert.equal(blob.type, 'application/pdf'); return 'blob:report'; },
    revokeObjectURL: url => revoked.push(url),
  });
  assert.equal(file.previewUrl, 'blob:report');
  assert.equal(file.downloadUrl, 'blob:report');
  assert.deepEqual(revoked, []);
  file.dispose(); file.dispose();
  assert.deepEqual(revoked, ['blob:report']);
});

test('failed, empty, non-PDF and redirected report entries are not presented as downloadable reports', async () => {
  for (const response of [
    new Response('error', { status: 503 }),
    new Response('', { headers: { 'content-type': 'application/pdf' } }),
    new Response('<html>error</html>', { headers: { 'content-type': 'application/pdf' } }),
    new Response('<html>login</html>', { headers: { 'content-type': 'text/html' } }),
    Response.json({ url: 'https://other.example/report.pdf' }),
    Response.json({ url: '//other.example/report.pdf' }),
    Response.json({ url: '/api/local-governance/pdf/../../other' }),
    Response.json({ url: '/api/local-governance/pdf/id?redirect=other' }),
    Response.json({}),
  ]) await assert.rejects(() => readReportFile(response, '报告.pdf'));
});

test('PDF failures explain customer recovery without exposing service internals',async()=>{
  const cases=[
    [409,'本地执行器正在处理其他任务','另一项任务正在处理'],
    [400,'本机任务正在执行，请完成后再导出。','另一项任务正在处理'],
    [503,'尚未配置 PDF 生成器，按运行说明设置 SHIJINSHI_PDF_PYTHON','联系平台维护者恢复'],
    [400,'请先配置中文 PDF 字体。','联系平台维护者恢复'],
    [400,'报告正文超过 50 万字。','缩小本次导出范围'],
    [400,"ENOENT: /var/folders/private/shijinshi-report-secret/report.pdf",'报告生成失败'],
  ];
  for(const [status,error,message] of cases) {
    await assert.rejects(()=>readReportFile(Response.json({error},{status}),'报告.pdf'),e=>e.message.includes(message)&&e.message.includes('网页报告仍可查看')&&!/SHIJINSHI_|ENOENT|\/var\/|reportlab|Python/.test(e.message));
  }
  for(const body of [{error:'x'.repeat(501)},{error:[]},{error:'  '}]) {
    await assert.rejects(()=>readReportFile(Response.json(body,{status:503}),'报告.pdf'),/报告导出服务暂不可用/);
  }
  await assert.rejects(()=>readReportFile(new Response('<html>private server debug</html>',{status:500,headers:{'content-type':'text/html'}}),'报告.pdf'),error=>!error.message.includes('private server debug'));
  await assert.rejects(()=>readReportFile(new Response('SHIJINSHI_PDF_PYTHON is unavailable',{headers:{'content-type':'application/json'}}),'报告.pdf'),error=>error.message==='报告服务返回的内容无法读取，请重新生成。网页报告仍可查看。');
});

test('PDF pages are previewed on the same site and preview errors do not hide the original PDF download', async () => {
  const base = '/api/local-governance/pdf/abc-123';
  const file = await readReportFile(Response.json({ url: base, previewUrl: `${base}/preview`, pageCount: 12 }), '报告.pdf');
  assert.equal(file.previewKind, 'pages'); assert.equal(file.pageCount, 12);
  assert.equal(file.previewUrl, `${base}/preview`); assert.equal(file.downloadUrl, `${base}?download=1`);
  for (const data of [
    { url: base, previewUrl: 'https://external.example/preview', pageCount: 12 },
    { url: base, previewUrl: `${base}/preview`, pageCount: 0 },
    { url: base, previewUrl: `${base}/preview`, pageCount: 151 },
  ]) await assert.rejects(() => readReportFile(Response.json(data), '报告.pdf'));
  const failedPreview = await readReportFile(Response.json({ url: base, previewError: 'ENOENT: /var/folders/private/manifest.json' }), '报告.pdf');
  assert.equal(failedPreview.previewError, '报告已生成，预览暂不可用。可以先保存报告，或稍后重新生成。');
  assert.equal(failedPreview.downloadUrl, `${base}?download=1`);
});
