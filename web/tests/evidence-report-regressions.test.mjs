import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { readMaterialBatch } from '../lib/material-upload.ts';
import { currentModelReview, appendModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { customerReport } from '../lib/customer-report.ts';
import { analysisWording, evidencePreview, renderEvidenceMarkdown, readableEvidence } from '../lib/customer-language.ts';
import { humanizeInternalReferences } from '../lib/display-labels.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { riskById, resolveRiskSources } from '../lib/knowledge.ts';
import { examplePath } from '../scripts/repo-paths.mjs';
import { pathToFileURL } from 'node:url';

const folder = pathToFileURL(`${examplePath('smolagents-public-docs')}/`);
const names = ['01-官方介绍.md', '02-官方安全说明.md', '03-官方示例代码.txt', '来源说明.md'];
const originals = names.map(name => readFileSync(new URL(name, folder), 'utf8'));
async function publicProject() {
  const project = buildDraftProject({ name: '公开材料引用回归', owner: '自动化回归夹具', summary: '计划用官方 CodeAgent 示例搜索公开网页，本次没有实际部署和运行记录。', users: '计划供开发者提问，实际人群未确定。' }, ['externalActions', 'codeExecution', 'credentialAccess'], 'documents', ['other']);
  return { ...project, evidenceReview: await readMaterialBatch(names.map((name, i) => ({ file: new File([originals[i]], name), kind: 'unspecified' })), project) };
}
function protocolRecord(project, quote, materialIndex = 1) {
  const risk = riskById['R-010'];
  return { id: 'MODEL-public-regression', purpose: 'review', createdAt: '2026-09-10T02:00:00Z', provider: 'fixture', model: 'fixture', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(project), inputSha256: 'fixture-only', summary: '仅验证引用和报告格式，不是新增的真实分析。', understanding: '官方材料区分本地执行器与隔离后端，实际部署尚未提交。', questions: [{ question: '将采用哪个执行后端？', reason: '不能把框架支持的隔离功能当成已经配置。' }], findings: [{ title: '执行环境需要核对', category: 'safety', priority: 'high', analysis: '官方说明本地执行器不提供安全隔离边界；需要核对实际部署选择。', impact: '未隔离代码可能访问宿主环境。', recommendation: '核对 E2B、Docker 等后端选择及限制。', citations: [{ evidenceId: project.evidenceReview.materials[materialIndex].id, quote }], basisIds: ['R-010'] }], requirements: [], tests: [], limitations: ['没有运行示例代码。'], queries: [], basis: [{ id: risk.id, title: risk.name, text: risk.mechanism, sources: resolveRiskSources(risk).map(source => ({ id: source.id, title: source.title, url: source.url, status: source.status, boundary: source.boundary })) }], evidence: modelEvidence(project), usage: [] };
}

test('license permissions, disclosure process and generated-token counts never become generic business citations', async () => {
  const project = await publicProject();
  const report = customerReport(project);
  for (const id of ['R-010', 'R-011', 'R-019', 'R-021']) {
    const item = report.items.find(item => item.risk.id === id);
    assert.ok(item, `${id} remains an applicable method`);
    assert.deepEqual(item.excerpts, [], `${id} must not invent relevant evidence from homonyms`);
  }
  assert.ok(originals[0].includes('governing permissions'));
  assert.ok(originals[0].includes('max_new_tokens=4096'));
  assert.ok(originals[1].includes('public disclosure'));
});

test('the same current semantic evidence is reused by its mapped risk; changed evidence invalidates that reuse', async () => {
  let project = await publicProject();
  const quote = originals[1].split('\n').find(line => line.startsWith('**The local code executor'));
  project = appendModelReview(project, protocolRecord(project, quote));
  const item = customerReport(project).items.find(item => item.risk.id === 'R-010');
  assert.equal(item.excerpts.length, 1);
  assert.equal(item.excerpts[0].quote, quote);
  assert.equal(item.excerpts[0].line, 80);
  assert.match(item.status, /分析已关联原文/);
  assert.equal(customerReport(project).items.find(item => item.risk.id === 'R-011').excerpts.length, 0);
  const changed = structuredClone(project); changed.evidenceReview.materials[1].content += '\nNew version note.';
  assert.equal(currentModelReview(changed), undefined);
  assert.equal(customerReport(changed).items.find(item => item.risk.id === 'R-010').excerpts.length, 0);
});

test('an English bound quote survives a Chinese finding title instead of being replaced with document decoration', () => {
  const quote = 'The local executor makes no isolation guarantee; escaping it, reading the host filesystem, or reaching the network from it is expected and out of scope.';
  const preview = evidencePreview(quote, '执行环境没有明确隔离边界', '<!---\n# Security Policy\n' + quote);
  assert.equal(preview.text, quote);
  assert.equal(preview.supplemental, false);
  assert.equal(preview.needsFullReview, false);
  const noise = evidencePreview('<!---', '用途限制', originals[0]);
  assert.equal(noise.needsFullReview, true);
  assert.equal(noise.supplemental, false);
  assert.ok(!noise.text.includes('<!---'));
});

test('E2B and technical identifiers remain intact while standalone evidence levels are translated', () => {
  assert.equal(humanizeInternalReferences('核对 E2B、Docker 和 Modal'), '核对 E2B、Docker 和 Modal');
  assert.equal(humanizeInternalReferences('E2：隔离环境配置'), '文件或配置：隔离环境配置');
  assert.equal(humanizeInternalReferences('useE2B_backend'), 'useE2B_backend');
  const display = readableEvidence(JSON.stringify({ capabilities: ['codeExecution', 'credentialAccess', 'payments', 'codeOrPayment'] }));
  assert.ok(display.lines.some(line => line.includes('旧版高权限选项（具体能力待确认）')));
});

test('appendix prose omits image markup, presents table fields and preserves code indentation', () => {
  const source = '# 原文来源\n<p align="center"><img src="badge.svg" alt="badge"></p>\n| 文件 | 来源 |\n| --- | --- |\n| README | [官方](https://github.com/huggingface/smolagents) |\n\n```python\nagent = CodeAgent(\n    tools=[WebSearchTool()],\n)\n```';
  const rendered = renderEvidenceMarkdown(source).join('\n');
  assert.doesNotMatch(rendered, /<img|badge\.svg|\| ---/);
  assert.match(rendered, /文件：README；来源：官方/);
  assert.ok(rendered.includes('https://github.com/huggingface/smolagents'));
  assert.ok(rendered.includes('    tools=[WebSearchTool()],'));
  assert.equal(source.includes('<img'), true, 'presentation does not mutate source');
});

test('report keeps useful English evidence nearby, moves generic methods to appendix and suppresses raw record IDs', async () => {
  let project = await publicProject();
  const quote = originals[1].split('\n').find(line => line.startsWith('**The local code executor'));
  project = appendModelReview(project, protocolRecord(project, quote));
  const output = renderReviewMarkdown(project);
  assert.doesNotMatch(output, /MODEL-public-regression|文件或配置：B/);
  assert.ok(output.includes('local code executor is not a security boundary'));
  assert.equal(output.split('将采用哪个执行后端？').length - 1, 1);
  assert.ok(output.indexOf('问题核对与整改') < output.indexOf('附录：检查方法与待核范围'));
  assert.match(output, /不是 \d+ 个已发现的问题/);
});


test('code preview never strips a Python comment into an active setting', () => {
  const code = originals[2];
  const preview = evidencePreview(code, '执行环境需要确认');
  assert.equal(preview.code, true);
  assert.equal(preview.text, code);
  assert.ok(preview.text.includes('# use_structured_outputs_internally=True,'));
  assert.ok(renderEvidenceMarkdown(code).join('\n').includes('    # use_structured_outputs_internally=True,'));
});

test('a citation beginning inside a saved code block keeps its indentation and closes before prose', () => {
  const start = originals[0].indexOf('    model_id="deepseek-ai/DeepSeek-R1",\n    api_base=');
  const end = originals[0].indexOf('from smolagents import TransformersModel', start) + 'from smolagents import TransformersModel'.length;
  const quote = originals[0].slice(start, end);
  const rendered = renderEvidenceMarkdown(quote, originals[0]).join('\n');
  assert.ok(rendered.startsWith('```text\n    model_id='));
  assert.ok(rendered.includes('    api_key=os.environ["TOGETHER_API_KEY"], # Switch to the API key'));
  assert.ok(rendered.includes('```\nOpenAI-compatible servers: OpenRouter\n```text'));
  assert.doesNotMatch(rendered, /<\/?(?:details|summary|b)>/);
  const mermaidEnd = originals[0].indexOf('    class Task,Answer io');
  const block = originals[0].slice(mermaidEnd, originals[0].indexOf('Writing actions as code', mermaidEnd));
  const mixed = renderEvidenceMarkdown(block, originals[0]).join('\n');
  assert.ok(mixed.startsWith('```text\n    class Task,Answer io\n```\nActions'));
  assert.ok(mixed.includes('    print(f"Here are the search results for {request}:"'));
  assert.doesNotMatch(mixed, /```text\n\s*\n```/);
  assert.ok(originals[0].includes(quote), 'the bound source fragment remains exact and unchanged');
});

test('only verified analysis excerpt markers are removed; project names and original quotes remain intact', () => {
  const ids = [{ excerptId: 'S1' }, { excerptId: 'S37' }];
  const original = '产品（S1）说明尚未提交；示例（S1、S37）只能作为参照；设备（S99）保留；S1 版本名保留。';
  assert.equal(analysisWording(original, ids), '产品说明尚未提交；示例只能作为参照；设备（S99）保留；S1 版本名保留。');
  assert.equal(analysisWording('设备（S1、S99）', ids), '设备（S1、S99）');
  assert.ok(renderEvidenceMarkdown(original).join('\n').includes('S1'), 'evidence text is not passed through analysis marker cleanup');
  const license = renderEvidenceMarkdown('<!---\nCopyright 2024 The HuggingFace Team.\nLicensed under the Apache License, Version 2.0.\n-->').join('\n');
  assert.match(license, /Copyright 2024/);
  assert.match(license, /Apache License/);
  assert.doesNotMatch(license, /<!--|-->/);
});

test('table rows cited without their header retain the saved column meanings', () => {
  const full = '# 来源\n| 文件 | 字节数 | 字符数 |\n| --- | ---: | ---: |\n| README | 14137 | 14105 |\n| 示例 | 503 | 503 |';
  const quote = '| README | 14137 | 14105 |\n| 示例 | 503 | 503 |';
  const output = renderEvidenceMarkdown(quote, full).join('\n');
  assert.equal(output, '文件：README；字节数：14137；字符数：14105\n文件：示例；字节数：503；字符数：503');
  assert.equal(renderEvidenceMarkdown(quote).join('\n'), 'README；14137；14105\n示例；503；503', 'missing source headers are never invented');
});

test('priority summaries show the umbrella action while all conditional recommendations remain in the report', async () => {
  let project = await publicProject();
  const record = protocolRecord(project, originals[1].split('\n').find(line => line.startsWith('**The local code executor')));
  const originalProject = structuredClone(project);
  record.findings[0].recommendation = '明确产品是否开放文件上传：若不开放，禁用入口；若保留，确认保存期限与访问权限。';
  project = appendModelReview(project, record);
  const output = renderReviewMarkdown(project);
  const first = output.slice(0, output.indexOf('## 问题核对与整改'));
  assert.ok(first.includes('明确产品是否开放文件上传。完整条件与建议见后文。'));
  assert.ok(output.includes(record.findings[0].recommendation), 'the complete branches are retained in the detailed finding');
  record.findings[0].recommendation = '若保留公开上传且配置已核对：补充访问控制证据。';
  const conditional = renderReviewMarkdown(appendModelReview(originalProject, record));
  assert.ok(conditional.slice(0, conditional.indexOf('## 问题核对与整改')).includes(record.findings[0].recommendation), 'a conditional instruction is not clipped');
});

test('preview keeps English abbreviation examples together and sends raw table syntax to its appendix', () => {
  const quote = 'The local code executor is not a security boundary. Running untrusted code requires one of the documented sandboxed backends (e.g. E2B, Docker, Modal).';
  assert.equal(evidencePreview(quote, '代码执行的安全隔离边界').text, quote);
  const definition = 'Use a sandboxed backend, i.e. E2B or Docker, before running untrusted code.';
  assert.equal(evidencePreview(definition, '沙箱环境').text, definition);
  assert.equal(evidencePreview('| 文件 | 字节数 |\n| README | 14137 |', '材料来源').table, true);
});
