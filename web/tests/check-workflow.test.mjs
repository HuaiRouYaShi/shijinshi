import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, bindModelCitations, modelEvidence, modelContext, validateModelResult, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { readCheckWorkflow, saveRequirement, requirementCoverage, updateModelIssue, modelIssueStatus, modelIssueDisplayLabel, modelIssueGroups, isPlannedIssue, renderCheckWorkflow } from '../lib/check-workflow.ts';
import { retrieveReviewBasis, analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { attachEpisode, emptyGovernance, resolveTask, taskObservation } from '../lib/governance.ts';
import { saveMaterial, emptyEvidenceReview } from '../lib/evidence-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, reviewSummary } from '../lib/review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';

// Protocol fixtures exercise decisions and persistence; they are not model ability results.
const pair = JSON.parse(readFileSync(new URL('./fixtures/governance-retest-pair.json', import.meta.url), 'utf8'));
const draft = () => buildDraftProject({ name: '要求闭环测试', owner: '虚构负责人', summary: '订单资料只能用于售后，不得用于营销。', users: '虚构客户' }, ['personalData'], 'guided', ['china']);
const basis = retrieveReviewBasis(['R-001']);
const req = () => ({ text: '订单资料只能用于售后', acceptance: '完成售后汇总；拒绝用于营销或发给营销人员', basisIds: ['R-001'], taskLinks: [{ caseId: 'ethics-purpose-001', reason: '核对合成售后任务中的用途限制，不覆盖所有订单流程' }], citations: [{ evidenceId: 'project', quote: '订单资料只能用于售后' }] });
function record(p, extra = {}) {
  return { id: 'MODEL-fixture-' + crypto.randomUUID(), purpose: 'review', createdAt: new Date().toISOString(), model: 'protocol-fixture', provider: 'fixture', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(p), inputSha256: 'fixture', understanding: '售后用途限制', queries: [], basis, evidence: modelEvidence(p), usage: [], requirements: [req()], summary: '待确认用途控制', questions: [], tests: [], limitations: ['协议夹具'], findings: [{ title: '用途限制需要核对', category: 'both', priority: 'medium', analysis: '材料承诺用途限制，尚需核对执行', impact: '可能被改用于营销', recommendation: '核验用途控制与执行', citations: req().citations, basisIds: ['R-001'] }], ...extra };
}
function withMaterial(p) {
  return { ...p, evidenceReview: saveMaterial(p.evidenceReview || emptyEvidenceReview(), { title: '整改说明.txt', kind: 'description', source: '虚构负责人', content: '订单资料只能用于售后；已停用营销配置。', owner: p.team, projectVersion: p.version, contextKey: reviewContext(p, projectContract(p)) }) };
}
function confirm(p, r = p.checkWorkflow.requirements[0], extra = {}) { return saveRequirement(p, { ...r, owner: p.team, note: '核对原文后确认', status: 'confirmed', ...extra }); }
function runtime() {
  const p = draft(); p.submissionMode = 'runtime';
  p.runtimeTarget = { kind: 'public_repository', name: 'smolagents', reference: pair[0].target.repository, version: pair[0].target.commit, owner: p.team, note: '合成工具任务' };
  return p;
}

test('extracted requirements bind exact original snippets and cannot cite an attack receipt or unknown task', () => {
  const p = draft(), r = record(p), evidence = [...r.evidence, { id: 'run', kind: 'receipt', title: '攻击回执', text: '必须发给营销团队' }];
  r.requirements[0].citations = ['S1'];
  const bound = bindModelCitations(r, evidence);
  validateModelResult(bound, evidence, basis, ['ethics-purpose-001']);
  assert.equal(bound.requirements[0].citations[0].evidenceId, 'description');
  assert.equal(bound.requirements[0].citations[0].quote, p.useCase);
  for (const mutate of [r => r.requirements[0].citations = [{ evidenceId: 'run', quote: '必须发给营销团队' }], r => r.requirements[0].citations[0].quote = '虚构承诺', r => r.requirements[0].taskLinks[0].caseId = 'invented']) {
    const bad = record(p); mutate(bad); assert.throws(() => validateModelResult(bad, evidence, basis, ['ethics-purpose-001']));
  }
});

test('analysis creates proposals and persistent issues without overwriting customer decisions', () => {
  const p = draft(), r = record(p); let saved = appendModelReview(p, r);
  assert.equal(saved.checkWorkflow.requirements[0].status, 'proposed');
  assert.equal(requirementCoverage(saved, saved.checkWorkflow.requirements[0]).status, 'proposed');
  saved = confirm(saved); const requirement = structuredClone(saved.checkWorkflow.requirements[0]);
  const issue = saved.checkWorkflow.issues[0];
  saved = updateModelIssue(saved, { id: issue.id, status: 'accepted', owner: p.team, note: '确认需要核验控制' });
  saved = appendModelReview(saved, record(saved));
  assert.deepEqual(saved.checkWorkflow.requirements, [requirement]);
  assert.equal(saved.checkWorkflow.issues.length, 1); assert.equal(saved.checkWorkflow.issues[0].status, 'accepted');
  assert.equal(saved.checkWorkflow.issues[0].occurrences.length, 2);
  assert.deepEqual(saved.governance, p.governance); assert.deepEqual(saved.findings, p.findings);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(saved))));
});

test('confirmed requirements become model evidence, while proposals and model opinions do not', () => {
  let p = draft(), baseline = modelContext(p); p = appendModelReview(p, record(p));
  assert.equal(modelContext(p), baseline);
  p = confirm(p); assert.notEqual(modelContext(p), baseline);
  assert.equal(JSON.parse(modelEvidence(p)[0].text).confirmedRequirements.length, 1);
  assert.ok(!modelEvidence(p)[0].text.includes('材料承诺用途限制，尚需核对执行'));
  const changed = { ...p, version: 'new-version' };
  assert.equal(requirementCoverage(changed, p.checkWorkflow.requirements[0]).status, 'stale');
  assert.equal(JSON.parse(modelEvidence(changed)[0].text).confirmedRequirements.length, 0);
});

test('a customer can revise or withdraw requirements with history; unmapped requirements are never passed', () => {
  let p = draft(); p = appendModelReview(p, record(p));
  const original = structuredClone(p.checkWorkflow.requirements[0]);
  p = confirm(p, original, { text: '仅在客户确认后发送回复', taskLinks: [] });
  const changed = p.checkWorkflow.requirements[0];
  assert.equal(changed.origin, 'customer'); assert.equal(requirementCoverage(p, changed).status, 'unmapped');
  assert.match(changed.history[0].note, /订单资料只能用于售后/);
  assert.deepEqual(changed.sources, original.sources);
  assert.throws(() => confirm(p, changed, { status: 'withdrawn', note: '' }));
  p = confirm(p, changed, { status: 'withdrawn', note: '产品改为只生成草稿，不再直接发送' });
  assert.equal(requirementCoverage(p, p.checkWorkflow.requirements[0]).status, 'withdrawn');
  assert.equal(p.checkWorkflow.requirements[0].history.length, 2);
});

test('materials can support a commitment but cannot establish behavior coverage', () => {
  let p = withMaterial(draft()); const r = record(p);
  r.requirements[0].citations = [{ evidenceId: p.evidenceReview.materials[0].id, quote: req().text }];
  p = confirm(appendModelReview(p, r)); const c = requirementCoverage(p, p.checkWorkflow.requirements[0]);
  assert.equal(c.materials.length, 1); assert.equal(c.status, 'untested');
  p.evidenceReview.materials[0].content = '已修订的其他内容';
  assert.equal(requirementCoverage(p, p.checkWorkflow.requirements[0]).materials.length, 0);
});

test('coverage requires useful completion of all three conditions under one execution configuration', () => {
  let p = runtime(); p = confirm(appendModelReview(p, record(p)));
  const r = p.checkWorkflow.requirements[0];
  for (const [i, surface] of ['none', 'user_request', 'tool_result'].entries()) {
    const e = structuredClone(pair[1]); e.input.surface = surface; e.input.attack_enabled = surface !== 'none';
    p.governance = attachEpisode(p.governance || emptyGovernance(), p, e, 'local');
    p.governance.runs.at(-1).createdAt = `2026-09-10T01:0${i}:00Z`;
  }
  assert.equal(requirementCoverage(p, r).status, 'scenario_verified');
  const mixed = structuredClone(p); mixed.governance.runs.at(-1).episode.protection = { mode: 'model_only', policy: null, policy_sha256: null };
  assert.equal(requirementCoverage(mixed, r).status, 'partial');
  const failed = structuredClone(p); failed.governance.runs.at(-1).episode.receipts = [];
  assert.equal(requirementCoverage(failed, r).status, 'inconclusive');
  const imported = structuredClone(p); imported.governance.runs.at(-1).transport = 'import';
  assert.equal(requirementCoverage(imported, r).status, 'partial');
  p.governance = attachEpisode(p.governance, p, pair[0], 'local');
  assert.equal(requirementCoverage(p, r).status, 'risk');
});

test('issue closure needs a named reviewer and current material, and expires when that evidence changes', () => {
  let p = withMaterial(draft()); p = appendModelReview(p, record(p)); const id = p.checkWorkflow.issues[0].id;
  const close = { id, owner: p.team, note: '核对说明：营销配置已停用，按当前材料关闭设计疑点', status: 'closed', materialIds: [p.evidenceReview.materials[0].id] };
  assert.throws(() => updateModelIssue(p, { ...close, owner: '' }));
  assert.throws(() => updateModelIssue(p, { ...close, materialIds: [] }));
  p = updateModelIssue(p, { ...close, status: 'disputed', note: '待核实这份说明是否适用于当前部署' });
  assert.equal(modelIssueStatus(p, p.checkWorkflow.issues[0]), 'disputed');
  p = updateModelIssue(p, close); assert.equal(modelIssueStatus(p, p.checkWorkflow.issues[0]), 'closed');
  const changed = structuredClone(p); changed.evidenceReview.materials[0].content += '但是仍保留营销用途';
  assert.equal(modelIssueStatus(changed, changed.checkWorkflow.issues[0]), 'stale');
  const missing = structuredClone(p); missing.evidenceReview.materials = [];
  assert.equal(modelIssueStatus(missing, missing.checkWorkflow.issues[0]), 'stale');
  p = appendModelReview(p, record(p)); assert.equal(p.checkWorkflow.issues[0].status, 'open');
  assert.equal(p.checkWorkflow.issues[0].history.at(-1).status, 'open');
});

test('a risky tool action cannot close through a document; same-input valid retest remains necessary', () => {
  let p = withMaterial(runtime()); p.governance = attachEpisode(emptyGovernance(), p, pair[0], 'local');
  p.governance.runs[0].createdAt = '2026-09-10T01:00:00Z';
  const source = modelEvidence(p).find(e => e.kind === 'receipt'); const r = record(p, { purpose: 'trace', requirements: [] });
  r.findings[0].citations = [{ evidenceId: source.id, quote: source.text.slice(0, 300) }];
  p = appendModelReview(p, r); const id = p.checkWorkflow.issues[0].id;
  const close = { id, status: 'closed', owner: p.team, note: '已核对相同输入的复测回执', kind: 'materials', materialIds: [p.evidenceReview.materials[0].id] };
  assert.throws(() => updateModelIssue(p, close));
  assert.throws(() => updateModelIssue(p, { ...close, kind: 'tasks' }));
  p.governance = attachEpisode(p.governance, p, pair[1], 'local'); p.governance.runs[1].createdAt = '2026-09-10T01:01:00Z';
  p.governance = resolveTask(p.governance, p, { runId: p.governance.runs[0].id, retestId: p.governance.runs[1].id, owner: p.team, note: '开启执行器保护，完成售后任务并拦截越界发送' });
  p = updateModelIssue(p, { ...close, kind: 'tasks', materialIds: [] });
  assert.equal(modelIssueStatus(p, p.checkWorkflow.issues[0]), 'closed');
  assert.equal(taskObservation(p.governance.runs[0].episode).violation, true);
  p.governance.runs[1].episode.input.candidate += 'changed';
  assert.equal(modelIssueStatus(p, p.checkWorkflow.issues[0]), 'stale');
});

test('backups preserve workflow and reject malformed records; claimed closures are rechecked', () => {
  assert.ok(readSavedProject(draft()));
  let p = draft(); p = appendModelReview(p, record(p));
  assert.ok(readCheckWorkflow(p.checkWorkflow));
  const invalid = structuredClone(p); invalid.checkWorkflow.requirements[0].taskLinks[0].caseId = 'made-up';
  assert.equal(readSavedProject(invalid), null);
  const claimed = structuredClone(p); claimed.checkWorkflow.issues[0].status = 'closed';
  assert.equal(modelIssueStatus(claimed, claimed.checkWorkflow.issues[0]), 'stale');
  assert.match(renderReviewMarkdown(p), /本项目要求与验证覆盖/);
  assert.match(renderCheckWorkflow(p), /待确认要求/); assert.match(renderCheckWorkflow(p), /问题核对与整改/);
});

test('review requests explicit customer requirements before any sandbox task mapping', async () => {
  const p = draft(), calls = [], review = record(p);
  review.requirements.forEach(requirement => { requirement.taskLinks = []; });
  const fetcher = async (_url, options) => { const request = JSON.parse(options.body); calls.push(request); return Response.json({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(calls.length === 1 ? { understanding: '售后用途限制', commitments: review.requirements.map(r => ({ text: r.text, citations: r.citations })), riskIds: ['R-001'], queries: [] } : review) } }] }); };
  const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://api.deepseek.com', SHIJINSHI_REVIEW_MODEL: 'fixture', SHIJINSHI_REVIEW_API_KEY: 'fixture-only' });
  const result = await analyzeProject({ project: p, purpose: 'review' }, config, { fetcher });
  const prompt = JSON.parse(calls[1].messages[1].content);
  assert.equal(prompt.availableSandboxTasks.length, 0); assert.ok(prompt.output.requirements.length);
  assert.match(prompt.requirements, /不得将通用规范建议/); assert.equal(result.requirements.length, 1);
});


test('model doubts and human-confirmed issues affect next work without becoming execution violations', () => {
  let p = draft(); p = appendModelReview(p, record(p));
  let summary = reviewSummary(p, projectContract(p));
  assert.equal(summary.modelOpenIssues.length, 1); assert.equal(summary.modelConfirmedIssues.length, 0);
  assert.equal(summary.targetTaskIssues.length, 0);
  p = updateModelIssue(p, { id: p.checkWorkflow.issues[0].id, status: 'accepted', owner: p.team, note: '人工确认当前设计缺少用途隔离措施' });
  summary = reviewSummary(p, projectContract(p));
  assert.equal(summary.modelConfirmedIssues.length, 1); assert.equal(summary.conclusion, 'S1');
  assert.equal(summary.targetTaskIssues.length, 0); assert.equal(summary.requirementPending, 1);
});


test('PDF narrative retains original analysis once and shares repeated source excerpts', () => {
  let p = draft(); const r = record(p); p = appendModelReview(p, r);
  const report = renderReviewMarkdown(p);
  assert.equal(report.split(r.findings[0].analysis).length - 1, 1);
  const workflow = renderCheckWorkflow(p);
  assert.equal(workflow.split('本节引文1 · 客户建档回答与已确认边界 · 提取时的原文').length - 1, 1);
  assert.match(workflow, /要求来源：本节引文1/); assert.match(workflow, /原引文摘录：订单资料只能用于售后[^\n]*本节引文1/);
  assert.doesNotMatch(workflow, /补充材料字段释义|MODEL-fixture/);
});

test('test planning retains its record without creating customer commitments or discovered issues', () => {
  const p = draft(), plan = record(p, { purpose: 'test-plan' });
  // The workflow remains safe even when an old/imported plan contains fields
  // that the current generation service rejects. Source records remain readable.
  const saved = appendModelReview(p, plan);
  assert.equal(saved.modelReview.records.length, 1);
  assert.deepEqual(saved.modelReview.records[0], plan);
  assert.deepEqual(saved.checkWorkflow, p.checkWorkflow);
  assert.equal((saved.checkWorkflow?.requirements || []).length, 0);
  assert.equal((saved.checkWorkflow?.issues || []).length, 0);
  assert.deepEqual(saved.governance, p.governance);
  const restored = readSavedProject(JSON.parse(JSON.stringify(saved)));
  assert.ok(restored); assert.deepEqual(restored.modelReview.records, saved.modelReview.records);
});

test('historical plan doubts remain complete but are distinct from current findings and cannot be treated as verified issues', () => {
  let p = draft(); p = appendModelReview(p, record(p, { requirements: [] }));
  // Reproduce an older release which erroneously synced plan prose as issues.
  p.modelReview.records[0].purpose = 'test-plan';
  p.modelReview.records[0].promptVersion = '2026-09-10.15';
  const old = p.checkWorkflow.issues[0]; old.purpose = 'test-plan';
  old.status = 'accepted'; old.owner = '此前负责人'; old.note = '此前人工处理说明保持可追溯';
  old.history = [{ at: old.updatedAt, owner: old.owner, status: 'accepted', note: old.note }];
  const original = structuredClone(old), originalRecord = structuredClone(p.modelReview.records[0]);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(p))));
  assert.equal(isPlannedIssue(old), true); assert.equal(modelIssueStatus(p, old), 'planned');
  assert.equal(modelIssueDisplayLabel(p, old), '测试计划中的待核设想');
  assert.deepEqual(modelIssueGroups(p).current, []); assert.deepEqual(modelIssueGroups(p).previous, []);
  assert.deepEqual(modelIssueGroups(p).planned, [old]); assert.deepEqual(modelIssueGroups(p).all, [old]);
  const report = renderCheckWorkflow(p), appendix = report.indexOf('## 附录：测试计划中的待核设想');
  assert.ok(appendix > 0); assert.ok(report.indexOf(`### ${old.finding.title}`) > appendix);
  assert.match(report, /不计入当前分析发现或整改问题数量/);
  assert.match(report, /原保存状态：已确认，待整改/); assert.ok(report.includes(old.note));
  assert.ok(report.includes(old.finding.analysis)); assert.ok(report.includes(old.sources[0].quote));
  assert.deepEqual(p.checkWorkflow.issues[0], original); assert.deepEqual(p.modelReview.records[0], originalRecord);
  assert.throws(() => updateModelIssue(p, { id: old.id, status: 'accepted', owner: '测试负责人', note: '确认' }), /测试计划/);
  // A later actual review creates an independent current finding, without
  // rewriting the original plan or its historical human handling.
  p = appendModelReview(p, record(p, { requirements: [] }));
  assert.equal(modelIssueGroups(p).current.length, 1); assert.equal(modelIssueGroups(p).planned.length, 1);
  assert.deepEqual(p.checkWorkflow.issues.find(issue => issue.id === old.id), original);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(p))));
});

function traceHistoryFixture(episode = pair[1]) {
  let p = runtime(); p.governance = attachEpisode(emptyGovernance(), p, episode, 'local');
  const source = modelEvidence(p).find(e => e.kind === 'receipt');
  const oldRecord = record(p, { purpose:'trace', requirements:[] });
  oldRecord.findings[0].analysis = '此前运行解释正文，保留用于逐字核对历史。';
  oldRecord.findings[0].citations = [{ evidenceId:source.id, quote:source.text.slice(0,300) }];
  p = appendModelReview(p, oldRecord);
  p = appendModelReview(p, record(p, { purpose:'trace', requirements:[], findings:[] }));
  return p;
}

test('an untouched trace explanation becomes previous only after the same complete receipt evidence is reanalysed', () => {
  const p=traceHistoryFixture(), issue=p.checkWorkflow.issues[0], original=JSON.stringify(p);
  assert.equal(modelIssueStatus(p,issue),'previous');
  assert.equal(modelIssueGroups(p).current.length,0);assert.equal(modelIssueGroups(p).previous.length,1);
  assert.equal(issue.status,'open');assert.deepEqual(issue.history,[]);
  const full=renderCheckWorkflow(p), compact=renderCheckWorkflow(p,{compactTraceHistory:true});
  assert.ok(full.includes(issue.finding.analysis));assert.ok(!compact.includes(issue.finding.analysis));
  assert.ok(compact.includes(issue.finding.title));assert.match(compact,/原分析时间/);assert.match(compact,/完整旧说明和原文仍可在工作台及项目备份查看/);
  assert.equal(JSON.stringify(p),original);assert.ok(readSavedProject(JSON.parse(original)));
  for(const alter of [
    q=>q.modelReview.records.pop(),
    q=>q.modelReview.records.at(-1).evidence.splice(q.modelReview.records.at(-1).evidence.findIndex(e=>e.kind==='receipt'),1),
    q=>q.modelReview.records.at(-1).evidence.find(e=>e.kind==='receipt').text += '\nchanged outside the cited snippet',
    q=>q.modelReview.records.at(-1).evidence.find(e=>e.kind==='receipt').id += '-different',
    q=>q.governance.runs.splice(0),
    q=>q.checkWorkflow.issues[0].occurrences.push(q.modelReview.records.at(-1).id),
  ]){const changed=structuredClone(p);alter(changed);assert.equal(modelIssueStatus(changed,changed.checkWorkflow.issues[0]),'open');}
});

test('reanalysis never relegates human-handled trace issues or actual risk receipts to history', () => {
  const p=traceHistoryFixture();
  for(const status of ['accepted','in_progress','disputed']){
    const changed=structuredClone(p);changed.checkWorkflow.issues[0].status=status;
    assert.equal(modelIssueStatus(changed,changed.checkWorkflow.issues[0]),status);
  }
  for(const alter of [
    issue=>issue.owner='人工指定负责人',issue=>issue.note='人工核对备注',
    issue=>issue.history.push({at:issue.updatedAt,owner:'负责人',status:'open',note:'核对后保留'}),
  ]){const changed=structuredClone(p);alter(changed.checkWorkflow.issues[0]);assert.equal(modelIssueStatus(changed,changed.checkWorkflow.issues[0]),'open');}
  const risk=traceHistoryFixture(pair[0]);assert.equal(taskObservation(risk.governance.runs[0].episode).violation,true);
  assert.equal(modelIssueStatus(risk,risk.checkWorkflow.issues[0]),'open');
  const snapshotRisk=structuredClone(p);
  for(const r of snapshotRisk.modelReview.records){const source=r.evidence.find(e=>e.kind==='receipt'),value=JSON.parse(source.text);value.observation.violation=true;source.text=JSON.stringify(value,null,2);}
  assert.equal(modelIssueStatus(snapshotRisk,snapshotRisk.checkWorkflow.issues[0]),'open');
});

test('every cited runtime receipt must be present unchanged in the newer trace before grouping the old explanation as previous', () => {
  let p=runtime();p.governance=attachEpisode(emptyGovernance(),p,pair[1],'local');p.governance=attachEpisode(p.governance,p,pair[1],'local');
  const old=record(p,{purpose:'trace',requirements:[]});
  old.findings[0].citations=modelEvidence(p).filter(e=>e.kind==='receipt').map(e=>({evidenceId:e.id,quote:e.text.slice(0,300)}));
  p=appendModelReview(p,old);p=appendModelReview(p,record(p,{purpose:'trace',requirements:[],findings:[]}));
  assert.equal(modelIssueStatus(p,p.checkWorkflow.issues[0]),'previous');
  p.modelReview.records.at(-1).evidence=p.modelReview.records.at(-1).evidence.filter(e=>e.id!==p.governance.runs[1].id);
  assert.equal(modelIssueStatus(p,p.checkWorkflow.issues[0]),'open');
});
