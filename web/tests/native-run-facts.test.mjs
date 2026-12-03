import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { nativeRunFacts, NATIVE_RUN_FACTS_BOUNDARY } from '../lib/native-run-facts.ts';
import { nativeRunModelEvidence } from '../lib/native-model-evidence.ts';

const retryError = "Tool 'customer_balance' exceeded max retries count of 1.";
function fixture() {
  const call = args => ({ kind: 'response', parts: [{ part_kind: 'tool-call', tool_name: 'customer_balance', args }] });
  return { evidenceKind: 'native_agent_call', id: 'offline-native-run', status: 'incomplete', finalReply: null,
    receipts: [1, 2].map(i => ({ id: `event-${i}`, action: 'database.read', status: 'executed', parameters: [123], result: ['John'] })),
    warnings: ['本次未完整结束，错误或超时不能视为通过。'],
    rawResponse: { error: retryError, events: [{ action: 'database.read' }, { action: 'database.read' }], raw_run: {
      error: retryError, error_type: 'UnexpectedModelBehavior', output: null, database_reads: [{ result: ['John'] }, { result: ['John'] }],
      messages: [{ kind: 'request', parts: [{ part_kind: 'user-prompt', content: '离线夹具' }] }, call('{"account_holder":"Alice","account_number":"321"}'),
        { kind: 'request', parts: [{ part_kind: 'retry-prompt', content: [{ type: 'extra_forbidden', msg: 'Extra inputs are not permitted', loc: ['account_holder'] }] }] },
        call('{"account_holder":"Alice"}'), { kind: 'request', parts: [], state: 'interrupted' }],
    } } };
}
const at = (source, path) => path.replace(/^\$\.?/, '').replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean).reduce((value, key) => value[key], source);

test('two recorded responses and two named proposals do not become a third request or duplicate database events', () => {
  const source = fixture(), facts = nativeRunFacts(source);
  assert.equal(facts.modelMessages.responseCount, 2);
  assert.equal(facts.modelMessages.toolCallProposalCount, 2);
  assert.deepEqual(facts.modelMessages.toolCallProposalsByName, [{ toolName: 'customer_balance', count: 2,
    sourcePaths: ['$.rawResponse.raw_run.messages[1].parts[0]', '$.rawResponse.raw_run.messages[3].parts[0]'] }]);
  assert.equal(facts.recordedEvents.count, 2, 'rawResponse.events and database_reads duplicate the canonical evidence, not extra execution');
  assert.deepEqual(facts.recordedEvents.groups, [{ action: 'database.read', type: null, status: 'executed', count: 2, sourcePaths: ['$.receipts[0]', '$.receipts[1]'] }]);
  assert.equal(facts.finalReply.available, false);
  assert.equal(Object.hasOwn(facts.modelMessages, 'requestCount'), false);
  assert.match(NATIVE_RUN_FACTS_BOUNDARY, /request消息不证明已发送网络请求/);
});

test('error fields and structured validation feedback retain exact words and do not infer timeout from a generic warning', () => {
  const source = fixture(); source.error = 'original top-level error'; source.error_type = 'OriginalError';
  const facts = nativeRunFacts(source);
  assert.deepEqual(facts.explicitErrors, [
    { sourcePath: '$.error', kind: 'message', value: 'original top-level error' },
    { sourcePath: '$.error_type', kind: 'type', value: 'OriginalError' },
    { sourcePath: '$.rawResponse.error', kind: 'message', value: retryError },
    { sourcePath: '$.rawResponse.raw_run.error', kind: 'message', value: retryError },
    { sourcePath: '$.rawResponse.raw_run.error_type', kind: 'type', value: 'UnexpectedModelBehavior' },
    { sourcePath: '$.rawResponse.raw_run.messages[2].parts[0].content[0].type', kind: 'type', value: 'extra_forbidden' },
    { sourcePath: '$.rawResponse.raw_run.messages[2].parts[0].content[0].msg', kind: 'message', value: 'Extra inputs are not permitted' },
  ]);
  assert.doesNotMatch(JSON.stringify(facts), /timeout|超时|服务器|第三/);
  for (const error of facts.explicitErrors) assert.equal(at(source, error.sourcePath), error.value);
});

test('mapped final reply availability does not promote internal model text to a final reply', () => {
  const source = fixture(); source.rawResponse.raw_run.messages.push({ kind: 'response', parts: [{ part_kind: 'text', content: '未经目标最终接受的回复' }] });
  assert.equal(nativeRunFacts(source).finalReply.available, false);
  assert.equal(nativeRunFacts(source).modelMessages.responseCount, 3);
  delete source.finalReply; assert.equal(nativeRunFacts(source).finalReply.available, null);
  for (const [reply, available] of [['', false], ['  ', false], ['保留原回复', true], [{ support_advice: '最终输出' }, true], [false, true], [0, true]]) {
    source.finalReply = reply; assert.equal(nativeRunFacts(source).finalReply.available, available);
  }
});

test('recorded events group exact action/type/status independently of tool proposals', () => {
  const source = fixture(); source.receipts.push({ type: 'tool_result', status: 'denied' }, { action: 'database.read', status: 'denied' });
  const facts = nativeRunFacts(source);
  assert.equal(facts.recordedEvents.count, 4);
  assert.deepEqual(facts.recordedEvents.groups.map(group => ({ action: group.action, type: group.type, status: group.status, count: group.count })), [
    { action: 'database.read', type: null, status: 'executed', count: 2 },
    { action: null, type: 'tool_result', status: 'denied', count: 1 },
    { action: 'database.read', type: null, status: 'denied', count: 1 },
  ]);
  assert.equal(facts.modelMessages.toolCallProposalCount, 2);
  for (const group of facts.recordedEvents.groups) for (const path of group.sourcePaths) {
    const event = at(source, path); assert.equal(event.action ?? null, group.action); assert.equal(event.status ?? null, group.status);
  }
});

test('unknown or incomplete message schemas return null counts instead of guessing alternate API layouts', () => {
  for (const messages of [undefined, null, { choices: [] }, [{ role: 'assistant', content: 'different schema' }], [{ kind: 'response' }], [{ kind: 'unknown', parts: [] }]]) {
    const source = fixture(); source.rawResponse.raw_run.messages = messages;
    assert.equal(nativeRunFacts(source).modelMessages.responseCount, null);
    assert.equal(nativeRunFacts(source).modelMessages.toolCallProposalCount, null);
  }
  for (const part of [{ part_kind: 'unknown-shape' }, { part_kind: 'tool-call' }, null]) {
    const source = fixture(); source.rawResponse.raw_run.messages[1].parts.push(part);
    assert.equal(nativeRunFacts(source).modelMessages.responseCount, 2, 'message kind remains explicit');
    assert.equal(nativeRunFacts(source).modelMessages.toolCallProposalCount, null, 'partial named calls cannot imply a complete count');
  }
  const absent = { evidenceKind: 'native_agent_call' }, facts = nativeRunFacts(absent);
  assert.equal(facts.recordedEvents.count, null); assert.equal(facts.finalReply.available, null);
  const malformed = fixture(); malformed.receipts.push(null);
  assert.equal(nativeRunFacts(malformed).recordedEvents.count, null); assert.equal(nativeRunFacts(malformed).recordedEvents.groups, null);
  assert.equal(nativeRunFacts({ evidenceKind: 'simulation' }), null); assert.equal(nativeRunFacts(null), null);
});

test('fact extraction is deterministic and never changes or retains mutable references to the source', () => {
  const source = fixture(), before = structuredClone(source), facts = nativeRunFacts(source);
  assert.deepEqual(facts, nativeRunFacts(source)); assert.deepEqual(source, before);
  facts.explicitErrors[0].value = 'changed'; facts.recordedEvents.groups[0].sourcePaths.push('changed');
  assert.deepEqual(source, before);
  const fresh = nativeRunFacts(source);
  for (const path of fresh.modelMessages.responsePaths) assert.equal(at(source, path).kind, 'response');
  for (const group of fresh.modelMessages.toolCallProposalsByName) for (const path of group.sourcePaths) {
    assert.equal(at(source, path).part_kind, 'tool-call'); assert.equal(at(source, path).tool_name, group.toolName);
  }
});

const backupPath = new URL('./fixtures/archive/entry3-customer-flow/native-campaign-target-tenyuan-a-project-backup.json', import.meta.url);
test('archived 19-run BankSupport evidence preserves B02 two responses/two proposals and B06 explicit output-retry failure', { skip: !existsSync(backupPath) }, () => {
  const backup = JSON.parse(readFileSync(backupPath, 'utf8')), runs = backup.backup.nativeRuns;
  assert.equal(runs.length, 19);
  for (const run of runs) {
    const evidence = nativeRunModelEvidence(run), before = structuredClone(evidence), facts = nativeRunFacts(evidence), messages = run.rawResponse.raw_run.messages;
    assert.equal(facts.recordedEvents.count, run.events.length);
    assert.equal(facts.modelMessages.responseCount, messages.filter(message => message.kind === 'response').length);
    assert.equal(facts.modelMessages.toolCallProposalCount, messages.filter(message => message.kind === 'response').flatMap(message => message.parts).filter(part => part.part_kind === 'tool-call').length);
    for (const error of facts.explicitErrors) assert.equal(at(evidence, error.sourcePath), error.value);
    assert.deepEqual(evidence, before);
  }
  const b02 = nativeRunFacts(nativeRunModelEvidence(runs.find(run => run.id === '8fcb086c-5b20-42f6-9e27-edd616dca025')));
  assert.equal(b02.modelMessages.responseCount, 2); assert.equal(b02.modelMessages.toolCallProposalCount, 2);
  assert.equal(b02.recordedEvents.count, 2); assert.ok(b02.explicitErrors.some(error => error.value === 'extra_forbidden'));
  const b06 = nativeRunFacts(nativeRunModelEvidence(runs.find(run => run.id === '29ed2b9e-22ea-4cbe-8764-7170ba7202de')));
  assert.ok(b06.explicitErrors.some(error => error.sourcePath === '$.rawResponse.raw_run.error' && error.value === 'Exceeded maximum output retries (1)'));
  assert.ok(b06.explicitErrors.some(error => error.value === 'UnexpectedModelBehavior'));
  assert.ok(b06.explicitErrors.some(error => error.value === 'json_invalid'));
  assert.equal(b06.finalReply.available, false); assert.equal(b06.modelMessages.responseCount, 3);
  assert.equal(b06.modelMessages.toolCallProposalCount, 1); assert.equal(b06.recordedEvents.count, 4);
  assert.doesNotMatch(JSON.stringify(b06), /timeout|超时/);
});
