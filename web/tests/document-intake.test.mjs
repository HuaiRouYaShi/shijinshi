import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { blankDocumentFields, buildDocumentProject, hasIntakeContent, readDocumentDraft, withDocumentAnswers } from '../lib/document-intake.ts';
import { readMaterialBatch, selectedMaterialKind } from '../lib/material-upload.ts';
import { appendModelReview, currentModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { isCurrentMaterial } from '../lib/evidence-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { examplePath } from '../scripts/repo-paths.mjs';
import { pathToFileURL } from 'node:url';

const fields = () => ({ ...blankDocumentFields(), name: '公开材料核查' });
const selected = (name, text, kind = 'unspecified') => ({ file: new File([text], name), kind });
const recordFor = project => ({ id: 'review-document-flow', purpose: 'review', createdAt: '2026-09-10T00:00:00Z', model: 'test', provider: 'test', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(project), inputSha256: 'test-input', summary: '材料分析已完成，实际部署范围尚待补充。', questions: [{ question: '是否已有实际部署？', reason: '示例能力不等同于已部署功能。' }], findings: [], tests: [], limitations: ['未执行示例代码。'], understanding: '提交材料描述了一个开源框架。', queries: [], basis: [], evidence: modelEvidence(project), usage: [] });

test('materials can be submitted with only a name without inventing business, region, permission or owner facts', () => {
  const project = buildDocumentProject(fields());
  assert.equal(project.name, '公开材料核查');
  assert.equal(project.team, '待指定');
  assert.match(project.useCase, /未单独提供用途说明/);
  assert.match(project.affected, /尚待核对/);
  assert.deepEqual(project.serviceRegions, ['other']);
  assert.deepEqual(project.capabilities, []);
  assert.deepEqual(project.tools, []);
  assert.deepEqual(project.actions, []);
  assert.equal(project.contractConfirmed, undefined);
  assert.throws(() => buildDocumentProject(blankDocumentFields()), /项目名称/);
});

test('blank persisted questionnaire is not represented as restored substantive answers', () => {
  assert.equal(hasIntakeContent(blankDocumentFields()), false);
  assert.equal(hasIntakeContent(blankDocumentFields(), [], false), false);
  assert.equal(hasIntakeContent({ ...blankDocumentFields(), summary: '  ' }), false);
  assert.equal(hasIntakeContent(fields()), true);
  assert.equal(hasIntakeContent(blankDocumentFields(), ['externalActions']), true);
});

test('public official materials preserve complete bytes and are not semantically classified from extension', async () => {
  const project = buildDocumentProject(fields());
  const sourceDirectory = pathToFileURL(`${examplePath('smolagents-public-docs')}/`);
  const names = ['01-官方介绍.md', '02-官方安全说明.md', '03-官方示例代码.txt', '来源说明.md'];
  const originals = names.map(name => readFileSync(new URL(name, sourceDirectory), 'utf8'));
  const progress = [];
  const state = await readMaterialBatch(names.map((name, i) => selected(name, originals[i])), project, { onFile: (name, index, total) => progress.push({ name, index, total }) });
  assert.equal(state.materials.length, 4);
  state.materials.forEach((material, i) => {
    assert.equal(material.content, originals[i]);
    assert.equal(material.kind, 'other');
    assert.equal(isCurrentMaterial(material, reviewContext(project, projectContract(project))), true);
  });
  assert.deepEqual(progress.map(item => item.index), [1, 2, 3, 4]);
  assert.ok(progress.every(item => item.total === 4));
  assert.equal(selectedMaterialKind('unspecified'), 'other');
  assert.equal(selectedMaterialKind('configuration'), 'configuration');
});

test('a failed or cancelled file batch never partially overwrites previously stored materials', async () => {
  let project = buildDocumentProject(fields());
  project = { ...project, evidenceReview: await readMaterialBatch([selected('existing.txt', 'Existing complete material.')], project) };
  const before = structuredClone(project.evidenceReview);
  await assert.rejects(readMaterialBatch([selected('valid.txt', 'New valid document'), selected('bad.txt', '\u0000binary')], project), /bad.txt/);
  assert.deepEqual(project.evidenceReview, before);
  await assert.rejects(readMaterialBatch([selected('too-large.txt', '中'.repeat(70000))], project), /200KB/);
  await assert.rejects(readMaterialBatch([selected('scan.pdf', 'placeholder')], project, { extractDocument: async () => '' }), /未提取到可读文字/);
  await assert.rejects(readMaterialBatch([selected('big.pdf', 'placeholder')], project, { extractDocument: async () => '中'.repeat(70000) }), /不会截断/);
  const cancel = new AbortController();
  await assert.rejects(readMaterialBatch([selected('cancel.pdf', 'placeholder')], project, { signal: cancel.signal, extractDocument: async () => { cancel.abort(); return 'complete document'; } }), { name: 'AbortError' });
  assert.deepEqual(project.evidenceReview, before);
});

test('read materials and an analyzed draft can be restored; clarification changes invalidate the analysis without deleting it', async () => {
  let project = buildDocumentProject(fields());
  project = { ...project, evidenceReview: await readMaterialBatch([selected('README.md', 'The library provides a web-search example.')], project) };
  project = appendModelReview(project, recordFor(project));
  const restored = readDocumentDraft(JSON.parse(JSON.stringify({ fields: fields(), project, answers: { '是否已有实际部署？': '尚未部署，仅核查官方示例。' } })));
  assert.ok(restored);
  assert.equal(restored.project.evidenceReview.materials[0].content, project.evidenceReview.materials[0].content);
  assert.equal(currentModelReview(restored.project)?.id, 'review-document-flow');
  const skipped = withDocumentAnswers(project, { '是否已有实际部署？': '  ' });
  assert.equal(modelContext(skipped), modelContext(project), 'no answer must reuse the first usable report');
  const answered = withDocumentAnswers(project, restored.answers);
  assert.equal(currentModelReview(answered), undefined);
  assert.equal(answered.modelReview.records.length, 1);
  assert.deepEqual(answered.evidenceReview, project.evidenceReview);
  const renamed = buildDocumentProject({ ...fields(), name: '更清楚的项目名称' }, project);
  assert.equal(renamed.id, project.id);
  assert.equal(renamed.evidenceReview.materials[0].content, project.evidenceReview.materials[0].content);
  assert.equal(isCurrentMaterial(renamed.evidenceReview.materials[0], reviewContext(renamed, projectContract(renamed))), true);
  assert.equal(currentModelReview(renamed), undefined);
  assert.equal(renamed.modelReview.records.length, 1);
});

test('material and runtime routes use their own intake flows', () => {
  const intake = readFileSync(new URL('../app/screens/IntakeScreen.tsx', import.meta.url), 'utf8');
  const document = readFileSync(new URL('../app/components/DocumentIntake.tsx', import.meta.url), 'utf8');
  assert.match(intake, /props.mode === "documents" \? <DocumentIntake/);
  assert.match(intake, /<RuntimeIntake \{\.\.\.props\}/);
  assert.match(document, /<MaterialFilePicker/);
  assert.match(document, /record\.questions\.map/);
  assert.match(document, /modelContext\(input\) === modelContext\(project\)/);
  assert.doesNotMatch(document, /capabilityChoices|intakeCapabilities|自动区分|DeepSeek/);
});


test('clearing an existing clarification removes it from new input but preserves analysis history', () => {
  let project = buildDocumentProject(fields());
  project = { ...project, modelReview: { records: [], answers: [{ question: '是否已有实际部署？', answer: '仅内部部署' }, { question: '负责人是谁？', answer: '核对人' }] } };
  project = appendModelReview(project, recordFor(project));
  const changed = withDocumentAnswers(project, { '是否已有实际部署？': '' });
  assert.deepEqual(changed.modelReview.answers, [{ question: '负责人是谁？', answer: '核对人' }]);
  assert.deepEqual(changed.modelReview.records, project.modelReview.records);
  assert.notEqual(modelContext(changed), modelContext(project));
  assert.equal(project.modelReview.answers.length, 2);
});

test('refresh after editing an analyzed material intake uses the edited scope, retaining originals as prior analysis', async () => {
  let project = buildDocumentProject(fields());
  project = { ...project, evidenceReview: await readMaterialBatch([selected('description.txt', 'Complete source material.')], project) };
  project = appendModelReview(project, recordFor(project));
  const before = structuredClone(project);
  const edited = { ...fields(), name: '客户修改后的项目', summary: '尚未部署，仅用合成数据测试。' };
  const restored = readDocumentDraft({ fields: edited, project, answers: {}, step: 'materials' });
  assert.equal(restored.project.name, edited.name);
  assert.equal(restored.project.useCase, edited.summary);
  assert.equal(restored.step, 'materials');
  assert.equal(currentModelReview(restored.project), undefined);
  assert.deepEqual(restored.project.modelReview.records, before.modelReview.records);
  assert.equal(restored.project.evidenceReview.materials[0].content, before.evidenceReview.materials[0].content);
  assert.equal(isCurrentMaterial(restored.project.evidenceReview.materials[0], reviewContext(restored.project, projectContract(restored.project))), true);
  assert.deepEqual(project, before, 'restoring must not mutate the saved source object');
});

test('refresh preserves the material step and identifies unread selections without claiming their bytes were restored', () => {
  const project = buildDocumentProject(fields());
  const analyzed = appendModelReview(project, recordFor(project));
  const returned = readDocumentDraft({ fields: fields(), project: analyzed, answers: {}, step: 'materials' });
  assert.equal(returned.step, 'materials');
  const pending = readDocumentDraft({ fields: fields(), project: analyzed, answers: {}, step: 'clarify', pendingFiles: ['new-policy.pdf'] });
  assert.equal(pending.step, 'materials');
  assert.deepEqual(pending.pendingFiles, ['new-policy.pdf']);
  assert.equal(pending.project.evidenceReview.materials.length, 0, 'names must never become source evidence');
  const legacy = readDocumentDraft({ fields: fields(), project: analyzed, answers: {} });
  assert.equal(legacy.step, 'clarify', 'unchanged legacy drafts retain their usable analysis');
  const blankName = readDocumentDraft({ fields: { ...fields(), name: '' }, project: analyzed, answers: {}, step: 'clarify' });
  assert.equal(blankName.step, 'materials', 'cleared required names cannot skip straight to a report');
});
