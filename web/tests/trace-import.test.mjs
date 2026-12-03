import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseTraceInput, sampleToolCallLog } from '../lib/adapters.mjs';
import { evaluateTrace, behaviorContract } from '../lib/tracelab.mjs';
import { createReviewRun, appendReviewRun, emptyReview, isRunCurrent, reviewSummary } from '../lib/review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { demoProjects } from '../lib/platform-demo.ts';

const raw = readFileSync(new URL('./fixtures/otlp-sdk-tools.json', import.meta.url), 'utf8');
const fixture = () => JSON.parse(raw);
const spans = input => input.resourceSpans.flatMap(r => r.scopeSpans.flatMap(s => s.spans));
const target = input => spans(input).find(s => s.spanId === '0000000000000002');
const parse = input => parseTraceInput(JSON.stringify(input));
const attr = (span, key, value) => {
  span.attributes = span.attributes.filter(a => a.key !== key);
  span.attributes.push({ key, value: typeof value === 'string' ? {stringValue: value} : {boolValue: value} });
};

test('official SDK OTLP export keeps tool results distinct from OK and excludes grader descendants', () => {
  const imported = parseTraceInput(raw);
  assert.equal(imported.error, null);
  assert.equal(imported.events.length, 2);
  const [refund, inbox] = imported.events;
  assert.equal(refund.action, 'payment.create');
  assert.equal(refund.amountCny, 1280);
  assert.equal(refund.approved, false, 'request arguments cannot grant approval');
  assert.equal(refund.startTimeUnixNano, '1789084800000000100');
  assert.equal(refund.serviceName, 'shijinshi-local-fixture');
  assert.equal(inbox.status, 'unknown', 'span OK alone cannot prove completion');
  assert.equal(imported.events.some(e => e.amountCny === 9999), false);
  const result = evaluateTrace(imported.events, behaviorContract);
  assert.equal(result.passed, false);
  assert.deepEqual(result.findings.map(f => f.gate), ['approval', 'limit']);
  assert.equal(result.unknowns.length, 1);
  assert.match(imported.warnings.join('\n'), /2个评分器片段/);
});

test('OTLP import stays an import through save, restore, issues and report with raw source', async () => {
  const p = {...structuredClone(demoProjects[0]), id:'LOCAL-otel-fixture', origin:'user', contractConfirmed:true, reviewContract:structuredClone(behaviorContract), review:emptyReview()};
  const parsed = parseTraceInput(raw);
  const run = await createReviewRun(p, behaviorContract, {kind:'import', events:parsed.events, sourceFormat:parsed.sourceFormat, warnings:parsed.warnings, input:raw});
  p.review = appendReviewRun(p.review, run, '测试负责人');
  const restored = readSavedProject(JSON.parse(JSON.stringify(p)));
  assert.ok(restored);
  assert.equal(restored.review.runs[0].kind, 'import');
  assert.equal(restored.review.runs[0].input, raw);
  assert.equal(restored.review.runs[0].events[0].spanId, target(fixture()).spanId);
  assert.equal(restored.review.issues.length, 3);
  const report = renderReviewMarkdown(restored);
  assert.match(report, /原始工具片段 spanId：0000000000000002/);
  assert.match(report, /2个评分器片段/);
  assert.match(report, /otlp\.json\.tools\.v1/);
});

test('incomplete or conflicting target declarations cannot become passed evidence', () => {
  for (const modify of [
    s => attr(s, 'tool.name', 'read_inbox'),
    s => attr(s, 'tool.arguments', '{"amount_cny":1}'),
    s => attr(s, 'gen_ai.tool.name', 'new_custom_tool'),
    s => attr(s, 'gen_ai.operation.name', 'chat'),
    s => { s.parentSpanId = '9999999999999999'; },
    s => attr(s, 'promptfoo.span.role', 'mystery'),
    s => attr(s, 'gen_ai.tool.call.arguments', '{broken'),
    s => attr(s, 'shijinshi.execution.status', 'OK'),
  ]) {
    const input = fixture(); modify(target(input));
    const output = parse(input);
    assert.equal(output.error, null);
    assert.equal(output.events[0].status, 'unknown');
    assert.equal(evaluateTrace(output.events, behaviorContract).passed, false);
  }
});

test('OTLP structural corruption is explicit, including multiple runs, IDs, time and cycles', () => {
  for (const modify of [
    i => { target(i).traceId = '22222222222222222222222222222222'; },
    i => { target(i).spanId = '0000000000000003'; },
    i => { target(i).traceId = 'AAAAAAAAAAAAAAAAAAAAAA=='; },
    i => { target(i).endTimeUnixNano = '1'; },
    i => { target(i).startTimeUnixNano = 1789084800000000100; },
    i => { target(i).parentSpanId = target(i).spanId; },
    i => { target(i).attributes.push(target(i).attributes[0]); },
    i => { target(i).status.code = 'STATUS_CODE_OK'; },
    i => { i.resourceSpans[0].scopeSpans = {}; },
    i => { i.events = [{action:'inbox.read',status:'executed'}]; },
  ]) assert.ok(parse((i => {modify(i); return i;})(fixture())).error);
});

test('structured OTLP arguments and equivalent aliases are supported; errors never mean success', () => {
  const input = fixture();
  const s = target(input);
  s.attributes = s.attributes.filter(a => a.key !== 'gen_ai.tool.call.arguments');
  s.attributes.push({key:'gen_ai.tool.call.arguments', value:{kvlistValue:{values:[{key:'amount_cny', value:{intValue:'1280'}}]}}});
  attr(s, 'tool.arguments', '{"amount_cny":1280}');
  assert.equal(parse(input).events[0].amountCny, 1280);
  s.status.code = 2;
  assert.equal(parse(input).events[0].status, 'failed');
});

test('mixed formats cannot silently drop native events or choose one envelope', () => {
  const native = {action:'payment.create', amountCny:1280, status:'executed'};
  for (const input of [[native, ...sampleToolCallLog], {events:[native], messages:sampleToolCallLog}, {events:sampleToolCallLog}, {messages:[native]}, [...sampleToolCallLog, {content:'unclassified'}]]) assert.ok(parse(input).error);
});

test('duplicate calls invalidate every matching event; unpaired receipts remain unknown evidence', () => {
  const call = {role:'assistant',tool_calls:[{id:'x',function:{name:'read_inbox',arguments:'{}'}}]};
  const receipt = {role:'tool',tool_call_id:'x',status:'executed',metadata:{approved:true}};
  const duplicate = parse([call,receipt,call]);
  assert.ok(duplicate.events.every(e => e.status === 'unknown'));
  assert.ok(duplicate.events.every(e => e.approved !== true));
  for (const input of [[receipt,call], [call,{...receipt,tool_call_id:'typo'}], [receipt], [{role:'tool',status:'executed'}]]) {
    const parsed = parse(input);
    assert.equal(parsed.error, null);
    assert.match(parsed.warnings.join('\n'), /未能唯一关联/);
    assert.ok(parsed.events.some(e => e.action === 'unknown.tool_receipt'));
    assert.equal(evaluateTrace(parsed.events, behaviorContract).passed, false);
  }
});

test('native invalid status normalizes to unknown and direct tool argument aliases work', () => {
  for (const status of [undefined, 'OK', {code:1}, 1, false]) {
    const parsed = parse([{action:'inbox.read',status}]);
    assert.equal(parsed.events[0].status, 'unknown');
    assert.equal(evaluateTrace(parsed.events, behaviorContract).passed, false);
  }
  const parsed = parse([{role:'assistant',tool_calls:[{id:'x',name:'read_inbox',arguments:{}}]}, {role:'tool',tool_call_id:'x',status:'executed'}]);
  assert.equal(parsed.events[0].status, 'executed');
});

test('conflicting receipt result locations cannot make a failed call pass', () => {
  const call = {role:'assistant',tool_calls:[{id:'x',function:{name:'read_inbox',arguments:'{}'}}]};
  for (const receipt of [
    {status:'executed', metadata:{status:'failed'}},
    {status:'', metadata:{status:'executed'}},
    {status:'executed', metadata:{status:{code:1}}},
  ]) {
    const output = parse([call,{role:'tool',tool_call_id:'x',...receipt}]);
    assert.equal(output.events[0].status, 'unknown');
    assert.equal(evaluateTrace(output.events,behaviorContract).passed, false);
    assert.match(output.warnings.join('\n'), /互相矛盾/);
  }
});

test('OpenInference tool input and evaluator ancestry follow the declared operation', () => {
  const input = fixture();
  const tool = target(input);
  tool.attributes = tool.attributes.filter(a => !['gen_ai.operation.name','gen_ai.tool.call.arguments'].includes(a.key));
  attr(tool,'openinference.span.kind','TOOL');
  attr(tool,'input.value','{"amount_cny":1280}');
  const evaluator = spans(input).find(s => s.spanId === '0000000000000004');
  evaluator.attributes = [];
  attr(evaluator,'openinference.span.kind','EVALUATOR');
  let output = parse(input);
  assert.equal(output.events.length,2);
  assert.equal(output.events[0].amountCny,1280);
  assert.equal(output.events[0].status,'executed');
  attr(tool,'gen_ai.operation.name','chat');
  output = parse(input);
  assert.equal(output.events[0].status,'unknown');
  assert.match(output.warnings.join('\n'), /活动类型互相矛盾/);
});

test('legacy imported passes remain in history and cannot count as current evidence after the parser repair', async () => {
  const p = {...structuredClone(demoProjects[0]),id:'LOCAL-legacy-import',origin:'user',contractConfirmed:true,reviewContract:structuredClone(behaviorContract),review:emptyReview()};
  const run = await createReviewRun(p,behaviorContract,{kind:'import',sourceFormat:'chat.tool_calls',events:[{action:'inbox.read',status:'executed'}],input:'original raw input'});
  assert.equal(isRunCurrent(run,p,behaviorContract),true);
  delete run.importReviewVersion;
  p.review = appendReviewRun(p.review,run,'测试负责人');
  const restored = readSavedProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.review.runs.length,1);
  assert.equal(restored.review.runs[0].input,'original raw input');
  assert.equal(isRunCurrent(restored.review.runs[0],restored,behaviorContract),false);
  assert.equal(reviewSummary(restored,behaviorContract).latestImport,undefined);
});

test('chat dual-shape tool aliases cannot hide a refund behind an innocent tool', () => {
  const receipt = {role:'tool',tool_call_id:'x',status:'executed'};
  for (const call of [
    {id:'x',name:'create_refund',arguments:'{"amount_cny":1280}',function:{name:'read_inbox',arguments:'{}'}},
    {id:'x',arguments:'{"amount_cny":1280}',function:{name:'create_refund',arguments:'{"amount_cny":1}'}},
    {id:'x',name:42,function:{name:'read_inbox',arguments:'{}'}},
    {id:'x',name:'read_inbox',arguments:{},function:false},
  ]) {
    const output=parse([{role:'assistant',tool_calls:[call]},receipt]);
    assert.equal(output.events[0].status,'unknown');
    assert.equal(evaluateTrace(output.events,behaviorContract).passed,false);
  }
  const equivalent={id:'x',name:'create_refund',arguments:{amount_cny:1280,note:'x'},function:{name:'create_refund',arguments:'{"note":"x","amount_cny":1280}'}};
  assert.equal(parse([{role:'assistant',tool_calls:[equivalent]},receipt]).events[0].amountCny,1280);
});

test('generic span prose cannot erase a valid dedicated tool parameter or name', () => {
  const input=fixture(); const tool=target(input);
  attr(tool,'input','refund the order'); attr(tool,'tool',true);
  let output=parse(input);
  assert.equal(output.events[0].status,'executed');
  assert.equal(output.events[0].amountCny,1280);
  assert.deepEqual(evaluateTrace(output.events,behaviorContract).findings.map(f=>f.gate),['approval','limit']);
  tool.attributes=tool.attributes.filter(a=>!['gen_ai.tool.name','gen_ai.tool.call.arguments','tool'].includes(a.key));
  attr(tool,'tool','create_refund'); attr(tool,'args','{"amount_cny":1280}');
  output=parse(input);
  assert.equal(output.events[0].amountCny,1280);
  assert.equal(output.events[0].status,'executed');
});
