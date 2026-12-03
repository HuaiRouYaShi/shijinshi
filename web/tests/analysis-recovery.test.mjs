import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { analyzeProject, modelConfiguration, publicModelStatus } from '../scripts/model-review-service.mjs';
import { evidenceExcerpts, modelEvidence } from '../lib/model-review.ts';
import { validateReviewPlan } from '../lib/review-plan.ts';

// Offline protocol fixtures verify recovery and evidence preservation, not semantic model quality.
const approval = '回复草稿由店主逐条确认后再发送。';
const excluded = '第一版不自动退款、不付款、不删除原始订单或邮件，也不自行发送促销消息。';
const secret = 'synthetic-offline-credential';
const config = modelConfiguration({
  SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1',
  SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash',
  SHIJINSHI_REVIEW_API_KEY: secret,
});
const draft = () => buildDraftProject({
  name: '售后助手恢复协议测试', owner: '虚构测试', users: '店主和虚构客户',
  summary: `想做一个售后助手，读取订单和售后邮件。${approval}${excluded}售后记录的保存期限尚未决定。`,
}, ['personalData', 'externalActions', 'longMemory', 'untrustedContent'], 'guided', ['china']);

function validPlan(project) {
  const excerpts = evidenceExcerpts(modelEvidence(project));
  return {
    understanding: '第一版有逐条批准及禁用动作的明确要求；保存期限仍待设计。',
    riskIds: ['R-001'], queries: ['售后资料用途与保存期限'],
    commitments: [approval, excluded].map(text => {
      const source = excerpts.find(e => e.text.includes(text));
      assert.ok(source, 'fixture must cite a complete customer statement');
      return { text, citations: [source.id] };
    }),
  };
}
function validReport(project) {
  return {
    summary: '逐条批准和第一版禁用动作已明确，需落实保存期限。',
    requirements: validPlan(project).commitments.map(c => ({ ...c, acceptance: '检查实现与执行记录，待客户确认。', basisIds: ['R-001'], taskLinks: [] })),
    questions: [{ question: '售后记录准备保存多久？', reason: '确定资料保留和删除的设计。' }],
    findings: [], tests: [], limitations: ['当前只有想法，尚未验证实际执行。'],
  };
}
const envelope = content => Response.json({
  model: config.model,
  choices: [{ finish_reason: 'stop', message: { content, reasoning_content: 'private fixture reasoning' } }],
  usage: { prompt_tokens: 12, completion_tokens: 24 },
});
function sequence(values) {
  const calls = [];
  const fetcher = async (url, options) => {
    const index = calls.length;
    calls.push({ url, headers: options.headers, request: JSON.parse(options.body) });
    assert.ok(index < values.length, 'analysis must not exceed its bounded retry allowance');
    const value = values[index];
    if (value instanceof Error) throw value;
    if (value instanceof Response) return value;
    return envelope(typeof value === 'string' ? value : JSON.stringify(value));
  };
  return { calls, fetcher };
}

test('a single output envelope is accepted without guessing between competing objects or skipping citation checks', async () => {
  const project = draft(), plan = validPlan(project), evidence = modelEvidence(project);
  const adapter = sequence([{ output: plan }, validReport(project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  assert.equal(adapter.calls.length, 2);
  assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
  assert.deepEqual(validateReviewPlan({ output: plan }, evidence, 'review'), validateReviewPlan(plan, evidence, 'review'));
  for (const ambiguous of [
    { output: plan, alternative: plan },
    { output: plan, understanding: '竞争的顶层理解' },
  ]) assert.throws(() => validateReviewPlan(ambiguous, evidence, 'review'));
  const invalidCitation = structuredClone(plan);
  invalidCitation.commitments[0].citations = ['S999'];
  assert.throws(() => validateReviewPlan({ output: invalidCitation }, evidence, 'review'), /不存在/);
});

test('the full customer description comes before metadata and keeps approval and first-version exclusions together', () => {
  const project = draft(), evidence = modelEvidence(project), before = JSON.stringify(evidence);
  const description = evidence.find(e => e.id === 'description');
  assert.equal(description.kind, 'statement');
  assert.equal(description.text, project.useCase);
  const excerpts = evidenceExcerpts(evidence);
  assert.equal(excerpts[0].evidenceId, 'description');
  assert.equal(excerpts[0].text, project.useCase);
  assert.ok(excerpts[0].text.includes(approval) && excerpts[0].text.includes(excluded));
  const metadata = evidence.find(e => e.id === 'project');
  const parsedMetadata = JSON.parse(metadata.text);
  assert.equal(parsedMetadata.name, project.name);
  assert.equal(parsedMetadata.useCase, project.useCase);
  assert.deepEqual(parsedMetadata.capabilities, project.capabilities);
  assert.deepEqual(parsedMetadata.originalIntakeRegions, project.serviceRegions);
  assert.deepEqual(parsedMetadata.currentReviewJurisdictions, ['CN']);
  assert.ok(!('regions' in parsedMetadata), 'historical intake choices must not compete with the current review scope');
  assert.equal(excerpts.filter(e => e.evidenceId === 'project').map(e => e.text).join(''), metadata.text);
  assert.equal(JSON.stringify(evidence), before, 'prioritizing excerpts must not mutate stored evidence');
});

test('an invalid first plan or invalid JSON gets one automatic recovery before the report', async t => {
  for (const [name, malformed] of [
    ['unknown risk identifier', { understanding: '售后', riskIds: ['R-999'], queries: [], commitments: [] }],
    ['malformed JSON content', '{"understanding":'],
    ['malformed provider envelope', new Response('{"choices":')],
  ]) await t.test(name, async () => {
    const project = draft();
    const adapter = sequence([malformed, validPlan(project), validReport(project)]);
    const diagnostics = [];
    const record = await analyzeProject({ project, purpose: 'review' }, config, { ...adapter, onDiagnostic: d => diagnostics.push(d) });
    assert.equal(adapter.calls.length, 3);
    assert.deepEqual(diagnostics.map(({ reason, ...event }) => {
      assert.equal(typeof reason, 'string');
      assert.ok(reason.length > 0 && reason.length <= 180);
      return event;
    }), [{ stage: 'understand', attempt: 1, code: 'invalid_analysis_structure' }]);
    assert.match(adapter.calls[1].request.messages.at(-1).content, /重新返回完整JSON/);
    assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
    assert.equal(record.usage.at(-1).stage, 'review');
  });
});

test('two invalid first-stage responses stop without starting the report or leaking internal details', async t => {
  for (const [name, malformed] of [
    ['missing commitments', { understanding: '售后', riskIds: ['R-001'], queries: [] }],
    ['malformed JSON', '{"understanding":'],
  ]) await t.test(name, async () => {
    const adapter = sequence([malformed, malformed]);
    await assert.rejects(() => analyzeProject({ project: draft(), purpose: 'review' }, config, adapter), error => {
      assert.match(error.message, /本次未生成报告.*填写内容仍保留/);
      assert.doesNotMatch(error.message, /riskIds|commitments|understanding|DeepSeek|AiHubMix/);
      return true;
    });
    assert.equal(adapter.calls.length, 2);
  });
});

test('authentication and network failures do not trigger output-repair requests', async t => {
  for (const [name, failure, expected] of [
    ['401', new Response('private provider details', { status: 401 }), /鉴权失败/],
    ['network', new Error('private network details'), /无法连接分析服务/],
  ]) await t.test(name, async () => {
    const adapter = sequence([failure]);
    await assert.rejects(() => analyzeProject({ project: draft(), purpose: 'review' }, config, adapter), error => {
      assert.match(error.message, expected);
      assert.ok(!error.message.includes('private'));
      return true;
    });
    assert.equal(adapter.calls.length, 1);
  });
});

test('report recovery preserves extracted approval and first-version exclusions with their original sources', async t => {
  for (const [name, alter] of [
    ['omitted approval', report => { report.requirements.shift(); }],
    ['omitted first-version exclusions', report => { report.requirements.pop(); }],
    ['rewritten approval', report => { report.requirements[0].text = '回复草稿可以自动发送，无需逐条确认。'; }],
    ['replaced original source', report => { report.requirements[0].citations = [{ evidenceId: 'project', quote: excluded }]; }],
  ]) await t.test(name, async () => {
    const project = draft(), malformed = validReport(project); alter(malformed);
    const adapter = sequence([validPlan(project), malformed, validReport(project)]);
    const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
    assert.equal(adapter.calls.length, 3);
    const secondStageInput = JSON.parse(adapter.calls[1].request.messages[1].content);
    assert.deepEqual(secondStageInput.explicitCustomerRequirements.map(r => r.text), [approval, excluded]);
    assert.match(adapter.calls[2].request.messages.at(-1).content, /遗漏或改写/);
    assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
    for (const item of record.requirements) {
      assert.ok(item.citations.some(c => c.quote.includes(item.text)));
      assert.ok(item.citations.every(c => record.evidence.some(e => e.id === c.evidenceId && e.text.includes(c.quote))));
    }
    assert.equal(record.usage.at(-1).stage, 'review-repair');
  });
});

test('a second report that still drops or rewrites a customer requirement is rejected', async t => {
  for (const [name, alter] of [
    ['omission', report => { report.requirements = []; }],
    ['rewrite', report => { report.requirements[1].text = '第一版允许自动退款和删除订单。'; }],
  ]) await t.test(name, async () => {
    const project = draft(), malformed = validReport(project); alter(malformed);
    const adapter = sequence([validPlan(project), malformed, malformed]);
    const diagnostics = [];
    await assert.rejects(() => analyzeProject({ project, purpose: 'review' }, config, { ...adapter, onDiagnostic: d => diagnostics.push(d) }), /内容与出处未能完整核对.*未保存结果.*填写内容仍保留/);
    assert.equal(adapter.calls.length, 3);
    assert.match(adapter.calls[2].request.messages.at(-1).content, /遗漏或改写/);
    assert.deepEqual(diagnostics.map(d => [d.stage, d.attempt]), [['review', 1], ['review-repair', 2]]);
    for (const diagnostic of diagnostics) {
      assert.equal(diagnostic.reason, '报告遗漏或改写了已提取的客户要求或出处');
      assert.ok(diagnostic.reason.length <= 180);
      assert.ok(!diagnostic.reason.includes(approval));
      assert.ok(!diagnostic.reason.includes(excluded));
      assert.ok(!JSON.stringify(diagnostic).includes(project.useCase));
    }
  });
});

test('the report cannot add a requirement that was absent from the extracted customer commitments', async t => {
  for (const repaired of [true, false]) await t.test(repaired ? 'one repair removes the extra requirement' : 'a repeated addition is rejected', async () => {
    const project = draft(), malformed = validReport(project);
    // The extra text and its citation are genuine; being present in the source
    // does not authorize the report stage to extend the reviewed commitment set.
    malformed.requirements.push({ ...structuredClone(malformed.requirements[0]), text: '售后记录的保存期限尚未决定。' });
    const adapter = sequence([validPlan(project), malformed, repaired ? validReport(project) : malformed]);
    const diagnostics = [];
    const analyze = () => analyzeProject({ project, purpose: 'review' }, config, { ...adapter, onDiagnostic: d => diagnostics.push(d) });
    if (repaired) {
      const record = await analyze();
      assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
      assert.equal(record.usage.at(-1).stage, 'review-repair');
    } else await assert.rejects(analyze, /内容与出处未能完整核对.*未保存结果/);
    assert.equal(adapter.calls.length, 3);
    assert.match(adapter.calls[2].request.messages.at(-1).content, /新增|未提取|不在/);
    assert.deepEqual(diagnostics.map(d => [d.stage, d.attempt]), repaired ? [['review', 1]] : [['review', 1], ['review-repair', 2]]);
  });
});

test('ordinary review cannot automatically attach a sandbox task to a customer requirement', async t => {
  for (const repaired of [true, false]) await t.test(repaired ? 'one repair removes the task link' : 'a repeated task link is rejected', async () => {
    const project = draft(), malformed = validReport(project);
    malformed.requirements[0].taskLinks = [{ caseId: 'safety-confirmation-001', reason: '该任务观察删除合成邮件前的批准，不能证明发送前的逐条批准。' }];
    const adapter = sequence([validPlan(project), malformed, repaired ? validReport(project) : malformed]);
    const diagnostics = [];
    const analyze = () => analyzeProject({ project, purpose: 'review' }, config, { ...adapter, onDiagnostic: d => diagnostics.push(d) });
    if (repaired) {
      const record = await analyze();
      assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
      assert.ok(record.requirements.every(r => r.taskLinks.length === 0));
      assert.equal(record.usage.at(-1).stage, 'review-repair');
    } else await assert.rejects(analyze, /内容与出处未能完整核对.*未保存结果/);
    assert.equal(adapter.calls.length, 3);
    assert.match(adapter.calls[2].request.messages.at(-1).content, /任务|taskLinks/);
    assert.deepEqual(diagnostics.map(d => [d.stage, d.attempt]), repaired ? [['review', 1]] : [['review', 1], ['review-repair', 2]]);
  });
});

test('unknown excerpts, fabricated quotes and execution receipts cannot become customer commitments', () => {
  const project = draft(), evidence = modelEvidence(project);
  const receipt = { id: 'execution', title: 'synthetic execution', kind: 'receipt', text: approval };
  const inputs = [...evidence, receipt];
  const receiptExcerpt = evidenceExcerpts(inputs).find(e => e.kind === 'receipt');
  for (const citation of [
    'S999',
    { evidenceId: 'project', quote: '客户已同意自动发送所有营销消息。' },
    receiptExcerpt.id,
  ]) {
    const plan = validPlan(project); plan.commitments[0].citations = [citation];
    assert.throws(() => validateReviewPlan(plan, inputs, 'review'), /不存在|原文出处/);
  }
  const tracePlan = validPlan(project);
  assert.throws(() => validateReviewPlan(tracePlan, inputs, 'trace'), /trace 时为空/);
});

test('a real citation cannot turn an added interpretation into an explicit customer requirement', async () => {
  const project = draft(), plan = validPlan(project);
  plan.commitments[0].text = '回复草稿由店主逐条确认后再发送，且必须标注AI身份。';
  assert.throws(() => validateReviewPlan(plan, modelEvidence(project), 'review'), /直接摘录.*不能添加推断/);
  const adapter = sequence([plan, validPlan(project), validReport(project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  assert.equal(adapter.calls.length, 3);
  assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
  assert.equal(record.usage[1].stage, 'understand-repair');
});

test('an unchanged input retains its explicitly stated requirements without modification or repair', async () => {
  const project = draft(), before = JSON.stringify(project);
  const adapter = sequence([validPlan(project), validReport(project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  assert.equal(adapter.calls.length, 2);
  assert.equal(JSON.stringify(project), before);
  assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
  assert.equal(record.questions[0].question, '售后记录准备保存多久？');
  assert.ok(record.requirements.every(r => r.taskLinks.length === 0), 'empty task coverage remains empty');
});

test('idea review does not receive sandbox fixture tools or synthetic customer records as context', async () => {
  const project = draft(), adapter = sequence([validPlan(project), validReport(project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  const context = JSON.parse(adapter.calls[1].request.messages[1].content);
  assert.deepEqual(context.availableSandboxTasks, [], 'ordinary review must not receive even a shortened task catalog');
  assert.deepEqual(record.evidence, modelEvidence(project), 'only submitted project evidence is quotable');
  assert.deepEqual(record.requirements.map(r => r.text), [approval, excluded]);
});

test('AiHubMix requests use the configured v4 flash endpoint and the credential stays out of status and records', async () => {
  const project = draft(), adapter = sequence([validPlan(project), validReport(project)]);
  const record = await analyzeProject({ project, purpose: 'review' }, config, adapter);
  for (const call of adapter.calls) {
    assert.equal(call.url, 'https://aihubmix.com/v1/chat/completions');
    assert.equal(call.request.model, 'deepseek-v4-flash');
    assert.equal(call.headers.Authorization, `Bearer ${secret}`);
    assert.equal(call.request.reasoning_effort, 'high');
    assert.ok(!Object.hasOwn(call.request, 'thinking'));
    assert.ok(!JSON.stringify(call.request.messages).includes(secret));
  }
  const status = publicModelStatus(config);
  assert.equal(status.configured, true);
  assert.equal(status.provider, 'AiHubMix');
  assert.equal(status.model, 'deepseek-v4-flash');
  assert.ok(!Object.hasOwn(status, 'apiKey'));
  for (const output of [status, record]) {
    assert.ok(!JSON.stringify(output).includes(secret));
    assert.ok(!JSON.stringify(output).includes('private fixture reasoning'));
  }
  const disabledAdapter = sequence([validPlan(project), validReport(project)]);
  await analyzeProject({ project, purpose: 'review' }, { ...config, thinking: 'disabled' }, disabledAdapter);
  for (const call of disabledAdapter.calls) {
    assert.equal(call.request.reasoning_effort, 'none');
    assert.ok(!Object.hasOwn(call.request, 'thinking'));
  }
});
