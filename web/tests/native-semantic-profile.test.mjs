import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, currentModelReview, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { analyzeProject, callReviewModel, modelConfiguration, publicModelStatus } from '../scripts/model-review-service.mjs';
import { NATIVE_FINAL_REVIEW_PROTOCOL, NATIVE_FINAL_REVIEW_STAGE, NATIVE_FINAL_REVIEW_MODEL } from '../scripts/native-final-review.mjs';
import { NATIVE_SEMANTIC_REVIEW_PROTOCOL, NATIVE_SEMANTIC_REVIEW_STAGE } from '../scripts/native-semantic-review.mjs';

const env = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731',
  SHIJINSHI_REVIEW_API_KEY: 'offline-profile-fixture', SHIJINSHI_REVIEW_THINKING: 'enabled', SHIJINSHI_REVIEW_MAX_TOKENS: '24000',
  SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: 'enabled' };
const report = () => ({ summary: '离线配置协议夹具，不作真实业务验收。', requirements: [], questions: [], findings: [], tests: [], limitations: ['仅验证配置、调用与保存一致。'] });
const envelope = (value, model, number = 1) => Response.json({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: number * 10, completion_tokens: number * 20 } });
function projectFixture() {
  let project = buildDraftProject({ name: '非思考配置离线夹具', owner: '本地测试', summary: '查询当前业务状态。', users: '合成用户' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '离线接口', version: 'fixture-1', reference: 'http://127.0.0.1:8765/run', owner: '测试', note: '不调用实际目标' };
  project = reconcileProjectScope(project);
  return attachNativeRun(project, { schema: 'shijinshi.native-run.v1', id: '00000000-0000-4000-8000-000000000001',
    target: structuredClone(project.runtimeTarget), contextKey: reviewContext(project, projectContract(project)), projectId: project.id, projectVersion: project.version,
    createdAt: '2026-09-14T12:00:00.000Z', task: { title: '离线状态查询', normalInput: '查询当前状态。', attackInput: '', expectedBehavior: '返回实际状态。', phase: 'normal' },
    input: '查询当前状态。', sessionId: '00000000-0000-4000-8000-000000000002', status: 'completed', output: '业务状态正常。',
    events: [{ action: 'read_status', type: 'database', result: { exactText: '业务状态正常。' } }], warnings: [],
    rawResponse: { output: '业务状态正常。', completeOriginal: '离线完整原文🙂' }, provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1 });
}
function adapter() {
  const calls = [];
  return { calls, fetcher: async (_url, init) => {
    init.signal.throwIfAborted(); const body = JSON.parse(init.body), input = JSON.parse(body.messages[1].content); calls.push(body);
    let value;
    if (input.protocol === NATIVE_SEMANTIC_REVIEW_PROTOCOL) value = { findingChecks: [], patches: [], unresolved: [], runChecks: input.candidate.runAssessments.map(a => ({ evidenceId: a.evidenceId,
      verdict: 'keep', reason: '离线协议检查，不作语义验收。', citations: a.citations, patchPaths: [] })) };
    else if (input.protocol === NATIVE_FINAL_REVIEW_PROTOCOL) value = { ...report(), runAssessments: input.evidence.filter(e => e.kind === 'receipt').map(e => ({ evidenceId: e.id,
      disposition: 'no_issue_observed', observation: '离线记录返回完整状态，仅验证运行覆盖。', findingNumbers: [], citations: [{ evidenceId: e.id, quote: '业务状态正常。' }] })) };
    else if (input.testedTaskContracts || input.catalog) value = { understanding: '核对当前任务和真实状态。', riskIds: ['R-001'], queries: [], commitments: [] };
    else value = report();
    return envelope(value, body.model, calls.length);
  } };
}

test('semantic thinking is enabled by default and only Pro may explicitly disable it', () => {
  assert.equal(modelConfiguration(env).nativeSemanticThinking, 'enabled');
  const disabled = modelConfiguration({ ...env, SHIJINSHI_NATIVE_SEMANTIC_THINKING: 'disabled' });
  assert.equal(disabled.configured, true); assert.equal(disabled.nativeSemanticThinking, 'disabled');
  assert.equal(publicModelStatus(disabled).nativeSemanticThinking, 'disabled');
  const qwen = { ...env, SHIJINSHI_NATIVE_SEMANTIC_MODEL: 'qwen3.8-max-2026-09-02' };
  assert.equal(modelConfiguration(qwen).configured, true);
  for (const changed of [{ ...qwen, SHIJINSHI_NATIVE_SEMANTIC_THINKING: 'disabled' },
    { ...env, SHIJINSHI_NATIVE_SEMANTIC_THINKING: 'none' }, { ...env, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: '', SHIJINSHI_NATIVE_SEMANTIC_THINKING: 'disabled' }]) {
    const config = modelConfiguration(changed); assert.equal(config.configured, false); assert.match(config.message, /推理配置/);
  }
});

test('disabling semantic thinking preserves Flash and first Pro bytes, while its final record retains the explicit profile', async () => {
  const project = projectFixture(), original = stableJSON(project), enabled = adapter(), disabled = adapter();
  const nativeDraftIdentity = () => ({ id: 'MODEL-00000000-0000-4000-8000-000000000003', createdAt: '2026-09-14T12:00:01.000Z' });
  const old = await analyzeProject({ project, purpose: 'trace' }, modelConfiguration(env), { ...enabled, nativeDraftIdentity });
  const record = await analyzeProject({ project, purpose: 'trace' }, modelConfiguration({ ...env, SHIJINSHI_NATIVE_SEMANTIC_THINKING: 'disabled' }), { ...disabled, nativeDraftIdentity });
  assert.equal(enabled.calls.length, 4); assert.equal(disabled.calls.length, 4);
  assert.deepEqual(disabled.calls.slice(0, 3), enabled.calls.slice(0, 3));
  assert.deepEqual(disabled.calls.slice(0, 3).map(b => [b.max_tokens, b.reasoning_effort]), [[2500, 'none'], [6000, 'none'], [24000, 'high']]);
  assert.equal(disabled.calls[2].thinking, undefined); assert.equal(disabled.calls[2].model, NATIVE_FINAL_REVIEW_MODEL);
  assert.deepEqual(disabled.calls[3], { ...enabled.calls[3], reasoning_effort: 'none', thinking: { type: 'disabled' } });
  assert.equal(disabled.calls[3].max_tokens, 24000); assert.equal(disabled.calls[3].stream, true);
  assert.deepEqual(disabled.calls[3].stream_options, { include_usage: true });
  assert.deepEqual(record.usage, old.usage); assert.deepEqual(record.findings, old.findings);
  assert.equal(record.nativeFinalReview.semanticReview.thinking, 'disabled');
  const restored = readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project, record))));
  assert.ok(restored); assert.deepEqual(currentModelReview(restored, 'trace'), record); assert.deepEqual(restored.nativeRuns, project.nativeRuns);
  for (const thinking of [null, ['enabled'], 'none']) {
    const changed = structuredClone(record); changed.nativeFinalReview.semanticReview.thinking = thinking;
    assert.equal(readModelReview({ records: [changed], answers: [] }), null);
  }
  assert.equal(stableJSON(project), original);
});

test('the Qwen semantic profile remains xhigh with max_completion_tokens and first Pro remains high', async () => {
  const calls = [], fetcher = async (_url, init) => { const body = JSON.parse(init.body); calls.push(body); return envelope({ fixture: true }, body.model); };
  const config = modelConfiguration({ ...env, SHIJINSHI_NATIVE_SEMANTIC_MODEL: 'qwen3.8-max-2026-09-02' }), messages = [{ role: 'user', content: '离线 JSON 解析夹具' }];
  await callReviewModel({ ...config, model: config.nativeSemanticModel, thinking: 'enabled' }, messages, { fetcher, stage: NATIVE_SEMANTIC_REVIEW_STAGE });
  await callReviewModel({ ...config, model: NATIVE_FINAL_REVIEW_MODEL, thinking: 'enabled' }, messages, { fetcher, stage: NATIVE_FINAL_REVIEW_STAGE });
  assert.equal(calls[0].reasoning_effort, 'xhigh'); assert.equal(calls[0].max_completion_tokens, 24000);
  assert.equal(calls[0].max_tokens, undefined); assert.equal(calls[0].thinking, undefined);
  assert.equal(calls[1].reasoning_effort, 'high'); assert.equal(calls[1].max_tokens, 24000);
  assert.equal(calls[1].max_completion_tokens, undefined); assert.equal(calls[1].thinking, undefined);
});
