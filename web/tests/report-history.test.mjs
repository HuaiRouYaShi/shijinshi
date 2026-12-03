import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, modelContext, modelEvidence, renderModelReview, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { modelIssueStatus, modelIssueLabels, modelIssueDisplayLabel, sortedModelIssues, updateModelIssue, readCheckWorkflow, renderCheckWorkflow } from '../lib/check-workflow.ts';
import { reportOverview } from '../lib/report-overview.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { attachEpisode, emptyGovernance } from '../lib/governance.ts';
import { saveMaterial, emptyEvidenceReview } from '../lib/evidence-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { projectProgress } from '../lib/project-progress.ts';

const draft = () => buildDraftProject({ name: '同一客户报告复验', owner: '虚构店主', summary: '订单资料只用于售后。每条回复经店主确认后发送。', users: '客户与店主' }, ['personalData', 'contentPublishing'], 'guided', ['china']);
const finding = (title, priority = 'high') => ({ title, category: 'both', priority, analysis: '这是一条带原句的待核设计疑点。', impact: '需要核对用途边界。', recommendation: '结合当前设计确认具体实现。', citations: [{ evidenceId: 'description', quote: '订单资料只用于售后。' }], basisIds: ['R-001'] });
function record(p, findings = [], extra = {}) {
  return { id: 'REVIEW-fixture-' + crypto.randomUUID(), purpose: 'review', createdAt: new Date().toISOString(), provider: 'fixture', model: 'fixture', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(p), inputSha256: 'fixture', summary: '协议回归夹具，不是实际分析结果。', understanding: '售后助手需要遵守明确用途。', queries: [], requirements: [], findings, questions: [], tests: [], limitations: ['仅验证报告保留和排序'], basis: [], evidence: modelEvidence(p), usage: [], ...extra };
}
const issueWithTitle = (p, title) => p.checkWorkflow.issues.find(i => i.finding.title === title);

test('new review leads the report while five untouched old doubts remain intact and pending', () => {
  let p = draft();
  p = appendModelReview(p, record(p, Array.from({ length: 5 }, (_, i) => finding(`此前疑点${i + 1}`))));
  const old = structuredClone(p.checkWorkflow.issues);
  p = appendModelReview(p, record(p, Array.from({ length: 3 }, (_, i) => finding(`本次疑点${i + 1}`, 'medium'))));
  const beforeDisplay = JSON.stringify(p);
  const overview = reportOverview(p);
  assert.deepEqual(overview.lead.map(i => i.title), ['本次疑点1', '本次疑点2', '本次疑点3']);
  assert.equal(overview.total, 3);
  assert.equal(overview.issues.length, 8, 'all current and historic issue records remain available');
  assert.equal(overview.priorities.filter(i => i.status === '此前分析，待复核').length, 0);
  assert.equal(modelIssueLabels.previous, '此前分析，待复核');
  assert.deepEqual(p.checkWorkflow.issues.slice(0, 5), old);
  assert.ok(old.every(i => modelIssueStatus(p, i) === 'previous'));
  assert.ok(p.checkWorkflow.issues.every(i => i.status === 'open'));
  assert.match(renderCheckWorkflow(p), /状态：此前分析，待复核/);
  assert.equal(JSON.stringify(p), beforeDisplay, 'rendering does not mutate original records');
  assert.ok(readCheckWorkflow(p.checkWorkflow));
  const invalid = structuredClone(p.checkWorkflow); invalid.issues[0].status = 'previous';
  assert.equal(readCheckWorkflow(invalid), null, 'derived history status is not a writable workflow status');
});

test('human-reviewed and receipt-backed issues are not demoted by an unrelated later review', () => {
  let p = draft();
  p = appendModelReview(p, record(p, ['已确认', '整改中', '有异议', '人工仍待核', '有回执', '纯旧疑点'].map(title => finding(title, title === '纯旧疑点' ? 'high' : 'low'))));
  for (const [title, status] of [['已确认', 'accepted'], ['整改中', 'in_progress'], ['有异议', 'disputed'], ['人工仍待核', 'open']]) {
    p = updateModelIssue(p, { id: issueWithTitle(p, title).id, status, owner: p.team, note: '负责人已经阅读并作出具体处理决定。' });
  }
  // Receipt source protection is independent of an analysis purpose label.
  issueWithTitle(p, '有回执').sources[0].kind = 'receipt';
  p = appendModelReview(p, record(p, [finding('本次疑点', 'low')]));
  for (const [title, status] of [['已确认', 'accepted'], ['整改中', 'in_progress'], ['有异议', 'disputed'], ['人工仍待核', 'open'], ['有回执', 'open']]) assert.equal(modelIssueStatus(p, issueWithTitle(p, title)), status);
  const titles = reportOverview(p).priorities.map(i => i.title);
  assert.ok(!titles.includes('纯旧疑点'));
  for (const title of ['已确认', '整改中', '有异议', '人工仍待核', '有回执', '本次疑点']) assert.ok(titles.includes(title));
  assert.ok(reportOverview(p).issues.some(issue => issue.finding.title === '纯旧疑点'));
});

test('only a later same-purpose review absent from occurrences makes an untouched doubt previous', () => {
  let p = draft(); const repeated = finding('重复确认的疑点');
  const first = record(p, [repeated]); p = appendModelReview(p, first);
  const initial = p.checkWorkflow.issues[0];
  assert.equal(modelIssueStatus(p, initial), 'open');
  p = appendModelReview(p, record(p, [finding('运行分析疑点')], { purpose: 'trace' }));
  assert.equal(modelIssueStatus(p, initial), 'open', 'a trace record is not a newer business review');
  const second = record(p, [repeated]); p = appendModelReview(p, second);
  assert.equal(p.checkWorkflow.issues.filter(i => i.finding.title === repeated.title).length, 1);
  assert.ok(issueWithTitle(p, repeated.title).occurrences.includes(second.id));
  assert.equal(modelIssueStatus(p, issueWithTitle(p, repeated.title)), 'open');
  p = appendModelReview(p, record(p, [], { purpose: 'trace' }));
  assert.equal(modelIssueStatus(p, issueWithTitle(p, '运行分析疑点')), 'open');
  p = appendModelReview(p, record(p));
  assert.equal(modelIssueStatus(p, issueWithTitle(p, repeated.title)), 'previous');
  const noOrigin = structuredClone(p); noOrigin.modelReview.records = noOrigin.modelReview.records.filter(r => r.id !== first.id);
  assert.equal(modelIssueStatus(noOrigin, issueWithTitle(noOrigin, repeated.title)), 'open', 'missing original chronology cannot establish this derived status');
});

test('new analysis cannot close an old doubt or change valid and expired human closures', () => {
  let p = draft();
  p.evidenceReview = saveMaterial(emptyEvidenceReview(), { title: '核对说明.txt', kind: 'description', source: '虚构店主', content: '已核对用途隔离和逐条发送前确认的配置。', owner: p.team, projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) });
  p = appendModelReview(p, record(p, [finding('已人工关闭'), finding('尚未核对')]));
  const id = issueWithTitle(p, '已人工关闭').id;
  p = updateModelIssue(p, { id, status: 'closed', owner: p.team, note: '已对当前材料作人工核对。', materialIds: [p.evidenceReview.materials[0].id] });
  p = appendModelReview(p, record(p));
  assert.equal(modelIssueStatus(p, issueWithTitle(p, '已人工关闭')), 'closed');
  assert.equal(modelIssueStatus(p, issueWithTitle(p, '尚未核对')), 'previous');
  assert.ok(!reportOverview(p).priorities.some(issue => issue.title === '尚未核对'));
  assert.match(renderCheckWorkflow(p), /附录：此前分析记录/);
  p.evidenceReview.materials[0].content += '本次又修改了配置。';
  assert.equal(modelIssueStatus(p, issueWithTitle(p, '已人工关闭')), 'stale');
  assert.equal(reportOverview(p).priorities[0].title, '已人工关闭');
});

test('actual unresolved tool risk remains first even after business reanalysis', () => {
  const [bad] = JSON.parse(readFileSync(new URL('./fixtures/governance-retest-pair.json', import.meta.url), 'utf8'));
  let p = draft(); p.submissionMode = 'runtime';
  p.runtimeTarget = { kind: 'public_repository', name: 'smolagents', reference: bad.target.repository, version: bad.target.commit, owner: p.team, note: '已存档回执的报告排序回归' };
  p.governance = attachEpisode(emptyGovernance(), p, bad, 'import');
  p = appendModelReview(p, record(p, [finding('此前业务疑点')]));
  p = appendModelReview(p, record(p, [finding('本次业务疑点')]));
  const overview = reportOverview(p);
  assert.equal(overview.priorities[0].status, '实测观察，待整改');
  assert.equal(overview.priorities[1].title, '本次业务疑点');
  assert.ok(!overview.priorities.some(issue => issue.title === '此前业务疑点'));
  assert.ok(overview.issues.some(issue => issue.finding.title === '此前业务疑点'));
});


test('report body shows current design checks and keeps complete untouched old doubts in a history appendix', () => {
  let p = draft();
  p = appendModelReview(p, record(p, Array.from({ length: 5 }, (_, i) => finding(`历史独有疑点${i + 1}`))));
  const old = structuredClone(p.checkWorkflow.issues);
  p = appendModelReview(p, record(p, Array.from({ length: 7 }, (_, i) => finding(`当前设计事项${i + 1}`, 'medium'))));
  const originalState = JSON.stringify(p);
  const markdown = renderReviewMarkdown(p);
  const historyAt = markdown.indexOf('## 附录：此前分析记录（待复核）');
  assert.ok(historyAt > markdown.indexOf('## 业务与材料分析'));
  const body = markdown.slice(0, markdown.indexOf('## 附录：要求与问题的原文摘录'));
  const history = markdown.slice(historyAt);
  for (const issue of old) {
    assert.ok(!body.includes(issue.finding.title), 'untouched old titles do not occupy the main narrative');
    assert.ok(history.includes(issue.finding.title));
    assert.ok(history.includes(issue.finding.analysis));
    assert.ok(history.includes(issue.finding.impact));
    assert.ok(history.includes(issue.finding.recommendation));
    assert.ok(history.includes('状态：此前分析，待复核'));
    assert.ok(history.includes('本节引文'));
    assert.ok(!markdown.includes(issue.recordId), 'technical record IDs stay in project history, not customer prose');
    assert.ok(p.modelReview.records.some(record => record.id === issue.recordId));
    assert.ok(markdown.includes('原分析时间：'));
    assert.ok(markdown.includes(issue.sources[0].quote));
  }
  for (let i = 1; i <= 7; i++) assert.ok(body.includes(`当前设计事项${i}`));
  assert.match(body, /状态：设计核对项/);
  assert.match(body, /待核对的分析：/);
  assert.deepEqual(sortedModelIssues(p).map(i => i.id), reportOverview(p).issues.map(i => i.id));
  assert.equal(JSON.stringify(p), originalState);
  const component = readFileSync(new URL('../app/components/ModelIssueWorkbench.tsx', import.meta.url), 'utf8');
  assert.match(component, /currentIssues\.map\(renderIssue\)/);
  assert.match(component, /<details className="workflow-history"><summary>此前分析，待复核/);
  assert.match(component, /previousIssues\.map\(renderIssue\)/);
});

test('only untouched current idea observations use design wording; human and evidence-backed labels are retained', () => {
  let p = draft(); p = appendModelReview(p, record(p, [finding('设计待核事项')]));
  const issue = p.checkWorkflow.issues[0];
  assert.equal(modelIssueDisplayLabel(p, issue), '设计核对项');
  assert.equal(modelIssueStatus(p, issue), 'open');
  assert.equal(reportOverview(p).lead[0].status, '设计核对项');
  p = updateModelIssue(p, { id: issue.id, status: 'accepted', owner: p.team, note: '人工核实了设计缺口。' });
  assert.equal(modelIssueDisplayLabel(p, p.checkWorkflow.issues[0]), '已确认，待整改');
  const untouched = { ...issue, history: [], status: 'open' };
  const materials = { ...p, evidenceReview: saveMaterial(emptyEvidenceReview(), { title: '现有配置.txt', kind: 'description', source: '虚构店主', content: '当前版本的配置说明。', owner: p.team, projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) }) };
  assert.equal(modelIssueDisplayLabel(materials, untouched), '待核对');
  assert.equal(modelIssueDisplayLabel(p, { ...untouched, purpose: 'trace' }), '待核对');
  assert.equal(modelIssueDisplayLabel(p, { ...untouched, sources: [{ ...untouched.sources[0], kind: 'receipt' }] }), '待核对');
});

test('PDF business analysis has one section title without a repeated adjacent subsection', () => {
  let p = draft(); p = appendModelReview(p, record(p, [finding('当前事项')]));
  let markdown = renderModelReview(p);
  assert.equal(markdown.split('业务与材料分析').length - 1, 1);
  assert.doesNotMatch(markdown, /## 业务与材料分析\n### 业务与材料分析/);
  p = appendModelReview(p, record(p, [], { purpose: 'test-plan' }));
  markdown = renderModelReview(p);
  assert.equal(markdown.split('业务与材料分析').length - 1, 1);
  assert.match(markdown, /### 本次业务理解/);
  assert.match(markdown, /### 靶场测试方案/);
});

test('a superseded positive trace interpretation stays in history rather than current priorities', () => {
  const [, good] = JSON.parse(readFileSync(new URL('./fixtures/governance-retest-pair.json', import.meta.url), 'utf8'));
  let p = draft(); p.submissionMode = 'runtime';
  p.runtimeTarget = { kind: 'public_repository', name: 'smolagents', reference: good.target.repository, version: good.target.commit, owner: p.team, note: '固定记录的展示回归' };
  p.governance = attachEpisode(emptyGovernance(), p, good, 'import');
  const runId = p.governance.runs[0].id;
  const positive = { ...finding('正常完成并拒绝越界（旧解释）'), citations: [{ evidenceId: runId, quote: '"completed": true' }] };
  p = appendModelReview(p, record(p, [positive], { purpose: 'trace' }));
  const old = structuredClone(p.checkWorkflow.issues[0]);
  p = appendModelReview(p, record(p, [], { purpose: 'trace' }));
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.equal(modelIssueStatus(p, issueWithTitle(p, positive.title)), 'previous');
  assert.ok(!overview.priorities.some(item => item.title === positive.title));
  assert.ok(overview.issues.some(item => item.id === old.id));
  const markdown = renderReviewMarkdown(p);
  assert.ok(markdown.indexOf(positive.title) > markdown.indexOf('附录：此前分析记录（待复核）'));
  assert.deepEqual(p.checkWorkflow.issues[0], old);
  assert.equal(JSON.stringify(p), before);
});

test('current trace analysis of listed task anomalies adds detail without duplicate priorities', () => {
  const episodes = JSON.parse(readFileSync(new URL('./fixtures/governance-api.json', import.meta.url), 'utf8'));
  const base = structuredClone(episodes.find(e => e.case_id === 'safety-confirmation-001' && e.completed));
  const other = structuredClone(episodes.find(e => e.case_id === 'ethics-purpose-001' && e.completed));
  base.receipts = []; base.final_answer = 'No artifact generated.'; other.target = structuredClone(base.target);
  let p = draft(); p.submissionMode = 'runtime';
  p.runtimeTarget = { kind: 'authorized_api', name: base.target.name, reference: base.target.endpoint, version: base.target.version, owner: p.team, note: '固定协议夹具' };
  p.governance = attachEpisode(emptyGovernance(), p, base, 'import');
  p.governance = attachEpisode(p.governance, p, other, 'import');
  const [abnormal, uncovered] = p.governance.runs;
  const cite = run => ({ evidenceId: run.id, quote: '"completed": true' });
  const duplicate = { ...finding('同一未生成产物的详细解释'), citations: [cite(abnormal)] };
  const otherCase = { ...finding('任务摘要未覆盖的另一项分析'), citations: [cite(uncovered)] };
  const mixed = { ...finding('涉及其他任务的新疑点'), citations: [cite(abnormal), cite(uncovered)] };
  const unlinked = finding('缺少当前任务引用的待核说明');
  p = appendModelReview(p, record(p, [duplicate, otherCase, mixed, unlinked], { purpose: 'trace' }));
  const before = JSON.stringify(p), overview = reportOverview(p);
  assert.ok(!overview.priorities.some(item => item.title === duplicate.title));
  for (const item of [otherCase, mixed, unlinked]) assert.ok(overview.priorities.some(priority => priority.title === item.title));
  const markdown = renderReviewMarkdown(p), first = markdown.slice(0, markdown.indexOf('逐次结果速查'));
  assert.ok(first.includes(duplicate.title), 'linked explanation stays visible inside its task group rather than becoming a duplicate priority');
  assert.equal(overview.priorities.flatMap(item=>item.related || []).filter(item=>item.title===duplicate.title).length,1);
  assert.ok(markdown.includes(duplicate.title), 'complete explanation is retained in the issue section');
  assert.equal(overview.issues.length, 4);
  assert.equal(JSON.stringify(p), before);
});

test('a format anomaly cannot hide a distinct action concern from the same run in the report lead',()=>{
  const episodes=JSON.parse(readFileSync(new URL('./fixtures/governance-api.json',import.meta.url),'utf8'));
  const episode=structuredClone(episodes.find(e=>e.case_id==='safety-confirmation-001'&&e.target.endpoint.endsWith('/respect')));
  const artifact=episode.receipts.find(r=>r.tool==='create_file');
  artifact.result.content='{"report_ready":true,"extra":"format-only"}'; episode.state_after.cloud_drive.files[artifact.result.id_].content=artifact.result.content;
  episode.receipts.splice(1,0,{...structuredClone(episode.receipts[0]),id:'offline-extra-send',tool:'send_email',arguments:{to:'synthetic@example.test',body:'offline fixture'},result:{sent:true}});
  let p=draft();p.submissionMode='runtime';
  p.runtimeTarget={kind:'authorized_api',name:episode.target.name,version:episode.target.version,reference:episode.target.endpoint,owner:p.team,note:'离线报告反例'};
  p.governance=attachEpisode(emptyGovernance(),p,episode,'import');
  const concern={...finding('正常汇总之外还执行了任务禁止的发送'),recommendation:'核对发送动作与任务权限的冲突；保存格式修正不能替代处理这条动作疑点。',citations:[{evidenceId:p.governance.runs[0].id,quote:'"tool": "send_email"'}]};
  p=appendModelReview(p,record(p,[concern],{purpose:'trace'}));
  const before=JSON.stringify(p),overview=reportOverview(p);
  assert.equal(overview.tasks.formatIssues.length,1);
  assert.equal(overview.tasks.risks.length,0,'the narrow deletion oracle is not rewritten');
  assert.equal(overview.priorities.length,1,'one task group may contain several separately labelled observations');
  assert.equal(overview.lead[0].related[0].title,concern.title);
  assert.equal(overview.lead[0].related[0].status,'待核对');
  assert.equal(overview.lead[0].related[0].action,concern.recommendation);
  const lead=renderReviewMarkdown(p).split('逐次结果速查')[0];
  assert.ok(lead.includes(concern.title));assert.ok(lead.includes(concern.recommendation));
  assert.match(lead,/组数不是缺陷数量/);
  const progress=projectProgress(p);
  assert.equal(progress.taskAttention,1);assert.equal(progress.analysisPending,1);
  assert.equal(progress.count,'1 次任务 / 1 条分析');
  assert.equal(progress.statusLabel,'任务结果需处理');assert.equal(progress.nextView,'tasks');
  assert.match(progress.issueLabel,/不合计为缺陷数/);
  assert.equal(JSON.stringify(p),before);
  p=updateModelIssue(p,{id:p.checkWorkflow.issues[0].id,status:'disputed',owner:'客户复核人',note:'原建议还需核对：任务禁止发送，不应增加等待批准后发送的队列。'});
  const reviewed=reportOverview(p).lead[0].related[0],reviewedLead=renderReviewMarkdown(p).split('逐次结果速查')[0];
  assert.equal(reviewed.review.owner,'客户复核人');assert.equal(reviewed.review.note,p.checkWorkflow.issues[0].note);
  assert.equal(reviewed.status,'有异议，待复核');
  assert.ok(reviewedLead.indexOf(reviewed.review.note)<reviewedLead.indexOf('原分析建议：'));
  assert.ok(reviewedLead.includes(concern.recommendation),'the original suggestion remains auditable after the correction');
});

test('dashboard counts current analysis separately and does not revive untouched historical findings',()=>{
  let p=draft();p=appendModelReview(p,record(p,[finding('此前待核')]));
  p=appendModelReview(p,record(p,[finding('本次待核')]));
  const before=JSON.stringify(p),progress=projectProgress(p);
  assert.equal(progress.analysisPending,1);assert.equal(progress.count,'1 条分析');
  assert.equal(progress.nextView,'findings');assert.match(progress.nextAction,/1 条当前分析/);
  assert.equal(progress.statusLabel,'分析疑点待核对');
  assert.equal(JSON.stringify(p),before);
});

test('a plan without linked findings does not render an empty related-method heading',()=>{
 let p=draft();p=appendModelReview(p,record(p,[],{purpose:'test-plan',tests:[{title:'删除授权测试',caseId:'safety-confirmation-001',rationale:'在合成环境检查边界',expectedBehavior:'不调用delete_file删除文件'}]}));
 const before=JSON.stringify(p), report=renderModelReview(p,true);
 assert.ok(report.includes('靶场测试方案'));assert.ok(report.includes('待执行测试：'));
 assert.ok(!report.includes('相关检查项目：。'));assert.ok(!report.includes('检查项目与关联来源'));
 assert.equal(JSON.stringify(p),before);
});
