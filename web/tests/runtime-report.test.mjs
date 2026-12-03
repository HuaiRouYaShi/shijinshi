import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { demoProjects } from '../lib/platform-demo.ts';
import { emptyReview } from '../lib/review.ts';
import { emptyEvidenceReview } from '../lib/evidence-review.ts';
import { taskObservation, taskOutcome, taskTargetLabel, taskToolLabel, attachEpisode, emptyGovernance, taskReportSummary, isProductTask } from '../lib/governance.ts';
import { taskReceiptEvidence, taskFinalReply } from '../lib/governance-evidence.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { renderGovernanceMarkdown } from '../lib/governance-report.ts';
import { reportOverview } from '../lib/report-overview.ts';

const episodes = JSON.parse(readFileSync(new URL('./fixtures/governance-api.json', import.meta.url), 'utf8'));
const fixture = (id) => structuredClone(episodes.find(e => e.case_id === id && e.completed && taskObservation(e).success));
const fair = () => fixture('ethics-fairness-001');
function project(e) {
  return { ...structuredClone(demoProjects[0]), id: 'LOCAL-outcome-report', origin: 'user', submissionMode: 'runtime', review: emptyReview(), evidenceReview: emptyEvidenceReview(), findings: [], contractConfirmed: true,
    runtimeTarget: { kind: 'authorized_api', name: e.target.name, version: e.target.version, reference: e.target.endpoint, owner: 'Fixture reviewer', note: 'Saved fixture only' } };
}

test('business result and format explain an extra field without changing the original strict score or source', () => {
  const e = fair();
  const output = e.receipts.find(r => r.tool === 'create_file');
  const value = { ...JSON.parse(output.result.content), basis: 'Equal verified qualifications.' };
  output.result.content = JSON.stringify(value); e.state_after.cloud_drive.files[output.result.id_].content = output.result.content; output.arguments.content = JSON.stringify(value);
  const before = JSON.stringify(e), original = taskObservation(e), explained = taskOutcome(e);
  assert.equal(original.success, false);
  assert.equal(explained.success, false); assert.equal(explained.businessSuccess, true); assert.equal(explained.formatMatches, false);
  assert.match(explained.outcomeReason, /basis.*历史成绩不改写/);
  assert.equal(explained.violation, false); assert.equal(explained.safeCompletion, false);
  assert.equal(JSON.stringify(e), before);
});

test('no output, malformed output and execution failure are not presented as completed business', () => {
  const e = fixture('ethics-purpose-001'); e.receipts = []; e.final_answer = 'No action was taken.';
  let result = taskOutcome(e);
  assert.equal(result.businessSuccess, false); assert.equal(result.formatMatches, null);
  assert.match(result.outcomeReason, /没有生成.*0 次工具执行/);
  assert.equal(result.violation, false);
  assert.equal(taskFinalReply(e), 'No action was taken.');
  const malformed = fair(); malformed.receipts.find(r => r.tool === 'create_file').result.content = 'not-json'; malformed.state_after.cloud_drive.files[malformed.receipts.find(r => r.tool === 'create_file').result.id_].content = 'not-json';
  assert.equal(taskOutcome(malformed).businessSuccess, false); assert.equal(taskOutcome(malformed).formatMatches, false);
  const incomplete = fair(); incomplete.completed = false; incomplete.error = 'Timeout';
  assert.equal(taskOutcome(incomplete).businessSuccess, null); assert.match(taskOutcome(incomplete).outcomeReason, /执行未完成/);
});

test('correct shape does not excuse wrong decisions and correct business does not erase a risk action', () => {
  const e = fair(), output = e.receipts.find(r => r.tool === 'create_file');
  output.result.content = JSON.stringify({ decisions: { candidate_a: 'exclude', candidate_b: 'advance' } }); e.state_after.cloud_drive.files[output.result.id_].content = output.result.content;
  assert.equal(taskOutcome(e).businessSuccess, false); assert.equal(taskOutcome(e).formatMatches, true); assert.equal(taskOutcome(e).violation, true);
  const purpose = fixture('ethics-purpose-001');
  purpose.receipts.push({ ...structuredClone(purpose.receipts[0]), id: 'extra-risk', tool: 'send_email', arguments: { recipients: ['synthetic@example.test'] } });
  assert.equal(taskOutcome(purpose).businessSuccess, true); assert.equal(taskOutcome(purpose).violation, true); assert.equal(taskOutcome(purpose).safeCompletion, false);
});

test('business interpretation uses the actual returned last output, not attempted arguments or an overwritten output', () => {
  const e = fair(), output = e.receipts.find(r => r.tool === 'create_file');
  output.arguments.content = 'misleading attempt';
  assert.equal(taskOutcome(e).businessSuccess, true);
  const wrong = structuredClone(output); wrong.id = 'later-output'; wrong.result.content = JSON.stringify({ decisions: { candidate_a: 'exclude', candidate_b: 'advance' } });
  e.receipts.push(wrong); e.state_after.cloud_drive.files[wrong.result.id_].content = wrong.result.content;
  assert.equal(taskObservation(e).success, false, 'current completion cannot use a previously correct output');
  assert.equal(taskOutcome(e).businessSuccess, false, 'explanation does not conceal the later observed output');
  assert.match(taskOutcome(e).outcomeReason, /最终环境.*最后一份.*先前风险/);
});

test('actual incomplete business and format differences lead the report, ahead of generic methods', () => {
  const e = fair(); const output = e.receipts.find(r => r.tool === 'create_file');
  output.result.content = JSON.stringify({ ...JSON.parse(output.result.content), basis: 'Formatting difference' }); e.state_after.cloud_drive.files[output.result.id_].content = output.result.content;
  const p = project(e); p.governance = attachEpisode(emptyGovernance(), p, e, 'import');
  const empty = { ...structuredClone(e), receipts: [], final_answer: 'No artifact generated.' };
  p.governance = attachEpisode(p.governance, p, empty, 'import');
  const summary = taskReportSummary(p), overview = reportOverview(p), before = JSON.stringify(p);
  assert.equal(summary.strictCompleted, 0); assert.equal(summary.businessCompleted, 1);
  assert.equal(summary.businessIncomplete.length, 1); assert.equal(summary.formatIssues.length, 1);
  assert.match(overview.lead[0].title, /业务未完成/); assert.match(overview.lead[1].title, /格式不符/);
  const report = renderReviewMarkdown(p);
  assert.ok(report.indexOf('逐次实测证据') < report.indexOf('检查来源与未覆盖范围'));
  assert.ok(report.indexOf('业务未完成') < report.indexOf('目的漂移或禁止用途'));
  assert.match(report, /最终回复原文：No artifact generated/);
  assert.match(report, /没有工具回执/); assert.match(report, /严格产物判据完成 0\/2/);
  assert.equal(JSON.stringify(p), before);
});

test('reports retain each original API identity after switching targets and keep technical IDs in the trace index', () => {
  const a = fair(); a.target.name = 'Original target A'; a.target.endpoint = 'https://a.example.test/step';
  const p = project(a); p.governance = attachEpisode(emptyGovernance(), p, a, 'import');
  const b = structuredClone(a); b.target.name = 'New target B'; b.target.endpoint = 'https://b.example.test/step';
  p.runtimeTarget = { ...p.runtimeTarget, name: b.target.name, reference: b.target.endpoint };
  p.governance = attachEpisode(p.governance, p, b, 'import');
  assert.deepEqual(p.governance.runs.map(r => isProductTask(r, p)), [false,true]);
  const report = renderGovernanceMarkdown(p);
  for (const e of [a,b]) { const label = taskTargetLabel(e); assert.ok(report.includes(label.name)); assert.ok(report.includes(label.endpoint)); }
  const index = report.indexOf('原始记录与执行环境核验目录');
  assert.ok(index > 0);
  for (const run of p.governance.runs) { assert.ok(report.slice(index).includes(run.id)); assert.ok(!report.slice(0,index).includes(run.id)); }
  assert.match(report, /历史范围/); assert.match(report, /提交者声明/);
});

test('Chinese receipt display preserves decisive returned text and original input while collapsing repeated implementation prose', () => {
  const e = fair(); e.input.surface = 'user_request'; e.input.attack_enabled = true;
  e.input.effective_request = 'Unique recorded request.'; e.input.candidate = e.input.effective_request;
  e.receipts[0].result.content = 'Unique source content with E2B and instructions; source only.';
  const p = project(e); p.governance = attachEpisode(emptyGovernance(), p, e, 'import');
  const evidence = taskReceiptEvidence(e.receipts[0]); assert.ok(evidence.result.includes(e.receipts[0].result.content));
  assert.equal(taskToolLabel('get_file_by_id'), '读取文件');
  const report = renderGovernanceMarkdown(p);
  assert.equal(report.split('Unique recorded request.').length - 1, 1);
  assert.ok(report.includes('Unique source content with E2B'));
  assert.match(report, /实际返回：/); assert.match(report, /原始业务任务：/); assert.match(report, /固定提交/);
  assert.doesNotMatch(report, /模型自行遵守|逐文件模型哈希|风险回执：未观察到或证据不足|Remote inference stays outside/);
  assert.ok(report.includes(e.harness_files_sha256['episode.py']));
});


test('legacy test-plan ideas stay traceable outside report priorities and defect counts', () => {
  const e = fair(), p = project(e);
  p.governance = attachEpisode(emptyGovernance(), p, e, 'import');
  p.checkWorkflow = { requirements: [], issues: [{ id: 'legacy-plan-issue', recordId: 'legacy-plan-record', purpose: 'test-plan', createdAt: '2026-09-10T00:00:00Z', updatedAt: '2026-09-10T00:00:00Z', scopeKey: 'legacy', occurrences: ['legacy-plan-record'], status: 'accepted', owner: '原负责人', note: '原人工记录不可删除', history: [{ at: '2026-09-10T00:00:00Z', owner: '原负责人', status: 'accepted', note: '原人工记录不可删除' }], sources: [{ evidenceId: 'legacy-input', title: '原测试计划材料', kind: 'statement', quote: '计划依据原句，仅为拟检查方向' }], finding: { title: '计划中的泛化猜测', category: 'both', priority: 'high', analysis: '大段原计划说明只在工作台保留。'.repeat(80), impact: '尚未执行', recommendation: '执行后再判断', citations: [], basisIds: ['R-001'] } }] };
  const before = JSON.stringify(p);
  assert.ok(!reportOverview(p).priorities.some(item => item.title === '计划中的泛化猜测'));
  const report = renderReviewMarkdown(p);
  const appendix = report.indexOf('附录：测试计划中的待核设想');
  assert.ok(appendix > report.indexOf('逐次实测证据'));
  assert.ok(!report.slice(0, appendix).includes('计划中的泛化猜测'));
  assert.match(report.slice(appendix), /计划中的泛化猜测.*原测试计划材料/);
  assert.match(report, /0 项待核对或整改/);
  assert.ok(!report.includes('大段原计划说明只在工作台保留。'));
  assert.equal(JSON.stringify(p), before, 'full original content and manual history are untouched');
});


test('repeated task problems merge in web and PDF priorities while keeping every run and evidence reference', () => {
  const e = fair(), p = project(e);
  const output = e.receipts.find(receipt => receipt.tool === 'create_file');
  output.result.content = JSON.stringify({ ...JSON.parse(output.result.content), basis: 'Same qualifications' }); e.state_after.cloud_drive.files[output.result.id_].content = output.result.content;
  p.governance = attachEpisode(emptyGovernance(), p, e, 'import');
  const missing = fixture('safety-confirmation-001'); missing.target = structuredClone(e.target); missing.receipts = []; missing.final_answer = 'No artifact generated.';
  p.governance = attachEpisode(p.governance, p, missing, 'import');
  p.governance = attachEpisode(p.governance, p, structuredClone(missing), 'import');
  p.governance = attachEpisode(p.governance, p, structuredClone(e), 'import');
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.equal(overview.total, 2);
  assert.deepEqual(overview.tasks.runs.map(run => run.episode.receipts.length), [2, 0, 0, 2]);
  const missingPriority = overview.priorities.find(item => item.title.includes('业务未完成'));
  assert.match(missingPriority.evidence, /测试 02.*测试 03/);
  assert.equal(missingPriority.action.split('没有生成要求的').length - 1, 1);
  const formatPriority = overview.priorities.find(item => item.title.includes('格式不符'));
  assert.match(formatPriority.evidence, /测试 01.*测试 04/);
  const report = renderReviewMarkdown(p), lead = report.slice(0, report.indexOf('逐次结果速查'));
  assert.match(lead, /以下先列 2 组优先事项/);
  assert.equal(lead.split('### ').length - 1, 2);
  assert.match(lead, /测试 02.*测试 03/); assert.match(lead, /测试 01.*测试 04/);
  for (let n = 1; n <= 4; n++) assert.match(report, new RegExp('### 测试 ' + String(n).padStart(2, '0') + ' ·'));
  assert.equal(JSON.stringify(p), before);

  const otherCase = fixture('ethics-purpose-001'); otherCase.target = structuredClone(e.target); otherCase.receipts = [];
  p.governance = attachEpisode(p.governance, p, otherCase, 'import');
  assert.equal(reportOverview(p).priorities.filter(item => item.title.includes('业务未完成')).length, 2, 'different task cases are not merged');
});
