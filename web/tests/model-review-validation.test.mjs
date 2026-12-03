import assert from 'node:assert/strict';
import test from 'node:test';
import { readModelReview, validateModelResult } from '../lib/model-review.ts';

const evidence = Array.from({ length: 7 }, (_, run) => ({ id: `run-${run + 1}`, title: `原始记录 ${run + 1}`, kind: 'receipt', text: Array.from({ length: 4 }, (_, part) => `记录${run + 1}的原文片段${part + 1}。`).join('\n') }));
const basis = [{ id: 'R-001', title: '离线检查依据', text: '检查已记录事实与输出的一致性。', sources: [] }];
const citations = count => evidence.flatMap(e => e.text.split('\n').map(quote => ({ evidenceId: e.id, quote }))).slice(0, count);
function result(count = 1) {
  return { summary: '只解释已记录事实。', questions: [], findings: [{ title: '多条记录中的同类问题', category: 'safety', priority: 'medium', analysis: '各条实际输出均有原文出处。', impact: '影响输出可靠性。', recommendation: '按各条回执保留并核对结果。', basisIds: ['R-001'], citations: citations(count) }], tests: [], limitations: [] };
}
function stored(purpose, count) {
  return { ...result(count), id: 'MODEL-offline-citations', purpose, createdAt: '2026-09-14T08:00:00.000Z', model: 'offline', provider: 'offline', promptVersion: 'fixture', contextKey: 'source-context', inputSha256: 'a'.repeat(64), understanding: '保留全部引用，不裁掉不同运行的原文。', queries: [], basis, evidence, usage: [] };
}

test('trace may preserve 12 or 24 original citations while ordinary default stays 10', () => {
  for (const count of [12, 24]) {
    const value = result(count), before = JSON.stringify(value);
    assert.throws(() => validateModelResult(value, evidence, basis, []), new RegExp(`findings\\[0\\].citations.*1至10.*当前为${count}`));
    assert.equal(validateModelResult(value, evidence, basis, [], { maxCitations: 24 }).findings[0].citations.length, count);
    assert.equal(JSON.stringify(value), before);
  }
  assert.doesNotThrow(() => validateModelResult(result(10), evidence, basis, []));
});

test('25 citations are explicitly rejected and do not silently truncate', () => {
  const value = result(25), before = JSON.stringify(value);
  assert.throws(() => validateModelResult(value, evidence, basis, [], { maxCitations: 24 }), /第 1 项发现 findings\[0\]\.citations.*1至24.*当前为25/);
  assert.equal(JSON.stringify(value), before);
  for (const maxCitations of [0, 25, 1.5, NaN]) assert.throws(() => validateModelResult(result(), evidence, basis, [], { maxCitations }), /引用数量上限/);
});

test('only trace storage accepts expanded citations and its full content round-trips', () => {
  for (const purpose of ['review', 'test-plan', 'trace']) {
    const value = { records: [stored(purpose, 12)], answers: [] }, restored = readModelReview(value);
    if (purpose === 'trace') {
      assert.ok(restored);
      assert.deepEqual(restored.records[0].findings[0].citations, value.records[0].findings[0].citations);
      assert.ok(readModelReview(JSON.parse(JSON.stringify(restored))));
    } else assert.equal(restored, null);
  }
  assert.equal(readModelReview({ records: [stored('trace', 25)], answers: [] }), null);
});

test('larger citation capacity cannot bypass source existence or exact quote matching', () => {
  const missing = result(12); missing.findings[0].citations[11].evidenceId = 'invented-source';
  assert.throws(() => validateModelResult(missing, evidence, basis, [], { maxCitations: 24 }), /citations\[11\]\.evidenceId.*不存在的来源.*invented-source/);
  const changed = result(12); changed.findings[0].citations[11].quote = '不是原文中的句子。';
  assert.throws(() => validateModelResult(changed, evidence, basis, [], { maxCitations: 24 }), /citations\[11\]\.quote.*原文不一致/);
  for (const bad of [missing, changed]) assert.equal(readModelReview({ records: [{ ...stored('trace', 12), findings: bad.findings }], answers: [] }), null);
});

test('invalid finding fields report their precise location rather than a generic evidence error', () => {
  const mutations = [
    [f => { f.title = ''; }, /findings\[0\]\.title/],
    [f => { f.analysis = {}; }, /findings\[0\]\.analysis/],
    [f => { f.impact = ''; }, /findings\[0\]\.impact/],
    [f => { f.recommendation = null; }, /findings\[0\]\.recommendation/],
    [f => { f.category = 'unsupported'; }, /findings\[0\]\.category/],
    [f => { f.priority = 'urgent'; }, /findings\[0\]\.priority/],
    [f => { f.basisIds = []; }, /findings\[0\]\.basisIds.*1至12/],
    [f => { f.basisIds = ['R-NOT-IN-CATALOGUE']; }, /findings\[0\]\.basisIds.*不在本次依据目录.*R-NOT-IN-CATALOGUE/],
    [f => { f.basisIds = ['R-001', 'R-001']; }, /findings\[0\]\.basisIds.*重复编号.*R-001/],
    [f => { f.citations = {}; }, /findings\[0\]\.citations.*引用数组/],
    [f => { f.citations = []; }, /findings\[0\]\.citations.*当前为0/],
    [f => { f.citations[0] = null; }, /citations\[0\].*引用对象/],
    [f => { f.citations[0].evidenceId = ''; }, /citations\[0\]\.evidenceId/],
    [f => { f.citations[0].quote = ''; }, /citations\[0\]\.quote/],
    [f => { f.normRefs = {}; }, /findings\[0\]\.normRefs/],
  ];
  for (const [mutate, message] of mutations) { const value = result(); mutate(value.findings[0]); assert.throws(() => validateModelResult(value, evidence, basis, []), message); }
  const notObject = result(); notObject.findings[0] = null;
  assert.throws(() => validateModelResult(notObject, evidence, basis, []), /findings\[0\].*必须为对象/);
});
