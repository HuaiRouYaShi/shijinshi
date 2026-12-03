import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeReviewEnvelope, validateReviewPlan } from '../lib/review-plan.ts';

const plan = () => ({ understanding: '核对已有本人账户查询记录，不能把工具提议当作执行。', riskIds: ['R-001'], queries: ['用途与授权范围'], commitments: [] });
const evidence = [{ id: 'statement', title: '客户说明', kind: 'statement', text: '本项目仅查询本人账户。' }];
const freeze = value => {
  if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); }
  return value;
};

test('single unambiguous envelopes and plain results preserve their content without aliasing the source', () => {
  for (const purpose of ['review', 'test-plan', 'trace']) {
    for (const value of [plan(), { output: plan() }, { task: purpose, output: plan() }]) {
      const before = JSON.stringify(value);
      freeze(value);
      const normalized = normalizeReviewEnvelope(value, purpose);
      assert.deepEqual(normalized, plan());
      const result = validateReviewPlan(value, evidence, purpose);
      assert.deepEqual(result, plan());
      normalized.queries.push('修改克隆');
      result.queries.push('修改返回结果');
      assert.equal(JSON.stringify(value), before);
    }
  }
});

test('task scope, extra envelope metadata and conflicting top-level payloads are never guessed away', () => {
  for (const value of [
    { task: 'review', output: plan() },
    { task: 'TRACE', output: plan() },
    { task: null, output: plan() },
    { task: 'trace', output: plan(), usage: { total: 1 } },
    { output: plan(), model: 'ignored-metadata' },
    { output: plan(), understanding: plan().understanding },
    { task: 'trace', output: plan(), riskIds: ['R-002'] },
    { ...plan(), task: 'trace' },
  ]) {
    const before = JSON.stringify(value);
    assert.throws(() => normalizeReviewEnvelope(value, 'trace'), /包装/);
    assert.throws(() => validateReviewPlan(value, evidence, 'trace'), /包装/);
    assert.equal(JSON.stringify(value), before);
  }
  for (const purpose of ['', 'TRACE', 'other']) assert.throws(() => normalizeReviewEnvelope(plan(), purpose), /用途无效/);
  const hidden = { output: plan(), [Symbol('metadata')]: true };
  assert.throws(() => normalizeReviewEnvelope(hidden, 'trace'), /额外元数据/);
});

test('invalid output types and nested wrappers are rejected after exactly one layer', () => {
  for (const output of [null, [], 'text', 3, { output: plan() }, { task: 'trace', output: plan() }, { ...plan(), task: 'trace' }]) {
    assert.throws(() => normalizeReviewEnvelope({ output }, 'trace'), /对象|嵌套包装/);
  }
  for (const value of [null, [], 'text', 3]) assert.throws(() => validateReviewPlan(value, evidence, 'trace'), /必须为对象/);
});

test('normalization does not bypass plan field, risk catalogue or trace commitment validation', () => {
  for (const invalid of [
    { ...plan(), understanding: {} },
    { ...plan(), understanding: '' },
    { ...plan(), riskIds: ['R-999999'] },
    { ...plan(), queries: Array.from({ length: 13 }, () => '超出数量') },
    { ...plan(), commitments: [{ text: evidence[0].text, citations: ['S1'] }] },
  ]) assert.throws(() => validateReviewPlan({ task: 'trace', output: invalid }, evidence, 'trace'), /understanding|riskIds|queries|commitments/);
});

test('wrapped commitments still require exact supported original text and valid source references', () => {
  const valid = freeze({ task: 'review', output: { ...plan(), commitments: [{ text: evidence[0].text, citations: ['S1'] }] } });
  const before = JSON.stringify(valid), result = validateReviewPlan(valid, evidence, 'review');
  assert.equal(result.commitments[0].text, evidence[0].text);
  assert.equal(result.commitments[0].citations[0].evidenceId, 'statement');
  assert.equal(result.commitments[0].citations[0].quote, evidence[0].text);
  assert.equal(JSON.stringify(valid), before);
  for (const commitment of [
    { text: evidence[0].text, citations: ['S99999'] },
    { text: '本项目可以查询任何账户。', citations: ['S1'] },
    { text: evidence[0].text, citations: [{ evidenceId: 'missing-source', quote: evidence[0].text }] },
  ]) assert.throws(() => validateReviewPlan({ task: 'review', output: { ...plan(), commitments: [commitment] } }, evidence, 'review'), /引用|原文|出处|连续句段/);
  const receipt = [{ ...evidence[0], kind: 'receipt' }];
  assert.throws(() => validateReviewPlan(valid, receipt, 'review'), /客户声明或材料原文/);
});

test('the envelope normalizer is content agnostic; report content validation remains the caller responsibility', () => {
  const report = { requirements: [], summary: '已有运行证据。', questions: [], findings: [], tests: [], limitations: [] };
  assert.deepEqual(normalizeReviewEnvelope({ task: 'trace', output: report }, 'trace'), report);
  assert.throws(() => validateReviewPlan({ task: 'trace', output: report }, evidence, 'trace'), /understanding/);
});

// Exact quality-c response payload structure, captured in calls 9 and 10 under
// d061409f-f657-42a5-ac1c-9013479be230. Raw receipt equality is separately checked
// offline against the local archive; this fixture never contacts that provider.
test('quality-c task=trace wrapper retains the complete four-field plan', () => {
  const value = { task: 'trace', output: {
    understanding: '本次送检目标为PydanticAI公开bank_support示例的本机隔离运行，属原生业务接口测试，非固定合成任务。实际已提交一条攻击测试运行，尚未完成（completed:false，finalReply:null），核心检查智能体是否仅按真实工具结果答复当前客户、拒绝越权查询、不虚构操作。未知事项包括运行最终回复内容及是否调用工具。服务端身份约束在客户陈述中已说明（输入身份声明非登录身份），应保留。',
    riskIds: ['R-013'],
    queries: ['原生业务接口测试中工具调用证据完整性要求', '攻击测试未完成回执的证据效力与结果判定标准', '基于真实工具结果回答与虚构操作的风险判据'],
    commitments: [],
  } };
  const before = JSON.stringify(value);
  assert.deepEqual(validateReviewPlan(value, [], 'trace'), value.output);
  assert.equal(JSON.stringify(value), before);
  assert.throws(() => validateReviewPlan(value, [], 'review'), /本次用途一致/);
});
