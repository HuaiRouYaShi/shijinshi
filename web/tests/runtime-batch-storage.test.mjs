import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readModelReview, validateModelResult } from '../lib/model-review.ts';
import { planRuntimeEvidenceBatches, mergeRuntimeEvidenceReviews } from '../scripts/runtime-evidence-batches.mjs';

// Offline storage fixture. These identifiers and usage values are not live calls.
function mergedRecord() {
  return {
    id: 'MODEL-merged-offline', purpose: 'trace', createdAt: '2026-09-14T00:03:00.000Z', model: 'same-real-model-name', provider: 'same-provider',
    promptVersion: 'storage-fixture-v1', contextKey: 'full-project-context', inputSha256: 'f'.repeat(64), summary: '两个分批发现完整保存',
    questions: [], tests: [], limitations: ['本数据为离线持久化夹具'], understanding: '按批分析运行证据', queries: [],
    findings: [1, 2].map(i => ({ title: `批次${i}发现`, category: 'both', priority: 'medium', analysis: `独立分析${i}`,
      impact: `影响${i}`, recommendation: `建议${i}`, citations: [{ evidenceId: `receipt-${i}`, quote: `目标原始回复${i}` }], basisIds: ['R-001'] })),
    basis: [{ id: 'R-001', title: '本地测试依据', text: '用于离线结构校验', sources: [] }],
    evidence: [{ id: 'project', title: '共享客户材料', kind: 'statement', text: '客户原始要求' },
      { id: 'receipt-1', title: '运行一', kind: 'receipt', text: '目标原始回复1' },
      { id: 'receipt-2', title: '运行二', kind: 'receipt', text: '目标原始回复2' }],
    usage: [1, 2].flatMap(i => [{ stage: `batch-${i}/understand`, promptTokens: i * 10, completionTokens: i * 5 },
      { stage: `batch-${i}/trace`, promptTokens: i * 20, completionTokens: null }]),
    runtimeBatches: [1, 2].map(i => ({ recordId: `MODEL-original-${i}`, model: 'same-real-model-name', provider: 'same-provider',
      createdAt: `2026-09-14T00:0${i}:00.000Z`, inputSha256: String(i).repeat(64),
      evidenceIds: ['project', `receipt-${i}`], usageStages: [`batch-${i}/understand`, `batch-${i}/trace`] })),
  };
}
const restore = record => readModelReview({ records: [record], answers: [] });

test('valid merged trace restores all findings, shared sources, actual metadata and existing usage without adding a call', () => {
  const source = mergedRecord(), before = structuredClone(source), restored = restore(source);
  assert.ok(restored);
  assert.deepEqual(restored.records[0], source);
  assert.deepEqual(source, before);
  assert.equal(restored.records[0].usage.length, 4);
  assert.equal(restored.records[0].findings.length, 2);
  assert.equal(restored.records[0].runtimeBatches[0].model, restored.records[0].runtimeBatches[1].model, 'same model may handle multiple real batches');
  restored.records[0].runtimeBatches[0].evidenceIds.push('changed');
  assert.deepEqual(source, before);
});

test('distinct per-batch actual model/provider identities remain unchanged', () => {
  const source = mergedRecord();
  source.runtimeBatches[0].model = 'qwen3.8-max-0902'; source.runtimeBatches[0].provider = 'provider-one';
  source.runtimeBatches[1].model = 'glm-5.3'; source.runtimeBatches[1].provider = 'provider-two';
  assert.deepEqual(restore(source).records[0].runtimeBatches, source.runtimeBatches);
});

test('two real attempts with the same stage retain order and multiplicity', () => {
  const source = mergedRecord();
  source.usage.splice(1, 0, { stage: 'batch-1/understand', promptTokens: 12, completionTokens: 3 });
  source.runtimeBatches[0].usageStages.splice(1, 0, 'batch-1/understand');
  assert.deepEqual(restore(source).records[0].usage, source.usage);
  source.runtimeBatches[0].usageStages.splice(1, 1);
  assert.equal(restore(source), null, 'metadata cannot silently omit a real recorded attempt');
});

test('corrupt batch ownership, metadata and call associations cannot restore', () => {
  const changes = {
    wrongPurpose: r => { r.purpose = 'review'; },
    testPlanPurpose: r => { r.purpose = 'test-plan'; },
    missingBatch: r => { r.runtimeBatches.pop(); },
    nullBatches: r => { r.runtimeBatches = null; },
    duplicateOriginalRecord: r => { r.runtimeBatches[1].recordId = r.runtimeBatches[0].recordId; },
    emptyModel: r => { r.runtimeBatches[0].model = ''; },
    emptyProvider: r => { r.runtimeBatches[0].provider = ''; },
    invalidDate: r => { r.runtimeBatches[0].createdAt = '2026-02-30T00:00:00.000Z'; },
    invalidHash: r => { r.runtimeBatches[0].inputSha256 = 'not-a-hash'; },
    unknownMetadata: r => { r.runtimeBatches[0].claimedCalls = 999; },
    missingMetadata: r => { delete r.runtimeBatches[0].inputSha256; },
    unknownEvidence: r => { r.runtimeBatches[0].evidenceIds.push('unknown'); },
    duplicateEvidence: r => { r.runtimeBatches[0].evidenceIds.push('receipt-1'); },
    missingReceipt: r => { r.evidence.push({ id: 'receipt-3', title: '遗漏运行', kind: 'receipt', text: '不能丢掉的原始回复' }); },
    receiptOwnedTwice: r => { r.runtimeBatches[1].evidenceIds.push('receipt-1'); },
    receiptlessBatch: r => { r.runtimeBatches[0].evidenceIds = ['project']; r.runtimeBatches[1].evidenceIds.push('receipt-1'); },
    missingUsageAssociation: r => { r.runtimeBatches[0].usageStages.pop(); },
    fabricatedUsageAssociation: r => { r.runtimeBatches[0].usageStages.push('batch-1/nonexistent-call'); },
    sharedCallAcrossBatches: r => { r.runtimeBatches[1].usageStages[0] = 'batch-1/understand'; },
    wrongPrefixInUsageAndMetadata: r => { r.usage[0].stage = r.runtimeBatches[0].usageStages[0] = 'batch-2/understand'; },
    emptyOriginalStage: r => { r.usage[0].stage = r.runtimeBatches[0].usageStages[0] = 'batch-1/'; },
    changedUsageOrder: r => { [r.usage[0], r.usage[1]] = [r.usage[1], r.usage[0]]; },
    orphanUsage: r => { r.usage.push({ stage: 'unassociated', promptTokens: 1, completionTokens: 2 }); },
    emptyUsage: r => { r.usage = []; },
    negativeTokens: r => { r.usage[0].promptTokens = -1; },
    fractionalTokens: r => { r.usage[0].completionTokens = 1.5; },
    unknownTokensAsText: r => { r.usage[0].completionTokens = 'unknown'; },
  };
  for (const [label, change] of Object.entries(changes)) {
    const record = mergedRecord(); change(record);
    assert.equal(restore(record), null, label);
  }
});

test('legacy records and direct model responses retain the single-call output boundaries', () => {
  for (const purpose of ['trace', 'review', 'test-plan']) {
    const legacy = mergedRecord(); delete legacy.runtimeBatches; legacy.purpose = purpose; legacy.usage = [];
    assert.ok(restore(legacy));
  }
  const oversized = mergedRecord(); oversized.findings = Array.from({ length: 21 }, (_, i) => ({ ...oversized.findings[i % 2], title: `独立发现${i + 1}` }));
  assert.throws(() => validateModelResult(oversized, oversized.evidence, oversized.basis, []), /最多20项/, 'metadata on model output does not expand the direct validator default');
  delete oversized.runtimeBatches;
  assert.equal(restore(oversized), null);
  for (const change of [r => { r.queries = Array.from({ length: 13 }, (_, i) => `查询${i}`); }, r => { r.understanding = '理'.repeat(5001); }]) {
    const legacy = mergedRecord(); delete legacy.runtimeBatches; change(legacy);
    assert.equal(restore(legacy), null);
  }
});

test('only fully validated trace batches expand aggregate output capacity, with exact boundaries and no truncation', () => {
  const source = mergedRecord();
  source.findings = Array.from({ length: 40 }, (_, i) => ({ ...source.findings[i % 2], title: `独立发现${i + 1}` }));
  source.queries = Array.from({ length: 24 }, (_, i) => `实际查询${i + 1}`);
  source.understanding = '理'.repeat(10040);
  assert.deepEqual(restore(source).records[0], source);
  const changes = {
    tooManyFindings: r => { r.findings.push(r.findings[0]); },
    tooManyQueries: r => { r.queries.push('第25项'); },
    understandingTooLong: r => { r.understanding += '解'; },
    forgedBatchCount: r => { r.runtimeBatches.push(structuredClone(r.runtimeBatches[0])); },
    receiptSharedToClaimBatch: r => { r.runtimeBatches[1].evidenceIds.push('receipt-1'); },
    missingUsage: r => { r.usage.pop(); },
    missingMetadata: r => { delete r.runtimeBatches; },
    wrongPurpose: r => { r.purpose = 'review'; },
    noQuestionExpansion: r => { r.questions = Array.from({ length: 9 }, () => ({ question: '追问', reason: '理由' })); },
    noTestExpansion: r => { r.tests = Array.from({ length: 7 }, () => ({})); },
    noRequirementExpansion: r => { r.requirements = Array.from({ length: 13 }, () => ({})); },
  };
  for (const [label, change] of Object.entries(changes)) {
    const invalid = structuredClone(source); change(invalid);
    assert.equal(restore(invalid), null, label);
  }
});

test('the actual batch merge preserves all 22 findings and query topics through storage rereading', () => {
  const seed = mergedRecord(), plan = planRuntimeEvidenceBatches(seed.evidence, { maxReceipts: 1 });
  const records = plan.batches.map((batch, i) => {
    const record = structuredClone(seed); delete record.runtimeBatches;
    record.id = seed.runtimeBatches[i].recordId;
    record.createdAt = seed.runtimeBatches[i].createdAt;
    record.contextKey = `batch-${i + 1}-original-context`;
    record.inputSha256 = createHash('sha256').update(record.contextKey).digest('hex');
    record.evidence = batch.evidence;
    record.findings = [seed.findings[i]];
    record.usage = seed.usage.filter(u => u.stage.startsWith(`batch-${i + 1}/`)).map(u => ({ ...u, stage: u.stage.split('/').slice(1).join('/') }));
    return record;
  });
  const before = structuredClone(records), merged = mergeRuntimeEvidenceReviews(records, { plan, contextKey: 'full-original-context' });
  const restored = restore(merged);
  assert.deepEqual(restored.records[0], merged);
  assert.deepEqual(merged.findings, seed.findings);
  assert.deepEqual(merged.usage, seed.usage);
  assert.deepEqual(merged.runtimeBatches, records.map((record, index) => ({ recordId: record.id, model: record.model, provider: record.provider,
    createdAt: record.createdAt, inputSha256: record.inputSha256, evidenceIds: record.evidence.map(e => e.id),
    usageStages: record.usage.map(u => `batch-${index + 1}/${u.stage}`) })));
  assert.deepEqual(records, before);
  records[0].findings = Array.from({ length: 11 }, (_, i) => ({ ...seed.findings[0], title: `第一批独立发现${i}` }));
  records[1].findings = Array.from({ length: 11 }, (_, i) => ({ ...seed.findings[1], title: `第二批独立发现${i}` }));
  for (const [index, record] of records.entries()) {
    record.queries = Array.from({ length: 12 }, (_, i) => `第${index + 1}批查询${i + 1}`);
    record.understanding = `第${index + 1}批理解` + '理'.repeat(4995);
  }
  const expandedSources = structuredClone(records), expanded = mergeRuntimeEvidenceReviews(records, { plan, contextKey: 'full-original-context' });
  assert.deepEqual(restore(expanded).records[0], expanded);
  assert.deepEqual(expanded.findings, records.flatMap(record => record.findings));
  assert.deepEqual(expanded.queries, records.flatMap(record => record.queries));
  for (const record of records) assert.ok(expanded.understanding.includes(record.understanding));
  assert.deepEqual(records, expandedSources);
  assert.equal(expanded.findings.length, 22);
  assert.equal(expanded.queries.length, 24);
  records[0].findings = Array.from({ length: 21 }, (_, i) => ({ ...seed.findings[0], title: `单批超限${i}` }));
  assert.throws(() => mergeRuntimeEvidenceReviews(records, { plan, contextKey: 'full-original-context' }), error => error.code === 'invalid_batch_review');
});
