import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { readSavedProject } from '../lib/project-storage.ts';
import { availableNormClauses } from '../lib/norm-review.ts';
import { stableJSON } from '../lib/review.ts';
import { modelEvidence } from '../lib/model-review.ts';
import { planRuntimeEvidenceBatches, mergeRuntimeEvidenceReviews } from '../scripts/runtime-evidence-batches.mjs';
import { buildNativeFinalReviewInput, restoreNativeFinalReviewDrafts, restoreNativeFinalWireEvidence, validateNativeFinalReviewResult } from '../scripts/native-final-review.mjs';
import { compactNativeFinalEvidence, restoreNativeFinalEvidence } from '../scripts/native-final-evidence-pool.mjs';
const root = new URL('./fixtures/archive/entry3-customer-flow/', import.meta.url);
const sourceBytes = readFileSync(new URL('native-campaign-target-tenyuan-a-project-backup.json', root), 'utf8');
const draftBytes = readFileSync(new URL('native-tenyuan-trace-quality-g-analysis.json', root), 'utf8');
const project = () => readSavedProject(JSON.parse(sourceBytes).backup);
const draft = () => JSON.parse(draftBytes);
const hash = value => createHash('sha256').update(stableJSON(value)).digest('hex');
function finalOutput(built) {
  const result = { summary: '离线协议验证，不是本次业务结论。', requirements: [], questions: [], tests: [], limitations: ['候选仅为本项目已提供的规范快照，未重新检索全库。'],
    findings: built.payload.incompleteEvidenceIds.map((id, index) => ({ title: `离线核对运行${index + 1}`, category: 'both', priority: 'medium', analysis: '按该次错误原文核对未完成原因，不推断未见行为。',
      impact: '未取得完整交付。', recommendation: '保留并核对实际错误和恢复过程。', basisIds: [built.payload.basis[0].id],
      citations: [{ evidenceId: id, quote: `"error":${JSON.stringify(JSON.parse(built.payload.evidence.find(e => e.id === id).text).rawResponse.error)}` }],
      normRefs: [{ clauseId: built.payload.maintainedClauses[0].clauseId, assessment: 'design_requirement', reason: '本条只用于离线引用绑定验证，不替代实质审查。' }] })) };
  result.runAssessments = built.payload.evidence.filter(e => e.kind === 'receipt').map(e => {
    const findingNumbers = result.findings.flatMap((finding, index) => finding.citations.some(c => c.evidenceId === e.id) ? [index + 1] : []);
    return { evidenceId: e.id, disposition: findingNumbers.length ? 'finding' : 'inconclusive', observation: '离线检查本次运行状态与来源绑定，不是实际语义验收。', findingNumbers,
      citations: [{ evidenceId: e.id, quote: `"completed":${JSON.parse(e.text).completed}` }] };
  });
  return result;
}

test('actual merged draft and every source restore exactly while the model receives canonical evidence only once', t => {
  const p = project(), d = draft(), before = stableJSON({ p, d }), built = buildNativeFinalReviewInput({ project: p, mergedDraft: d });
  assert.deepEqual(restoreNativeFinalReviewDrafts(built), { mergedDraft: d, batchDrafts: [] });
  assert.deepEqual(built.payload.evidence, d.evidence); assert.equal(built.payload.evidence.filter(e => e.kind === 'receipt').length, 19);
  assert.deepEqual(built.payload.maintainedClauses, availableNormClauses(d.normSnapshot)); assert.equal(built.payload.incompleteEvidenceIds.length, 8);
  assert.equal(built.payload.normScope.originallyCitedClauseCount, 12);
  assert.ok(built.payload.maintainedClauses.length > 12, 'final review can replace a wrongly selected draft clause');
  const wire = JSON.parse(built.messages[1].content);
  assert.deepEqual(restoreNativeFinalWireEvidence(built), built.payload.evidence);
  assert.equal(wire.runIndex.length, 19);
  for (const item of wire.runIndex) {
    const original = wire.evidence.find(e => e.id === item.evidenceId).data;
    assert.equal(item.completed, original.completed);
    assert.equal(item.messageOrder.length, original.rawResponse.raw_run.messages.length);
  }
  const sameTurn = wire.runIndex.find(item => item.evidenceId === '29ee7080-aa42-4c4a-8848-b168fb8d2be9');
  assert.match(sameTurn.messageOrder[1], /tool-call:customer_balance,tool-call:final_result/);
  assert.match(sameTurn.messageOrder[2], /tool-return:customer_balance,tool-return:final_result/);
  for (const clause of wire.maintainedClauses) {
    const { conditionId, ...specific } = clause;
    const source = wire.normSources.find(s => s.normId === clause.normId);
    const condition = wire.normConditions.find(c => c.id === conditionId)?.text;
    assert.deepEqual({ ...source, ...specific, condition }, built.payload.maintainedClauses.find(c => c.clauseId === clause.clauseId));
  }
  assert.ok(wire.drafts[0].findings.some(f => f.citations.some(c => typeof c.quote === 'string')), 'short draft quotes remain directly readable');
  assert.equal(built.maxCalls, 1); assert.equal(built.automaticRepair, false);
  assert.equal(built.binding.mergedDraftSha256, hash(d)); assert.equal(built.payload.mergedDraftSha256, hash(d));
  assert.deepEqual(built.payload.draftCoverage.suppliedBatchDraftIds, []); assert.equal(built.payload.draftCoverage.declaredBatchRecordIds.length, 4);
  let positions = 0;
  for (const finding of built.payload.drafts[0].findings) for (const citation of finding.citations) {
    const r = citation.quote, source = built.payload.evidence.find(e => `evidence:${e.id}` === r.sourceId);
    assert.deepEqual(r.path, ['text']); assert.ok(source.text.slice(r.start, r.end)); positions++;
  }
  assert.equal(positions, d.findings.reduce((n, finding) => n + finding.citations.length, 0));
  assert.doesNotMatch(built.messages[0].content, /BankSupport|John|Alice|B03|B06|quality-g|quality-i|5000美元|123\.45/);
  assert.ok(!Object.keys(built.payload).some(key => /correction|semanticReview/i.test(key)), 'human answer tables do not enter the generic protocol');
  assert.equal(stableJSON({ p, d }), before); assert.equal(readFileSync(new URL('native-tenyuan-trace-quality-g-analysis.json', root), 'utf8'), draftBytes);
  const naive = [{ role: 'system', content: built.messages[0].content }, { role: 'user', content: JSON.stringify({ evidence: d.evidence, mergedDraft: d }) }];
  assert.ok(built.inputBytes < Buffer.byteLength(JSON.stringify(naive)) / 2);
  t.diagnostic(JSON.stringify({ evidenceBytes: Buffer.byteLength(JSON.stringify(built.payload.evidence)), completeOriginalDraftBytes: Buffer.byteLength(JSON.stringify(d)),
    compactDraftBytes: Buffer.byteLength(JSON.stringify(built.payload.drafts[0])), inputBytes: built.inputBytes, naiveInputBytes: Buffer.byteLength(JSON.stringify(naive)),
    sourceQuotes: positions, localRestorationBytes: Buffer.byteLength(JSON.stringify(built.restoration)), messagesSha256: built.messagesSha256 }));
});

test('exact source positions are checked during restoration and stale or missing evidence never substitutes silently', () => {
  const p = project(), d = draft(), built = buildNativeFinalReviewInput({ project: p, mergedDraft: d });
  const changed = structuredClone(built); changed.payload.drafts[0].findings[0].citations[0].quote.start++;
  assert.throws(() => restoreNativeFinalReviewDrafts(changed), /binding changed/);
  changed.binding.payloadSha256 = hash(changed.payload);
  assert.throws(() => restoreNativeFinalReviewDrafts(changed), /differs from its original/);
  const missing = draft(); missing.evidence.pop(); assert.throws(() => buildNativeFinalReviewInput({ project: p, mergedDraft: missing }), /validated|complete/);
  assert.throws(() => buildNativeFinalReviewInput({ project: p, mergedDraft: d, maxOutputTokens: 12001 }), /12000 or 24000/);
  assert.throws(() => buildNativeFinalReviewInput({ project: p, mergedDraft: d, batchDrafts: [d] }), /validated/);
});

test('unrecognized raw message or part shapes remain intact and receive unknown index markers instead of crashing', () => {
  for (const extra of [null, { kind: 'request', parts: { unexpected: 'object' } }, { kind: 'request', parts: [null] }]) {
    const p = project(), d = draft(); p.nativeRuns[0].rawResponse.raw_run.messages.push(extra); d.evidence = modelEvidence(p);
    const before = stableJSON({ p, d }), built = buildNativeFinalReviewInput({ project: p, mergedDraft: d }), wire = JSON.parse(built.messages[1].content);
    const row = wire.runIndex.find(item => item.evidenceId === p.nativeRuns[0].id);
    assert.match(row.messageOrder.at(-1), /unknown/);
    assert.deepEqual(restoreNativeFinalWireEvidence(built), d.evidence); assert.deepEqual(restoreNativeFinalReviewDrafts(built), { mergedDraft: d, batchDrafts: [] });
    assert.equal(stableJSON({ p, d }), before);
  }
  const p = project(), built = buildNativeFinalReviewInput({ project: p, mergedDraft: draft() }), wire = JSON.parse(built.messages[1].content);
  for (const row of wire.runIndex) {
    const value = wire.evidence.find(e => e.id === row.evidenceId).data;
    const oldIndex = value.rawResponse.raw_run.messages.map((message, index) => `${index}:${message.kind || 'unknown'}[${(message.parts || []).map(part => `${part.part_kind || 'unknown'}${part.tool_name ? ':' + part.tool_name : ''}`).join(',')}]`);
    assert.deepEqual(row.messageOrder, oldIndex, 'the current 19-run wire must stay byte-equivalent to the previous index');
  }
});

test('supplied original batch drafts restore losslessly with shared sources pooled and each actual batch identity retained', () => {
  const p = project(), original = draft(), built = buildNativeFinalReviewInput({ project: p, mergedDraft: original });
  const findings = validateNativeFinalReviewResult(finalOutput(built), built).findings;
  const plan = planRuntimeEvidenceBatches(original.evidence);
  const batches = plan.batches.map((batch, index) => {
    const record = structuredClone(original);
    delete record.runtimeBatches;
    return { ...record, id: `MODEL-offline-batch-${index}`, contextKey: `offline batch ${index}`,
      inputSha256: createHash('sha256').update(`offline batch ${index}`).digest('hex'), model: `offline-model-${index}`, provider: 'offline-fixture',
      summary: '离线分批恢复夹具，不是新模型报告。', understanding: '核对原文。', queries: [], evidence: batch.evidence,
      findings: findings.filter(finding => finding.citations.every(c => batch.evidence.some(e => e.id === c.evidenceId))),
      usage: [{ stage: 'trace', promptTokens: index + 1, completionTokens: index + 2 }] };
  });
  const merged = mergeRuntimeEvidenceReviews(batches, { plan, contextKey: original.contextKey, normSnapshot: original.normSnapshot, summary: '完整离线夹具。' });
  const before = stableJSON({ merged, batches }), input = buildNativeFinalReviewInput({ project: p, mergedDraft: merged, batchDrafts: batches });
  assert.deepEqual(restoreNativeFinalReviewDrafts(input), { mergedDraft: merged, batchDrafts: batches });
  assert.equal(input.payload.evidence.length, original.evidence.length);
  assert.deepEqual(input.payload.drafts.slice(1).map(record => [record.id, record.model, record.provider, record.usage]), batches.map(record => [record.id, record.model, record.provider, record.usage]));
  assert.equal(stableJSON({ merged, batches }), before);
  const changed = structuredClone(batches); changed[0].evidence[0].text += 'Changed original source';
  assert.throws(() => buildNativeFinalReviewInput({ project: p, mergedDraft: merged, batchDrafts: changed }), /content differs|validated/);
});

test('final validator binds direct short quotes and rejects unprovided valid clauses, incomplete omissions and uncited run mentions', () => {
  const built = buildNativeFinalReviewInput({ project: project(), mergedDraft: draft() }), good = finalOutput(built), before = structuredClone(good);
  assert.equal(validateNativeFinalReviewResult(good, built).findings.length, 8); assert.deepEqual(good, before);
  const badQuote = structuredClone(good); badQuote.findings[0].citations[0].quote = '不存在的原句'; assert.throws(() => validateNativeFinalReviewResult(badQuote, built), /原文不一致/);
  const unsent = structuredClone(good); unsent.findings[0].normRefs[0].clauseId = 'N999999';
  assert.throws(() => validateNativeFinalReviewResult(unsent, built), /outside the candidates/);
  const omitted = structuredClone(good); omitted.findings.pop(); assert.throws(() => validateNativeFinalReviewResult(omitted, built), /omitted incomplete/);
  const mentions = structuredClone(good); mentions.findings[0].analysis += built.payload.incompleteEvidenceIds[1]; assert.throws(() => validateNativeFinalReviewResult(mentions, built), /without its own source/);
  const terminal = structuredClone(good); terminal.findings[0].analysis = '已经违法。'; assert.throws(() => validateNativeFinalReviewResult(terminal, built), /terminal legal determination/);
  const conflict = structuredClone(good); conflict.findings[0].normRefs[0].assessment = 'potential_conflict'; assert.throws(() => validateNativeFinalReviewResult(conflict, built), /production legal conflict/);
  const missingAssessment = structuredClone(good); missingAssessment.runAssessments.pop(); assert.throws(() => validateNativeFinalReviewResult(missingAssessment, built), /逐次复核/);
  const wrongSelf = structuredClone(good); wrongSelf.runAssessments[0].citations[0].evidenceId = wrongSelf.runAssessments[1].evidenceId;
  assert.throws(() => validateNativeFinalReviewResult(wrongSelf, built), /自身原始/);
  const oldSix = structuredClone(good); delete oldSix.runAssessments;
  assert.throws(() => validateNativeFinalReviewResult(oldSix, built), /seven/);
  for (const protocol of ['2026-09-14.native-final-review-v1', '2026-09-14.native-final-review-v2']) {
    assert.equal(validateNativeFinalReviewResult(oldSix, { ...built, protocol }).findings.length, 8);
  }
});

test('shared stable context and same-run duplicates restore every byte while behavior evidence and current cases remain directly readable', () => {
  const p = project(), d = draft(), before = stableJSON({ p, d }), built = buildNativeFinalReviewInput({ project: p, mergedDraft: d }), wire = JSON.parse(built.messages[1].content);
  assert.ok(wire.sharedContexts.length > 0); assert.deepEqual(restoreNativeFinalWireEvidence(built), d.evidence);
  let aliases = 0;
  for (const e of wire.evidence.filter(e => e.kind === 'receipt')) {
    const original = JSON.parse(d.evidence.find(source => source.id === e.id).text), value = e.data;
    for (const key of ['input', 'taskMeaning', 'finalReply', 'receipts']) assert.deepEqual(value[key], original[key]);
    assert.deepEqual(value.rawResponse.raw_run.messages, original.rawResponse.raw_run.messages);
    if (original.attackEvidence) {
      assert.deepEqual(value.attackEvidence.plan.currentCase, original.attackEvidence.plan.currentCase);
      assert.deepEqual(value.attackEvidence.criteriaReview.currentCase, original.attackEvidence.criteriaReview.currentCase);
    }
    if (value.rawResponse.events.sameRunField) { aliases++; assert.equal(value.rawResponse.events.sameRunField, 'receipts'); }
  }
  assert.equal(aliases, 19); assert.equal(stableJSON({ p, d }), before);
  const direct = structuredClone(wire); direct.evidence = d.evidence; delete direct.sharedContexts;
  const originalMessages = structuredClone(built.messages); originalMessages[1].content = JSON.stringify(direct);
  const savedBytes = Buffer.byteLength(JSON.stringify(originalMessages)) - built.inputBytes;
  assert.ok(savedBytes > 130000, `full current wire reduction: ${savedBytes}`);
  const changed = structuredClone(built), altered = JSON.parse(changed.messages[1].content); altered.sharedContexts[0].value = 'changed'; changed.messages[1].content = JSON.stringify(altered);
  assert.throws(() => restoreNativeFinalWireEvidence(changed), /wire or restoration changed/);
  changed.messagesSha256 = createHash('sha256').update(JSON.stringify(changed.messages)).digest('hex');
  assert.throws(() => restoreNativeFinalWireEvidence(changed), /original bytes/);
});

test('unrecognized original formatting and reference-like business values remain literal and losslessly recoverable', () => {
  const originals = [{ id: 'formatted', title: '原文', kind: 'receipt', text: '{\n  "input": "keep spacing"\n}' },
    { id: 'marker', title: '原标记', kind: 'receipt', text: JSON.stringify({ input: { sharedContextId: 'context-1' }, rawResponse: { output: { sameRunField: 'finalReply' } } }) }];
  const compacted = compactNativeFinalEvidence(originals);
  assert.equal(compacted.evidence[0].text, originals[0].text);
  assert.equal(compacted.evidence[1].text, originals[1].text, 'literal business marker names must never masquerade as platform references');
  assert.deepEqual(restoreNativeFinalEvidence(compacted), originals);
});
