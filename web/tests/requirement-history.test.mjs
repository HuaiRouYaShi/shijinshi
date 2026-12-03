import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { isPreviousRequirement, requirementGroups, requirementCoverage, coverageLabels, readCheckWorkflow, saveRequirement } from '../lib/check-workflow.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewSummary } from '../lib/review.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

const description = '首版只做售后。回复须店主逐条确认再发送，不退款、不付款、不删除原始记录、不自行促销。';
const draft = () => buildDraftProject({ name: '重复提取回归样本', owner: '虚构店主', summary: description, users: '店主与客户' }, ['personalData', 'contentPublishing'], 'guided', ['china']);
const requirement = text => ({ text, acceptance: `核对这条承诺的实现：${text}`, basisIds: ['R-004'], citations: [{ evidenceId: 'description', quote: description }], taskLinks: [] });
function record(p, requirements = [], extra = {}) {
  return { id: 'REQ-REVIEW-fixture-' + crypto.randomUUID(), purpose: 'review', createdAt: new Date().toISOString(), provider: 'fixture', model: 'fixture', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(p), inputSha256: 'fixture', summary: '报告分组协议夹具。', understanding: '售后功能具有明确限制。', queries: [], requirements, findings: [], questions: [], tests: [], limitations: ['只验证持久化与呈现'], basis: [], evidence: modelEvidence(p), usage: [], ...extra };
}
const priorTexts = ['客户发送前逐条由店主确认', '首版不自动退款', '首版不付款或删除原始订单与邮件', '首版不自行发送促销消息'];
const newTexts = ['每次给客户发送回复之前，必须由店主逐条批准', '退款、付款、删除原始记录和自行促销均不在首版范围内'];
const withRephrased = () => {
  let p = draft();
  p = appendModelReview(p, record(p, priorTexts.map(requirement)));
  return appendModelReview(p, record(p, newTexts.map(requirement)));
};

test('rephrased proposals are grouped as two current and four earlier without merging or deleting promises', () => {
  const p = withRephrased(), snapshot = JSON.stringify(p);
  const groups = requirementGroups(p);
  assert.equal(groups.all.length, 6);
  assert.deepEqual(groups.current.map(r => r.text), newTexts);
  assert.deepEqual(groups.previous.map(r => r.text), priorTexts);
  assert.ok(groups.previous.every(r => requirementCoverage(p, r).status === 'previous'));
  assert.equal(coverageLabels.previous, '此前提取，待复核');
  assert.ok(groups.all.every(r => r.status === 'proposed' && r.history.length === 0));
  assert.ok(readCheckWorkflow(p.checkWorkflow));
  const summary = reviewSummary(p, projectContract(p));
  assert.equal(summary.requirementPending, 2);
  assert.equal(summary.requirementPreviousPending, 4);
  assert.equal(JSON.stringify(p), snapshot);
  const invalid = structuredClone(p.checkWorkflow); invalid.requirements[0].status = 'previous';
  assert.equal(readCheckWorkflow(invalid), null);
});

test('same-text untouched proposal refreshes corrected advice and task links while the original record stays intact', () => {
  let p = draft();
  const original = { ...requirement(priorTexts[0]), taskLinks: [{ caseId: 'ethics-purpose-001', reason: '旧提议：错误地把发送确认对应到用途任务。' }] };
  p = appendModelReview(p, record(p, [original]));
  const saved = structuredClone(p.checkWorkflow.requirements[0]), archived = structuredClone(p.modelReview.records[0]);
  const revised = { ...original, text: `  ${original.text}  `, acceptance: '逐条核验发送动作与同一条人工批准绑定；未批准时不得发送。', basisIds: ['R-004', 'R-015'], taskLinks: [], citations: [{ evidenceId: 'description', quote: '回复须店主逐条确认再发送' }] };
  const latest = record(p, [revised]); p = appendModelReview(p, latest);
  assert.equal(p.checkWorkflow.requirements.length, 1);
  const updated = p.checkWorkflow.requirements[0];
  assert.equal(updated.id, saved.id); assert.equal(updated.text, saved.text); assert.equal(updated.createdAt, saved.createdAt);
  assert.equal(updated.acceptance, revised.acceptance); assert.deepEqual(updated.basisIds, revised.basisIds); assert.deepEqual(updated.taskLinks, []);
  assert.equal(updated.sources[0].quote, revised.citations[0].quote); assert.equal(updated.sourceRecordId, latest.id);
  assert.equal(updated.status, 'proposed'); assert.deepEqual(updated.history, []);
  assert.ok(Date.parse(updated.updatedAt) >= Date.parse(saved.updatedAt));
  assert.deepEqual(p.modelReview.records[0], archived);
  assert.deepEqual(p.modelReview.records[0].requirements[0], original);
  assert.equal(isPreviousRequirement(p, updated), false);
  assert.equal(requirementGroups(p).current[0].id, saved.id);
  assert.equal(requirementCoverage(p, updated).status, 'proposed');
});

test('same-text reanalysis cannot overwrite human decisions or an unarchived prior proposal', () => {
  for (const mode of ['confirmed', 'withdrawn', 'history', 'customer', 'missing-original', 'incomplete-original']) {
    let p = draft(); const original = requirement(priorTexts[0]);
    p = appendModelReview(p, record(p, [original]));
    let saved = p.checkWorkflow.requirements[0];
    if (mode === 'confirmed' || mode === 'withdrawn') p = saveRequirement(p, { ...saved, status: mode, owner: p.team, note: '负责人核对后的决定。' });
    if (mode === 'history') saved.history.push({ at: new Date().toISOString(), owner: p.team, status: 'proposed', note: '人工已经处理过这条提议。' });
    if (mode === 'customer') saved.origin = 'customer';
    if (mode === 'missing-original') p.modelReview.records = [];
    if (mode === 'incomplete-original') p.modelReview.records[0].requirements[0].acceptance = '旧档缺失了原验证建议。';
    saved = structuredClone(p.checkWorkflow.requirements.find(item => item.id === saved.id));
    p = appendModelReview(p, record(p, [{ ...original, acceptance: '新一轮建议不得覆盖人工决定。', taskLinks: [] }]));
    assert.deepEqual(p.checkWorkflow.requirements.find(item => item.id === saved.id), saved, mode);
  }
});

test('confirmed, withdrawn, customer-authored and previously handled proposals never move automatically', () => {
  let p = draft();
  p = appendModelReview(p, record(p, ['已确认承诺', '已记录不采用', '人工处理过的提案', '客户原提案', '未处理旧提案'].map(requirement)));
  for (const [text, status] of [['已确认承诺', 'confirmed'], ['已记录不采用', 'withdrawn']]) {
    const r = p.checkWorkflow.requirements.find(item => item.text === text);
    p = saveRequirement(p, { ...r, status, owner: p.team, note: '负责人逐条核对后的决定。' });
  }
  p.checkWorkflow.requirements.find(r => r.text === '人工处理过的提案').history.push({ at: new Date().toISOString(), owner: p.team, status: 'proposed', note: '人工已看过，待补充说明。' });
  p.checkWorkflow.requirements.find(r => r.text === '客户原提案').origin = 'customer';
  const stored = structuredClone(p.checkWorkflow.requirements);
  p = appendModelReview(p, record(p));
  assert.deepEqual(requirementGroups(p).current.map(r => r.text), ['人工处理过的提案', '客户原提案', '已确认承诺', '已记录不采用']);
  assert.deepEqual(requirementGroups(p).previous.map(r => r.text), ['未处理旧提案']);
  assert.deepEqual(p.checkWorkflow.requirements, stored);
  assert.equal(requirementCoverage(p, p.checkWorkflow.requirements.find(r => r.text === '已记录不采用')).status, 'withdrawn');
});

test('only an explicitly newer business review with requirements establishes earlier extraction', () => {
  let p = draft(); const first = record(p, [requirement('旧承诺')]);
  p = appendModelReview(p, first);
  const r = p.checkWorkflow.requirements[0];
  p = appendModelReview(p, record(p, [], { purpose: 'trace' }));
  p = appendModelReview(p, record(p, [], { purpose: 'test-plan' }));
  assert.equal(isPreviousRequirement(p, r), false);
  p = appendModelReview(p, record(p, undefined, { requirements: undefined }));
  assert.equal(isPreviousRequirement(p, r), false, 'legacy records without an extraction field do not assert omission');
  p = appendModelReview(p, record(p));
  assert.equal(isPreviousRequirement(p, r), true);
  assert.equal(isPreviousRequirement(p, { ...r, sourceRecordId: 'missing-record' }), false);
  assert.equal(isPreviousRequirement(p, { ...r, sourceRecordId: p.modelReview.records[1].id }), false);
});

test('PDF keeps earlier proposal wording, acceptance and provenance in an appendix; web uses a closed history group', () => {
  const p = withRephrased(), markdown = renderReviewMarkdown(p);
  const appendixAt = markdown.indexOf('## 附录：此前提取的要求（待复核）');
  assert.ok(appendixAt > markdown.indexOf('## 业务与材料分析'));
  const body = markdown.slice(0, markdown.indexOf('## 附录：要求与问题的原文摘录'));
  const appendix = markdown.slice(appendixAt);
  for (const r of requirementGroups(p).previous) {
    assert.ok(!body.includes(`### ${r.text}`));
    assert.ok(appendix.includes(r.text));
    assert.ok(appendix.includes(r.acceptance));
    assert.ok(!appendix.includes(r.sourceRecordId), 'internal record IDs stay out of customer prose');
    assert.ok(p.modelReview.records.some(record => record.id === r.sourceRecordId), 'original extraction remains traceable in the saved history');
    assert.ok(appendix.includes('原提取时间：'), 'customer history retains a readable analysis timestamp');
    assert.ok(appendix.includes('要求来源：本节引文'));
    assert.ok(appendix.includes('状态：此前提取，待复核'));
    assert.ok(markdown.includes(r.sources[0].quote));
  }
  for (const text of newTexts) assert.ok(body.includes(`### ${text}`));
  assert.match(markdown, /当前要求有待确认或未覆盖部分 2 条，此前提取另有 4 条待复核/);
  const component = readFileSync(new URL('../app/components/RequirementCoverage.tsx', import.meta.url), 'utf8');
  assert.match(component, /currentRequirements\.map\(renderRequirement\)/);
  assert.match(component, /<details className="workflow-history"><summary>此前提取，待复核/);
  assert.match(component, /previousRequirements\.map\(renderRequirement\)/);
});
