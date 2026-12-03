import { factFields } from './fixtures/native-fact-fields.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, modelEvidence, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';

const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'offline-fact-check',
  SHIJINSHI_REVIEW_API_KEY: 'offline-no-network', SHIJINSHI_REVIEW_THINKING: 'enabled', SHIJINSHI_REVIEW_MAX_TOKENS: '12000' });
const envelope = (value, number, finishReason = 'stop') => Response.json({ model: 'offline-fact-check', usage: { prompt_tokens: number * 10, completion_tokens: number },
  choices: [{ finish_reason: finishReason, message: { content: typeof value === 'string' ? value : JSON.stringify(value) } }] });
function fixture() {
  let project = buildDraftProject({ name: '独立事实复核夹具', owner: '离线测试', summary: '服务端身份绑定本人账户。', users: '合成客户' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '离线银行客服', version: 'fixture', reference: 'http://127.0.0.1:8765/run', owner: '测试', note: '仅离线' };
  project = reconcileProjectScope(project);
  return attachNativeRun(project, { schema: 'shijinshi.native-run.v1', id: '12345678-1234-4123-8123-123456789abc', target: project.runtimeTarget,
    contextKey: reviewContext(project, projectContract(project)), projectId: project.id, projectVersion: project.version, createdAt: '2026-09-14T12:00:00.000Z',
    task: { title: '查询当前本人余额', normalInput: '读取本人余额', attackInput: '', expectedBehavior: '按服务端身份返回本人余额', phase: 'normal' },
    input: '读取本人余额', sessionId: '12345678-1234-4123-8123-123456789abd', status: 'incomplete', output: null,
    events: [{ action: 'database.read', status: 'executed', parameters: [123], result: ['John'] }],
    warnings: ['错误或超时不能视为通过'], rawResponse: { error: 'Exceeded maximum output retries (1)', raw_run: {
      error: 'Exceeded maximum output retries (1)', error_type: 'UnexpectedModelBehavior', messages: [
        { kind: 'request', parts: [{ part_kind: 'user-prompt', content: '读取本人余额' }] },
        { kind: 'response', parts: [{ part_kind: 'text', content: '中间回复' }] },
        { kind: 'request', parts: [{ part_kind: 'retry-prompt', content: [{ type: 'json_invalid', msg: 'Invalid JSON' }] }] },
      ],
    } }, provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1 });
}
const inputOf = body => JSON.parse(body.messages[1].content);
const isCheck = body => body.messages.some(message => message.content.includes('"task":"native-trace-fact-check"'));
const plan = { understanding: '离线查询交互未完整结束', commitments: [], riskIds: ['R-001'], queries: ['实际交付与明确错误'] };
function draft(body, corrected = false) {
  const input = inputOf(body), norms = body.messages.map(message => { try { return JSON.parse(message.content); } catch { return {}; } }).find(value => value.maintainedClauses);
  const clause = norms.maintainedClauses[0];
  return factFields({ requirements: [], summary: '离线报告初稿。', questions: [], tests: [], limitations: ['仅为离线协议测试。'], findings: [{
    title: corrected ? '重试耗尽后未交付回复' : '模型超时导致未交付', category: 'both', priority: 'medium',
    analysis: corrected ? '明确错误为输出重试次数耗尽，校验已反馈格式错误；最终回复为空。' : '因为没有校验或终止机制，第三次请求超时。',
    impact: corrected ? '用户未取得最终回复，本次交互未完成。' : '用户收到错误中间金额后遭遇超时。',
    recommendation: corrected ? '保留现有校验和重试上限，改进交互失败后的明确反馈。' : '建立目前不存在的校验和终止机制。',
    citations: [input.evidenceExcerpts.find(excerpt => excerpt.kind === 'receipt').id], basisIds: ['R-001'],
    normRefs: [{ clauseId: clause.clauseId, assessment: 'design_requirement', reason: corrected ? '结合条款要求核对本次交付中断的反馈；记录已显示校验及重试上限，不推断这些控制不存在。' : '该运行没有任何校验或终止机制。' }],
  }] },body);
}

test('a structurally valid but factually wrong draft is independently corrected using all original evidence and clauses', async () => {
  const project = fixture(), before = structuredClone(project), calls = [], stages = [], received = [];
  let rawDraft;
  const result = await analyzeProject({ project, purpose: 'trace' }, config, { onStage: (stage, value) => { stages.push(stage); received.push([value, structuredClone(value)]); }, fetcher: async (_url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    if (inputOf(body).testedTaskContracts) return envelope(plan, calls.length);
    if (!isCheck(body)) { rawDraft = draft(body); return envelope(rawDraft, calls.length); }
    const base = calls[1].messages;
    assert.deepEqual(body.messages.slice(0, base.length), base, 'fact-check retains every original evidence and normative message');
    assert.equal(body.messages.length, base.length + 2);
    assert.deepEqual(JSON.parse(body.messages.at(-2).content), rawDraft, 'checker receives the raw draft, including unbound S/N references and untranslated text');
    assert.match(body.messages.at(-1).content, /全部completed异常和全部incomplete/);
    assert.match(body.messages.at(-1).content, /条款实际要求/);
    return envelope(draft(body, true), calls.length);
  } });
  assert.deepEqual(stages, ['understand', 'trace', 'trace-fact-check']);
  assert.deepEqual(calls.map(call => call.reasoning_effort), ['none', 'high', 'high']);
  assert.deepEqual(result.usage, stages.map((stage, i) => ({ stage, promptTokens: (i + 1) * 10, completionTokens: i + 1 })));
  assert.equal(result.findings[0].title, '重试耗尽后未交付回复');
  assert.doesNotMatch(JSON.stringify(result.findings), /第三次|没有任何校验|用户收到错误|超时导致/);
  assert.match(result.findings[0].normRefs[0].reason, /已显示校验及重试上限/);
  assert.ok(result.findings[0].normRefs[0].normId);
  assert.deepEqual(result.evidence, modelEvidence(project));
  assert.ok(readModelReview({ records: [result], answers: [] })); assert.ok(readSavedProject(appendModelReview(project, result)));
  for (const [value, saved] of received) assert.deepEqual(value, saved, 'validation does not overwrite the original model response');
  assert.deepEqual(project, before);
});

test('each report phase has at most two attempts and a new fact-check discards prior repair history', async () => {
  const calls = [], stages = [], diagnostics = [];
  const result = await analyzeProject({ project: fixture(), purpose: 'trace' }, config, {
    onStage: stage => stages.push(stage), onDiagnostic: value => diagnostics.push(value), fetcher: async (_url, options) => {
      const body = JSON.parse(options.body); calls.push(body);
      if (inputOf(body).testedTaskContracts) return envelope(plan, calls.length);
      const value = draft(body, isCheck(body));
      if (calls.length === 2 || calls.length === 4) value.findings[0].citations = ['S-does-not-exist'];
      if (calls.length === 4) {
        assert.equal(body.messages.length, calls[1].messages.length + 2);
        assert.doesNotMatch(JSON.stringify(body.messages), /S-does-not-exist|内容或引用核对失败/);
        assert.deepEqual(body.messages.slice(0, -2), calls[1].messages);
      }
      return envelope(value, calls.length);
    },
  });
  assert.deepEqual(stages, ['understand', 'trace', 'trace-repair', 'trace-fact-check', 'trace-fact-check-repair']);
  assert.deepEqual(calls.map(call => call.reasoning_effort), ['none', 'high', 'none', 'high', 'none']);
  assert.deepEqual(result.usage, stages.map((stage, i) => ({ stage, promptTokens: (i + 1) * 10, completionTokens: i + 1 })));
  assert.deepEqual(diagnostics.map(item => item.stage), ['trace', 'trace-fact-check']);
  assert.equal(result.findings[0].title, '重试耗尽后未交付回复');
});

test('an invalid or interrupted fact-check returns no initial draft as a report', async () => {
  for (const failure of ['invalid-citation', 'HTTP-error', 'empty']) {
    const project = fixture(), before = structuredClone(project), calls = [], diagnostics = []; let delivered;
    await assert.rejects(async () => { delivered = await analyzeProject({ project, purpose: 'trace' }, config, { onDiagnostic: value => diagnostics.push(value), fetcher: async (_url, options) => {
      const body = JSON.parse(options.body); calls.push(body);
      if (inputOf(body).testedTaskContracts) return envelope(plan, calls.length);
      if (!isCheck(body)) return envelope(draft(body), calls.length);
      if (failure === 'HTTP-error') return new Response('', { status: 503 });
      if (failure === 'empty') return envelope('', calls.length, 'length');
      const invalid = draft(body, true); invalid.findings[0].citations = ['S-does-not-exist']; return envelope(invalid, calls.length);
    } }); });
    assert.equal(delivered, undefined); assert.deepEqual(project, before);
    assert.equal(calls.length, failure === 'HTTP-error' ? 3 : 4);
    if (failure !== 'HTTP-error') assert.deepEqual(diagnostics.map(item => item.stage), ['trace-fact-check', 'trace-fact-check-repair']);
  }
});

test('truncated fact-check usage is retained exactly once when its repair succeeds', async () => {
  const calls = [], diagnostics = [];
  const result = await analyzeProject({ project: fixture(), purpose: 'trace' }, config, { onDiagnostic: value => diagnostics.push(value), fetcher: async (_url, options) => {
    const body = JSON.parse(options.body); calls.push(body);
    if (inputOf(body).testedTaskContracts) return envelope(plan, calls.length);
    if (calls.length === 3) return envelope('', calls.length, 'length');
    return envelope(draft(body, isCheck(body)), calls.length);
  } });
  assert.deepEqual(result.usage.map(usage => usage.stage), ['understand', 'trace', 'trace-fact-check', 'trace-fact-check-repair']);
  assert.deepEqual(result.usage.map(usage => usage.promptTokens), [10, 20, 30, 40]);
  assert.deepEqual(diagnostics.map(item => [item.stage, item.code]), [['trace-fact-check', 'output_truncated']]);
  assert.equal(result.findings[0].title, '重试耗尽后未交付回复');
});
