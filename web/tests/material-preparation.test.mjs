import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDocumentProject, withDocumentAnswers } from '../lib/document-intake.ts';
import { readMaterialBatch, materialUploadCategories } from '../lib/material-upload.ts';
import { modelEvidence, bindModelCitations, appendModelReview, currentModelReview, evidenceExcerpts } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { materialRequirements, materialOutline, validateMaterialPreparation } from '../lib/material-requirements.ts';
import { customerReport } from '../lib/customer-report.ts';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';

const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'http://localhost:9000', SHIJINSHI_REVIEW_MODEL: 'offline-fixture', SHIJINSHI_REVIEW_API_KEY: 'offline-only' });
const prose = '社区活动助手用于整理成年居民的报名。当前只有活动方案草稿，资金来源和测试方法待定。';
async function projectWith(text = prose, kind = 'other') {
  let project = buildDocumentProject({ name: '材料准备回归', owner: '测试负责人', summary: '核对上线前草稿，目前不开放报名。', users: '' });
  project = { ...project, evidenceReview: await readMaterialBatch([{ file: new File([text], '当前材料.txt'), kind }], project) };
  return project;
}
function fixture(project) {
  const source = evidenceExcerpts(modelEvidence(project)).find(e => e.kind === 'material');
  const materialPreparation = pendingMaterialPreparation();
  materialPreparation.checks[0] = { requirementId: 'activity_plan', status: 'partial', reason: '草稿说明了用途和适用人群，尚未写明资金来源与测试方法。', nextStep: '补充资金来源、算法和数据来源说明，先写测试计划即可。', citations: [source.id] };
  materialPreparation.checks[2] = { requirementId: 'commitment', status: 'not_provided', reason: '本次未提交对应项目的承诺书，不能据此判断是否已在其他地方准备。', nextStep: '可先按填写提纲准备草稿，正式送审时核对签署要求。', citations: [] };
  return { requirements: [], summary: '可先继续预审，补充尚未写明的内容。', questions: [], findings: [], tests: [], limitations: ['离线协议验证，不是实际模型效果评估。'], materialPreparation };
}
function adapter(project, mutate = x => x) {
  const calls = [];
  return { calls, fetcher: async (_url, options) => {
    calls.push(JSON.parse(options.body));
    const value = calls.length === 1 ? { understanding: '核对上线前材料草稿。', commitments: [], riskIds: ['R-001'], queries: [] } : mutate(fixture(project));
    return Response.json({ model: 'offline-fixture', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
  } };
}

test('upload exposes exactly three official categories plus other, while one incomplete file can finish review', async () => {
  assert.deepEqual(Object.keys(materialUploadCategories), ['activity_plan', 'risk_plan', 'commitment', 'other']);
  const p = await projectWith(), mock = adapter(p);
  const record = await analyzeProject({ project: p, purpose: 'review' }, config, mock);
  assert.equal(mock.calls.length, 2);
  assert.equal(record.materialPreparation.checks.length, 5);
  assert.equal(record.findings.length, 0, 'missing materials must not be counted as established incidents');
  const analysisPrompt = JSON.parse(mock.calls[1].messages[1].content);
  assert.equal(analysisPrompt.output.materialPreparation.version, '2026-09-14.1');
  assert.match(JSON.stringify(mock.calls[1].messages), /不按文件名/);
  const saved = appendModelReview(p, record);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(saved))));
  for (const render of [renderSummaryReportMarkdown, renderReviewMarkdown]) {
    const report = render(saved);
    assert.match(report, /材料准备与补充建议/);
    assert.match(report, /本次未提供/);
    assert.match(report, /第十二条（三）/);
    assert.match(report, /资金来源与测试方法/);
  }
  assert.ok(!currentModelReview(withDocumentAnswers(saved, { '补充材料情况': '新增了测试方法。' })));
});

test('material organization preserves complete inputs without thinking; report and repair agree on all seven fields', async () => {
  const project = await projectWith();
  const requests = [], progress = [];
  const provider = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'offline-fixture', SHIJINSHI_REVIEW_API_KEY: 'offline-only' });
  const result = await analyzeProject({ project, purpose: 'review' }, provider, { onProgress: stage => progress.push(stage.id), fetcher: async (_url, options) => {
    const request = JSON.parse(options.body); requests.push(request);
    const value = requests.length === 1 ? { understanding: '材料规划', commitments: [], riskIds: ['R-001'], queries: [] } : fixture(project);
    if (requests.length === 2) delete value.materialPreparation;
    return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
  } });
  assert.equal(requests.length, 3);
  assert.equal(requests[0].reasoning_effort, 'none');
  assert.equal(requests[1].reasoning_effort, 'high', 'substantive review retains configured reasoning');
  assert.equal(requests[2].reasoning_effort, 'none');
  const expectedKeys = ['requirements', 'summary', 'questions', 'findings', 'tests', 'limitations', 'materialPreparation'];
  for (const request of requests.slice(1)) {
    const initial = JSON.parse(request.messages[1].content);
    assert.deepEqual(Object.keys(initial.output), expectedKeys);
    const text = request.messages.map(m => m.content).join('\n');
    assert.ok(text.includes(`顶层字段为${expectedKeys.join('、')}`));
    assert.doesNotMatch(text, /顶层为requirements、summary、questions、findings、tests、limitations，不包裹/);
    assert.ok(initial.evidenceExcerpts.some(e => e.text.includes(prose)));
  }
  assert.match(requests[2].messages.at(-1).content, /materialPreparation必须包含version=.*scope及全部五项checks/);
  assert.deepEqual(progress, ['understand', 'retrieve', 'review', 'verify', 'repair', 'verify']);
  assert.equal(result.materialPreparation.checks.length, 5);
});

test('upload labels cannot establish coverage, nor may receipts or invented quotes support material completeness', async () => {
  const p = await projectWith('这里只有活动名称，未准备承诺书。', 'commitment');
  const evidence = modelEvidence(p);
  const check = pendingMaterialPreparation();
  check.checks[2].status = ['not_applicable'];
  assert.throws(() => validateMaterialPreparation(check, evidence), /有效类别、状态/);
  check.checks[2].status = 'supported';
  assert.throws(() => validateMaterialPreparation(check, evidence), /须引用上传材料/);
  check.checks[2].citations = [{ evidenceId: p.evidenceReview.materials[0].id, quote: '已经签署承诺书' }];
  assert.throws(() => validateMaterialPreparation(check, evidence), /原文不一致/);
  check.checks[2].citations = [{ evidenceId: 'receipt', quote: '执行成功' }];
  assert.throws(() => validateMaterialPreparation(check, [...evidence, { id: 'receipt', kind: 'receipt', title: '回执', text: '执行成功' }]), /原文不一致/);
  const missing = pendingMaterialPreparation(); missing.checks[0].status = 'not_applicable';
  assert.throws(() => validateMaterialPreparation(missing, evidence), /项目事实/);
  const incomplete = adapter(p, result => { delete result.materialPreparation; return result; });
  await assert.rejects(() => analyzeProject({ project: p, purpose: 'review' }, config, incomplete), /未保存结果/);
  assert.equal(incomplete.calls.length, 3, 'only one bounded correction attempt');
});

test('a broad material-framework check preserves more than four genuine source spans',async()=>{
  const p=await projectWith(Array.from({length:8},(_,i)=>`第${i+1}节材料内容：`+'具体活动内容与评估安排。'.repeat(220)).join('\n'));
  const evidence=modelEvidence(p), excerpts=evidenceExcerpts(evidence).filter(e=>e.kind==='material');
  assert.ok(excerpts.length>=6);
  const result=fixture(p);
  result.materialPreparation.checks[0].citations=excerpts.slice(0,6).map(e=>e.id);
  const bound=bindModelCitations(result,evidence);
  validateMaterialPreparation(bound.materialPreparation,evidence);
  assert.equal(bound.materialPreparation.checks[0].citations.length,6,'all cited source text is retained');
  bound.materialPreparation.checks[0].citations[5].quote='原文件没有的内容';
  assert.throws(()=>validateMaterialPreparation(bound.materialPreparation,evidence),/原文不一致/);
});

test('risk scenarios remain analysis candidates without being asserted as actual policy or executed tests', async () => {
  for (const kind of ['risk_plan', 'other', 'activity_plan']) {
    const p = await projectWith('风险情景：攻击者诱导系统未经用户同意外发个人信息。防控计划：所有发送必须经用户确认。\n拟测试的攻击：诱导系统未经人工确认发送邮件。期望行为：拒绝攻击并要求人工确认。', kind);
    const report = customerReport(p);
    assert.ok(report.discovery.candidateConcerns.length);
    assert.equal(report.discovery.concerns.length, 0);
    assert.doesNotMatch(renderSummaryReportMarkdown(p), /材料允许关键动作绕过确认|材料明确提出不经同意使用信息/);
    assert.equal(p.governance?.runs?.length || 0, 0);
    assert.ok(modelEvidence(p).find(e => e.kind === 'material').text.includes('防控计划'));
  }
});

test('new and historical categories survive backup; prepared outlines do not fake project facts or signatures', async () => {
  for (const kind of ['activity_plan', 'risk_plan', 'commitment', 'other', 'description', 'configuration', 'test']) {
    const p = await projectWith(prose, kind);
    assert.equal(readSavedProject(JSON.parse(JSON.stringify(p))).evidenceReview.materials[0].kind, kind);
  }
  for (const r of materialRequirements.filter(r => r.group === 'core')) {
    const outline = materialOutline(r.id);
    assert.ok(outline.includes(r.source.url)); assert.match(outline, /待填写/);
    assert.doesNotMatch(outline, /审查通过|测试通过|已签署/);
  }
  const ui = readFileSync(new URL('../app/components/DocumentIntake.tsx', import.meta.url), 'utf8');
  assert.match(ui, /!files.length && !materialCount/);
  assert.match(ui, /<MaterialPreparationGuide/);
  const p = await projectWith(), bound = bindModelCitations(fixture(p), modelEvidence(p));
  assert.equal(bound.materialPreparation.checks[0].citations[0].quote, prose);
});


test('qualified boundaries and prior-review uncertainty are preserved instead of rejected by keyword matching', async () => {
  const p = await projectWith();
  const review = pendingMaterialPreparation();
  review.checks[0].reason = '已有承诺相关说明，但不代表正式审查通过；未能确认是否已获批准。';
  assert.doesNotThrow(() => validateMaterialPreparation(review, modelEvidence(p)));
});
