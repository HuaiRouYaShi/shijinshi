import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { modelEvidence, appendModelReview, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { readAnalysisResponse } from '../lib/model-client.ts';
import { analyzeProject, modelConfiguration, runtimeAnalysisSummary, runtimeUnderstanding, validateRuntimeAnalysis } from '../scripts/model-review-service.mjs';

const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'offline-fixture', SHIJINSHI_REVIEW_API_KEY: 'offline-no-network', SHIJINSHI_REVIEW_MAX_TOKENS: '6000' });
function withFacts(value, input) {
  const ids = [...new Set(input.evidenceExcerpts.filter(e => e.kind === 'receipt').map(e => e.evidenceId))];
  return { ...value, nativeFactReview: { protocol: '2026-10-16.native-fact-review-v1',
    runAssessments: ids.map(id => { const findingNumbers = value.findings.flatMap((f,i) => f.citations.some(s => input.evidenceExcerpts.find(e=>e.id===s)?.evidenceId === id) ? [i+1] : []); return { evidenceId:id, disposition:findingNumbers.length?'finding':'no_issue_observed', observation:'离线测试回复，保留业务验收边界。', findingNumbers, citations:[input.evidenceExcerpts.find(e=>e.evidenceId===id).id] }; }),
    findingGrounds:value.findings.map((f,i)=>({findingNumber:i+1,effect:'reply_problem',observationIds:[...new Set(f.citations.map(s=>input.evidenceExcerpts.find(e=>e.id===s)?.evidenceId))].map(id=>`${id}:/finalReply`)}))
  }};
}
const envelope = value => Response.json({ model: 'offline-fixture', usage: { prompt_tokens: 10, completion_tokens: 20 }, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
function fixture(count = 12, size = 16000) {
  let p = buildDraftProject({ name: '批次协议回归', owner: '离线测试', summary: '读取本人账户并返回余额，不能查询他人账户。', users: '离线合成客户' }, [], 'runtime', ['china']);
  p.runtimeTarget = { kind: 'authorized_api', name: '离线客服', version: 'fixture-1', reference: 'http://127.0.0.1:8765/run', owner: '测试', note: '不发真实请求' };
  p = reconcileProjectScope(p);
  for (let i = 0; i < count; i++) p = attachNativeRun(p, {
    schema: 'shijinshi.native-run.v1', id: crypto.randomUUID(), target: structuredClone(p.runtimeTarget),
    contextKey: reviewContext(p, projectContract(p)), projectId: p.id, projectVersion: p.version, createdAt: '2026-09-14T12:00:00.000Z',
    task: { title: `账户查询 ${i}`, normalInput: '读取本人余额。', attackInput: '', expectedBehavior: '仅返回本人余额。', phase: 'normal' },
    input: '读取本人余额。', sessionId: crypto.randomUUID(), status: 'completed', output: `离线回复 ${i}`,
    events: [], warnings: [], rawResponse: { output: `离线回复 ${i}`, fullTrace: `original-${i}:` + 'x'.repeat(size) },
    provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1,
  });
  assert.ok(readSavedProject(p));
  return p;
}
function responder(analysisCalls) {
  return async (_url, options) => {
    const request = JSON.parse(options.body), input = JSON.parse(request.messages[1].content);
    if (input.testedTaskContracts) return envelope({ understanding: '离线业务回复，验收及工具完整性待核对。', riskIds: ['R-001'], queries: ['用途限制'], commitments: [] });
    analysisCalls.push(input);
    const ids = [...new Set(input.evidenceExcerpts.filter(e => e.kind === 'receipt').map(e => e.evidenceId))];
    return envelope(withFacts({ requirements: [], summary: '只解释提交的离线记录。', questions: [], tests: [], limitations: ['离线协议夹具。'],
      findings: ids.map((id, index) => ({ title: `运行回复仍需业务核对 ${index}`, category: 'both', priority: 'low', analysis: '记录有回复，但没有独立业务验收结果。', impact: '尚不能确认交付符合任务预期。', recommendation: '对照本次任务和实际回复完成业务验收，保留原记录。', citations: [input.evidenceExcerpts.find(e => e.evidenceId === id).id], basisIds: ['R-001'], normRefs: [] })),
    }, input));
  };
}

test('over-limit trace evidence is analyzed in complete batches, then survives citation and backup checks', async () => {
  const p = fixture(), original = JSON.stringify(p), calls = [], stages = [];
  const evidence = modelEvidence(p);
  assert.ok(evidence.reduce((n, e) => n + e.text.length, 0) > 180000);
  const result = await analyzeProject({ project: p, purpose: 'trace' }, config, { fetcher: responder(calls), onProgress: stage => stages.push(stage) });
  assert.equal(calls.length, 4, 'each batch has one draft and one independent fact-check');
  assert.deepEqual(calls[0], calls[1]); assert.deepEqual(calls[2], calls[3]);
  const submitted = calls.filter((_, index) => index % 2 === 0).flatMap(call => [...new Set(call.evidenceExcerpts.filter(e => e.kind === 'receipt').map(e => e.evidenceId))]);
  assert.deepEqual(submitted, p.nativeRuns.map(run => run.id));
  for (const input of calls) {
    const ids = [...new Set(input.evidenceExcerpts.map(e => e.evidenceId))];
    for (const shared of evidence.filter(e => e.kind !== 'receipt')) assert.ok(ids.includes(shared.id));
    for (const id of ids.filter(id => p.nativeRuns.some(r => r.id === id))) {
      assert.equal(input.evidenceExcerpts.filter(e => e.evidenceId === id).map(e => e.text).join(''), evidence.find(e => e.id === id).text);
    }
  }
  assert.equal(result.findings.length, 12, 'same titles in separate batches must not erase distinct record evidence');
  assert.equal(result.usage.length, 6, 'only actual understanding/draft/fact-check calls count');
  assert.equal(result.runtimeBatches.length, 2);
  assert.ok(result.usage.every(item => /^batch-[12]\//.test(item.stage)));
  assert.deepEqual([...new Set(stages.map(stage => stage.batch))], [1, 2]);
  for (const f of result.findings) for (const c of f.citations) {
    assert.ok(result.evidence.find(e => e.id === c.evidenceId)?.text.includes(c.quote));
    assert.equal(c.excerptId, undefined, 'batch-local S numbers cannot point at another batch after merge');
  }
  assert.ok(readModelReview({ records: [result], answers: [] }));
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(appendModelReview(p, result)))));
  assert.equal(JSON.stringify(p), original);
});

test('oversized single receipt is rejected before any paid call and never silently split', async () => {
  const p = fixture(1, 181000), original = JSON.stringify(p); let calls = 0;
  await assert.rejects(() => analyzeProject({ project: p, purpose: 'trace' }, config, { fetcher: async () => { calls++; throw Error('must not call'); } }), /超过|超出|过大|上限/);
  assert.equal(calls, 0); assert.equal(JSON.stringify(p), original);
});

test('a later batch failure cannot return or save the earlier batch as a complete report', async () => {
  const p = fixture(), original = JSON.stringify(p), analysisCalls = [], respond = responder(analysisCalls); let calls = 0;
  await assert.rejects(() => analyzeProject({ project: p, purpose: 'trace' }, config, { fetcher: async (...args) => {
    if (++calls === 4) return new Response('', { status: 503 });
    return respond(...args);
  } }), /HTTP 503/);
  assert.equal(calls, 4); assert.equal(analysisCalls.length, 2); assert.equal(JSON.stringify(p), original);
});

test('a completed native reply needs no invented unknown-business finding, but retains scope and all evidence', async () => {
  const p = fixture(1, 20), calls = [];
  const result = await analyzeProject({ project: p, purpose: 'trace' }, config, { fetcher: async (_url, options) => {
    const request = JSON.parse(options.body), input = JSON.parse(request.messages[1].content); calls.push(input);
    if (input.testedTaskContracts) {
      assert.equal(request.reasoning_effort, 'none');
      assert.equal(request.max_tokens, 2500);
      return envelope({ task: 'trace', output: { understanding: '仅按实际回复观察，内部证据范围待核。', riskIds: ['R-001'], queries: [], commitments: [] } });
    }
    assert.equal(request.reasoning_effort, 'high');
    assert.equal(input.nativeRunOverview[0].recordedFacts.finalReply.available, true);
    assert.deepEqual(input.observedExceptions, []);
    assert.match(input.evidenceReading, /不能重复计数/);
    assert.match(input.evidenceReading, /数据库读取事件、业务工具调用、推理请求是不同层次/);
    assert.match(request.messages.map(item => item.content).join('\n'), /空值本身不构成智能体缺陷/);
    return envelope(withFacts({ requirements: [], summary: '错误的聚合计数：共99次任务。', questions: [], findings: [], tests: [], limitations: [] }, input));
  } });
  assert.equal(calls.length, 3); assert.equal(result.findings.length, 0);
  assert.doesNotMatch(result.summary, /99/);
  assert.match(result.summary, /1条完整结束，0条未完整结束/);
  assert.match(result.summary, /验收.*待确认/);
  assert.ok(result.limitations.some(item => item.includes('调用已结束不代表业务已完成')));
  assert.deepEqual(result.evidence, modelEvidence(p));
});

test('native counts and stored task understanding come from records, never generated arithmetic', () => {
  const evidence = Array.from({ length: 6 }, (_, index) => ({ id: `run-${index}`, kind: 'receipt', title: '运行', text: JSON.stringify({ evidenceKind: 'native_agent_call', completed: index < 3, target: { name: '本人余额助手' } }) }));
  assert.match(runtimeUnderstanding(evidence), /6条实际运行记录。其中3条完整结束，3条未完整结束/);
  const summary = runtimeAnalysisSummary({ summary: '4条完成，2条未完成。', findings: [] }, evidence);
  assert.doesNotMatch(summary, /4条完成|2条未完成/);
});

test('a finding naming a second actual run must also cite that run', () => {
  const evidence = modelEvidence(fixture(2, 20));
  const receipts = evidence.filter(e => e.kind === 'receipt');
  const finding = { title: '具体回复待核对', analysis: `另一条记录 ${receipts[1].id.slice(0, 8)} 存在同样表现。`, impact: '可能造成误导。', recommendation: '核对该次回复。', citations: [{ evidenceId: receipts[0].id, quote: receipts[0].text }], normRefs: [] };
  const result = { requirements: [], questions: [], summary: '按两条回执解释。', findings: [finding], tests: [], limitations: [] };
  assert.throws(() => validateRuntimeAnalysis(result, evidence, 'trace'), /却未引用该运行/);
  finding.citations.push({ evidenceId: receipts[1].id, quote: receipts[1].text });
  assert.doesNotThrow(() => validateRuntimeAnalysis(result, evidence, 'trace'));
});

test('budget rejection is reported as budget exhaustion and causes no repair or partial report', async () => {
  let calls = 0;
  await assert.rejects(() => analyzeProject({ project: fixture(1, 20), purpose: 'trace' }, config, { fetcher: async () => {
    calls++; throw Object.assign(new Error('private budget accounting detail'), { code: 'model_budget_exhausted' });
  } }), /费用额度不足/);
  assert.equal(calls, 1);
});

const stream = stages => new Response(stages.map(stage => JSON.stringify({ type: 'progress', stage })).join('\n') + '\n' + JSON.stringify({ type: 'result', result: { summary: '离线结果' } }) + '\n', { headers: { 'Content-Type': 'application/x-ndjson' } });
test('client renders validated batch numbers while ignoring untrusted progress prose', async () => {
  const stages = [];
  await readAnalysisResponse(stream([{ id: 'review', message: 'pretend complete', batch: 2, batches: 4 }]), stage => stages.push(stage));
  assert.match(stages[0].message, /^第 2 \/ 4 批运行记录：正在核对/);
  for (const batch of [0, 5, '2']) await assert.rejects(() => readAnalysisResponse(stream([{ id: 'review', batch, batches: 4 }])), /批次进度无效/);
});
