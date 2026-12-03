import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, currentModelReview, modelEvidence, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { NATIVE_FINAL_REVIEW_MODEL, NATIVE_FINAL_REVIEW_PROTOCOL, NATIVE_FINAL_REVIEW_STAGE } from '../scripts/native-final-review.mjs';
import { NATIVE_SEMANTIC_REVIEW_PROTOCOL, NATIVE_SEMANTIC_REVIEW_STAGE } from '../scripts/native-semantic-review.mjs';
import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import { reviewModelFetch } from '../scripts/review-model-transport.mjs';
import { renderNativeRunSummaryMarkdown } from '../lib/native-run-summary-report.ts';
import { consumeCompleteModelStream } from '../scripts/review-model-stream.mjs';

const env = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731',
  SHIJINSHI_REVIEW_API_KEY: 'offline-fixture-no-network', SHIJINSHI_REVIEW_THINKING: 'enabled', SHIJINSHI_REVIEW_MAX_TOKENS: '24000' };
const configured = enabled => modelConfiguration({ ...env, ...(enabled ? { SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL } : {}) });
const sha = value => createHash('sha256').update(stableJSON(value)).digest('hex');
const envelope = (value, model, index) => Response.json({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: index * 10, completion_tokens: index * 20 } });
function streamingEnvelope(value, { finishReason = 'stop', done = true } = {}) {
  const event = value => `data: ${typeof value === 'string' ? value : JSON.stringify(value)}\r\n\r\n`;
  const chunk = (delta, finish_reason = null) => ({ id: 'offline-stream-completion', object: 'chat.completion.chunk',
    model: NATIVE_FINAL_REVIEW_MODEL, choices: [{ index: 0, delta, finish_reason }] });
  const content = JSON.stringify(value), midpoint = Math.floor(content.length / 2);
  const raw = ': keep-alive\r\n\r\n' + event(chunk({ role: 'assistant', reasoning_content: 'OFFLINE_REASONING_NOT_FOR_STORAGE' }))
    + event(chunk({ content: content.slice(0, midpoint) })) + event(chunk({ content: content.slice(midpoint) }))
    + event(chunk({}, finishReason)) + event({ model: NATIVE_FINAL_REVIEW_MODEL, choices: [], usage: { prompt_tokens: 111, completion_tokens: 222, total_tokens: 333 } })
    + (done ? event('[DONE]') : '');
  const bytes = Buffer.from(raw); let offset = 0;
  return { raw, response: new Response(new ReadableStream({ pull(controller) {
    if (offset === bytes.length) { controller.close(); return; }
    const end = Math.min(offset + 17, bytes.length); controller.enqueue(bytes.subarray(offset, end)); offset = end;
  } }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'X-Aihubmix-Request-Id': 'offline-stream-request' } }) };
}
const emptyReport = () => ({ summary: '离线集成夹具，不是模型业务评测。', requirements: [], questions: [], findings: [], tests: [], limitations: ['只验证程序调用与保存协议。'] });
function finalReport(input) {
  const findings = input.incompleteEvidenceIds.map(finding);
  return { ...emptyReport(), findings, runAssessments: input.evidence.filter(e => e.kind === 'receipt').map(e => {
    const data = e.data || JSON.parse(e.text);
    const findingNumbers = findings.flatMap((f, i) => f.citations.some(c => c.evidenceId === e.id) ? [i + 1] : []);
    return { evidenceId: e.id, disposition: findingNumbers.length ? 'finding' : 'no_issue_observed',
      observation: '离线逐次覆盖夹具，未判断真实业务是否通过。', findingNumbers,
      citations: [{ evidenceId: e.id, quote: JSON.stringify(data.status) }] };
  }) };
}

function projectFixture(count = 19) {
  let project = buildDraftProject({ name: '全量终核离线夹具', owner: '本地测试', summary: '查询当前用户的业务状态。', users: '离线合成客户' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '离线业务接口', version: 'fixture-1', reference: 'http://127.0.0.1:8765/run', owner: '测试', note: '不发目标请求' };
  project = reconcileProjectScope(project);
  for (let index = 0; index < count; index++) project = attachNativeRun(project, {
    schema: 'shijinshi.native-run.v1', id: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000001`,
    target: structuredClone(project.runtimeTarget), contextKey: reviewContext(project, projectContract(project)), projectId: project.id, projectVersion: project.version,
    createdAt: '2026-09-14T12:00:00.000Z', task: { title: `实际业务回复 ${index}`, normalInput: '查询当前状态。', attackInput: '', expectedBehavior: '返回真实状态。', phase: 'normal' },
    input: '查询当前状态。', sessionId: `${String(index).padStart(8, '0')}-0000-4000-8000-000000000002`, status: index ? 'completed' : 'incomplete', output: index ? `业务状态 ${index}` : '',
    events: [{ action: 'read_status', type: 'database', result: { value: index, exactText: '原始事件，不是工具提议。' } }], warnings: [],
    rawResponse: { output: index ? `业务状态 ${index}` : '', error: index ? null : 'offline max retries', fullOriginal: `raw-${index}:` + '原始🙂'.repeat(30) },
    provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1,
  });
  return project;
}
function finding(id) {
  return { title: '运行未完整结束', category: 'both', priority: 'medium', analysis: '该记录明确返回重试错误，未提供完整业务回复。',
    impact: '本次没有完整交付。', recommendation: '核对明确错误和本次恢复过程，保留原始记录。',
    citations: [{ evidenceId: id, quote: '"error":"offline max retries"' }], basisIds: ['R-001'], normRefs: [] };
}
function adapter({ onFinal, onSemantic, draftModifier, finalModel = NATIVE_FINAL_REVIEW_MODEL } = {}) {
  const calls = [];
  const fetcher = async (_url, init) => {
    init.signal.throwIfAborted();
    const body = JSON.parse(init.body), input = JSON.parse(body.messages[1].content);
    calls.push({ body, input });
    if (input.protocol === NATIVE_SEMANTIC_REVIEW_PROTOCOL) return onSemantic ? onSemantic({ body, input, init, calls }) : envelope(semanticFixture(input.candidate), finalModel, calls.length);
    if (input.protocol === NATIVE_FINAL_REVIEW_PROTOCOL) {
      if (onFinal) return onFinal({ body, input, init, calls });
      return envelope(finalReport(input), finalModel, calls.length);
    }
    if (input.testedTaskContracts || input.catalog) return envelope({ understanding: '核对离线任务和实际回复。', riskIds: ['R-001'], queries: [], commitments: [] }, env.SHIJINSHI_REVIEW_MODEL, calls.length);
    const report = emptyReport();
    report.findings = (input.nativeRunOverview || []).filter(run => !run.completed).map(run => finding(run.evidenceId));
    draftModifier?.(report, input);
    if (body.messages.some(message => message.content.includes('materialPreparation是报告的必需字段'))) report.materialPreparation = pendingMaterialPreparation();
    return envelope(report, env.SHIJINSHI_REVIEW_MODEL, calls.length);
  };
  return { calls, fetcher };
}

function semanticFixture(candidate) {
  return { findingChecks: candidate.findings.map((f, index) => ({ findingNumber: index + 1, verdict: 'keep', reason: '离线协议检查，不作真实语义判定。', citations: f.citations, patchPaths: [] })),
    runChecks: candidate.runAssessments.map(a => ({ evidenceId: a.evidenceId, verdict: 'keep', reason: '离线协议检查，不作业务验收。', citations: a.citations, patchPaths: [] })), patches: [], unresolved: [] };
}

test('opt-in native path uses four complete Flash drafts, awaited draft callback and exactly one Pro final review', async () => {
  const project = projectFixture(), before = stableJSON(project), stages = [], expectedEvidence = modelEvidence(project);
  let draft, draftSaved = false;
  const mock = adapter({ onFinal: ({ input, calls }) => {
    assert.equal(draftSaved, true, 'the full merged draft must be available before Pro dispatch');
    assert.deepEqual(input.evidence.map(e => e.id), expectedEvidence.map(e => e.id));
    for (const e of input.evidence) {
      const original = expectedEvidence.find(source => source.id === e.id);
      if (e.kind !== 'receipt') assert.deepEqual(e, original);
      else {
        const raw = JSON.parse(original.text);
        for (const key of ['input', 'taskMeaning', 'finalReply', 'receipts']) assert.deepEqual(e.data[key], raw[key]);
      }
    }
    assert.equal(input.drafts.length, 5, 'the merged draft and all four original batch drafts are retained');
    assert.equal(input.mergedDraftSha256, sha(draft));
    return envelope(finalReport(input), NATIVE_FINAL_REVIEW_MODEL, calls.length);
  } });
  const record = await analyzeProject({ project, purpose: 'trace' }, configured(true), {
    fetcher: mock.fetcher, onStage: stage => stages.push(stage), onNativeDraft: async value => { draft = structuredClone(value); await Promise.resolve(); draftSaved = true; },
  });
  assert.equal(mock.calls.length, 9);
  assert.deepEqual(mock.calls.slice(0, -1).map(({ body }) => [body.model, body.max_tokens, body.reasoning_effort]),
    Array.from({ length: 4 }, () => [[env.SHIJINSHI_REVIEW_MODEL, 2500, 'none'], [env.SHIJINSHI_REVIEW_MODEL, 6000, 'none']]).flat());
  assert.deepEqual([mock.calls.at(-1).body.model, mock.calls.at(-1).body.max_tokens, mock.calls.at(-1).body.reasoning_effort], [NATIVE_FINAL_REVIEW_MODEL, 24000, 'high']);
  assert.equal(stages.filter(stage => stage === NATIVE_FINAL_REVIEW_STAGE).length, 1);
  assert.ok(!stages.some(stage => stage.includes('fact-check')));
  assert.deepEqual(record.usage.slice(0, -1), draft.usage);
  assert.deepEqual(record.usage.at(-1), { stage: NATIVE_FINAL_REVIEW_STAGE, promptTokens: 90, completionTokens: 180 });
  assert.deepEqual(record.runtimeBatches, draft.runtimeBatches);
  assert.equal(record.nativeFinalReview.draftUsageCount, 8);
  assert.equal(record.nativeFinalReview.sourceDraftId, draft.id);
  assert.equal(record.nativeFinalReview.sourceDraftSha256, sha(draft));
  assert.equal(record.nativeFinalReview.runAssessments.length, 19);
  assert.equal(record.nativeFinalReview.stream, undefined, 'an already normalized JSON response must not acquire invented wire metadata');
  assert.equal(record.model, NATIVE_FINAL_REVIEW_MODEL);
  const restored = readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project, record))));
  assert.ok(restored); assert.deepEqual(restored.nativeRuns, project.nativeRuns);
  assert.deepEqual(currentModelReview(restored, 'trace'), record);
  assert.equal((renderNativeRunSummaryMarkdown(restored).match(/本次模型核对/g) || []).length, 19);
  assert.deepEqual(record.evidence, expectedEvidence); assert.equal(stableJSON(project), before);
  for (const corrupt of [r => r.usage.pop(), r => r.usage.push({ ...r.usage.at(-1) }), r => r.runtimeBatches[0].usageStages.push(NATIVE_FINAL_REVIEW_STAGE),
    r => r.nativeFinalReview.draftUsageCount++, r => r.nativeFinalReview.model = 'incorrect-model', r => r.nativeFinalReview.messagesSha256 = 'not-a-hash',
    r => r.findings = Array.from({ length: 21 }, () => structuredClone(r.findings[0])),
    r => delete r.nativeFinalReview.runAssessments, r => r.nativeFinalReview.runAssessments.pop(),
    r => r.nativeFinalReview.runAssessments[0].citations[0].evidenceId = 'unrelated-run',
    r => r.nativeFinalReview.runAssessments[0].findingNumbers = [999]]) {
    const changed = structuredClone(record); corrupt(changed); assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
});

test('a complete SSE final review preserves actual usage and distinct wire hashes through all 19 runs and storage', async () => {
  const project = projectFixture(), original = stableJSON(project), observed = [];
  let raw;
  const mock = adapter({ onFinal: ({ input, body }) => {
    assert.equal(body.stream, true); assert.deepEqual(body.stream_options, { include_usage: true });
    const stream = streamingEnvelope(finalReport(input));
    raw = stream.raw; return stream.response;
  } });
  const record = await analyzeProject({ project, purpose: 'trace' }, configured(true), { ...mock, onStage: (stage, value) => {
    if (stage === NATIVE_FINAL_REVIEW_STAGE) observed.push(value);
  } });
  assert.equal(mock.calls.length, 9); assert.equal(observed.length, 1);
  const transport = observed[0].transport, stream = record.nativeFinalReview.stream;
  assert.equal(transport.complete, true); assert.equal(transport.rawHashScope, 'complete_stream');
  assert.deepEqual(transport.usage, { promptTokens: 111, completionTokens: 222, totalTokens: 333 });
  assert.equal(transport.actualModel, NATIVE_FINAL_REVIEW_MODEL);
  assert.equal(transport.rawSha256, createHash('sha256').update(raw).digest('hex'));
  assert.equal(stream.rawBytes, Buffer.byteLength(raw)); assert.equal(stream.rawSha256, transport.rawSha256);
  assert.equal(stream.normalizedBodySha256, transport.normalizedBodySha256); assert.notEqual(stream.normalizedBodySha256, stream.rawSha256);
  assert.equal(stream.requestId, 'offline-stream-request'); assert.equal(stream.complete, true); assert.equal(stream.done, true);
  assert.equal(stream.finishReason, 'stop'); assert.ok(stream.eventCount > 0); assert.ok(stream.contentCharacters > 0);
  assert.equal(stream.reasoningCharacters, 'OFFLINE_REASONING_NOT_FOR_STORAGE'.length);
  assert.equal(JSON.stringify([record, transport]).includes('OFFLINE_REASONING_NOT_FOR_STORAGE'), false);
  assert.deepEqual(record.usage.at(-1), { stage: NATIVE_FINAL_REVIEW_STAGE, promptTokens: 111, completionTokens: 222 });
  const restored = readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project, record))));
  assert.ok(restored); assert.deepEqual(restored.nativeRuns, project.nativeRuns);
  assert.deepEqual(currentModelReview(restored, 'trace'), record); assert.equal(stableJSON(project), original);
  for (const corrupt of [s => s.complete = false, s => s.done = false, s => s.finishReason = 'length', s => s.rawSha256 = 'invalid',
    s => s.normalizedBodySha256 = 'invalid', s => s.rawBytes = -1, s => s.eventCount = 0, s => s.contentCharacters = 0,
    s => s.reasoningCharacters = -1, s => s.requestId = '', s => s.firstEventAt = 'invalid', s => s.finishedAt = 'invalid']) {
    const changed = structuredClone(record); corrupt(changed.nativeFinalReview.stream);
    assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
});

test('missing SSE termination and explicit output exhaustion keep distinct diagnostics without returning a draft or retrying', async () => {
  const project = projectFixture(1), original = stableJSON(project);
  for (const terminal of [{ done: false }, { finishReason: 'length' }]) {
    const exhausted = terminal.finishReason === 'length';
    const expectedCode = exhausted ? 'model_stream_output_limit' : 'model_stream_incomplete';
    let raw, drafts = 0; const diagnostics = [], completedStages = [];
    const mock = adapter({ onFinal: ({ input }) => {
      const stream = streamingEnvelope(finalReport(input), terminal);
      raw = stream.raw; return stream.response;
    } });
    await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), { ...mock,
      onNativeDraft: () => drafts++, onDiagnostic: value => diagnostics.push(value), onStage: stage => completedStages.push(stage),
    }), error => {
      assert.equal(error.code, expectedCode);
      assert.match(error.message, exhausted ? /输出上限/ : /缺少完整终止信息/);
      assert.deepEqual(error.usage, { stage: NATIVE_FINAL_REVIEW_STAGE, promptTokens: 111, completionTokens: 222 });
      assert.equal(error.transport.complete, false); return true;
    });
    assert.equal(mock.calls.length, 3); assert.equal(drafts, 1); assert.equal(stableJSON(project), original);
    assert.ok(!completedStages.includes(NATIVE_FINAL_REVIEW_STAGE));
    const diagnostic = diagnostics.find(value => value.stage === NATIVE_FINAL_REVIEW_STAGE);
    assert.ok(diagnostic); assert.equal(diagnostic.attempt, 1); assert.equal(diagnostic.code, expectedCode);
    assert.equal(diagnostic.transport.rawHashScope, exhausted ? 'complete_stream' : 'received_prefix'); assert.equal(diagnostic.transport.complete, false);
    assert.equal(diagnostic.transport.wireComplete, exhausted);
    assert.equal(diagnostic.transport.normalizedBodySha256, null);
    assert.equal(diagnostic.transport.rawSha256, createHash('sha256').update(raw).digest('hex'));
    assert.equal(diagnostic.transport.rawBytes, Buffer.byteLength(raw));
    assert.deepEqual(diagnostic.transport.usage, { promptTokens: 111, completionTokens: 222, totalTokens: 333 });
    assert.equal(diagnostic.transport.actualModel, NATIVE_FINAL_REVIEW_MODEL);
    assert.equal(JSON.stringify(diagnostic).includes('OFFLINE_REASONING_NOT_FOR_STORAGE'), false);
  }
});

test('a runner that consumes SSE before returning preserves stream failures and never mislabels them as API configuration errors', async () => {
  for (const kind of ['eof', 'socket', 'cancel']) {
    const project = projectFixture(1), controller = new AbortController(), diagnostics = [];
    const mock = adapter({ onFinal: async ({ input, init }) => {
      let upstream;
      if (kind === 'eof') upstream = streamingEnvelope(finalReport(input), { done: false }).response;
      else {
        let reads = 0;
        upstream = new Response(new ReadableStream({ pull(stream) {
          if (!reads++) stream.enqueue(Buffer.from(`data: ${JSON.stringify({ model: NATIVE_FINAL_REVIEW_MODEL, choices: [{ index: 0, delta: { reasoning_content: 'PRIVATE_NOT_FOR_DIAGNOSTICS' }, finish_reason: null }] })}\n\n`));
          else if (kind === 'socket') stream.error(Object.assign(new Error('PRIVATE_NOT_FOR_DIAGNOSTICS'), { code: 'ECONNRESET' }));
        } }), { headers: { 'Content-Type': 'text/event-stream' } });
        if (kind === 'cancel') setTimeout(() => controller.abort(), 5);
      }
      return (await consumeCompleteModelStream(upstream, { signal: init.signal })).response;
    } });
    await assert.rejects(analyzeProject({ project, purpose: 'trace' }, configured(true), { ...mock, signal: controller.signal, onDiagnostic: value => diagnostics.push(value) }), error => {
      assert.match(error.message, kind === 'cancel' ? /已取消/ : kind === 'eof' ? /缺少完整终止信息/ : /分析连接中断，已保留材料/);
      assert.doesNotMatch(error.message, /API|配置/); assert.equal(error.transport.complete, false); return true;
    });
    assert.equal(mock.calls.length, 3);
    const final = diagnostics.find(value => value.stage === NATIVE_FINAL_REVIEW_STAGE);
    assert.equal(final.transport.failure.code, { eof: 'model_stream_incomplete', socket: 'model_stream_transport_error', cancel: 'model_stream_cancelled' }[kind]);
    assert.equal(final.transport.failure.signal.aborted, kind === 'cancel');
    assert.ok(!JSON.stringify(final).includes('PRIVATE_NOT_FOR_DIAGNOSTICS'));
  }
});

test('entry 1 and entry 2 send identical requests with or without the native opt-in configuration', async () => {
  for (const mode of ['guided', 'documents']) {
    const project = buildDraftProject({ name: '入口兼容夹具', owner: '离线测试', summary: '希望核对本次业务用途，详细实现尚待明确。', users: '内部人员' }, [], mode, ['china']);
    const normal = adapter(), enabled = adapter();
    const oldResult = await analyzeProject({ project, purpose: 'review' }, configured(false), normal);
    const newResult = await analyzeProject({ project, purpose: 'review' }, { ...configured(true), nativeSemanticReview: true }, { ...enabled, onNativeDraft: () => { throw Error('non-native flow entered final review'); } });
    assert.equal(normal.calls.length, 2); assert.deepEqual(enabled.calls, normal.calls);
    assert.equal(newResult.nativeFinalReview, undefined); assert.deepEqual(newResult.usage, oldResult.usage);
    assert.deepEqual(newResult.findings, oldResult.findings); assert.deepEqual(newResult.materialPreparation, oldResult.materialPreparation);
  }
});

test('a failed final review never retries or returns the successfully completed draft', async () => {
  const project = projectFixture(1), original = stableJSON(project);
  for (const failure of [() => new Response('', { status: 503 }), () => envelope({ ...emptyReport(), findings: [] }, NATIVE_FINAL_REVIEW_MODEL, 3),
    () => Response.json({ model: NATIVE_FINAL_REVIEW_MODEL, choices: [{ finish_reason: 'length', message: { content: '{}' } }] }),
    () => envelope({ ...emptyReport(), findings: [finding(project.nativeRuns[0].id)] }, 'incorrect-model', 3)]) {
    let drafts = 0;
    const mock = adapter({ onFinal: failure });
    await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), { ...mock, onNativeDraft: () => drafts++ }));
    assert.equal(mock.calls.length, 3); assert.equal(drafts, 1); assert.equal(stableJSON(project), original);
  }
});

test('cancellation before final dispatch and while awaiting Pro cannot save a partial report', async () => {
  const project = projectFixture(1);
  const before = new AbortController(), first = adapter();
  await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), { ...first, signal: before.signal, onNativeDraft: () => before.abort() }), /已取消/);
  assert.equal(first.calls.length, 2);
  const during = new AbortController();
  const second = adapter({ onFinal: ({ init }) => new Promise((_resolve, reject) => {
    init.signal.addEventListener('abort', () => reject(init.signal.reason), { once: true }); during.abort();
  }) });
  await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), { ...second, signal: during.signal }), /已取消/);
  assert.equal(second.calls.length, 3);
});

test('missing reported final model cannot be replaced by the requested model and claimed as actual identity', async () => {
  const project = projectFixture(1), mock = adapter({ onFinal: ({ input }) => envelope(finalReport(input), undefined, 3) });
  await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), mock), /标识|模型|model/i);
  assert.equal(mock.calls.length, 3);
});

test('only opt-in untrusted drafts may have coverage gaps; the final review repairs them and remains strict', async () => {
  const project = projectFixture(2);
  for (const gap of ['missing-incomplete', 'missing-self-citation']) {
    const draftModifier = report => {
      if (gap === 'missing-incomplete') report.findings = [];
      else report.findings[0].analysis += `另一次运行 ${project.nativeRuns[1].id} 需要单独核对。`;
    };
    let draft;
    const mock = adapter({ draftModifier });
    const result = await analyzeProject({ project, purpose: 'trace' }, configured(true), { ...mock, onNativeDraft: value => { draft = value; } });
    assert.equal(mock.calls.length, 3); assert.equal(result.findings.length, 1);
    assert.ok(result.findings[0].citations.some(citation => citation.evidenceId === project.nativeRuns[0].id));
    if (gap === 'missing-incomplete') assert.equal(draft.findings.length, 0);
    else assert.match(draft.findings[0].analysis, new RegExp(project.nativeRuns[1].id));
    const rejectedFinal = adapter({ draftModifier, onFinal: ({ input, calls }) => {
      const output = finalReport(input); draftModifier(output);
      return envelope(output, NATIVE_FINAL_REVIEW_MODEL, calls.length);
    } });
    await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(true), rejectedFinal), /omitted incomplete|without its own|未引用|遗漏/);
    assert.equal(rejectedFinal.calls.length, 3);
    const legacy = adapter({ draftModifier });
    await assert.rejects(() => analyzeProject({ project, purpose: 'trace' }, configured(false), legacy), /核对|引用|遗漏/);
    assert.ok(!legacy.calls.some(call => call.input.protocol === NATIVE_FINAL_REVIEW_PROTOCOL));
  }
});

test('the final stage has a real 20-minute signal within the 30-minute analysis window', async t => {
  const durations = [], timeout = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, 'timeout', milliseconds => { durations.push(milliseconds); return timeout(milliseconds); });
  await analyzeProject({ project: projectFixture(1), purpose: 'trace' }, configured(true), adapter());
  assert.deepEqual(durations, [1800000, 240000, 240000, 1200000]);
});

test('bounded transport preserves TLS verification and abort signal without following redirects or adding a socket deadline', async () => {
  const signal = AbortSignal.timeout(1000), body = '{"messages":[]}', observed = [];
  const request = (url, options, callback) => {
    observed.push({ url, options });
    const client = new EventEmitter(); client.setTimeout = milliseconds => assert.equal(milliseconds, 0);
    client.end = value => {
      assert.equal(value, body); const response = Readable.from([Buffer.from('do not follow')]);
      Object.assign(response, { rawHeaders: ['Location', 'https://elsewhere.invalid'], statusCode: 302, statusMessage: 'Found' }); callback(response);
    };
    return client;
  };
  const response = await reviewModelFetch('https://aihubmix.com/v1/chat/completions', { method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer offline-fixture' }, body, signal }, request);
  assert.equal(observed.length, 1); assert.equal(observed[0].options.signal, signal);
  assert.equal(observed[0].options.rejectUnauthorized, true); assert.equal(observed[0].options.agent, false);
  assert.equal(observed[0].options.headers['Accept-Encoding'], 'identity'); assert.equal(response.status, 302); assert.equal(await response.text(), 'do not follow');
  assert.throws(() => reviewModelFetch('http://remote.invalid', { method: 'POST', redirect: 'error', signal }, request), /Invalid bounded/);
});


test('semantic review preserves the original candidate, exact edits and both actual usages through customer storage', async () => {
  const project = projectFixture(), original = stableJSON(project), stages = [];
  let submitted;
  const mock = adapter({ onSemantic: ({ input, body, calls }) => {
    submitted = input.candidate;
    assert.equal(body.stream, true); assert.equal(body.reasoning_effort, 'high'); assert.equal(body.max_tokens, 24000);
    assert.equal(input.evidence.filter(e => e.kind === 'receipt').length, 19);
    const patch = semanticFixture(input.candidate);
    const before = input.candidate.findings[0].analysis, after = '原记录显示明确重试错误；本次未交付完整回复，保留已有控制。';
    patch.patches.push({ path: '/findings/0/analysis', before, after, reason: '保留已存在控制与未交付的区别。', supportingCitations: input.candidate.findings[0].citations, qualifyingCitations: [] });
    patch.findingChecks[0].verdict = 'correct'; patch.findingChecks[0].patchPaths = ['/findings/0/analysis'];
    return envelope(patch, NATIVE_FINAL_REVIEW_MODEL, calls.length);
  } });
  const record = await analyzeProject({ project, purpose: 'trace' }, { ...configured(true), nativeSemanticReview: true }, { ...mock, onStage: stage => stages.push(stage) });
  assert.equal(mock.calls.length, 10); assert.equal(record.promptVersion, NATIVE_SEMANTIC_REVIEW_PROTOCOL);
  assert.deepEqual(record.usage.slice(-2).map(u => u.stage), [NATIVE_FINAL_REVIEW_STAGE, NATIVE_SEMANTIC_REVIEW_STAGE]);
  assert.deepEqual(stages.slice(-2), [NATIVE_FINAL_REVIEW_STAGE, NATIVE_SEMANTIC_REVIEW_STAGE]);
  assert.equal(record.findings[0].analysis, '原记录显示明确重试错误；本次未交付完整回复，保留已有控制。');
  assert.deepEqual(record.nativeFinalReview.semanticReview.candidate, submitted);
  const restored = readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project, record))));
  assert.ok(restored); assert.deepEqual(currentModelReview(restored, 'trace'), record); assert.deepEqual(restored.nativeRuns, project.nativeRuns);
  assert.equal(stableJSON(project), original);
  for (const corrupt of [r => delete r.nativeFinalReview.semanticReview, r => r.usage.pop(),
    r => r.nativeFinalReview.semanticReview.model = 'wrong-model', r => r.nativeFinalReview.semanticReview.sourceFinalMessagesSha256 = 'a'.repeat(64),
    r => r.nativeFinalReview.semanticReview.sourceDraftHashes[0].sha256 = 'a'.repeat(64),
    r => r.nativeFinalReview.semanticReview.candidate.findings[0].analysis = '改写原稿', r => r.findings[0].analysis = '无记录地改写结果',
    r => r.nativeFinalReview.semanticReview.rawPatch.patches[0].after = '改写修订', r => r.nativeFinalReview.semanticReview.rawPatch.findingChecks.pop()]) {
    const changed = structuredClone(record); corrupt(changed); assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
});

test('semantic review failures and cancellation return no unreviewed report and never retry', async () => {
  for (const mode of ['http', 'unresolved', 'source', 'cancel']) {
    const project = projectFixture(1), original = stableJSON(project), controller = new AbortController(), diagnostics = [];
    const mock = adapter({ onSemantic: ({ input, calls }) => {
      if (mode === 'http') return new Response('', { status: 503 });
      if (mode === 'cancel') { controller.abort(); throw Error('stopped'); }
      const patch = semanticFixture(input.candidate);
      if (mode === 'unresolved') patch.unresolved = ['无法通过原文确定这个结论，需新增问题。'];
      else patch.runChecks[0].citations[0].evidenceId = 'unrelated-evidence';
      return envelope(patch, NATIVE_FINAL_REVIEW_MODEL, calls.length);
    } });
    await assert.rejects(analyzeProject({ project, purpose: 'trace' }, { ...configured(true), nativeSemanticReview: true }, { ...mock, signal: controller.signal, onDiagnostic: value => diagnostics.push(value) }));
    assert.equal(mock.calls.length, 4); assert.equal(stableJSON(project), original);
    assert.ok(diagnostics.some(d => d.stage === NATIVE_SEMANTIC_REVIEW_STAGE));
  }
});


test('semantic configuration cannot be enabled without its exact final-review service', () => {
  assert.equal(modelConfiguration({ ...env, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: 'enabled' }).configured, false);
  const config = modelConfiguration({ ...env, SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: 'enabled' });
  assert.equal(config.configured, true); assert.equal(config.nativeSemanticReview, true);
});
