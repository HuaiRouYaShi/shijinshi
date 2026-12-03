import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildDraftProject } from '../app/screens/model.ts';
import { analyzeProject, finalIllegalityClaim, modelConfiguration, rejectedOutputWriter } from '../scripts/model-review-service.mjs';

const draft = () => buildDraftProject({ name: '终局认定校验', owner: '虚构测试', summary: '客户订单只用于售后，跨会话记忆期限未定。', users: '虚构客户' }, ['personalData', 'longMemory'], 'guided', ['china']);
const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://api.deepseek.com', SHIJINSHI_REVIEW_MODEL: 'protocol-fixture', SHIJINSHI_REVIEW_API_KEY: 'synthetic-test-secret' });
const result = (project, analysis) => ({ summary: '需明确用途', questions: [{ question: '保存多久？', reason: '判断必要性' }], findings: [{ title: '保存期限待明确', category: 'ethics', priority: 'medium', analysis, impact: '可能增加暴露范围', recommendation: '定义保存期限', citations: [{ evidenceId: 'project', quote: project.useCase }], basisIds: ['R-001'] }], tests: [], limitations: ['协议夹具，不是模型能力评测'] });
function mock(project, analyses) {
  const calls = [];
  const fetcher = async (url, options) => {
    const request = JSON.parse(options.body); calls.push(request);
    const value = calls.length === 1 ? { understanding: '售后处理与记忆', commitments: [], riskIds: ['R-001'], queries: ['个人信息的用途与保存'] } : result(project, analyses[calls.length - 2]);
    return Response.json({ model: 'protocol-fixture', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
  };
  return { calls, fetcher };
}

test('final illegality claims are rejected, negated, questioned and hedged wording is not', () => {
  for (const text of ['该系统已经违法。', '这一做法构成违法', '收集行为确认违法', '运营方已违反法律规定', '跨会话保存属于违法行为', '这样处理确实违法', '未经同意收集信息构成违法', '非法收集资料构成违法', '保存期限不明，构成违法']) {
    assert.ok(finalIllegalityClaim(text), `应拦截：${text}`);
  }
  for (const text of ['目前不构成违法，但设计需明确。', '尚不能认定构成违法', '是否属于违法需进一步核实', '现有信息无法确认违法', '并非已违反法律', '可能构成违法，需补充告知设计', '涉嫌构成违法的情形需单列', '存在构成违法的风险', '构成违法与否取决于适用条件', '这会构成违法吗？', '没有证据表明已经违法', '若未取得同意，则属于违法收集', '不能作终局违法认定']) {
    assert.equal(finalIllegalityClaim(text), null, `不应拦截：${text}`);
  }
});

test('negated wording passes without repair; a real final claim is repaired with field-preserving guidance', async () => {
  const p = draft();
  const passed = mock(p, ['现有想法不构成违法，但保存期限仍需在设计中明确。']);
  const record = await analyzeProject({ project: p, purpose: 'review' }, config, { fetcher: passed.fetcher });
  assert.equal(passed.calls.length, 2, '否定句不应触发修正');
  assert.match(record.findings[0].analysis, /不构成违法/);
  const review = passed.calls[1].messages.map(m => m.content).join('\n');
  assert.match(review, /ideaOnlySubmission/, '只有想法时须明确告知可用的 assessment');
  assert.match(review, /只能用design_requirement或evidence_gap/);

  const rejected = [];
  const repaired = mock(p, ['该设计构成违法，应立即整改。', '跨会话保存期限未定，若不明确期限可能涉嫌违反最少必要原则，需在设计中明确。']);
  const fixed = await analyzeProject({ project: p, purpose: 'review' }, config, { fetcher: repaired.fetcher, onRejectedOutput: entry => rejected.push(entry) });
  assert.equal(repaired.calls.length, 3);
  assert.doesNotMatch(fixed.findings[0].analysis, /构成违法/);
  const repair = repaired.calls[2].messages.at(-1).content;
  assert.match(repair, /不能作终局违法认定：第1项发现写有“该设计构成违法”/);
  assert.match(repair, /basisIds为1至12个本次依据目录中的编号/);
  assert.match(repair, /本次只有想法：normRefs\.assessment只能用design_requirement或evidence_gap/);
  assert.equal(rejected.length, 1);
  assert.equal(rejected[0].value.findings[0].analysis, '该设计构成违法，应立即整改。', '诊断保留被拒的模型原文');
  assert.equal(JSON.stringify(fixed).includes('该设计构成违法'), false, '被拒原文不进入结果');
});

test('rejected model text is kept only in a private local file', async t => {
  const folder = await mkdtemp(join(tmpdir(), 'shijinshi-review-diagnostic-'));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const name = await rejectedOutputWriter(join(folder, 'diag'))({ stage: 'review-repair', attempt: 2, reason: '测试', model: 'fixture', value: { findings: [{ analysis: '原文' }] } });
  assert.ok(name);
  const [file] = await readdir(join(folder, 'diag'));
  assert.equal(file, name);
  assert.equal((await stat(join(folder, 'diag', file))).mode & 0o777, 0o600);
  assert.equal(JSON.parse(await readFile(join(folder, 'diag', file), 'utf8')).value.findings[0].analysis, '原文');
});
