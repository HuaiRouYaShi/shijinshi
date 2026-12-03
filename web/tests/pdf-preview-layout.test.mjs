import assert from 'node:assert/strict';
import test from 'node:test';
import { pdfPreviewPage } from '../scripts/pdf-preview-page.mjs';

test('PDF lazy pages reserve their actual portrait and landscape geometry before anchor navigation', () => {
  const header = (width, height) => {
    const png = Buffer.alloc(24);
    Buffer.from('89504e470d0a1a0a', 'hex').copy(png);
    png.write('IHDR', 12); png.writeUInt32BE(width, 16); png.writeUInt32BE(height, 20);
    return png;
  };
  const path = `/api/local-governance/pdf/${'a'.repeat(64)}`;
  const file = { filename: '实际报告.pdf', pages: [header(1415, 2000), header(2000, 1415)] };
  const original = file.pages.map(p => p.toString('hex'));
  const html = pdfPreviewPage(file, path);
  assert.match(html, /pages\/1\.png" width="1415" height="2000"/);
  assert.match(html, /pages\/2\.png" width="2000" height="1415"/);
  assert.match(html, /href="#page-2"/);
  assert.match(html, /loading="lazy"/);
  assert.deepEqual(file.pages.map(p => p.toString('hex')), original);
  assert.throws(() => pdfPreviewPage({ ...file, pages: [Buffer.alloc(8)] }, path), /无效/);
});
