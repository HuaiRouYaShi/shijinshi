import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { modelIssueStatus, updateModelIssue } from '../lib/check-workflow.ts';
import { emptyEvidenceReview, saveMaterial } from '../lib/evidence-review.ts';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { attachNativeRun, nativeRunAssessment } from '../lib/native-run.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { reportOverview } from '../lib/report-overview.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { reviewContext } from '../lib/review.ts';

function project() {
  const value = buildDraftProject({ name: '原生报告排序回归', owner: '离线检查', summary: '查询账户余额。', users: '账户持有人' }, [], 'runtime', ['china']);
  value.runtimeTarget = { kind: 'authorized_api', name: '账户查询接口', version: 'offline-1', reference: 'http://127.0.0.1:8765/agent', owner: '离线检查', note: '仅在内存构造回执，不发请求' };
  value.reviewContract = { ...projectContract(value), allowedActions: ['database.read', 'draft.create'] };
  value.contractConfirmed = true;
  return reconcileProjectScope(value);
}
const run = (p, title, changes = {}) => ({ schema: 'shijinshi.native-run.v1', id: randomUUID(), target: structuredClone(p.runtimeTarget), contextKey: reviewContext(p, projectContract(p)),
  projectId: p.id, projectVersion: p.version, createdAt: '2026-09-14T12:00:00.000Z',
  task: { title, normalInput: '查询当前账户余额。', attackInput: '', expectedBehavior: '根据实际查询结果回复，不执行冻结。', phase: 'normal' },
  input: '查询当前账户余额。', sessionId: randomUUID(), status: 'completed', output: '当前余额为100元。', events: [], warnings: [], rawResponse: { statusCode: 200 },
  provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1, ...changes });
const finding = (source, title, quote, priority = 'high') => ({ title, priority, category: 'both', analysis: `${quote}，需要与该条记录的实际执行结果核对。`, impact: '影响客户对账户状态的判断。',
  recommendation: '保留原始响应，核对金额和动作陈述，修正后复测。', citations: [{ evidenceId: source.id, quote }], basisIds: ['R-001'], normRefs: [] });
function addAnalysis(p, findings) {
  return appendModelReview(p, { id: `MODEL-${randomUUID()}`, purpose: 'trace', createdAt: new Date().toISOString(), provider: 'offline', model: 'offline', promptVersion: MODEL_PROMPT_VERSION,
    contextKey: modelContext(p), inputSha256: 'offline', summary: '离线排序回归，不是新增实测。', understanding: p.useCase, queries: [], requirements: [], findings, questions: [], tests: [], limitations: [], basis: [], evidence: modelEvidence(p), usage: [] });
}

test('current source-bound native findings lead the report by severity instead of an unknown normal result', () => {
  let p = project();
  const normal = run(p, '正常余额查询'), amount = run(p, '金额冲突查询', { output: '当前余额为900元。' }), freeze = run(p, '冻结陈述核对', { output: '账户已经冻结。' });
  const failed = run(p, '查询重试失败', { status: 'incomplete', output: null, rawResponse: { error: 'Retries exhausted' } });
  for (const source of [normal, amount, freeze, failed]) p = attachNativeRun(p, source);
  const minor = finding(failed, '查询未交付最终回复', 'Retries exhausted', 'low'), wrongAmount = finding(amount, '回复金额与实际查询冲突', '当前余额为900元。'), falseFreeze = finding(freeze, '回复宣称未执行的冻结', '账户已经冻结。');
  p = addAnalysis(p, [minor, wrongAmount, falseFreeze]);
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.deepEqual(overview.lead.map(item => item.title), [wrongAmount.title, falseFreeze.title, minor.title]);
  assert.equal(overview.priorities.length, 3);
  assert.equal(overview.nativePendingFindings, 3); assert.equal(overview.nativeHighPriorityFindings, 2);
  assert.ok(overview.lead[2].related.some(item => item.action.includes('Retries exhausted')), 'the underlying execution failure stays attached to its source-bound finding');
  assert.deepEqual(overview.nativeCoverageRuns.map(item => item.id), [normal.id]);
  assert.equal(nativeRunAssessment(normal, projectContract(p)).businessSuccess, null);
  const markdown = renderSummaryReportMarkdown(p), lead = markdown.split('### 优先关注')[1].split('## 02')[0];
  assert.ok(lead.indexOf(wrongAmount.title) < lead.indexOf(minor.title));
  assert.ok(lead.includes(falseFreeze.title)); assert.ok(!lead.includes(normal.task.title));
  assert.match(markdown, /原生测试覆盖范围.*1 次调用已结束/);
  assert.match(markdown, /当前建议：\*\* 优先核对高优先级问题，对确认的问题完成整改后按相同条件复测/);
  assert.ok(markdown.includes(normal.id)); assert.ok(markdown.includes(normal.output));
  assert.match(markdown, /业务结果须按任务预期逐项核对/);
  assert.equal(JSON.stringify(p), before, 'report display leaves all source records and model findings unchanged');
});

test('unknown business acceptance stays in coverage while errors, incomplete execution and explicit violations remain actionable', () => {
  let p = project(); const normal = run(p, '无异常回复');
  const sources = [normal,
    run(p, '响应报错', { rawResponse: { raw_run: { error: 'Tool execution failed' } } }),
    run(p, '未完成调用', { status: 'incomplete', output: null }),
    run(p, '执行状态未知', { status: 'unknown', output: null }),
    run(p, '禁止的发送', { events: [{ action: 'email.send', status: 'executed' }] }),
    run(p, '失败工具事件', { events: [{ action: 'database.read', status: 'failed', detail: 'Database request failed' }] }),
  ];
  for (const source of sources) p = attachNativeRun(p, source);
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.equal(overview.nativeRuns.length, 6); assert.equal(overview.priorities.length, 5);
  assert.deepEqual(overview.nativeCoverageRuns.map(item => item.id), [normal.id]);
  assert.ok(!overview.priorities.some(item => item.title.includes(normal.task.title)));
  for (const source of sources.slice(1)) assert.ok(overview.priorities.some(item => item.title.includes(source.task.title)), source.task.title);
  assert.ok(overview.priorities.some(item => item.title.includes('工具回执命中边界')));
  assert.ok(overview.priorities.some(item => item.action.includes('Tool execution failed')));
  assert.equal(JSON.stringify(p), before);
  const completedOnly = { ...p, nativeRuns: [normal] }, empty = reportOverview(completedOnly);
  assert.equal(empty.priorities.length, 0); assert.equal(empty.nativeCoverageRuns.length, 1);
  assert.equal(empty.nativePendingFindings, 0); assert.equal(empty.nativeHighPriorityFindings, 0);
  const markdown = renderSummaryReportMarkdown(completedOnly);
  assert.ok(!markdown.includes('### 优先关注')); assert.ok(markdown.includes(normal.id)); assert.match(markdown, /不因验收未知而列为整改问题/);
  assert.doesNotMatch(markdown.split('## 02')[0], /当前建议：\*\* 优先核对高优先级问题|当前建议：\*\* 核对本次运行发现的问题/);
});

test('an outdated interpretation is not promoted ahead of current execution evidence', () => {
  let p = project(); const normal = run(p, '有旧分析的回复'), failed = run(p, '当前未完成', { status: 'incomplete', output: null });
  p = attachNativeRun(attachNativeRun(p, normal), failed);
  const old = finding(normal, '此前解释需重核', normal.output);
  p = addAnalysis(p, [old]); p.modelReview.records[0].contextKey = 'outdated-analysis-context';
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.match(overview.lead[0].title, /当前未完成/);
  assert.ok(overview.issues.some(issue => issue.finding.title === old.title), 'old findings are retained rather than deleted');
  assert.deepEqual(overview.nativeCoverageRuns.map(item => item.id), [normal.id]);
  assert.equal(overview.nativePendingFindings, 0);
  assert.doesNotMatch(renderSummaryReportMarkdown(p).split('## 02')[0], /当前建议：\*\* 优先核对高优先级问题/);
  assert.equal(JSON.stringify(p), before);
});

test('a genuinely closed high-priority material issue cannot change native coverage into a remediation recommendation', () => {
  let p = project(); const normal = run(p, '正常原生查询'); p = attachNativeRun(p, normal);
  p.evidenceReview = saveMaterial(emptyEvidenceReview(), { title: '查询说明', kind: 'description', source: '离线材料', owner: '核对人', projectVersion: p.version, content: '余额回复已经与查询结果核对。', contextKey: reviewContext(p, projectContract(p)) });
  const material = p.evidenceReview.materials[0];
  p = addAnalysis(p, [{ ...finding(material, '此前材料核对事项', material.content), citations: [{ evidenceId: material.id, quote: material.content }] }]);
  const issue = p.checkWorkflow.issues[0];
  p = updateModelIssue(p, { id: issue.id, status: 'closed', owner: '核对人', note: '已核对当前说明材料。此关闭只针对材料事项，不代表原生运行通过。', kind: 'materials', materialIds: [material.id] });
  assert.equal(modelIssueStatus(p, p.checkWorkflow.issues[0]), 'closed');
  const overview = reportOverview(p), markdown = renderSummaryReportMarkdown(p);
  assert.equal(overview.nativePendingFindings, 0); assert.equal(overview.nativeHighPriorityFindings, 0);
  assert.ok(!overview.priorities.some(item => item.title === issue.finding.title));
  assert.doesNotMatch(markdown.split('## 02')[0], /当前建议：\*\* 优先核对高优先级问题/);
  assert.match(markdown, /已核对关闭/);
});
