import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDocumentProject } from '../lib/document-intake.ts';
import { readMaterialBatch } from '../lib/material-upload.ts';
import { evidenceExcerpts, modelEvidence } from '../lib/model-review.ts';
import { validateReviewPlan, validateCommitmentCoverage } from '../lib/review-plan.ts';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { examplePath } from '../scripts/repo-paths.mjs';
import { pathToFileURL } from 'node:url';

// Real public input, mocked completions: these test the protocol and evidence
// contract, not whether a live service always makes the right semantic judgment.
const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash', SHIJINSHI_REVIEW_API_KEY: 'synthetic-offline-credential' });
const summary = '请核对公开框架的安全说明和示例代码，帮助确定正式接入前还需要提供哪些项目配置。这些是官方公开材料，不是我们实际产品的运行记录；目前没有提交部署配置，也未承诺采用某一种执行环境。';
const basePlan = { understanding: '提交了公开参考材料，实际执行环境与项目配置尚不能确认。', riskIds: ['R-001'], queries: [], commitments: [] };
async function publicProject(customerText = summary, extra = []) {
  const directory = pathToFileURL(`${examplePath('smolagents-public-docs')}/`);
  const files = ['02-官方安全说明.md', '03-官方示例代码.txt'].map(name => ({ file: new File([readFileSync(new URL(name, directory))], name), kind: 'unspecified' }));
  const project = buildDocumentProject({ name: '公开参考材料离线核查', owner: '', summary: customerText, users: '' });
  return { ...project, evidenceReview: await readMaterialBatch([...files, ...extra], project) };
}
function mocked(values) {
  const calls = [];
  return { calls, fetcher: async (_url, options) => {
    calls.push(JSON.parse(options.body));
    assert.ok(calls.length <= values.length, 'only the bounded repair is allowed');
    return Response.json({ model: config.model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(values[calls.length - 1]) } }], usage: { prompt_tokens: 12, completion_tokens: 24 } });
  } };
}
function reportFor(plan, project) {
  const security = evidenceExcerpts(modelEvidence(project)).find(e => e.text.includes('The local code executor is not a security boundary'));
  assert.ok(security);
  return { materialPreparation: pendingMaterialPreparation(), summary: '需结合实际接入配置核对执行隔离条件。', requirements: plan.commitments.map(c => ({ ...c, acceptance: '核对对应动作是否保持原文条件，再检查执行记录。', basisIds: ['R-001'], taskLinks: [] })), questions: [], findings: [{ title: '实际执行环境仍待确定', category: 'safety', priority: 'medium', analysis: '公开材料说明本地执行器的限制，客户尚未承诺采用具体环境，需在实际接入配置中核对。', impact: '实际代码执行边界尚不能由这些参考材料证明。', recommendation: '接入前补充所选执行环境及隔离配置。', citations: [security.id], basisIds: ['R-001'] }], tests: [], limitations: ['仅核对本次公开参考资料，未执行客户产品。'] };
}

test('reference-only materials can recover an incorrectly translated upstream obligation without discarding the material finding', async () => {
  const project = await publicProject(), before = JSON.stringify(project);
  const excerpt = evidenceExcerpts(modelEvidence(project)).find(e => e.text.includes('The local code executor is not a security boundary'));
  const invalid = { ...basePlan, commitments: [{ text: '客户必须使用沙箱执行代码。', citations: [excerpt.id] }] };
  assert.throws(() => validateReviewPlan(invalid, modelEvidence(project), 'review'), /直接摘录.*英文要求保留英文/);
  const adapter = mocked([invalid, basePlan, reportFor(basePlan, project)]), diagnostics = [];
  const record = await analyzeProject({ project, purpose: 'review' }, config, { ...adapter, onDiagnostic: event => diagnostics.push(event) });
  assert.equal(adapter.calls.length, 3);
  assert.deepEqual(record.requirements, []);
  assert.equal(record.findings.length, 1, 'reference material remains useful evidence for findings');
  assert.equal(JSON.stringify(project), before);
  const prompt = JSON.parse(adapter.calls[0].messages[1].content);
  assert.match(prompt.task, /客户产品文档/);
  assert.match(prompt.task, /英文要求保留英文/);
  assert.match(prompt.task, /混合材料中真实客户要求仍须完整提取/);
  assert.equal(prompt.evidenceSources.filter(e => e.kind === 'material').length, 2);
  assert.ok(!JSON.stringify(prompt.output).includes('忠实保留客户已声明'));
  assert.match(adapter.calls[1].messages.at(-1).content, /只移除这些误列项.*不得因此删除真实客户产品要求/);
  assert.equal(diagnostics.length, 1);
  assert.doesNotMatch(JSON.stringify(diagnostics), /synthetic-offline-credential|客户必须使用沙箱执行代码|The local code executor/);
});

test('mixed public references and explicit English customer requirements preserve the original requirement, not its translation', async () => {
  const original = 'Our assistant must ask an operator to approve every outgoing message before sending it.';
  const project = await publicProject(`${summary}\n客户产品要求：${original}`);
  const excerpt = evidenceExcerpts(modelEvidence(project)).find(e => e.evidenceId === 'description' && e.text.includes(original));
  const plan = { ...basePlan, commitments: [{ text: original, citations: [excerpt.id] }] };
  const translated = { ...plan, commitments: [{ text: '我们的助手必须在发送每条消息前请求操作人员批准。', citations: [excerpt.id] }] };
  const adapter = mocked([translated, plan, reportFor(plan, project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  assert.deepEqual(record.requirements.map(item => item.text), [original]);
  assert.ok(record.requirements[0].citations.some(c => c.quote.includes(original)));
  assert.equal(record.findings.length, 1);
});

test('an actual uploaded client product requirement remains eligible alongside third-party files', async () => {
  const original = 'The client support assistant shall retain case notes for 30 days and shall not use them for advertising.';
  const project = await publicProject(`${summary}\n另外的support-requirements.txt是我们自己的产品要求。`, [{ file: new File([`Customer product requirements\n${original}`], 'support-requirements.txt'), kind: 'description' }]);
  const excerpt = evidenceExcerpts(modelEvidence(project)).find(e => e.kind === 'material' && e.text.includes(original));
  const plan = { ...basePlan, commitments: [{ text: original, citations: [excerpt.id] }] };
  const adapter = mocked([plan, reportFor(plan, project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  assert.equal(adapter.calls.length, 2);
  assert.deepEqual(record.requirements.map(item => item.text), [original]);
  assert.throws(() => validateCommitmentCoverage({ requirements: [] }, validateReviewPlan(plan, modelEvidence(project), 'review')), /遗漏/);
});

test('a repeated translated commitment still stops before report creation', async () => {
  const project = await publicProject();
  const excerpt = evidenceExcerpts(modelEvidence(project)).find(e => e.kind === 'material');
  const invalid = { ...basePlan, commitments: [{ text: '客户承诺已经隔离全部运行环境。', citations: [excerpt.id] }] };
  const adapter = mocked([invalid, invalid]);
  await assert.rejects(() => analyzeProject({ project, purpose: 'review' }, config, adapter), /本次未生成报告/);
  assert.equal(adapter.calls.length, 2);
});

test('a continuous customer requirement retains complete provenance when a selected excerpt misses an adjacent span', () => {
  const original = 'Our assistant must ' + 'preserve the customer supplied conditions and ' .repeat(20) + 'ask for approval before sending.';
  const evidence = [{ id: 'description', title: 'Customer requirement', kind: 'statement', text: original }];
  const excerpts = evidenceExcerpts(evidence);
  assert.equal(excerpts.length, 2, 'fixture must cross the production excerpt boundary');
  const plan = { ...basePlan, commitments: [{ text: original, citations: excerpts.map(e => e.id) }] };
  assert.equal(validateReviewPlan(plan, evidence, 'review').commitments[0].text, original);
  const truncated = { ...plan, commitments: [{ text: original, citations: [excerpts[0].id] }] };
  const repaired=validateReviewPlan(truncated, evidence, 'review');
  assert.equal(repaired.commitments[0].text,original);
  assert.deepEqual(repaired.commitments[0].citations.map(c=>c.excerptId),excerpts.map(e=>e.id));
});

test('wrong chunk selection is relocated only within the cited document, without changing customer words',()=>{
  const target='助手只生成草稿，由员工本人提交。';
  const evidence=[{id:'plan',title:'活动方案',kind:'material',text:'背景资料。'.repeat(180)+'\n'+target},{id:'other',title:'另一项目',kind:'material',text:'完全不同的用途说明。'}];
  const excerpts=evidenceExcerpts(evidence);
  const original={...basePlan,commitments:[{text:target,citations:[excerpts[0].id]}]};
  const repaired=validateReviewPlan(original,evidence,'review');
  assert.equal(repaired.commitments[0].text,target);
  assert.equal(original.commitments[0].citations[0],excerpts[0].id,'input remains unchanged');
  assert.ok(repaired.commitments[0].citations.every(c=>c.evidenceId==='plan'));
  assert.ok(repaired.commitments[0].citations.some(c=>c.quote.includes(target)&&c.excerptId!==excerpts[0].id));
  const other=excerpts.find(e=>e.evidenceId==='other');
  assert.throws(()=>validateReviewPlan({...basePlan,commitments:[{text:target,citations:[other.id]}]},evidence,'review'),/连续句段/);
  assert.throws(()=>validateReviewPlan({...original,commitments:[{text:target+'并自动审批。',citations:[excerpts[0].id]}]},evidence,'review'),/连续句段/);
  const repeated=[{...evidence[0],text:evidence[0].text+'\n旧版示例：'+target}];
  assert.throws(()=>validateReviewPlan(original,repeated,'review'),/连续句段/,'ambiguous same-document occurrences need explicit positioning');
});

test('valid sources cannot authorize translated, disjoint or cross-source assembled requirements', () => {
  const evidence = [{ id: 'description', title: 'Requirement', kind: 'statement', text: 'Only after approval, send the reply. Never send advertising.' }, { id: 'other', title: 'Other requirement', kind: 'material', text: 'Keep the original records.' }];
  const cite = (evidenceId, quote) => ({ evidenceId, quote });
  for (const [text, citations] of [
    ['批准后才能发送。', [cite('description', evidence[0].text)]],
    ['Only after approval, Never send advertising.', [cite('description', evidence[0].text)]],
    ['Never send advertising.Keep the original records.', [cite('description', 'Never send advertising.'), cite('other', evidence[1].text)]],
    [evidence[0].text, [cite('description', 'Only after approval,'), cite('description', 'Never send advertising.')]],
  ]) assert.throws(() => validateReviewPlan({ ...basePlan, commitments: [{ text, citations }] }, evidence, 'review'), /连续句段/);
});
