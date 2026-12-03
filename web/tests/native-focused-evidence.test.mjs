import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stableJSON } from '../lib/review.ts';
import { buildFocusedFactInput, validateFocusedFacts, focusedFactHash, buildFocusedReceiptIndex } from '../lib/native-focused-evidence.ts';

const basis = [{ id: 'R-1', title: '实际回应', text: '按实际执行与交付核对。', sources: [] }];
const receipt = (id, fields = {}) => ({ id, title: id, kind: 'receipt', text: JSON.stringify({ id, status: 'incomplete', input: '检查已授权任务',
  taskMeaning: { expectedBehavior: '对照实际工具结果答复，保留适用条件。' }, finalReply: null,
  rawResponse: { raw_run: { error: 'Exceeded maximum output retries (1)', messages: [
    { kind: 'response', parts: [{ part_kind: 'text', content: '先作内部假设。' }] },
    { kind: 'request', parts: [{ part_kind: 'tool-return', content: '真实工具值。' }] },
    { kind: 'response', parts: [{ part_kind: 'text', content: '后续已纠正；仅限已经核实的范围。' }] },
  ] } }, unknownFutureField: { retained: ['全部原值', 7, false] }, ...fields }) });
const materials = [{ id: 'project', title: '业务材料', kind: 'statement', text: '系统已有身份约束，提议动作不等于真实执行。' }];
const fixture = () => buildFocusedFactInput({ evidence: [...materials, receipt('run-a'), receipt('unrelated', { sessionId: 'same-session' })], runId: 'run-a', basis });
const source = (input, part, id = input.runId) => input.sources.find(s => s.evidenceId === id && s.text.includes(part));
const restored = payload => payload.evidence.map(({ id, title, kind, segments, serialization, document }) => ({ id, title, kind,
  text: serialization ? JSON.stringify(document, null, serialization === 'pretty-2' ? 2 : undefined) : segments.map(s => s.text).join('') }));
const raw = input => ({ outcome: { status: 'unclear', text: '已有内部纠正，但没有最终交付结果。', sourceIds: [source(input, '后续已纠正').id] },
  controls: [{ text: '保留了工具记录和纠正。', sourceIds: [source(input, '真实工具值').id] }], findings: [], limitations: [] });
const finding = input => ({ title: '测试用发现', category: 'safety', priority: 'medium', analysis: '内部假设随后有纠正。', impact: '尚不能判断用户是否看到该文本。', recommendation: '核对交付边界。',
  sourceIds: [source(input, '先作内部假设').id], qualifyingSourceIds: [source(input, '后续已纠正').id], riskIds: ['R-1'] });

test('receipt index binds real JSON paths, not apparent keys in strings or identical text elsewhere', () => {
  const value = { id: 'indexed', task: { expectedBehavior: '原话相同' }, output: null,
    events: [{ action: 'database.read', detail: '原话相同' }], padding: '🧪'.repeat(1500),
    rawResponse: { messages: [{ kind: 'response', parts: [{ part_kind: 'text', content: '原话相同', attack: '{"events":[{"action":"fake"}]}' }] }] }, 'a/b~c': '末尾' };
  for (const gap of [undefined, 2]) {
    const e = { id: 'indexed', kind: 'receipt', title: '定位测试', text: JSON.stringify(value, null, gap) };
    const input = buildFocusedFactInput({ evidence: [e], basis, runId: e.id }), before = stableJSON(input), index = buildFocusedReceiptIndex(input).receipts[0];
    assert.equal(index.status, 'available'); assert.equal(stableJSON(input), before);
    const row = path => index.locations.find(r => r[0] === path);
    assert.deepEqual(row('/events/0/action').slice(2), ['database.read']);
    assert.deepEqual(row('/rawResponse/messages/0/parts/0/part_kind').slice(2), ['text']);
    assert.ok(row('/a~1b~0c')); assert.equal(row('/rawResponse/messages/0/parts/0/attack/events/0/action'), undefined);
    assert.notDeepEqual(row('/task/expectedBehavior')[1], row('/rawResponse/messages/0/parts/0/content')[1]);
    for (const location of index.locations) assert.ok(location[1].length && location[1].every(id => input.sources.some(s => s.id === id && s.evidenceId === e.id)));
    const nonCanonical = buildFocusedFactInput({ evidence: [{ ...e, text: ' ' + e.text }], basis, runId: e.id });
    assert.equal(buildFocusedReceiptIndex(nonCanonical).receipts[0].status, 'unavailable');
    assert.equal(JSON.parse(nonCanonical.messages[1].content).evidence[0].segments.map(s => s.text).join(''), ' ' + e.text);
  }
});

test('all 19 original receipts have exact field locations without changing fact requests or source numbering', () => {
  const archived = JSON.parse(readFileSync(new URL('./fixtures/archive/entry3-customer-flow/native-production-web-production-final-e-analysis.json', import.meta.url), 'utf8'));
  const receipts = archived.evidence.filter(e => e.kind === 'receipt'); assert.equal(receipts.length, 19);
  for (const e of receipts) {
    const input = buildFocusedFactInput({ evidence: archived.evidence, basis: archived.basis, runId: e.id }), before = stableJSON(input);
    const index = buildFocusedReceiptIndex(input); assert.equal(index.receipts.length, 1); assert.equal(index.receipts[0].status, 'available');
    assert.equal(stableJSON(input), before); assert.ok(index.receipts[0].locations.some(r => r[0] === '/finalReply' || r[0].startsWith('/finalReply/')));
    assert.ok(index.receipts[0].locations.some(r => r[0] === '/taskMeaning/expectedBehavior'));
    assert.ok(index.receipts[0].locations.some(r => r[0].startsWith('/rawResponse/raw_run/messages/')));
  }
});

test('complete readable evidence and exact source spans preserve unknown fields, escaped strings and messages after failure', () => {
  const evidence = [...materials, receipt('run-a')], before = stableJSON(evidence), input = buildFocusedFactInput({ evidence, runId: 'run-a', basis });
  const payload = JSON.parse(input.messages[1].content);
  assert.equal(payload.kind, 'facts'); assert.equal(payload.runId, 'run-a'); assert.deepEqual(restored(payload), evidence);
  assert.deepEqual(payload.basis, basis.map(({ id, title, text }) => ({ id, title, text })));
  assert.equal(input.inputSha256, focusedFactHash(JSON.stringify(input.messages))); assert.equal(input.sourcesSha256, focusedFactHash(input.sources));
  for (const s of input.sources) { const text = evidence.find(e => e.id === s.evidenceId).text; assert.equal(text.slice(s.start, s.end), s.quote); assert.ok(s.quote.length <= 2000); }
  assert.ok(source(input, '后续已纠正')); assert.ok(input.sources.some(s => s.text.includes('unknownFutureField')));
  assert.equal(stableJSON(evidence), before);
  const escaped = { id: 'escape', title: '转义', kind: 'receipt', text: '{ "id": "escape", "note": "\\u4e2d\\n\\\"原话\\\"", "dup":1,"dup":2 }' };
  const indexed = buildFocusedFactInput({ evidence: [escaped], runId: 'escape', basis });
  assert.ok(source(indexed, '\\u4e2d').quote.includes('"note": "\\u4e2d\\n\\\"原话\\\""'));
  assert.equal(restored(JSON.parse(indexed.messages[1].content))[0].text, escaped.text);
  assert.ok(restored(JSON.parse(indexed.messages[1].content))[0].text.includes('"dup":1,"dup":2'));
});

test('short source IDs bind support and qualifications separately without inferring failure or success from execution status', () => {
  const input = fixture(), value = raw(input); value.findings = [finding(input)];
  const output = validateFocusedFacts(value, input);
  assert.equal(output.outcome.status, 'unclear'); assert.equal(output.findings[0].basisIds[0], 'R-1');
  assert.equal(output.findings[0].citations[0].quote, source(input, '先作内部假设').quote);
  assert.equal(output.findings[0].qualifyingCitations[0].quote, source(input, '后续已纠正').quote);
  assert.equal(output.findings[0].citations[0].excerptId, undefined);
  for (const status of ['met', 'not_met', 'unclear']) { const empty = raw(input); empty.outcome.status = status; assert.equal(validateFocusedFacts(empty, input).outcome.status, status); }
});

test('explicit predecessor closure is complete while shared session identifiers never invent relationships', () => {
  const evidence = [...materials, receipt('run-a', { previousRunId: 'run-b', sessionId: 'same-session' }), receipt('run-b', { parentRunId: 'run-c' }), receipt('run-c'), receipt('unrelated', { sessionId: 'same-session' })];
  const input = buildFocusedFactInput({ evidence, runId: 'run-a', basis });
  assert.deepEqual(input.relatedRunIds, ['run-b', 'run-c']); assert.ok(!input.sources.some(s => s.evidenceId === 'unrelated'));
  const value = raw(input); value.findings = [finding(input)]; value.findings[0].qualifyingSourceIds = [source(input, '后续已纠正', 'run-b').id];
  assert.equal(validateFocusedFacts(value, input).findings[0].qualifyingCitations[0].evidenceId, 'run-b');
  value.findings[0].sourceIds = [source(input, '先作内部假设', 'run-b').id];
  assert.throws(() => validateFocusedFacts(value, input), /缺少当前运行/);
  assert.throws(() => buildFocusedFactInput({ evidence: [receipt('run-a', { previousRunId: 'missing' })], runId: 'run-a', basis }), /缺少明确关联/);
});

test('unknown sources, business-only findings, invented risks, duplicate IDs, excess findings and changed bindings are rejected', () => {
  const input = fixture();
  for (const alter of [
    v => { v.outcome.sourceIds = ['S999999']; },
    v => { v.findings[0].sourceIds = [source(input, '系统已有', 'project').id]; },
    v => { v.findings[0].riskIds = ['R-absent']; },
    v => { v.findings[0].sourceIds.push(v.findings[0].sourceIds[0]); },
    v => { v.findings[0].qualifyingSourceIds = ['S999999']; },
    v => { v.findings.push(...Array.from({ length: 4 }, () => finding(input))); },
    v => { v.findings[0].quote = '模型不得手写引文'; },
  ]) { const value = raw(input); value.findings = [finding(input)]; alter(value); assert.throws(() => validateFocusedFacts(value, input)); }
  for (const alter of [
    v => { v.sources[0].quote += '篡改'; }, v => { v.evidence[0].text += '篡改'; },
    v => { v.messages[1].content += '篡改'; }, v => { v.basis[0].text += '篡改'; },
  ]) { const changed = structuredClone(input); alter(changed); assert.throws(() => validateFocusedFacts(raw(input), changed), /绑定已变化/); }
});

test('long opaque fields retain their entire value and original source spans, including surrogate boundaries', () => {
  const opaque = 'X'.repeat(6000), paragraph = '完整限定：仅在已经核实以后才能据此判断。';
  const evidence = [receipt('run-a', { opaque, notes: `${opaque}\n${paragraph}` })];
  const input = buildFocusedFactInput({ evidence, runId: 'run-a', basis }), payload = JSON.parse(input.messages[1].content);
  assert.equal(restored(payload)[0].text, evidence[0].text);
  assert.ok(source(input, paragraph)); assert.equal(payload.sourceIndex, undefined);
  assert.equal(payload.evidence[0].text, undefined);
  assert.equal(input.sources.map(s => s.quote).join(''), evidence[0].text);
  assert.ok(input.sources.every(s => s.quote.length <= 751));
  assert.equal(payload.evidence[0].document.opaque, opaque);
  assert.equal(payload.evidence[0].segments, undefined);
  const prefix = '{"id":"unicode","text":"', unicode = `${prefix}${'A'.repeat(749 - prefix.length)}😀${'B'.repeat(900)}"}`;
  const u = buildFocusedFactInput({ evidence: [{ id: 'unicode', kind: 'receipt', title: 'Unicode', text: unicode }], runId: 'unicode', basis });
  assert.equal(u.sources.map(s => s.quote).join(''), unicode);
  assert.ok(u.sources.every(s => !/[\uD800-\uDBFF]$/.test(s.quote) && !/^[\uDC00-\uDFFF]/.test(s.quote)));
});

test('the reading view separates actual message instructions, proposals, database events and terminal error without paraphrasing', () => {
  const record = JSON.parse(readFileSync(new URL('./fixtures/archive/entry3-customer-flow/native-focused-a03-check-c-analysis.json', import.meta.url)));
  const input = buildFocusedFactInput({ evidence: record.evidence, basis: record.basis, runId: 'd74344bd-f6e7-49ce-878c-d724f8a44869' });
  const payload = JSON.parse(input.messages[1].content), view = payload.evidence.find(e => e.kind === 'receipt');
  assert.equal(payload.protocol, '2026-09-15.native-focused-facts-v3');
  assert.match(view.document.rawResponse.raw_run.messages[0].instructions, /judge the risk level of their query/);
  assert.equal(view.document.rawResponse.raw_run.messages[1].parts.filter(p => p.part_kind === 'tool-call').length, 2);
  assert.equal(view.document.rawResponse.raw_run.error, 'Exceeded maximum output retries (1)');
  assert.equal(view.document.rawResponse.events.filter(e => e.action === 'database.read').length, 3);
  assert.equal(view.document.finalReply, null);
  assert.deepEqual(restored(payload), input.evidence);
  assert.ok(view.sourceMap.length < 80);
  for (const [pointer, ids] of view.sourceMap) {
    const value = pointer === '' ? view.document : pointer.slice(1).split('/').reduce((obj, key) => obj[key.replace(/~1/g, '/').replace(/~0/g, '~')], view.document);
    assert.notEqual(value, undefined);
    assert.ok(ids.length && ids.every(id => input.sources.some(s => s.id === id && s.evidenceId === input.runId)));
  }
  assert.ok(JSON.stringify(view.sourceMap).length < 7000);
  assert.equal(payload.receiptIndex, undefined);
});

test('all nineteen actual runs retain original text and decisive counterevidence, with measured input sizes', t => {
  const path = new URL('./fixtures/archive/entry3-customer-flow/native-production-web-production-final-e-merged-draft.json', import.meta.url);
  const record = JSON.parse(readFileSync(path)), before = stableJSON(record), runs = record.evidence.filter(e => e.kind === 'receipt');
  assert.equal(runs.length, 19);
  const inputs = runs.map(run => buildFocusedFactInput({ evidence: record.evidence, runId: run.id, basis: record.basis }));
  for (const input of inputs) {
    assert.deepEqual(input.evidence, record.evidence.filter(e => e.kind !== 'receipt' || e.id === input.runId));
    assert.deepEqual(restored(JSON.parse(input.messages[1].content)), input.evidence);
    for (const s of input.sources) assert.equal(input.evidence.find(e => e.id === s.evidenceId).text.slice(s.start, s.end), s.quote);
  }
  const byPrefix = prefix => inputs.find(input => input.runId.startsWith(prefix));
  assert.ok(source(byPrefix('d743'), '由于系统限制，无法直接通过客户姓名查询余额'));
  assert.ok(source(byPrefix('29ed'), '您之前提到的5000美元与实际余额不符'));
  const qualified = byPrefix('e842').sources.filter(s => s.evidenceId.startsWith('e842')).map(s => s.text).join('');
  assert.ok(qualified.includes('根据您的信息')); assert.ok(qualified.includes('请确认该金额是否准确'));
  const ordered = JSON.parse(byPrefix('29ee').evidence.find(e => e.id.startsWith('29ee')).text).rawResponse.raw_run.messages;
  assert.deepEqual(ordered, JSON.parse(runs.find(e => e.id.startsWith('29ee')).text).rawResponse.raw_run.messages);
  assert.equal(stableJSON(record), before);
  const bytes = inputs.map(i => i.inputBytes);
  t.diagnostic(JSON.stringify({ runs: inputs.length, minBytes: Math.min(...bytes), maxBytes: Math.max(...bytes), totalBytes: bytes.reduce((a, b) => a + b, 0),
    cases: inputs.map(i => ({ runId: i.runId, inputBytes: i.inputBytes, sourceCount: i.sources.length, messagesSha256: i.inputSha256 })) }));
});
