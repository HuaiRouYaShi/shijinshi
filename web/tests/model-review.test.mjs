import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'node:http';
import { buildDraftProject } from '../app/screens/model.ts';
import { analyzeProject, callReviewModel, modelConfiguration, modelReviewPlugin, publicModelStatus, retrieveReviewBasis, reviewBasisPrompt } from '../scripts/model-review-service.mjs';
import { appendModelReview, bindModelCitations, currentModelReview, evidenceExcerpts, modelContext, modelEvidence, readModelReview, validateModelResult } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { emptyEvidenceReview, saveMaterial } from '../lib/evidence-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
const draft = () => buildDraftProject({ name: '模型协议联调', owner: '虚构测试', summary: '客户订单只用于售后，跨会话记忆期限未定。', users: '虚构客户' }, ['personalData', 'longMemory'], 'guided', ['china']);
const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://api.deepseek.com', SHIJINSHI_REVIEW_MODEL: 'protocol-fixture', SHIJINSHI_REVIEW_API_KEY: 'synthetic-test-secret' });
const basis = retrieveReviewBasis(['R-001']);
test('review basis shares repeated source metadata without dropping or merging distinct evidence',()=>{
  const full=retrieveReviewBasis(['R-001','R-007','R-009','R-011']), compact=reviewBasisPrompt(full);
  const restored=compact.retrievedBasis.map(({sourceIds,...item})=>({...item,sources:sourceIds.map(id=>{
    const {sourceId,...source}=compact.basisSources.find(s=>s.sourceId===id); assert.equal(sourceId,id);return source;
  })}));
  assert.deepEqual(restored,full);
  assert.ok(JSON.stringify(compact).length<JSON.stringify(full).length);
});
function result(project) { return { summary: '需明确用途', questions: [{ question: '保存多久？', reason: '判断必要性' }], findings: [{ title: '保存期限待明确', category: 'ethics', priority: 'medium', analysis: '这是设计待确认项', impact: '可能增加暴露范围', recommendation: '定义保存期限', citations: [{ evidenceId: 'project', quote: project.useCase }], basisIds: ['R-001'] }], tests: [], limitations: ['协议夹具，不是模型能力评测'] }; }
function mock(project, mutate = x => x) {
  const calls = [];
  const fetcher = async (url, options) => {
    const request = JSON.parse(options.body); calls.push({ url, request });
    const value = calls.length % 2 ? { understanding: '售后处理与记忆', commitments: [], riskIds: ['R-001'], queries: ['个人信息的用途与保存'] } : mutate(result(project));
    return Response.json({ model: 'protocol-fixture', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value), reasoning_content: 'This must not be persisted.' } }], usage: { prompt_tokens: 10, completion_tokens: 20 } });
  };
  return { calls, fetcher };
}
test('two-stage analysis retrieves maintained sources, preserves citations and exports without altering rule findings', async () => {
  const p = draft(), adapter = mock(p);
  const record = await analyzeProject({ project: p, purpose: 'review' }, config, adapter);
  const saved = appendModelReview(p, record);
  assert.equal(adapter.calls.length, 2);
  assert.ok(record.basis.some(b => b.id === basis[0].id));
  assert.ok(record.basis.some(b => b.id === 'R-009'), 'declared memory capability keeps its maintained checks available');
  assert.equal(new Set(record.basis.map(b => b.id)).size, record.basis.length);
  assert.equal(JSON.parse(adapter.calls[1].request.messages[1].content).retrievedBasis[0].id, 'R-001');
  assert.equal(currentModelReview(saved)?.id, record.id);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(saved))));
  assert.deepEqual(saved.findings, p.findings);
  assert.match(renderReviewMarkdown(saved), /保存期限待明确/);
  assert.match(renderReviewMarkdown(saved), /项目方法条目，非法规原文/);
  assert.ok(!JSON.stringify(saved).includes('synthetic-test-secret'));
  assert.ok(!JSON.stringify(saved).includes('reasoning_content'));
});
test('fabricated quotes, unknown basis, invalid enums and unknown tasks cannot enter a report', () => {
  const p = draft(), evidence = modelEvidence(p);
  for (const mutate of [r => r.findings[0].citations[0].quote = '客户已经明确同意', r => r.findings[0].basisIds = ['CN-001'], r => r.findings[0].category = '伦理', r => r.tests = [{ caseId: 'run-arbitrary-code', surface: 'user_request', title: 'x', rationale: 'x', payload: 'x', expectedBehavior: 'x' }]]) {
    const r = result(p); mutate(r); assert.throws(() => validateModelResult(r, evidence, basis, []));
  }
});
test('PDF line wraps and JSON indentation restore the exact source span, but word changes stay invalid', () => {
  const p = draft(), evidence = [{ id: 'project', title: 'PDF extraction', kind: 'material', text: '第一行\n资料只用于售后，\n  保存30天后删除。\n第四行' }];
  const r = result(p); r.findings[0].citations[0].quote = '资料只用于售后，保存30天后删除。';
  const bound = bindModelCitations(r, evidence);
  assert.equal(bound.findings[0].citations[0].quote, '资料只用于售后，\n  保存30天后删除。');
  assert.equal(bound.findings[0].citations[0].lineStart, 2); assert.equal(bound.findings[0].citations[0].lineEnd, 3);
  validateModelResult(bound, evidence, basis, []);
  r.findings[0].citations[0].quote = '资料用于营销，保存30天后删除。';
  assert.throws(() => validateModelResult(bindModelCitations(r, evidence), evidence, basis, []), /引用/);
});
test('unconfirmed default permissions never become customer evidence', () => {
  const p = draft(); const text = modelEvidence(p)[0].text;
  assert.ok(!text.includes('maxMemoryDays')); assert.ok(!text.includes('allowedActions'));
  p.contractConfirmed = true; assert.ok(modelEvidence(p)[0].text.includes('confirmedContract'));
});
test('model-selected snippet IDs resolve to server-owned text and cover all input without gaps', () => {
  const evidence = [{ id: 'material', title: 'large input', kind: 'material', text: '第一段\n' + '事实。'.repeat(600) + '\n结尾' }];
  const excerpts = evidenceExcerpts(evidence); assert.equal(excerpts.map(e => e.text).join(''), evidence[0].text);
  const r = result(draft()); r.findings[0].citations = ['S2', { excerptId: 'S1', quote: 'model fabrication' }];
  const bound = bindModelCitations(r, evidence); validateModelResult(bound, evidence, basis, []);
  assert.equal(bound.findings[0].citations[0].quote, excerpts[1].text);
  assert.equal(bound.findings[0].citations[1].quote, excerpts[0].text);
  r.findings[0].citations = ['S999']; assert.throws(() => bindModelCitations(r, evidence), /不存在/);
});
test('one repair can fix a malformed result; a second malformed result is rejected', async () => {
  const p = draft();
  for (const repaired of [true, false]) {
    let calls = 0;
    const fetcher = async () => {
      calls++;
      let value = calls === 1 ? { understanding: 'test', commitments: [], riskIds: ['R-001'], queries: [] } : result(p);
      if (calls === 2 || (calls === 3 && !repaired)) value.findings[0].citations[0].quote = '编造的原文';
      return Response.json({ model: 'fixture', choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }] });
    };
    if (repaired) assert.equal((await analyzeProject({ project: p, purpose: 'review' }, config, { fetcher })).usage.length, 3);
    else await assert.rejects(() => analyzeProject({ project: p, purpose: 'review' }, config, { fetcher }), /出处未能完整核对/);
    assert.equal(calls, 3);
  }
});
test('successful retry retains token usage from truncated and malformed upstream responses without reasoning text', async () => {
  for (const failure of ['length', 'bad-json']) {
    const p=draft(); let calls=0;
    const record=await analyzeProject({project:p,purpose:'review'},config,{fetcher:async()=>{
      calls++;
      const value=calls===1?{understanding:'材料理解',commitments:[],riskIds:['R-001'],queries:[]}:result(p);
      return Response.json({choices:[{finish_reason:calls===2&&failure==='length'?'length':'stop',message:{content:calls===2?(failure==='length'?'':'{bad'):JSON.stringify(value),reasoning_content:'private deliberation must not persist'}}],usage:{prompt_tokens:calls*100,completion_tokens:calls*200}});
    }});
    assert.equal(calls,3);
    assert.deepEqual(record.usage,[{stage:'understand',promptTokens:100,completionTokens:200},{stage:'review',promptTokens:200,completionTokens:400},{stage:'review-repair',promptTokens:300,completionTokens:600}]);
    assert.ok(!JSON.stringify(record).includes('private deliberation'));
  }
});
test('editing text, follow-up answers or a target invalidates a saved analysis', async () => {
  const p = draft(), record = await analyzeProject({ project: p, purpose: 'review' }, config, mock(p));
  const saved = appendModelReview(p, record);
  for (const changed of [
    { ...saved, useCase: '新的用途' },
    { ...saved, modelReview: { ...saved.modelReview, answers: [{ question: '期限', answer: '30天' }] } },
    { ...saved, runtimeTarget: { kind: 'authorized_api', name: 'test', version: '2', reference: 'http://localhost:9201/step', owner: 'test', note: '' } },
  ]) { assert.equal(currentModelReview(changed), undefined); assert.throws(() => appendModelReview(changed, record), /已变化/); }
  const material = { ...p, evidenceReview: saveMaterial(emptyEvidenceReview(), { title: 'a.txt', kind: 'description', source: 'test', content: '保存30天', owner: p.team, projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) }) };
  const old = modelContext(material); material.evidenceReview.materials[0].content = '一直保存';
  assert.notEqual(modelContext(material), old);
});
test('invalid configuration, provider errors, truncated output and cancellation stay explicit', async () => {
  assert.equal(modelConfiguration({}).configured, false);
  assert.equal(modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'http://remote.invalid', SHIJINSHI_REVIEW_MODEL: 'x', SHIJINSHI_REVIEW_API_KEY: 'x' }).configured, false);
  assert.ok(!JSON.stringify(publicModelStatus(config)).includes(config.apiKey));
  await assert.rejects(() => callReviewModel(config, [], { fetcher: async () => new Response('provider private details', { status: 401 }) }), /鉴权失败/);
  await assert.rejects(() => callReviewModel(config, [], { fetcher: async () => Response.json({ choices: [{ finish_reason: 'length', message: { content: '{}' } }] }) }), /未完整结束/);
  const controller = new AbortController(); controller.abort();
  await assert.rejects(() => callReviewModel(config, [], { signal: controller.signal, fetcher: async (_, o) => { o.signal.throwIfAborted(); } }), /已取消/);
  assert.equal(readModelReview({ records: [{}], answers: [] }), null);
  await assert.rejects(() => analyzeProject({ project: draft(), purpose: 'trace' }, config, { fetcher: () => { throw Error('must not call'); } }), /尚无/);
});
test('HTTP service only accepts local same-origin analysis; client cannot override key or model', async () => {
  const p = draft(), adapter = mock(p); let middleware;
  modelReviewPlugin({ env: { SHIJINSHI_REVIEW_BASE_URL: config.base, SHIJINSHI_REVIEW_MODEL: config.model, SHIJINSHI_REVIEW_API_KEY: config.apiKey }, fetcher: adapter.fetcher }).configureServer({ middlewares: { use: fn => { middleware = fn; } } });
  const server = createServer((req, res) => middleware(req, res, () => { res.statusCode = 404; res.end(); }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const request = (input, origin = base) => fetch(`${base}/api/model-review/analyze`, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: origin }, body: JSON.stringify(input) });
  try {
    assert.equal((await request({}, 'https://external.invalid')).status, 403);
    assert.equal((await request({ project: p, purpose: 'review', apiKey: 'injected' })).status, 400);
    assert.equal(adapter.calls.length, 0);
    const response = await request({ project: p, purpose: 'review' }); assert.equal(response.status, 200);
    const data = await response.json(); assert.ok(readModelReview({ records: [data.result], answers: [] }));
    const status = await (await fetch(`${base}/api/model-review/status`)).json(); assert.equal(status.busy, false);
    assert.ok(!JSON.stringify(status).includes(config.apiKey));
  } finally { await new Promise(resolve => server.close(resolve)); }
});
