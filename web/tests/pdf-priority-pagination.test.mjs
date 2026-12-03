import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { customerDate } from '../lib/customer-language.ts';
import { runtimeDir } from '../scripts/repo-paths.mjs';

// Remove only Markdown presentation syntax consumed by this renderer. Keep
// punctuation, case, URLs, numbers and code content in the full-body comparison.
function visibleMarkdown(markdown) {
  let code = false;
  return markdown.split(/\r?\n/).flatMap(line => {
    if (/^\s*```/.test(line)) { code = !code; return []; }
    if (code) return [line];
    return [line.replace(/^#{1,4} /, '').replace(/\\(.)/g, (match, character) => '\\`*_{}[]<>()#|!'.includes(character) ? character : match).replace(/^- /, '• ')];
  }).join('\n');
}

test('material report priorities keep their opening paragraph and 11 pt body; the PDF preserves current Markdown and historical evidence', t => {
  const python = process.env.SHIJINSHI_PDF_PYTHON || join(runtimeDir(), 'venv/bin/python');
  if (!existsSync(python) || !existsSync('/System/Library/Fonts/STHeiti Light.ttc') || spawnSync(python, ['-c', 'import pdfplumber, reportlab']).status !== 0) {
    t.skip('requires the configured Chinese PDF runtime'); return;
  }
  const backupUrl = new URL('./fixtures/archive/platform-review/public-materials-draft-0.1-backup.json', import.meta.url);
  const project = JSON.parse(readFileSync(backupUrl, 'utf8')).backup, before = JSON.stringify(project);
  const markdown = renderReviewMarkdown(project);
  assert.equal(JSON.stringify(project), before);
  const directory = mkdtempSync(join(tmpdir(), 'shijinshi-priority-pages-'));
  try {
    const input = join(directory, 'report.md'), output = join(directory, 'report.pdf');
    writeFileSync(input, markdown);
    const render = spawnSync(python, [fileURLToPath(new URL('../scripts/render_governance_pdf.py', import.meta.url)), input, output], { encoding: 'utf8' });
    assert.equal(render.status, 0, render.stderr);
    const inspect = spawnSync(python, ['-c', `
import json,sys,pdfplumber
def inspect(path):
    with pdfplumber.open(path) as pdf:
        pages=[];fonts=[]
        for page in pdf.pages:
            # Crop only the repeated page furniture, not body lines that happen
            # to begin with the product name (for example, a historical review owner).
            text=page.crop((0,40,page.width,page.height-40)).extract_text() or ''
            pages.append(text)
            for word in page.extract_words(extra_attrs=['size']):
                if word['text'].startswith('建议先做：'):fonts.append(round(word['size'],1))
        return {'pages':pages,'suggestionFontSizes':fonts}
print(json.dumps({'current':inspect(sys.argv[1])},ensure_ascii=False))
`, output], { encoding: 'utf8', maxBuffer: 1024 * 1024 });
    assert.equal(inspect.status, 0, inspect.stderr);
    const { current } = JSON.parse(inspect.stdout);
    const normalize = value => value.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    const firstTitle = '1. 待核实代码执行隔离机制：不能以本地执行器作为安全边界';
    assert.ok(normalize(current.pages[0]).includes(normalize(firstTitle)));
    assert.ok(current.pages[0].includes('判断状态：待核对'));
    assert.ok(current.pages[0].includes('建议先做：在接入前清单中明确要求提供执行后端选型与隔离配置'));
    const priorities = markdown.match(/^### \d+\. .+$/gm);
    assert.equal(priorities.length, 3);
    for (const title of priorities) {
      const page = current.pages.find(text => normalize(text).includes(normalize(title.replace(/^### /, ''))));
      const opening = markdown.slice(markdown.indexOf(title) + title.length).split(/^#{1,3} /m)[0].split(/\r?\n/).filter(line => /^(判断状态|建议先做)：/.test(line));
      assert.equal(opening.length, 2, 'each fixture priority must have its own status and opening suggestion');
      for (const paragraph of opening) assert.ok(page && normalize(page).includes(normalize(paragraph)), `${title} must retain its own complete status and opening suggestion on the same page`);
    }
    assert.ok(current.suggestionFontSizes.length >= 3);
    assert.ok(current.suggestionFontSizes.every(size => size === 11), 'pagination does not shrink the 11 pt body font');
    const currentBody = current.pages.join('\n');
    const compact = value => value.replace(/\s+/gu, '');
    const expected = compact(visibleMarkdown(markdown)), actual = compact(currentBody);
    let mismatch = 0;
    while (mismatch < Math.min(expected.length, actual.length) && expected[mismatch] === actual[mismatch]) mismatch++;
    assert.ok(actual === expected, `the current PDF must preserve the complete current Markdown body, including new normative sections; expected ${expected.length} characters, got ${actual.length}; first difference at ${mismatch}: expected ${JSON.stringify(expected.slice(Math.max(0, mismatch - 40), mismatch + 100))}, got ${JSON.stringify(actual.slice(Math.max(0, mismatch - 40), mismatch + 100))}`);

    // The historical PDF remains a regression fixture for layout and evidence,
    // not a frozen copy of normative sources that are intentionally maintained.
    const historicalPassages = ['name', 'version', 'team', 'useCase', 'affected'].map(key => ({ label: `project ${key}`, text: project[key] }));
    const materialQuotes = [...new Map((project.checkWorkflow?.issues || []).flatMap(issue => issue.sources).filter(source => source.kind === 'material').map(source => [source.quote, source])).values()];
    assert.ok(materialQuotes.length > 0, 'the historical fixture must contain original material quotations');
    for (const source of materialQuotes) historicalPassages.push({ label: `original quotation from ${source.title}`, text: source.quote });
    const history = [...(project.checkWorkflow?.issues || []), ...(project.checkWorkflow?.requirements || [])].flatMap(item => item.history);
    assert.ok(history.length > 0, 'the historical fixture must exercise saved handling history');
    for (const entry of history) {
      historicalPassages.push({ label: 'historical reviewer', text: entry.owner }, { label: 'historical handling note', text: entry.note }, { label: 'historical handling time', text: customerDate(entry.at) });
    }
    for (const passage of historicalPassages) {
      const text = normalize(passage.text);
      assert.ok(text, `${passage.label} must not be empty`);
      assert.ok(normalize(markdown).includes(text), `${passage.label} must survive report assembly`);
      assert.ok(normalize(currentBody).includes(text), `${passage.label} must survive PDF rendering`);
    }
    assert.equal(JSON.stringify(project), before, 'rendering and evidence verification must not mutate the historical project');
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
