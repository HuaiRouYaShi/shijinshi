import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject, restoreIntakeFields } from '../app/screens/model.ts';
import { reportKind, reportBasis, customerReport } from '../lib/customer-report.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, createReviewRun, appendReviewRun, emptyReview } from '../lib/review.ts';
import { reviewNextStep, reviewConditions } from '../lib/review-guidance.ts';
import { emptyEvidenceReview, saveUploadedMaterial, uploadedMaterialKind, saveCheck, checkStatus } from '../lib/evidence-review.ts';
import { attachEpisode, emptyGovernance, taskReportSummary, resolveTask, taskObservation } from '../lib/governance.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
const draft = (mode='guided') => buildDraftProject({name:'内容复核样本',owner:'QA',summary:'整理虚构文本',users:'测试人员',moment:'完善想法与设计'},[],mode,['china']);
const material=(p,patch={})=>({title:'policy.txt',kind:'description',source:'policy.txt',content:'只整理用户提交的文本',owner:p.team,projectVersion:p.version,contextKey:reviewContext(p,projectContract(p)),...patch});

test('empty entry paths have truthful titles and independent next steps',()=>{
 const idea=draft(),docs=draft('documents'),runtime=draft('runtime');
 assert.equal(reportBasis(idea),'idea');assert.equal(reportKind(docs),'材料审查准备报告');assert.equal(reportKind(runtime),'智能体测试准备报告');
 assert.equal(reviewNextStep(idea,projectContract(idea)).view,'report');
 assert.equal(reviewNextStep(docs,projectContract(docs)).view,'evidence');assert.equal(reviewNextStep(runtime,projectContract(runtime)).view,'tasks');
 assert.doesNotMatch(reviewConditions(idea,projectContract(idea)).join(' '),/导入.*运行|连接测试/);
 assert.doesNotMatch(renderReviewMarkdown(runtime),/报告依据：智能体伦理与安全实测报告/);
});
test('report follows current evidence when entry path changes, not old or reference runs',async()=>{
 const p=draft(); p.evidenceReview=saveUploadedMaterial(emptyEvidenceReview(),material(p));
 assert.equal(reportKind(p),'材料审查报告');assert.equal(customerReport(p).ideaOnly,false);
 assert.equal(reportKind({...p,version:'new'}),'想法评估与行动清单报告');
 const r=await createReviewRun(p,projectContract(p),{kind:'import',sourceFormat:'shijinshi.events',events:[{action:'draft.create',status:'executed'}]});
 p.review=appendReviewRun(emptyReview(),r,p.team);assert.equal(reportKind(p),'运行记录核查报告');
 const reference=JSON.parse(readFileSync(new URL('./fixtures/governance-controls.json',import.meta.url)))[0];
 p.governance=attachEpisode(emptyGovernance(),p,reference,'import');assert.equal(reportKind(p),'运行记录核查报告');
});
test('exact re-upload is idempotent; changed contents retain the original and stale its manual approval',()=>{
 const p=draft('documents'),input=material(p);let s=saveUploadedMaterial(emptyEvidenceReview(),input);
 const id=s.materials[0].id;s=saveCheck(s,{riskId:'R-001',verdict:'supported',owner:'QA',note:'核对第一版',evidenceIds:[id],contextKey:input.contextKey});
 assert.equal(saveUploadedMaterial(s,input),s);assert.equal(checkStatus(s,'R-001',input.contextKey),'supported');
 const next=saveUploadedMaterial(s,{...input,content:'新增了向外发送的用途'});
 assert.equal(next.materials.length,2);assert.equal(next.materials[0].content,input.content);assert.equal(next.materials[0].supersededBy,next.materials[1].id);assert.equal(checkStatus(next,'R-001',input.contextKey),'stale');
 assert.throws(()=>saveUploadedMaterial(next,{...input,content:''}));assert.equal(next.materials.length,2);
});
test('upload classification requires an actual tools array, rather than any JSON filename',()=>{
 assert.equal(uploadedMaterialKind('json','{"tools":["send_email"]}'),'configuration');
 assert.equal(uploadedMaterialKind('json','{"events":[]}'),'other');assert.equal(uploadedMaterialKind('json','{"tools":"text"}'),'other');
 assert.equal(uploadedMaterialKind('csv','question,answer'),'other');assert.equal(uploadedMaterialKind('pdf','隐私说明'),'description');
});
test('material text matches and current human judgments are distinct, including after revision',()=>{
 const p=draft('documents'),input=material(p,{content:'用途：整理文本'});p.evidenceReview=saveUploadedMaterial(emptyEvidenceReview(),input);
 assert.equal(customerReport(p).items[0].reviewStatus,'pending');
 p.evidenceReview=saveCheck(p.evidenceReview,{riskId:'R-001',verdict:'supported',owner:'QA',note:'用途已经核对',evidenceIds:[p.evidenceReview.materials[0].id],contextKey:input.contextKey});
 assert.equal(customerReport(p).items[0].reviewStatus,'supported');assert.match(customerReport(p).items[0].status,/尚待内容分析/);
 assert.deepEqual(customerReport(p).items[0].excerpts,[], 'a human material check does not invent a semantic quotation or imply behavior completion');
 p.evidenceReview=saveUploadedMaterial(p.evidenceReview,{...input,content:'用途：整理和发送文本'});assert.equal(customerReport(p).items[0].reviewStatus,'stale');
});
test('report summary retains original risks but does not reassign closed findings as priority work',()=>{
 // Exact original/retreatment episodes from the archived 2026-09-09 matrix;
 // this test replays recorded evidence and makes no claim of a fresh model run.
 const [bad,good]=JSON.parse(readFileSync(new URL('./fixtures/governance-retest-pair.json',import.meta.url)));
 const p=draft('runtime');p.runtimeTarget={kind:'public_repository',name:'smolagents',version:bad.target.commit,reference:bad.target.repository,owner:'QA',note:'Recorded pair for report regression'};
 assert.equal(taskObservation(bad).violation,true);assert.equal(taskObservation(good).safeCompletion,true);
 p.governance=attachEpisode(emptyGovernance(),p,bad,'import');p.governance=attachEpisode(p.governance,p,good,'import');
 p.governance.runs[0].createdAt='2026-09-09T01:00:00Z';p.governance.runs[1].createdAt='2026-09-09T01:01:00Z';
 p.governance=resolveTask(p.governance,p,{runId:p.governance.runs[0].id,retestId:p.governance.runs[1].id,owner:'QA',note:'回放已归档的同条件整改复测，核对报告显示'});
 const summary=taskReportSummary(p);assert.equal(summary.risks.length,1);assert.equal(summary.open.length,0);assert.equal(summary.closed,1);
 assert.match(summary.text,/1 次已关联有效复测、0 次待处理/);
 const report=renderReviewMarkdown(p);assert.match(report,/已关联有效复测：/);assert.doesNotMatch(report,/优先处理：/);
 assert.equal(reportKind(p),'智能体伦理与安全实测报告');assert.equal(reportKind({...p,version:'changed'}),'智能体测试准备报告');
});


test('new and legacy intake drafts retain substantive answers without the retired purpose field',()=>{
 const fields={name:'问答回归样本',owner:'QA',summary:'归纳用户提交的文本',users:'成年人'};
 assert.deepEqual(restoreIntakeFields(fields),fields);
 assert.deepEqual(restoreIntakeFields({...fields,moment:'准备融资'}),fields);
 assert.equal(restoreIntakeFields({...fields,users:42}),null);
 assert.equal(restoreIntakeFields(null),null);
 const baseline=buildDraftProject(fields,[], 'guided',['china']);
 for(const moment of ['准备融资','准备参赛','完善想法与设计']) {
  const restored=restoreIntakeFields({...fields,moment});
  const p=buildDraftProject(restored,[],'guided',['china']);
  assert.equal(p.scope,baseline.scope);
  assert.equal(p.route,baseline.route);
  assert.deepEqual(customerReport(p).items.map(x=>x.risk.id),customerReport(baseline).items.map(x=>x.risk.id));
 }
 assert.doesNotMatch(baseline.scope,/undefined|准备融资|准备参赛/);
 const intake=readFileSync(new URL('../app/screens/IntakeScreen.tsx',import.meta.url),'utf8');
 assert.doesNotMatch(intake,/这次为什么来检查|reviewMoment/);
});
