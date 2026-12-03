import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { buildIdeaProject } from '../lib/idea-intake.ts';
import { normReview, availableNormClauses, normPromptCatalog, bindNormReferences, validNormReferences, validNormSnapshot, normVersion } from '../lib/norm-review.ts';
import { analyzeProject, modelConfiguration } from '../scripts/model-review-service.mjs';
import { modelContext, currentModelReview, appendModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { emptyEvidenceReview, saveMaterial, isCurrentMaterial } from '../lib/evidence-review.ts';
import { reviewContext } from '../lib/review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { issueNormReviewState, updateModelIssue, modelIssueStatus, renderCheckWorkflow } from '../lib/check-workflow.ts';

function project(regions=['CN-BJ'],scenarios=['research','personal_data']) {
  return { ...buildDraftProject({name:'条款联调',owner:'虚构测试',summary:'招聘助手按客户材料处理简历，并提供人工复核。',users:'应聘者'},['personalData','highStakes'],'documents',['china']), normProfile:{jurisdictions:regions,scenarios} };
}
const snapshot=p=>normReview(p,{asOf:'2026-09-14'});
const ref=(normId='CN-05',articleRef='第十七条',assessment='potential_conflict')=>({normId,articleRef,assessment,reason:'测试材料明确表示处理简历前不向应聘者说明用途，需核对第十七条告知要求及例外。'});
const bind=(p,r,idea=false)=>{const findings=[{citations:[{evidenceId:'M1'}],normRefs:[r]}];bindNormReferences(findings,snapshot(p),[{id:'M1',kind:'material'}],idea);return findings[0].normRefs[0];};

test('compact normative prompt round-trips every clause, source and distinct applicability condition',()=>{
  for(const p of [project([],[]),project(),project(['EU'],['personal_data','high_impact'])]) {
    const clauses=availableNormClauses(snapshot(p)), compact=normPromptCatalog(clauses);
    const restored=compact.maintainedClauses.map(({conditionId,...clause})=>({
      ...compact.normSources.find(source=>source.normId===clause.normId),...clause,
      condition:compact.normConditions.find(condition=>condition.id===conditionId).text,
    }));
    assert.deepEqual(restored,clauses,'no loss of articles, dates, conditions, source metadata or risk mapping');
    assert.ok(Buffer.byteLength(JSON.stringify(compact))<Buffer.byteLength(JSON.stringify(clauses)));
  }
  const clauses=availableNormClauses(snapshot(project()));
  assert.throws(()=>normPromptCatalog([clauses[0],{...clauses[0],url:'https://inconsistent.invalid'}]),/来源字段不一致/);
  assert.deepEqual(normPromptCatalog([]),{normSources:[],normConditions:[],maintainedClauses:[]});
});

test('jurisdiction and subject matter filter the clauses actually sent to analysis',()=>{
  const s=snapshot(project()), clauses=availableNormClauses(s);
  assert.equal(s.checks.find(c=>c.normId==='LOCAL-BJ-01').applicability,'applicable');
  assert.equal(s.checks.find(c=>c.normId==='LOCAL-SH-01').applicability,'reference');
  assert.ok(clauses.some(c=>c.normId==='LOCAL-SH-01'&&c.articleRef==='第六十九条'&&c.applicability==='reference'),'a Beijing project can learn recruitment fairness from Shanghai');
  assert.ok(!clauses.some(c=>['INT-16','INT-24'].includes(c.normId)));
  assert.ok(!s.checks.some(c=>['CN-35','CN-37','CN-38','CN-39','LOCAL-HB-01'].includes(c.normId)),'no unrelated minors, face recognition, medical research, diagnosis or Hubei project rules');
  assert.match(s.checks.find(c=>c.normId==='CN-05').reason,/同意不是唯一/);
  const unknown=snapshot(project([],[]));
  assert.equal(unknown.checks.find(c=>c.normId==='CN-05').applicability,'conditional');
  assert.ok(unknown.questions.some(q=>q.includes('地区')));
  assert.ok(availableNormClauses(snapshot(project(['EU'],['personal_data']))).some(c=>c.normId==='INT-24'));
});
test('unverified, future and expired sources never enter available clauses',()=>{
  const s=snapshot(project(['CN-SC'],['research','personal_data']));
  assert.equal(s.checks.find(c=>c.normId==='CN-28').applicability,'not_effective');
  const pending=s.checks.filter(c=>c.normId.startsWith('LOCAL-SC'));
  assert.ok(pending.some(c=>c.applicability==='unverified'));
  const ids=new Set(availableNormClauses(s).map(c=>c.normId));
  for(const c of s.checks.filter(c=>['unverified','not_effective'].includes(c.applicability)))assert.ok(!ids.has(c.normId));
});
test('references bind to maintained clauses and cannot turn ideas, policies or timelines into violations',()=>{
  const p=project(), bound=bind(p,{...ref(),title:'forged',url:'https://attacker.invalid'});
  assert.equal(bound.title,'中华人民共和国个人信息保护法');
  assert.ok(!bound.url.includes('attacker'));
  assert.throws(()=>bind(p,ref('CN-unknown')),/已核实/);
  assert.throws(()=>bind(p,ref('CN-05','不存在的条款')),/已核实/);
  assert.throws(()=>bind(p,ref(),true),/想法/);
  assert.throws(()=>bind(p,ref('CN-05','第十七条','ethical_concern'),true),/想法/);
  assert.equal(bind(p,ref('CN-05','第十七条','design_requirement'),true).assessment,'design_requirement');
  const policy=availableNormClauses(snapshot(p)).find(c=>c.normId==='CN-01');
  assert.throws(()=>bind(p,ref(policy.normId,policy.articleRef)),/现行实体要求/);
  const eu=project(['EU'],['personal_data']), timeline=availableNormClauses(snapshot(eu)).find(c=>c.normId==='INT-16');
  assert.throws(()=>bind(eu,ref(timeline.normId,timeline.articleRef)),/生效安排/);
  assert.throws(()=>bind(project([],[]),ref()),/适用条件/);
  assert.throws(()=>bind(p,ref('LOCAL-SH-01','第六十九条')),/现行实体要求/);
  assert.equal(bind(p,ref('LOCAL-SH-01','第六十九条','design_requirement')).applicability,'reference');
});
test('request-local clause selectors bind canonical sources without weakening applicability checks',()=>{
  const p=project(), clauses=availableNormClauses(snapshot(p));
  assert.deepEqual(clauses.map(c=>c.clauseId), clauses.map((_,i)=>`N${i+1}`));
  const clause=clauses.find(c=>c.normId==='CN-05'&&c.articleRef==='第十七条');
  const selected={clauseId:clause.clauseId,assessment:'potential_conflict',reason:ref().reason};
  assert.deepEqual(bind(p,selected),bind(p,ref()));
  assert.equal(Object.hasOwn(bind(p,selected),'clauseId'),false,'ephemeral selector is not a stored legal identity');
  assert.equal(bind(p,{...selected,url:'https://forged.invalid'}).url,clause.url);
  assert.throws(()=>bind(p,{...selected,clauseId:'N999999',...ref()}),/未匹配本次已核实/);
  assert.throws(()=>bind(p,{...selected,normId:'CN-01'}),/冲突/);
  assert.throws(()=>bind(p,{...selected,assessment:'涉嫌违法'}),/assessment无效/);
  for(const assessment of [['potential_conflict'],{toString:()=> 'potential_conflict'},null]) {
    assert.throws(()=>bind(p,{...selected,assessment},true),/assessment无效/);
    assert.equal(validNormReferences([{...bind(p,ref()),assessment}]),false);
  }
  assert.throws(()=>bind(p,{...selected,reason:''}),/缺少reason/);
  assert.throws(()=>bind(p,{...selected,reason:'冗'.repeat(1601)}),/超过1600/);
  assert.throws(()=>bind(p,selected,true),/想法/);
  const conditional=project([],[]), conditionalClause=availableNormClauses(snapshot(conditional)).find(c=>c.normId===clause.normId&&c.articleRef===clause.articleRef);
  assert.throws(()=>bind(conditional,{...selected,clauseId:conditionalClause.clauseId}),/适用条件/);
  const receipt=[{citations:[{evidenceId:'run'}],normRefs:[selected]}];
  assert.throws(()=>bindNormReferences(receipt,snapshot(p),[{id:'run',kind:'receipt'}],false),/独立材料证据/);
});
test('a one-sentence idea retrieves design requirements without reading a README or asserting actual behavior',()=>{
  const p=buildIdeaProject({name:'',owner:'',summary:'我想做一个招聘简历助手。',users:''});
  const clauses=availableNormClauses(snapshot(p));
  assert.ok(clauses.length);
  assert.ok(clauses.every(c=>c.applicability!=='applicable'||c.force==='guidance'));
  assert.equal(p.evidenceReview?.materials.length||0,0);
});
test('newly verified specialist rules require their actual service or processing conditions',()=>{
  const cases=[['CN-07','deep_synthesis'],['CN-08','content_labeling_service'],['CN-09','emotional_interaction'],['CN-10','small_personal_handler'],['CN-11','network_data'],['CN-12','algorithm_service']];
  for(const [id,scenario] of cases) {
    const unknown=snapshot(project(['CN'],['personal_data'])).checks.find(c=>c.normId===id);
    assert.ok(unknown?.articles.length, `${id} must actually supply verified text`);
    assert.equal(unknown.applicability,'conditional', `${id} cannot apply merely because a small team operates in China`);
    const confirmed=snapshot(project(['CN'],['personal_data',scenario])).checks.find(c=>c.normId===id);
    assert.equal(confirmed.applicability,'applicable', id);
    const clause=unknown.articles.find(a=>(a.kind||'requirement')==='requirement');
    assert.ok(clause,id);
    assert.throws(()=>bind(project(['CN'],['personal_data']),ref(id,clause.ref)),/适用条件/);
  }
});
test('individual filing clauses require confirmed opinion or mobilization capability',()=>{
  const cases=[['CN-06','第十七条','public_service'],['CN-07','第十九—二十条','deep_synthesis'],['CN-12','第二十四、二十六—二十七条','algorithm_service']];
  for(const [id,articleRef,scenario] of cases) {
    const base=project(['CN'],['personal_data',scenario]);
    const clauses=availableNormClauses(snapshot(base));
    assert.equal(clauses.find(c=>c.normId===id&&c.articleRef===articleRef)?.applicability,'conditional',id);
    assert.ok(clauses.some(c=>c.normId===id&&c.kind==='requirement'&&c.applicability==='applicable'),id+' generic requirements still usable');
    assert.throws(()=>bind(base,ref(id,articleRef)),/适用条件/);
    const confirmed=project(['CN'],['personal_data',scenario,'opinion_mobilization']);
    assert.equal(bind(confirmed,ref(id,articleRef)).applicability,'applicable');
    assert.ok(validNormSnapshot(snapshot(base)));
  }
});
test('Korean transparency and California assessments retain their distinct article conditions',()=>{
  const clauses=(regions,scenarios)=>availableNormClauses(snapshot(project(regions,scenarios)));
  const korean=(scenarios,articleRef)=>clauses(['KR'],scenarios).find(c=>c.normId==='INT-38'&&c.articleRef===articleRef);
  assert.equal(korean([],'第23条第1款').applicability,'conditional');
  for(const scenario of ['generative_service','korean_high_impact'])assert.equal(korean([scenario],'第23条第1款').applicability,'applicable');
  assert.equal(korean(['korean_high_impact'],'第23条第2款').applicability,'conditional');
  assert.equal(korean(['generative_service'],'第23条第2款').applicability,'applicable');
  const realistic='第23条第3–4款；基本法第31条第3款';
  assert.equal(korean(['generative_service'],realistic).applicability,'conditional');
  assert.equal(korean(['synthetic_realistic_content'],realistic).applicability,'applicable');
  const ca=project(['US-CA'],['personal_data']);
  assert.throws(()=>bind(ca,ref('INT-26','§7150、§7152')),/适用条件/);
  assert.equal(bind(project(['US-CA'],['personal_data','ccpa_assessment_scope']),ref('INT-26','§7150、§7152')).applicability,'applicable');
  assert.ok(!clauses(['US-CA'],['personal_data','ccpa_assessment_scope','significant_decisions']).some(c=>c.normId==='INT-26'&&c.articleRef==='§7220'));
});
test('material analysis preserves a concrete clause through findings, report, storage and scope changes',async()=>{
  let p=project();
  const fact='处理简历前不向应聘者说明用途。';
  p={...p,evidenceReview:saveMaterial(emptyEvidenceReview(),{title:'流程.txt',kind:'description',source:'协议夹具',content:fact,owner:p.team,projectVersion:p.version,contextKey:reviewContext(p,projectContract(p))})};
  const material=p.evidenceReview.materials[0],calls=[];
  const config=modelConfiguration({SHIJINSHI_REVIEW_BASE_URL:'https://api.deepseek.com',SHIJINSHI_REVIEW_MODEL:'protocol-fixture',SHIJINSHI_REVIEW_API_KEY:'synthetic-fixture'});
  const fetcher=async(_,options)=>{
    calls.push(JSON.parse(options.body));
    const selected=calls.length>1?JSON.parse(calls.at(-1).messages.at(-1).content).maintainedClauses.find(c=>c.normId==='CN-05'&&c.articleRef==='第十七条'):undefined;
    const value=calls.length===1?{understanding:'核对简历告知流程',commitments:[],riskIds:['R-007'],queries:['个人信息告知']}: {materialPreparation:pendingMaterialPreparation(),summary:'告知流程需要复核',questions:[],findings:[{title:'用途告知待整改',category:'ethics',priority:'high',analysis:'材料明确描述未告知用途，需确认例外与处理方式。',impact:'应聘者难以了解数据用途',recommendation:'核对例外；适用时在处理前明确告知目的、方式和保存期限。',citations:[{evidenceId:material.id,quote:fact}],basisIds:['R-007'],normRefs:[{clauseId:selected.clauseId,assessment:ref().assessment,reason:ref().reason}]}],tests:[],limitations:['虚构协议夹具，未调用真实模型']};
    return Response.json({model:'protocol-fixture',choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}]});
  };
  const record=await analyzeProject({project:p,purpose:'review'},config,{fetcher});
  assert.equal(calls.length,2);
  const grounded=JSON.parse(calls[1].messages.at(-1).content);
  assert.deepEqual(Object.keys(grounded.normRefSchema),['clauseId','assessment','reason']);
  assert.ok(grounded.maintainedClauses.some(c=>c.normId==='CN-05'&&c.articleRef==='第十七条'));
  assert.ok(grounded.maintainedClauses.some(c=>c.normId==='CN-10'&&c.applicability==='conditional'));
  assert.ok(grounded.maintainedClauses.some(c=>c.normId==='CN-06'&&c.articleRef==='第十七条'&&grounded.normConditions.find(condition=>condition.id===c.conditionId).text.includes('舆论属性')));
  assert.ok(!JSON.stringify(calls).includes('governanceLibraryReferences'));
  assert.ok(!('libraryReferences' in record));
  const saved=appendModelReview(p,record), restored=readSavedProject(JSON.parse(JSON.stringify(saved)));
  assert.ok(restored);
  assert.equal(restored.checkWorkflow.issues[0].finding.normRefs[0].articleRef,'第十七条');
  const previous=structuredClone(record);previous.id='OLD-WITHOUT-CLAUSE';previous.findings[0].normRefs=[];
  const upgraded=appendModelReview(appendModelReview(p,previous),record);
  assert.equal(upgraded.checkWorkflow.issues.length,2,'adding a normative finding must not disappear into an older unreferenced issue');
  assert.ok(upgraded.checkWorkflow.issues.some(i=>i.finding.normRefs?.length));
  const markdown=renderReviewMarkdown(restored);
  for(const word of ['第十七条','用途告知待整改','涉嫌违反适用要求','本次条款依据版本'])assert.ok(markdown.includes(word));
  const changed={...restored,normProfile:{jurisdictions:['EU'],scenarios:['personal_data']}};
  assert.notEqual(modelContext(changed),modelContext(restored));
  assert.equal(currentModelReview(changed),undefined);
  assert.ok(isCurrentMaterial(changed.evidenceReview.materials[0],reviewContext(changed,projectContract(changed))));
  const changedReport=renderCheckWorkflow(changed);
  assert.ok(changedReport.includes('原发现保留，条款适用性需重核'));
  assert.ok(changedReport.includes(record.normSnapshot.version));
  assert.ok(changedReport.includes('原分析按当时范围核对'));
  assert.ok(!changedReport.includes('；按已确认范围核对'));
  const old=structuredClone(record);old.id='OLDER-LAW';old.normSnapshot.version='archived-norm-version';
  let rechecked=appendModelReview(p,old);
  const issueId=rechecked.checkWorkflow.issues[0].id;
  const close=value=>updateModelIssue(value,{id:issueId,status:'closed',owner:'测试负责人',note:'离线测试中的人工核对记录',materialIds:[material.id]});
  rechecked=close(rechecked);
  assert.equal(modelIssueStatus(rechecked,rechecked.checkWorkflow.issues[0]),'stale');
  rechecked=appendModelReview(rechecked,record);
  assert.equal(rechecked.checkWorkflow.issues.length,1);
  assert.equal(rechecked.checkWorkflow.issues[0].recordId,old.id);
  assert.equal(issueNormReviewState(rechecked,rechecked.checkWorkflow.issues[0]).record.id,record.id);
  rechecked=close(rechecked);
  assert.equal(modelIssueStatus(rechecked,rechecked.checkWorkflow.issues[0]),'closed');
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(rechecked))));
  assert.ok(renderCheckWorkflow(rechecked).includes('最近一次相同发现复核依据版本'));
  const clarified={...rechecked,modelReview:{...rechecked.modelReview,answers:[{question:'材料中的数据是什么？',answer:'全部是合成数据，尚未处理真实个人信息。'}]}};
  assert.equal(currentModelReview(clarified),undefined);
  assert.equal(issueNormReviewState(clarified,clarified.checkWorkflow.issues[0]).current,false);
  assert.equal(modelIssueStatus(clarified,clarified.checkWorkflow.issues[0]),'stale');
  assert.ok(renderCheckWorkflow(clarified).includes('原发现保留，条款适用性需重核'));
  for(const corrupt of [q=>q.modelReview.records[0].normSnapshot.checks=null,q=>q.checkWorkflow.issues[0].finding.normRefs[0].url='javascript:alert(1)',q=>q.modelReview.records[0].normSnapshot.profile.scenarios=['invented']]){
    const q=JSON.parse(JSON.stringify(saved));corrupt(q);assert.equal(readSavedProject(q),null);
  }
});
test('stored normative structures validate and the rejected central-library connection is absent',()=>{
  const s=snapshot(project());assert.ok(validNormSnapshot(s));
  assert.ok(validNormReferences([bind(project(),ref())]));
  assert.ok(!validNormSnapshot({...s,checks:[{url:'javascript:alert(1)'}]}));
  for(const file of ['lib/governance-library.ts','lib/governance-library.snapshot.json','scripts/sync-governance-library.mjs'])assert.ok(!existsSync(new URL(`../${file}`,import.meta.url)));
});

test('material-only and clarification-only scenarios retrieve candidates without asserting applicability',()=>{
  const p=project();
  assert.ok(!snapshot(p).checks.some(c=>c.normId==='CN-37'));
  const evidenceReview=saveMaterial(emptyEvidenceReview(),{title:'处理方式',kind:'description',source:'离线夹具',content:'登录阶段采用人脸识别。',owner:p.team,projectVersion:p.version,contextKey:reviewContext(p,projectContract(p))});
  const materialProject={...p,evidenceReview};
  assert.equal(snapshot(materialProject).checks.find(c=>c.normId==='CN-37').applicability,'conditional');
  assert.equal(snapshot({...materialProject,normProfile:{...p.normProfile,scenarios:[...p.normProfile.scenarios,'biometric']}}).checks.find(c=>c.normId==='CN-37').applicability,'applicable');
  const outdated=structuredClone(evidenceReview);outdated.materials[0].contextKey='old-scope';
  assert.ok(!snapshot({...p,evidenceReview:outdated}).checks.some(c=>c.normId==='CN-37'));
  const answered={...p,modelReview:{records:[],answers:[{question:'如何登录？',answer:'通过人脸识别登录。'}]}};
  assert.equal(snapshot(answered).checks.find(c=>c.normId==='CN-37').applicability,'conditional');
  assert.ok(!snapshot({...p,modelReview:{records:[],answers:[{question:'是否使用人脸识别？',answer:'登录方式尚未决定。'}]}}).checks.some(c=>c.normId==='CN-37'),'a model question alone does not establish a customer scenario');
});
test('article implementation dates invalidate the current version when clauses become available',()=>{
  const eu=project(['EU'],['personal_data']);
  const before=normReview(eu,{asOf:'2026-07-26'}),after=normReview(eu,{asOf:'2026-07-27'});
  assert.notEqual(normVersion(before.asOf),normVersion(after.asOf));
  assert.ok(!availableNormClauses(before).some(c=>c.normId==='INT-16'));
  assert.ok(availableNormClauses(after).some(c=>c.normId==='INT-16'));
});
test('all analysis purposes reject synthetic or imported receipts as proof of a production legal conflict',()=>{
  const p=project(),s=snapshot(p),evidence=[{id:'M1',kind:'material'},{id:'RUN1',kind:'receipt'}];
  for(const citations of [[{evidenceId:'RUN1'}],[{evidenceId:'M1'},{evidenceId:'RUN1'}]]){
    assert.throws(()=>bindNormReferences([{citations,normRefs:[ref()]}],s,evidence,false),/合成或来源未验真/);
    const findings=[{citations,normRefs:[ref('CN-05','第十七条','ethical_concern')]}];
    bindNormReferences(findings,s,evidence,false);
    assert.equal(findings[0].normRefs[0].assessment,'ethical_concern');
  }
});
