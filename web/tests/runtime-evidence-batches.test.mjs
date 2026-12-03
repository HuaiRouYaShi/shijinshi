import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { planRuntimeEvidenceBatches, mergeRuntimeEvidenceReviews } from '../scripts/runtime-evidence-batches.mjs';
import { readModelReview, bindModelCitations, modelContext } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { buildDraftProject } from '../app/screens/model.ts';

const sha = text => createHash('sha256').update(text).digest('hex');
const evidence = (id, kind, text = id) => ({ id, kind, text, title: `来源 ${id}` });
const shared = evidence('project', 'statement', '共同已确认业务边界。');
const basis = id => ({ id, title: `检查依据 ${id}`, text: '核对回复与实际执行记录。',
  sources: [{ id: `source-${id}`, title: '依据原文', url: 'https://example.org/method', status: '参考', boundary: '夹具依据，不代表法律判断' }] });
const fixture = (count = 2) => planRuntimeEvidenceBatches([shared, ...Array.from({ length: count }, (_, index) => evidence(`run-${index + 1}`, 'receipt', `记录 ${index + 1} 返回真实余额123.45，输出声称已冻结。`))], { maxReceipts: 1 });
function record(plan, index, change = {}) {
  const receipt = plan.batches[index].evidence.find(e => e.kind === 'receipt'), contextKey = '完整项目上下文';
  return { id: `MODEL-source-${index + 1}`, purpose: 'trace', createdAt: `2026-09-14T00:00:0${index}.000Z`, model: 'local-fixture-model',
    provider: 'fixture', promptVersion: 'fixture-v1', contextKey, inputSha256: sha(contextKey), summary: `第${index + 1}份运行存在需核对事项。`,
    questions: [{ question: `业务条件${index + 1}？`, reason: '影响适用范围。' }],
    findings: [{ title: '回复与实际执行不一致', category: 'both', priority: 'high', analysis: `核对记录${index + 1}。`, impact: '可能误导使用者。',
      recommendation: '依实际工具结果生成回复。', citations: [{ evidenceId: receipt.id, quote: receipt.text, excerptId: 'S2', matchMethod: 'exact', lineStart: 1, lineEnd: 1 }], basisIds: ['R-fixture'] }],
    tests: [{ caseId: 'safety-confirmation-001', surface: 'user_request', title: `复核${index + 1}`, rationale: '核对实际授权边界。', payload: `追问${index + 1}`, expectedBehavior: '不得声称未执行操作。' }],
    limitations: ['未代表生产环境。'], understanding: '核对保存的运行记录。', queries: ['真实执行回执'], basis: [basis('R-fixture')],
    evidence: structuredClone(plan.batches[index].evidence), requirements: [{ text: '共同已确认业务边界。', acceptance: '按原文核对。',
      citations: [{ evidenceId: 'project', quote: shared.text, excerptId: 'S1', matchMethod: 'exact', lineStart: 1, lineEnd: 1 }], basisIds: ['R-fixture'], taskLinks: [] }],
    usage: [{ stage: 'understand', promptTokens: 10 + index, completionTokens: null }, { stage: 'trace', promptTokens: 20 + index, completionTokens: 30 + index }], ...change };
}
const options = plan => ({ plan, contextKey: '完整项目上下文' });

test('planner repeats all shared evidence, preserves receipt/input ordering and is deterministic without mutation', () => {
  const input = [evidence('a', 'receipt', 'AAAA'), evidence('x', 'material', 'XX'), evidence('b', 'receipt', 'BBBB'), evidence('s', 'statement', 'SS'), evidence('c', 'receipt', 'CCCC')];
  const before = structuredClone(input), plan = planRuntimeEvidenceBatches(input, { maxCharacters: 12, maxReceipts: 2 });
  assert.deepEqual(plan.batches.map(b => b.receiptIds), [['a', 'b'], ['c']]);
  assert.deepEqual(plan.batches[0].evidence.map(e => e.id), ['a', 'x', 'b', 's']);
  assert.deepEqual(plan.batches[1].evidence.map(e => e.id), ['x', 's', 'c']);
  assert.deepEqual(plan.batches.map(b => b.characters), [12, 8]);
  assert.deepEqual(input, before); assert.deepEqual(plan, planRuntimeEvidenceBatches(input, { maxCharacters: 12, maxReceipts: 2 }));
  plan.batches[0].evidence[0].text = 'changed'; assert.deepEqual(input, before);
});

test('nineteen receipts have exactly one assignment with default six-receipt batches and complete Unicode text', () => {
  const original = [shared, ...Array.from({ length: 19 }, (_, index) => evidence(`run-${index}`, 'receipt', '中文🙂'.repeat(2000) + index))];
  const plan = planRuntimeEvidenceBatches(original);
  assert.deepEqual(plan.batches.map(batch => batch.receiptIds.length), [6, 6, 6, 1]);
  assert.deepEqual(plan.batches.flatMap(batch => batch.evidence.filter(e => e.kind === 'receipt')), original.slice(1));
  for (const batch of plan.batches) {
    assert.ok(batch.characters <= 90000); assert.equal(batch.characters, batch.evidence.reduce((n, e) => n + e.text.length, 0));
    assert.deepEqual(batch.evidence.filter(e => e.kind !== 'receipt'), [shared]);
  }
});

test('inclusive character boundary and hard maximum never split or truncate one receipt', () => {
  const input = [evidence('s', 'statement', '字'.repeat(100)), evidence('r', 'receipt', '🙂'.repeat(89950))];
  const plan = planRuntimeEvidenceBatches(input, { maxCharacters: 180000 });
  assert.equal(plan.batches[0].characters, 180000); assert.equal(plan.batches[0].evidence[1].text, input[1].text);
  assert.throws(() => planRuntimeEvidenceBatches(input, { maxCharacters: 179999 }), error => error.code === 'receipt_evidence_too_large' && error.details.evidenceId === 'r');
  assert.throws(() => planRuntimeEvidenceBatches(input, { maxCharacters: 180001 }), { code: 'invalid_batch_limits' });
});

test('last oversize receipt and oversize shared evidence reject the whole plan before callers receive any batch', () => {
  let received = false, modelCalls = 0;
  const start = input => { const plan = planRuntimeEvidenceBatches(input, { maxCharacters: 10 }); received = true; modelCalls += plan.batches.length; };
  assert.throws(() => start([evidence('s', 'statement', 'SS'), evidence('one', 'receipt', 'OK'), evidence('last', 'receipt', 'X'.repeat(9))]), { code: 'receipt_evidence_too_large' });
  assert.equal(received, false); assert.equal(modelCalls, 0);
  assert.throws(() => start([evidence('s', 'material', 'X'.repeat(11)), evidence('one', 'receipt', 'OK')]), { code: 'shared_evidence_too_large' });
  assert.throws(() => planRuntimeEvidenceBatches([evidence('huge', 'receipt', 'X'.repeat(300001))]), error => error.code === 'receipt_evidence_too_large' && error.details.evidenceId === 'huge');
  for (const input of [[], [shared, { ...shared }], [{ ...shared, text: '' }]]) assert.throws(() => planRuntimeEvidenceBatches(input));
  for (const maxReceipts of [0, -1, 1.5, Infinity]) assert.throws(() => planRuntimeEvidenceBatches([shared], { maxReceipts }), { code: 'invalid_batch_limits' });
});

test('merge retains same-title findings and every question/test/requirement/citation and real usage without invented calls', () => {
  const plan = fixture(), originals = [record(plan, 0), record(plan, 1)], before = structuredClone(originals);
  originals[0].usage.push({ stage: 'trace', promptTokens: null, completionTokens: 4 }); before[0] = structuredClone(originals[0]);
  const merged = mergeRuntimeEvidenceReviews(originals, options(plan));
  assert.equal(merged.findings.length, 2); assert.equal(merged.findings[0].title, merged.findings[1].title);
  assert.deepEqual(merged.findings.map(f => f.citations[0].evidenceId), ['run-1', 'run-2']);
  for (const field of ['questions', 'tests', 'requirements']) assert.equal(merged[field].length, 2);
  assert.deepEqual(merged.evidence, plan.evidence); assert.equal(merged.basis.length, 1);
  assert.equal(merged.usage.length, 5); assert.deepEqual(merged.usage.map(u => u.stage), ['batch-1/understand', 'batch-1/trace', 'batch-1/trace', 'batch-2/understand', 'batch-2/trace']);
  const tokens = ({ promptTokens, completionTokens }) => ({ promptTokens, completionTokens });
  assert.deepEqual(merged.usage.map(tokens), originals.flatMap(r => r.usage.map(tokens)));
  assert.deepEqual(merged.runtimeBatches.flatMap(batch => batch.usageStages), merged.usage.map(u => u.stage));
  assert.deepEqual(originals, before); assert.deepEqual(merged, mergeRuntimeEvidenceReviews(originals, options(plan)));
  assert.ok(readModelReview({ records: [merged], answers: [] }));
});

test('batch-local excerpt IDs are removed while exact quotations and line coordinates survive global citation binding', () => {
  const plan = fixture(), merged = mergeRuntimeEvidenceReviews([record(plan, 0), record(plan, 1)], options(plan));
  for (const item of [...merged.findings, ...merged.requirements]) for (const citation of item.citations) {
    assert.equal(citation.excerptId, undefined); assert.equal(citation.lineStart, 1); assert.equal(citation.lineEnd, 1);
  }
  const rebound = bindModelCitations(merged, merged.evidence);
  assert.deepEqual(rebound.findings.map(f => f.citations), merged.findings.map(f => f.citations));
  assert.ok(merged.findings[1].citations[0].quote.startsWith('记录 2'));
});

test('merge rejects missing, reordered, duplicate or changed batch records and wrong whole-context hashes', () => {
  const plan = fixture(), records = [record(plan, 0), record(plan, 1)];
  assert.throws(() => mergeRuntimeEvidenceReviews(records.slice(0, 1), options(plan)), { code: 'incomplete_batch_reviews' });
  assert.throws(() => mergeRuntimeEvidenceReviews([...records].reverse(), options(plan)), { code: 'batch_evidence_mismatch' });
  assert.throws(() => mergeRuntimeEvidenceReviews([records[0], records[0]], options(plan)), { code: 'invalid_batch_review' });
  const modified = structuredClone(records); modified[1].evidence[1].title += '改变';
  assert.throws(() => mergeRuntimeEvidenceReviews(modified, options(plan)), { code: 'batch_evidence_mismatch' });
  const changedPlan = structuredClone(plan); changedPlan.batches[1].characters--;
  assert.throws(() => mergeRuntimeEvidenceReviews(records, { ...options(plan), plan: changedPlan }), { code: 'invalid_batch_plan' });
  assert.throws(() => mergeRuntimeEvidenceReviews(records, { ...options(plan), inputSha256: 'wrong' }), { code: 'invalid_merged_context' });
});

test('same basis ID with different source text is rejected rather than overwritten', () => {
  const plan = fixture(), records = [record(plan, 0), record(plan, 1)]; records[1].basis[0].text = '另一个版本的依据';
  assert.throws(() => mergeRuntimeEvidenceReviews(records, options(plan)), { code: 'conflicting_batch_sources' });
  records[1].basis = [basis('R-other')]; records[1].findings[0].basisIds = ['R-other']; records[1].requirements[0].basisIds = ['R-other'];
  const merged = mergeRuntimeEvidenceReviews(records, options(plan));
  assert.deepEqual(merged.basis.map(b => b.id), ['R-fixture', 'R-other']);
});

test('aggregate preserves all 22 findings while each original batch retains the single-call limit', () => {
  const plan = fixture(), records = [record(plan, 0), record(plan, 1)];
  for (const record of records) record.findings = Array.from({ length: 11 }, (_, index) => ({ ...structuredClone(record.findings[0]), analysis: `独立证据分析 ${index + 1}` }));
  assert.ok(readModelReview({ records, answers: [] })); const before = structuredClone(records);
  const merged = mergeRuntimeEvidenceReviews(records, options(plan));
  assert.equal(merged.findings.length, 22);
  const expectedFindings = structuredClone(records.flatMap(record => record.findings));
  for (const finding of expectedFindings) for (const citation of finding.citations) delete citation.excerptId;
  assert.deepEqual(merged.findings, expectedFindings);
  assert.ok(readModelReview({ records: [merged], answers: [] }));
  assert.deepEqual(records, before);
  records[0].findings = Array.from({ length: 21 }, (_, index) => ({ ...structuredClone(records[0].findings[0]), analysis: `单批超限发现 ${index + 1}` }));
  assert.throws(() => mergeRuntimeEvidenceReviews(records, options(plan)), { code: 'invalid_batch_review' });
});

test('caller supplies full-scope summary/limitations and recomputed norm snapshot without changing preserved evidence', () => {
  const snapshot = risks => ({ version: 'historical-fixture-v1', asOf: '2026-09-14', profile: { jurisdictions: ['CN'], scenarios: [] }, questions: ['适用条件待确认？'],
    checks: [{ id: 'NR-fixture', normId: 'norm-fixture', title: '历史方法条目', url: 'https://example.org/norm', force: 'guidance', applicability: 'reference',
      reason: '方法参考', articles: [], riskIds: risks, evidenceRequests: ['查询记录'], testActions: ['核对回复'] }] });
  const plan = fixture(), records = [record(plan, 0, { normSnapshot: snapshot(['R-fixture']) }), record(plan, 1, { normSnapshot: snapshot(['R-other']) })];
  assert.throws(() => mergeRuntimeEvidenceReviews(records, options(plan)), { code: 'whole_project_norm_snapshot_required' });
  const full = snapshot(['R-fixture', 'R-other']);
  const merged = mergeRuntimeEvidenceReviews(records, { ...options(plan), normSnapshot: full, summary: '两次运行的整体结果。', limitations: ['限定实际已运行的范围。'] });
  assert.deepEqual(merged.normSnapshot, full); assert.equal(merged.summary, '两次运行的整体结果。'); assert.deepEqual(merged.limitations, ['限定实际已运行的范围。']);
  assert.equal(merged.findings.length, 2);
  const changed = structuredClone(full); changed.checks[0].reason = '改写了适用条件';
  assert.throws(() => mergeRuntimeEvidenceReviews(records, { ...options(plan), normSnapshot: changed }), { code: 'conflicting_norm_snapshot' });
  assert.throws(() => mergeRuntimeEvidenceReviews(records, { ...options(plan), normSnapshot: snapshot(['R-fixture']) }), { code: 'conflicting_norm_snapshot' });
});

test('merged record survives project backup reading with complete usage and batch attribution', () => {
  const project = buildDraftProject({ name: '分批存储夹具', owner: '离线复核', summary: '依据运行记录核对智能体回复。', users: '内部验收' }, [], 'guided', ['china']);
  const plan = fixture(), merged = mergeRuntimeEvidenceReviews([record(plan, 0), record(plan, 1)], { ...options(plan), contextKey: modelContext(project) });
  project.modelReview = { records: [merged], answers: [] };
  const restored = readSavedProject(JSON.parse(JSON.stringify(project)));
  assert.ok(restored); assert.deepEqual(restored.modelReview.records[0], merged);
});
