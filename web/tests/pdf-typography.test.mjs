import { renderMaterialPreparation } from '../lib/material-requirements.ts';
import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { runtimeDir } from '../scripts/repo-paths.mjs';

test('the rendered PDF distinguishes bold, preserves literal evidence and links, and continues long tables without losing text', t => {
  const python = process.env.SHIJINSHI_PDF_PYTHON || join(runtimeDir(), 'venv/bin/python');
  if (!existsSync(python) || !existsSync('/System/Library/Fonts/STHeiti Medium.ttc') || spawnSync(python, ['-c', 'import pdfplumber, reportlab']).status !== 0) {
    t.skip('requires the configured Chinese PDF runtime'); return;
  }
  const directory = mkdtempSync(join(tmpdir(), 'shijinshi-pdf-type-'));
  try {
    const input = join(directory, 'report.md'), output = join(directory, 'report.pdf');
    writeFileSync(input, [
      '# 报告排版回归', '## 01 结论与证据',
      '**关键结论：** 正文保持十一磅。',
      String.raw`原始符号：** *** **** \*\*原文\*\*。`,
      '<b>客户原文不是排版指令</b>',
      String.raw`官方来源：https://example.com/a\_b?x=1&y=2`,
      '| 待办 | 验证 |', '| --- | --- |',
      ...Array.from({ length: 42 }, (_, i) => `| 第${i + 1}项 | ${'核对执行记录及负责人意见。'.repeat(i === 20 ? 180 : 2)}行末${i + 1} |`),
      '末尾验收完整。', ...renderMaterialPreparation(pendingMaterialPreparation(), []),
    ].join('\n'));
    const render = spawnSync(python, [fileURLToPath(new URL('../scripts/render_governance_pdf.py', import.meta.url)), input, output], { encoding: 'utf8' });
    assert.equal(render.status, 0, render.stderr);
    const inspect = spawnSync(python, ['-c', `
import json,sys,pdfplumber
from pypdf import PdfReader
with pdfplumber.open(sys.argv[1]) as pdf:
    pages=[p.crop((0,40,p.width,p.height-40)).extract_text() or '' for p in pdf.pages]
    words=pdf.pages[0].extract_words(extra_attrs=['fontname','size'])
links=[a.get_object().get('/A',{}).get('/URI') for p in PdfReader(sys.argv[1]).pages for a in p.get('/Annots',[])]
print(json.dumps({'pages':pages,'words':words,'links':links},ensure_ascii=False))
`, output], { encoding: 'utf8', maxBuffer: 2 * 1024 * 1024 });
    assert.equal(inspect.status, 0, inspect.stderr);
    const result = JSON.parse(inspect.stdout), body = result.pages.join('\n').replace(/\s+/g, '');
    for (const literal of ['**', '***', '****', '**原文**', '<b>客户原文不是排版指令</b>', '末尾验收完整。']) assert.ok(body.includes(literal), literal);
    assert.ok(result.links.includes('https://example.com/a_b?x=1&y=2'));
    assert.ok(result.links.includes('https://kjs.moa.gov.cn/gzdt/202605/t20260514_6484163.htm'));
    assert.ok(result.links.includes('https://www.most.gov.cn/xxgk/xinxifenlei/fdzdgknr/fgzc/gfxwj/gfxwj2023/202310/t20231008_188309.html'));
    assert.ok(!result.links.some(link => link?.endsWith(')')));
    const bold = result.words.find(w => w.text === '关键结论：'), normal = result.words.find(w => w.text.includes('正文保持'));
    assert.ok(bold && normal);
    assert.notEqual(bold.fontname, normal.fontname, 'Chinese emphasis must use a distinct bold face');
    assert.equal(Math.round(normal.size), 11);
    assert.ok(result.pages.length > 3, 'fixture must span multiple pages');
    for (let i = 1; i <= 42; i++) assert.ok(body.includes(`行末${i}`), `long table must preserve row ${i}`);
    for (const page of result.pages.filter(p => p.includes('行末'))) assert.match(page, /待办\s+验证/, 'table headers repeat on continuation pages');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
