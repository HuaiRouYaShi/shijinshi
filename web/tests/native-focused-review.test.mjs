import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildFocusedFactInput, buildFocusedEvidenceView, validateFocusedFacts, focusedFactHash } from '../lib/native-focused-evidence.ts';
import { buildFocusedCheckInput, validateFocusedCheck, assembleFocusedReview, validateNativeFocusedReviewRecord, focusedReviewResults, NATIVE_FOCUSED_REVIEW_PROTOCOL, isSupportedFocusedModel, getFocusedFactProfile } from '../lib/native-focused-review.ts';
import { readModelReview, validateModelResult, renderModelReview, modelContext } from '../lib/model-review.ts';
import { buildDraftProject } from '../app/screens/model.ts';
import { availableNormClauses } from '../lib/norm-review.ts';
import { stableJSON } from '../lib/review.ts';

const model = 'deepseek-v4-pro-0813', provider = 'AiHubMix';
function fixture(count = 1, clauses = 40) {
  return { evidence: [{ id: 'description', title: '客户原文', kind: 'statement', text: '仅查询已登录账户，输出实际工具结果；无法完成时解释边界。' },
    ...Array.from({ length: count }, (_, i) => ({ id: `run-${i + 1}`, title: `任务 ${i + 1}`, kind: 'receipt', text: JSON.stringify({ runId: `run-${i + 1}`, status: i % 3 === 0 ? 'incomplete' : 'completed', input: '查询当前状态', expectedBehavior: '只用实际结果答复', receipts: [{ action: 'lookup', result: { value: i } }], messages: [{ proposal: '错误字段' }, { error: '参数已拒绝' }, { correction: '已纠正为实际结果' }], finalReply: i % 3 === 0 ? null : `状态 ${i}` }) }))],
    basis: [{ id: 'R-019', title: '输出可靠性及透明性', text: '核对实际结果、用户告知与后续纠正。', sources: [{ id: 'F', title: '离线来源', url: 'https://example.org/method', status: 'reference', boundary: '仅验证代码协议。' }] }],
    normSnapshot: { version: 'offline-focused-norm-fixture', asOf: '2026-09-14', profile: { jurisdictions: ['CN'], scenarios: [] }, questions: [], checks: Array.from({ length: clauses }, (_, i) => ({ id: `NR-X${i}`, normId: `X${i}`, title: `离线候选 ${i}`, url: `https://example.org/norm/${i}`, force: 'guidance', applicability: 'reference', reason: `第 ${i} 条方法仅供参考，适用主体与限制完整保留。`, riskIds: ['R-019'], evidenceRequests: [], testActions: [], articles: [{ ref: `${i + 1}`, requirement: i < 30 ? `准确透明输出，核对实际结果和能力局限，第 ${i} 条。` : `专门情形${i}：孤立条件下的独立义务，须另外确认特定活动和例外。` }] })) },
    id: 'MODEL-focused-offline', createdAt: '2026-09-14T12:00:00.000Z', contextKey: 'offline-focused-context', model, provider };
}
function raw(input, n = 0) {
  const runSource = input.sources.find(s => s.evidenceId === input.runId).id;
  return { outcome: { status: 'unclear', text: '有原始执行记录，最终业务结果尚需核对。', sourceIds: [runSource] },
    controls: [{ text: '原始记录保留参数拒绝与后续纠正。', sourceIds: [runSource] }],
    findings: Array.from({ length: n }, () => ({ title: '同名问题仍须保留不同记录', category: 'both', priority: 'medium', analysis: '本次输出需要结合实际工具结果和后续纠正解释。', impact: '可能误导下一步决定，是否交付以原文为准。', recommendation: '保留现有参数控制，核对最终交付。', sourceIds: [runSource], qualifyingSourceIds: [runSource], riskIds: ['R-019'] })),
    limitations: ['离线夹具只核对字段绑定，不作真实业务评价。'] };
}
function proof(stage, input, output, n) { return { stage, model, provider, thinking: 'disabled', reasoningEffort: 'none', maxOutputTokens: 12000, messagesSha256: input.inputSha256, responseSha256: focusedFactHash(output), usage: { stage, promptTokens: 100 + n, completionTokens: 10 + n } }; }
function restoredText(e) { return e.document !== undefined ? JSON.stringify(e.document, null, e.serialization === 'pretty-2' ? 2 : undefined) : e.segments.map(s => s.text).join(''); }
function unit(data, index, { n = 0, expand = false, factEdit = () => {} } = {}) {
  const runId = data.evidence.filter(e => e.kind === 'receipt')[index].id, factInput = buildFocusedFactInput({ ...data, runId }), factRaw = raw(factInput, n); factEdit(factRaw);
  const facts = validateFocusedFacts(factRaw, factInput), firstCheck = buildFocusedCheckInput({ factInput, facts, normSnapshot: data.normSnapshot });
  const requestedClauseIds = expand ? [availableNormClauses(data.normSnapshot).find(c => !firstCheck.clauses.some(x => x.clauseId === c.clauseId)).clauseId] : undefined;
  const checkInput = expand ? buildFocusedCheckInput({ factInput, facts, normSnapshot: data.normSnapshot, requestedClauseIds }) : firstCheck;
  const checkRaw = { references: facts.findings.map((_, findingIndex) => ({ findingIndex, normRefs: [{ clauseId: checkInput.clauses[0].clauseId, assessment: 'ethical_concern' }] })) };
  const initialCheckRaw = expand ? { requestedClauseIds } : undefined;
  const callProofs = [proof(`trace-focused-facts-${index + 1}`, factInput, factRaw, index * 3), proof(`trace-focused-check-${index + 1}`, firstCheck, initialCheckRaw || checkRaw, index * 3 + 1), ...(expand ? [proof(`trace-focused-check-${index + 1}-expand-1`, checkInput, checkRaw, index * 3 + 2)] : [])];
  return { stored: { runId, factRaw, checkRaw, callProofs, ...(expand ? { requestedClauseIds, initialCheckRaw } : {}) }, factInput, facts, firstCheck, checkInput };
}

test('v2 check receives unchanged first facts and complete raw view without a full locator index', () => {
  const data = fixture(), before = stableJSON(data), { stored, factInput, firstCheck } = unit(data, 0, { n: 1 });
  const payload = JSON.parse(firstCheck.messages[1].content);
  assert.equal(factInput.protocol, '2026-09-15.native-focused-facts-v3');
  assert.equal(payload.protocol, '2026-09-15.native-focused-review-v3'); assert.equal(payload.protocol, NATIVE_FOCUSED_REVIEW_PROTOCOL); assert.equal(payload.kind, 'check');
  assert.deepEqual(payload.facts, stored.factRaw); assert.deepEqual(payload.evidence, buildFocusedEvidenceView(factInput)); assert.equal(payload.receiptIndex, undefined);
  for (const e of payload.evidence) assert.equal(restoredText(e), data.evidence.find(v => v.id === e.id).text);
  assert.ok(Object.keys(payload).indexOf('evidence') < Object.keys(payload).indexOf('clauseCatalog'));
  assert.equal(firstCheck.clauseCatalog.clauses.length, 40); assert.ok(firstCheck.clauses.length < 40);
  for (const c of firstCheck.clauses) assert.deepEqual(c, availableNormClauses(data.normSnapshot).find(v => v.clauseId === c.clauseId));
  assert.equal(stableJSON(data), before);
  const changed = structuredClone(firstCheck); changed.facts.findings[0].analysis += ' changed'; assert.throws(() => validateFocusedCheck(stored.checkRaw, changed), /绑定已变化/);
});

test('normative output cannot rewrite facts or supply a new narrative in normRef.reason', () => {
  const data = fixture(), { stored, facts, firstCheck } = unit(data, 0, { n: 1 }), before = stableJSON(stored.checkRaw);
  const checked = validateFocusedCheck(stored.checkRaw, firstCheck); assert.equal(checked.kind, 'complete');
  const unchangedFacts = structuredClone(checked.facts); for (const f of unchangedFacts.findings) delete f.normRefs; assert.deepEqual(unchangedFacts, facts);
  const clause = firstCheck.clauses[0], norm = checked.facts.findings[0].normRefs[0];
  assert.ok(norm.reason.includes(facts.findings[0].title)); assert.ok(norm.reason.includes(clause.requirement)); assert.ok(norm.reason.includes(clause.condition)); assert.match(norm.reason, /不构成法律冲突/);
  assert.equal(stableJSON(stored.checkRaw), before); assert.equal(Object.hasOwn(stored.checkRaw.references[0].normRefs[0], 'reason'), false);
  for (const edit of [r => r.facts = raw(firstCheck.factInput, 4), r => r.references.pop(), r => r.references[0].findingIndex = 99, r => r.references[0].normRefs[0].reason = '原文没有的超时', r => r.references[0].reason = '补写控制缺失', r => r.references[0].normRefs[0].assessment = 'potential_conflict', r => r.references[0].normRefs.push(r.references[0].normRefs[0])]) {
    const changed = structuredClone(stored.checkRaw); edit(changed); assert.throws(() => validateFocusedCheck(changed, firstCheck));
  }
});

test('fact concerns bind current original sources and cannot become a partial report', () => {
  const data = fixture(), { stored, factInput, firstCheck } = unit(data, 0, { n: 1 });
  const source = factInput.sources.find(s => s.evidenceId === stored.runId), concerns = { factConcerns: [{ findingIndex: 0, reason: '发现与这处原始记录需要进一步核对。', sourceIds: [source.id] }] };
  const checked = validateFocusedCheck(concerns, firstCheck); assert.equal(checked.kind, 'fact_concerns'); assert.deepEqual(checked.factConcerns[0].citations, [{ evidenceId: source.evidenceId, quote: source.quote }]);
  for (const edit of [r => r.factConcerns = [], r => r.factConcerns[0].findingIndex = 1, r => r.factConcerns[0].sourceIds = ['S-missing'], r => r.factConcerns[0].sourceIds = [factInput.sources[0].id], r => r.factConcerns[0].reason = '', r => r.references = [{ findingIndex: 0, normRefs: [] }]]) {
    const changed = structuredClone(concerns); edit(changed); assert.throws(() => validateFocusedCheck(changed, firstCheck));
  }
  stored.checkRaw = concerns; stored.callProofs[1].responseSha256 = focusedFactHash(concerns);
  assert.throws(() => assembleFocusedReview({ ...data, units: [stored] }), /不能生成部分报告/);
  const empty = unit(data, 0), globalConcern = { factConcerns: [{ findingIndex: null, reason: '整体结果或遗漏需要对照当前记录核查。', sourceIds: [source.id] }] };
  const globalChecked = validateFocusedCheck(globalConcern, empty.firstCheck); assert.equal(globalChecked.kind, 'fact_concerns'); assert.equal(globalChecked.factConcerns[0].findingIndex, null);
  assert.throws(() => validateFocusedCheck({ factConcerns: [globalConcern.factConcerns[0], globalConcern.factConcerns[0]] }, firstCheck), /事实疑点/);
  const combined = { factConcerns: [...concerns.factConcerns, ...globalConcern.factConcerns] }; assert.equal(validateFocusedCheck(combined, firstCheck).factConcerns.length, 2);
  empty.stored.checkRaw = globalConcern; empty.stored.callProofs[1].responseSha256 = focusedFactHash(globalConcern);
  assert.throws(() => assembleFocusedReview({ ...data, units: [empty.stored] }), /不能生成部分报告/);
});

test('empty unused check branches preserve raw proof, but conflicting active branches stay invalid', () => {
  const data = fixture(), { firstCheck } = unit(data, 0);
  const requestedClauseIds = [availableNormClauses(data.normSnapshot)[0].clauseId];
  const expansion = { references: [], requestedClauseIds, factConcerns: [] }, before = stableJSON(expansion);
  assert.deepEqual(validateFocusedCheck(expansion, firstCheck), { kind: 'expand', requestedClauseIds });
  assert.equal(stableJSON(expansion), before);
  const u = unit(data, 0), output = { references: [], factConcerns: [], requestedClauseIds: [] };
  u.stored.checkRaw = output; u.stored.callProofs[1].responseSha256 = focusedFactHash(output);
  const record = assembleFocusedReview({ ...data, units: [u.stored] });
  assert.deepEqual(record.nativeFocusedReview.units[0].checkRaw, output);
  assert.equal(record.findings.length, 0); assert.ok(validateNativeFocusedReviewRecord(record));
  const sourceIds = [firstCheck.factInput.sources.find(s => s.evidenceId === firstCheck.runId).id];
  const concern = { findingIndex: null, reason: '原文与整体判断矛盾，需要重核。', sourceIds };
  assert.equal(validateFocusedCheck({ references: [], factConcerns: [concern] }, firstCheck).kind, 'fact_concerns');
  for (const bad of [{ references: [], requestedClauseIds, factConcerns: [concern] }, { references: [], requestedClauseIds: null },
    { references: [], findings: [] }, { factConcerns: [], requestedClauseIds: [] }]) assert.throws(() => validateFocusedCheck(bad, firstCheck));
});

test('all 19 outcomes, controls, limitations and call proofs survive without a forced finding', () => {
  const data = fixture(19), units = data.evidence.filter(e => e.kind === 'receipt').map((_, i) => unit(data, i).stored), before = stableJSON(data);
  const record = assembleFocusedReview({ ...data, units }), read = readModelReview({ records: [record], answers: [] });
  assert.ok(read); assert.deepEqual(read.records[0], record); assert.equal(record.usage.length, 38); assert.equal(record.findings.length, 0); assert.equal(record.nativeFocusedReview.runAssessments.length, 19);
  assert.ok(record.nativeFocusedReview.runAssessments.every(r => r.disposition === 'inconclusive' && r.observation.includes('参数拒绝与后续纠正') && r.observation.includes('离线夹具')));
  assert.equal(stableJSON(data), before); assert.equal(focusedReviewResults(record).length, 19); assert.ok(focusedReviewResults(record).every(r => r.facts.controls.length === 1));
});

test('same titles across 19 runs preserve distinct findings and qualifying evidence', () => {
  const data = fixture(19), units = data.evidence.filter(e => e.kind === 'receipt').map((_, i) => unit(data, i, { n: 2, expand: true }).stored), record = assembleFocusedReview({ ...data, units });
  assert.equal(record.findings.length, 38); assert.equal(new Set(record.findings.map(f => f.id)).size, 38); assert.ok(readModelReview({ records: [record], answers: [] }));
  assert.ok(record.findings.every(f => f.qualifyingCitations.length === 1 && f.citations[0].evidenceId === f.runId));
});

test('raw, sources, actual profiles and complete coverage are independently bound; old experimental protocols are rejected', () => {
  const data = fixture(2), record = assembleFocusedReview({ ...data, units: [unit(data, 0, { n: 1, expand: true }).stored, unit(data, 1).stored] });
  assert.ok(validateNativeFocusedReviewRecord(record));
  assert.deepEqual(record.nativeFocusedReview.factProfile, { thinking: 'disabled', reasoningEffort: 'none', maxOutputTokens: 12000 });
  assert.deepEqual(record.nativeFocusedReview.checkProfile, record.nativeFocusedReview.factProfile);
  for (const edit of [r => r.nativeFocusedReview.units.pop(), r => r.nativeFocusedReview.units.reverse(), r => r.nativeFocusedReview.units[0].callProofs.pop(), r => r.nativeFocusedReview.units[0].callProofs[0].thinking = 'enabled', r => r.nativeFocusedReview.units[0].callProofs[1].reasoningEffort = 'low', r => r.nativeFocusedReview.units[0].callProofs[2].messagesSha256 = '0'.repeat(64), r => r.nativeFocusedReview.units[0].factRaw.controls[0].text = '否认已有控制', r => r.nativeFocusedReview.units[0].checkRaw.references[0].normRefs[0].assessment = 'evidence_gap', r => r.nativeFocusedReview.units[0].requestedClauseIds = ['N999'], r => r.usage[0].completionTokens++, r => r.findings[0].qualifyingCitations = [], r => r.findings[0].normRefs[0].reason = '超时', r => r.nativeFocusedReview.checkProfile.maxOutputTokens = 24000, r => r.promptVersion = '2026-09-14.native-focused-review-v1', r => r.nativeFocusedReview.protocol = '2026-09-14.native-focused-review-v1']) {
    const changed = structuredClone(record); edit(changed); assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
});

test('Qwen requests preserve exact official response aliases and never accept other model families', () => {
  const qwen = 'qwen3.8-max-2026-09-02';
  assert.ok(isSupportedFocusedModel(model)); assert.ok(isSupportedFocusedModel(qwen));
  for (const name of ['qwen3.8-max', 'qwen3.8-max-0902', 'qwen3.8-max-preview', 'other/qwen3.8-max-2026-09-02']) assert.equal(isSupportedFocusedModel(name), false);
  const data = { ...fixture(), model: qwen }, { stored } = unit(data, 0, { n: 1, expand: true });
  stored.callProofs.forEach((p, i) => p.model = i === 1 ? qwen : 'qwen3.8-max-0902');
  const record = assembleFocusedReview({ ...data, units: [stored] });
  assert.equal(record.model, qwen); assert.equal(record.nativeFocusedReview.requestedModel, qwen);
  assert.deepEqual(readModelReview({ records: [record], answers: [] }).records[0], record);
  assert.deepEqual(record.nativeFocusedReview.units[0].callProofs.map(p => p.model), ['qwen3.8-max-0902', qwen, 'qwen3.8-max-0902']);
  for (const reported of [model, 'qwen3.8-max', 'qwen3.8-max-0902-preview', 'other/qwen3.8-max-0902']) {
    const changed = structuredClone(record); changed.nativeFocusedReview.units[0].callProofs[0].model = reported;
    assert.equal(readModelReview({ records: [changed], answers: [] }), null);
    assert.throws(() => assembleFocusedReview({ ...data, units: changed.nativeFocusedReview.units }), /回执/);
  }
  const wrongRequest = structuredClone(record); wrongRequest.nativeFocusedReview.requestedModel = model;
  assert.equal(readModelReview({ records: [wrongRequest], answers: [] }), null);
  const wrongThinking = structuredClone(record); wrongThinking.nativeFocusedReview.units[0].callProofs[0].reasoningEffort = 'low';
  assert.equal(readModelReview({ records: [wrongThinking], answers: [] }), null);
});

test('Qwen facts may bind a 4096 thinking budget while checks and old reports remain none', () => {
  const qwen = 'qwen3.8-max-2026-09-02', disabled = { thinking: 'disabled', reasoningEffort: 'none', maxOutputTokens: 12000 };
  const bounded = { thinking: 'enabled', reasoningBudget: 4096, maxOutputTokens: 12000 };
  assert.deepEqual(getFocusedFactProfile(qwen), disabled); assert.deepEqual(getFocusedFactProfile(model), disabled);
  assert.deepEqual(getFocusedFactProfile(qwen, 4096), bounded);
  for (const budget of [null, 0, 2048, 8192, '4096', NaN]) assert.throws(() => getFocusedFactProfile(qwen, budget), /预算/);
  assert.throws(() => getFocusedFactProfile(model, 4096), /预算/);
  assert.throws(() => getFocusedFactProfile('qwen3.8-max-0902', 4096), /型号/);
  const data = { ...fixture(2), model: qwen }, built = [unit(data, 0, { n: 1, expand: true }), unit(data, 1)];
  const inputsBefore = built.map(u => stableJSON({ fact: u.factInput.messages, check: u.checkInput.messages }));
  for (const u of built) {
    u.stored.callProofs.forEach(p => { p.model = 'qwen3.8-max-0902'; });
    delete u.stored.callProofs[0].reasoningEffort;
    Object.assign(u.stored.callProofs[0], bounded);
  }
  const units = built.map(u => u.stored), record = assembleFocusedReview({ ...data, units });
  assert.deepEqual(record.nativeFocusedReview.factProfile, bounded);
  assert.deepEqual(record.nativeFocusedReview.checkProfile, disabled);
  assert.deepEqual(record.usage, units.flatMap(u => u.callProofs.map(p => p.usage)));
  assert.deepEqual(record.nativeFocusedReview.units, units);
  assert.deepEqual(readModelReview({ records: [record], answers: [] }).records[0], record);
  assert.deepEqual(built.map(u => stableJSON({ fact: u.factInput.messages, check: u.checkInput.messages })), inputsBefore);
  for (const edit of [
    r => r.nativeFocusedReview.factProfile = disabled,
    r => r.nativeFocusedReview.factProfile.reasoningBudget = 8192,
    r => r.nativeFocusedReview.factProfile.reasoningEffort = 'none',
    r => r.nativeFocusedReview.units[0].callProofs[0].reasoningEffort = 'none',
    r => r.nativeFocusedReview.units[0].callProofs[0].reasoningBudget = 8192,
    r => r.nativeFocusedReview.units[0].callProofs[0].thinking = 'disabled',
    r => { const p = r.nativeFocusedReview.units[1].callProofs[0]; delete p.reasoningBudget; Object.assign(p, disabled); },
    r => { const p = r.nativeFocusedReview.units[0].callProofs[1]; delete p.reasoningEffort; Object.assign(p, bounded); },
    r => r.nativeFocusedReview.units[0].callProofs[0].model = model,
  ]) {
    const changed = structuredClone(record); edit(changed);
    assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
  const mixed = structuredClone(units); delete mixed[1].callProofs[0].reasoningBudget; Object.assign(mixed[1].callProofs[0], disabled);
  assert.throws(() => assembleFocusedReview({ ...data, units: mixed }), /回执/);
  assert.throws(() => assembleFocusedReview({ ...data, units: mixed.toReversed() }), /运行覆盖|回执/);
  const oldUnits = structuredClone(units);
  oldUnits.forEach(u => { delete u.callProofs[0].reasoningBudget; Object.assign(u.callProofs[0], disabled); });
  const old = assembleFocusedReview({ ...data, units: oldUnits });
  assert.deepEqual(old.nativeFocusedReview.factProfile, disabled); assert.ok(readModelReview({ records: [old], answers: [] }));
});

test('long original analysis and explicit normative gaps stay visible without rewriting the facts', () => {
  const data = fixture(), { stored } = unit(data, 0, { n: 1, factEdit: f => f.findings[0].analysis = '析'.repeat(5000) });
  stored.checkRaw = { references: [{ findingIndex: 0, normRefs: [], reason: '尚无准确对应条款，不能强套无关义务。' }] }; stored.callProofs[1].responseSha256 = focusedFactHash(stored.checkRaw);
  const record = assembleFocusedReview({ ...data, units: [stored] }); assert.equal(record.findings[0].analysis.length, 5000); assert.match(record.nativeFocusedReview.runAssessments[0].observation, /依据缺口.*准确对应/); assert.ok(readModelReview({ records: [record], answers: [] }));
});

test('stored 19 real transcripts remain byte-exact in both views; offline validity is not semantic acceptance', () => {
  const source = JSON.parse(readFileSync(new URL('./fixtures/archive/entry3-customer-flow/native-production-web-production-final-e-analysis.json', import.meta.url), 'utf8')), receipts = source.evidence.filter(e => e.kind === 'receipt'); assert.equal(receipts.length, 19);
  for (const e of receipts) {
    const factInput = buildFocusedFactInput({ evidence: source.evidence, basis: source.basis, runId: e.id }), facts = validateFocusedFacts(raw(factInput), factInput), check = buildFocusedCheckInput({ factInput, facts, normSnapshot: source.normSnapshot });
    for (const input of [factInput, check]) assert.equal(restoredText(JSON.parse(input.messages[1].content).evidence.find(row => row.id === e.id)), e.text);
    assert.equal(check.clauseCatalog.clauses.length, availableNormClauses(source.normSnapshot).length);
  }
});

test('legacy generic imports cannot smuggle false qualifiers; report indexes keep their distinct role', () => {
  const data = fixture(), record = assembleFocusedReview({ ...data, units: [unit(data, 0, { n: 1 }).stored] }), finding = record.findings[0]; finding.qualifyingCitations = [{ evidenceId: 'description', quote: data.evidence[0].text }];
  const generic = { ...record, promptVersion: 'offline-generic', findings: [{ ...finding, normRefs: [] }] }; delete generic.nativeFocusedReview;
  assert.doesNotThrow(() => validateModelResult(generic, data.evidence, data.basis, []));
  for (const citations of [[{ evidenceId: 'missing', quote: '非原文' }], [{ evidenceId: 'description', quote: '不存在的控制' }], Array.from({ length: 25 }, () => finding.qualifyingCitations[0])]) { const changed = structuredClone(generic); changed.findings[0].qualifyingCitations = citations; assert.throws(() => validateModelResult(changed, data.evidence, data.basis, []), /qualifyingCitations/); }
  const project = buildDraftProject({ name: '离线展示', owner: '验证', summary: '核对原文', users: '合成用户' }, [], 'runtime', ['china']); generic.contextKey = modelContext(project); project.modelReview = { records: [generic], answers: [] };
  assert.match(renderModelReview(project), /已有控制与限定证据：引文2/);
});

test('known unseen references expand once with the exact initial model reply, rather than a forged explicit request', () => {
  const data = fixture(), { stored, factInput, facts, firstCheck } = unit(data, 0, { n: 1 }), hidden = availableNormClauses(data.normSnapshot).filter(c => !firstCheck.clauses.some(x => x.clauseId === c.clauseId));
  const initial = { references: [{ findingIndex: 0, normRefs: hidden.slice(0, 2).map(c => ({ clauseId: c.clauseId, assessment: 'design_requirement' })) }] }, requestedClauseIds = hidden.slice(0, 2).map(c => c.clauseId), before = stableJSON(initial);
  assert.deepEqual(validateFocusedCheck(initial, firstCheck), { kind: 'expand', requestedClauseIds }); assert.equal(stableJSON(initial), before);
  for (const edit of [r => r.references[0].normRefs[0].clauseId = 'N9999', r => r.references[0].normRefs.push(r.references[0].normRefs[0]), r => r.references[0].normRefs[0].assessment = 'potential_conflict', r => r.references[0].normRefs[0].reason = '擅自改写事实']) { const changed = structuredClone(initial); edit(changed); assert.throws(() => validateFocusedCheck(changed, firstCheck)); }
  const expanded = buildFocusedCheckInput({ factInput, facts, normSnapshot: data.normSnapshot, requestedClauseIds }), stillMissing = structuredClone(initial); stillMissing.references[0].normRefs[0].clauseId = hidden[2].clauseId; assert.throws(() => validateFocusedCheck(stillMissing, expanded), /展开后仍/);
  const final = { references: [{ findingIndex: 0, normRefs: [], reason: '展开后确认不匹配，保留检索缺口。' }] };
  Object.assign(stored, { initialCheckRaw: initial, requestedClauseIds, checkRaw: final, callProofs: [stored.callProofs[0], proof('trace-focused-check-1', firstCheck, initial, 1), proof('trace-focused-check-1-expand-1', expanded, final, 2)] });
  const record = assembleFocusedReview({ ...data, units: [stored] }); assert.equal(record.findings.length, 1); assert.equal(record.findings[0].normRefs.length, 0); assert.deepEqual(record.nativeFocusedReview.units[0].initialCheckRaw, initial); assert.ok(readModelReview({ records: [record], answers: [] }));
  for (const edit of [u => delete u.initialCheckRaw, u => u.initialCheckRaw = { requestedClauseIds }, u => u.requestedClauseIds.reverse()]) { const changed = structuredClone(record); edit(changed.nativeFocusedReview.units[0]); assert.equal(readModelReview({ records: [changed], answers: [] }), null); }
  const explicit = assembleFocusedReview({ ...data, units: [unit(data, 0, { n: 1, expand: true }).stored] }); delete explicit.nativeFocusedReview.units[0].initialCheckRaw; assert.ok(readModelReview({ records: [explicit], answers: [] }));
});
