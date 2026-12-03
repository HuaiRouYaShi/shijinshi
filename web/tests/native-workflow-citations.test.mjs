import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, currentModelReview, modelContext, modelEvidence, readModelReview } from '../lib/model-review.ts';
import { readCheckWorkflow, syncModelWorkflow } from '../lib/check-workflow.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { stableJSON } from '../lib/review.ts';

function fixture(count) {
  const project = buildDraftProject({ name: '跨运行引用存储夹具', owner: '离线测试', summary: '核对已提供的实际任务回复。', users: '内部测试人员' }, [], 'runtime', ['china']);
  const evidence = Array.from({ length: count }, (_, index) => ({ id: `offline-run-${index}`, title: `原始记录 ${index}`, kind: 'receipt', text: `第 ${index} 条完整短原文。` }));
  const finding = { title: '多个运行中的同一问题', category: 'both', priority: 'medium', analysis: '逐次保留各自的实际结果与限定。', impact: '影响任务交付。', recommendation: '核对这些实际记录。',
    citations: evidence.map(e => ({ evidenceId: e.id, quote: e.text })), basisIds: ['R-001'], normRefs: [] };
  const record = { id: 'MODEL-offline-workflow', purpose: 'trace', createdAt: '2026-09-14T12:00:00.000Z', model: 'offline-fixture', provider: 'offline', promptVersion: 'offline-storage',
    contextKey: modelContext(project), inputSha256: 'a'.repeat(64), summary: '离线存储协议检查。', requirements: [], questions: [], tests: [], limitations: [], findings: [finding],
    understanding: '保留逐次来源，不改写原文。', queries: [], basis: [{ id: 'R-001', title: '离线依据', text: '只检查存储完整性。', sources: [] }], evidence: [...modelEvidence(project), ...evidence], usage: [] };
  return { project, record };
}

test('trace workflow keeps 18 and 24 citations intact through append and customer backup rereading', () => {
  for (const count of [18, 24]) {
    const { project, record } = fixture(count), original = stableJSON(record);
    assert.ok(readModelReview({ records: [record], answers: [] }));
    const saved = appendModelReview(project, record), restored = readSavedProject(JSON.parse(JSON.stringify(saved)));
    assert.ok(restored); assert.equal(restored.checkWorkflow.issues.length, 1);
    assert.equal(restored.checkWorkflow.issues[0].sources.length, count);
    assert.deepEqual(restored.checkWorkflow.issues[0].finding, record.findings[0]);
    assert.deepEqual(currentModelReview(restored, 'trace'), record); assert.equal(stableJSON(record), original);
  }
});

test('expanded trace capacity still rejects 25 sources, missing matching quotes and ordinary review or requirement overflow', () => {
  const { project, record } = fixture(24), state = appendModelReview(project, record).checkWorkflow;
  for (const mutate of [s => s.issues[0].sources.push({ ...s.issues[0].sources[0] }), s => s.issues[0].finding.citations.push({ ...s.issues[0].finding.citations[0] }),
    s => s.issues[0].finding.citations[23].quote = '不在来源内', s => s.issues[0].sources[23].evidenceId = '不存在的来源',
    s => s.issues[0].purpose = 'review', s => s.issues[0].purpose = 'test-plan']) {
    const changed = structuredClone(state); mutate(changed); assert.equal(readCheckWorkflow(changed), null);
  }
  const oversized = fixture(25); assert.equal(readModelReview({ records: [oversized.record], answers: [] }), null);
  assert.throws(() => appendModelReview(oversized.project, oversized.record), /档案容量|完整来源/);
  const ordinary = fixture(10); ordinary.record.purpose = 'review'; assert.doesNotThrow(() => appendModelReview(ordinary.project, ordinary.record));
  const requirements = fixture(11); requirements.record.purpose = 'review'; requirements.record.findings = [];
  requirements.record.evidence = requirements.record.evidence.map(e => ({ ...e, kind: 'statement' }));
  requirements.record.requirements = [{ text: '明确的客户要求。', acceptance: '核对原文要求。', basisIds: ['R-001'], taskLinks: [],
    citations: requirements.record.evidence.slice(-11).map(e => ({ evidenceId: e.id, quote: e.text })) }];
  assert.throws(() => syncModelWorkflow(requirements.project, requirements.record), /档案容量|完整来源/);
});

