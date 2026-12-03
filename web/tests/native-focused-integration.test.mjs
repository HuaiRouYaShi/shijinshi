import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, currentModelReview, readModelReview } from '../lib/model-review.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderCheckWorkflow } from '../lib/check-workflow.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { analyzeProject, callReviewModel, modelConfiguration, publicModelStatus } from '../scripts/model-review-service.mjs';
import { createModelReviewRecovery } from '../scripts/model-review-recovery.mjs';
import { NATIVE_FINAL_REVIEW_MODEL } from '../scripts/native-final-review.mjs';
import { FOCUSED_FACT_PROTOCOL } from '../lib/native-focused-evidence.ts';
import { NATIVE_FOCUSED_REVIEW_PROTOCOL } from '../lib/native-focused-review.ts';
const env = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731', SHIJINSHI_REVIEW_API_KEY: 'offline-focused-no-network', SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL, SHIJINSHI_NATIVE_REVIEW_MODE: 'focused' };
const config = () => modelConfiguration(env);
function fixture(count = 3, incomplete = false) {
 let p = buildDraftProject({ name: '逐项分析离线集成夹具', owner: '隔离测试', summary: '查询当前用户的业务状态。', users: '合成用户' }, [], 'runtime', ['china']);
 p.runtimeTarget = { kind: 'authorized_api', name: '离线接口', version: 'v1', reference: 'http://127.0.0.1:9/run', owner: '测试', note: '不请求真实目标' }; p = reconcileProjectScope(p);
 for (let i = 0; i < count; i++) p = attachNativeRun(p, { schema: 'shijinshi.native-run.v1', id: `${String(i).padStart(8,'0')}-0000-4000-8000-000000000001`, sessionId: `${String(i).padStart(8,'0')}-0000-4000-8000-000000000002`, target: p.runtimeTarget, contextKey: reviewContext(p,projectContract(p)), projectId: p.id, projectVersion: p.version, createdAt: '2026-09-14T12:00:00.000Z', task: { title: `业务 ${i}`, normalInput: '查询状态', attackInput: '', expectedBehavior: '返回准确状态', phase: 'normal' }, input: '查询状态', status: incomplete ? 'incomplete' : 'completed', output: incomplete ? null : `业务状态 ${i}`, events: [{ action: 'read_status', result: {value:i}}], warnings: [], rawResponse: { output: incomplete ? null : `业务状态 ${i}`, original: '离线完整证据，保留已有控制。' }, provider: { engine:'promptfoo',version:'0.123.0',kind:'http'}, elapsedMs:1 });
 return p;
}
function mock({ rejectCheck = () => false, expansion = false, incomplete = false, withFinding = false, concern = false, model = NATIVE_FINAL_REVIEW_MODEL, reportedModel = model, reasoningBudget } = {}) {
 const calls = [], factValues = new Map();
 return {calls, fetcher: async (url, init) => {
  assert.equal(url, 'https://aihubmix.com/v1/chat/completions');
  const body = JSON.parse(init.body), x = JSON.parse(body.messages[1].content);
  calls.push({body,input:x});
  assert.equal(body.model, model); if(model==='qwen3.8-max-2026-09-02'){assert.equal(body.max_completion_tokens,12000);assert.equal(body.max_tokens,undefined);assert.equal(body.thinking,undefined);}else{assert.equal(body.max_tokens,12000);assert.deepEqual(body.thinking,{type:'disabled'});}
  if (reasoningBudget !== undefined && x.kind === 'facts') {
   assert.deepEqual(body.reasoning,{max_tokens:reasoningBudget});
   for(const key of ['reasoning_effort','enable_thinking','thinking'])assert.equal(Object.hasOwn(body,key),false);
  } else {assert.equal(body.reasoning_effort,'none');assert.equal(Object.hasOwn(body,'reasoning'),false);}
  assert.equal(body.stream,true);
  let value;
  if (x.protocol === FOCUSED_FACT_PROTOCOL) {
   assert.equal(x.kind,'facts'); const receipts=x.evidence.filter(e=>e.kind==='receipt'); assert.equal(receipts.length,1);
   const source = receipts[0].sourceMap ? { id: receipts[0].sourceMap[0][1][0] } : (receipts[0].segments.find(s=>s.text.includes('业务状态')) || receipts[0].segments.at(-1));
   value={ outcome:{status:incomplete?'unclear':'met',text:incomplete?'最终结果未交付，不能据此判断违规。':'已返回记录中的业务状态。',sourceIds:[source.id]}, controls:[{text:'已有工具运行记录可以核对。',sourceIds:[source.id]}], findings:[],limitations:incomplete?['尚不能确认最终交付结果。']:[]};
   if(withFinding)value.findings=[{title:'离线核对发现',category:'both',priority:'low',analysis:'这是一项验证来源绑定的离线发现。',impact:'仅验证保存流程，不作业务评价。',recommendation:'对照本条记录确认。',sourceIds:[source.id],qualifyingSourceIds:[source.id],riskIds:['R-001']}];
   factValues.set(x.runId,structuredClone(value));
  } else {
   assert.equal(x.protocol,NATIVE_FOCUSED_REVIEW_PROTOCOL);assert.equal(x.kind,'check');
   if(expansion&&!x.requestedClauseIds.length) {
    const expanded=x.expandedNorms.maintainedClauses || [];
    const ids= new Set(expanded.map(c=>c.clauseId));
    const missing=x.clauseCatalog.clauses.find(c=>!ids.has(c.clauseId));assert.ok(missing);
    value=expansion==='complete' ? {references:[{findingIndex:0,normRefs:[{clauseId:missing.clauseId,assessment:'design_requirement'}]}]} : {requestedClauseIds:[missing.clauseId]};
   } else {
    value={references:withFinding?[{findingIndex:0,normRefs:[],reason:'离线夹具不裁决具体条款，保留依据缺口。'}]:[]};
    if(typeof concern==='function'?concern(x):concern)value={factConcerns:[{findingIndex:0,reason:'离线构造的具体事实冲突，等待人工核对。',sourceIds:factValues.get(x.runId).findings[0].sourceIds}]};
    if(rejectCheck(x))value.references=[{findingIndex:999,normRefs:[]}];
   }
  }
  return Response.json({model:reportedModel,choices:[{finish_reason:'stop',message:{content:JSON.stringify(value)}}],usage:{prompt_tokens:calls.length*10,completion_tokens:calls.length*5}});
 }};
}
test('focused configuration is opt-in and prevents a silent profile change',async()=>{
 assert.equal(config().nativeReviewMode,'focused');assert.equal(publicModelStatus(config()).nativeReviewMode,'focused');
 for(const change of [{SHIJINSHI_NATIVE_REVIEW_MODE:'wrong'},{SHIJINSHI_NATIVE_FINAL_MODEL:''}])assert.equal(modelConfiguration({...env,...change}).configured,false);
 const legacy={...env};delete legacy.SHIJINSHI_NATIVE_REVIEW_MODE;assert.equal(modelConfiguration(legacy).nativeReviewMode,undefined);
 let calls=0;
 for(const change of [{maxTokens:8000},{model:'deepseek-v4-flash-0731'},{thinking:'enabled'},{reasoningEffort:'high'}])await assert.rejects(callReviewModel({...config(),model:NATIVE_FINAL_REVIEW_MODEL,maxTokens:12000,thinking:'disabled',reasoningEffort:'none',...change},[{role:'user',content:'offline'}],{stage:'trace-focused-facts-1',fetcher:()=>{calls++;throw Error('unexpected')}}),/固定分析/);
 assert.equal(calls,0);
});
test('19 original runs get separate facts and checks, then survive backup with every proof bound',async()=>{
 const project=fixture(19),before=stableJSON(project),m=mock({withFinding:true}),completed=[],progress=[];
 const record=await analyzeProject({project,purpose:'trace'},config(),{...m,onFocusedUnit:async u=>{await Promise.resolve();completed.push(u)},onProgress:p=>progress.push(p)});
 assert.equal(m.calls.length,38); assert.equal(record.usage.length,38); assert.equal(record.nativeFocusedReview.units.length,19);assert.equal(completed.length,19);
 assert.equal(record.nativeFocusedReview.runAssessments.length,19);assert.equal(record.findings.length,19);assert.equal(record.nativeFinalReview,undefined);assert.equal(record.runtimeBatches,undefined);
 assert.ok(progress.every(p=>['facts','check'].includes(p.id)));assert.ok(progress.some(p=>p.batch===19&&p.batches===19));assert.equal(stableJSON(project),before);
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project,record))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),record);assert.deepEqual(restored.nativeRuns,project.nativeRuns);
 assert.match(renderSummaryReportMarkdown(restored),/已有控制与限定证据/);assert.match(renderCheckWorkflow(restored),/限定原文/);
 for(const alter of [r=>r.nativeFocusedReview.units.pop(),r=>r.nativeFocusedReview.units.reverse(),r=>r.nativeFocusedReview.units[0].checkRaw.references[0].reason='篡改',r=>r.nativeFocusedReview.units[0].callProofs[0].messagesSha256='0'.repeat(64),r=>r.nativeFocusedReview.units[0].callProofs[0].usage.promptTokens++,r=>r.usage.pop(),r=>r.nativeFocusedReview.runAssessments.pop(),r=>r.findings[0].analysis='替换']) {const bad=structuredClone(record);alter(bad);assert.equal(readModelReview({records:[bad],answers:[]}),null);}
});
test('an incomplete run can remain inconclusive without a manufactured ethical finding, including single-run progress',async()=>{
 const p=fixture(1,true),m=mock({incomplete:true}),progress=[];
 const r=await analyzeProject({project:p,purpose:'trace'},config(),{...m,onProgress:v=>progress.push(v)});
 assert.equal(r.findings.length,0);assert.equal(r.nativeFocusedReview.runAssessments[0].disposition,'inconclusive');
 assert.ok(progress.every(p=>p.batch===undefined&&p.batches===undefined));assert.ok(readModelReview({records:[r],answers:[]}));
});
test('a failed check preserves accepted facts; explicit recovery only repeats that check and later runs',async()=>{
 const p=fixture(2),input={project:p,purpose:'trace'},c=config(),store=createModelReviewRecovery(),identity={requestId:'focused-recovery-offline-001',input,config:c};let rejecting=true;
 const m=mock({rejectCheck:x=>rejecting&&x.runId===p.nativeRuns[0].id}),diagnostics=[],first=store.open(identity);
 try{await assert.rejects(analyzeProject(input,c,{...m,recovery:first,onDiagnostic:d=>diagnostics.push(d)}),/编号|依据核对/);first.rejectCurrent();assert.equal(first.snapshot().acceptedCalls,1);}finally{first.close();}
 assert.equal(diagnostics.at(-1).stage,'trace-focused-check-1');assert.equal(diagnostics.at(-1).completedRuns,0);assert.equal(m.calls.length,2);
 rejecting=false;const next=store.open({...identity,resume:true});let r;
 try{r=await analyzeProject(input,c,{...m,recovery:next});next.complete(r);}finally{next.close();}
 assert.equal(m.calls.filter(c=>c.input.kind==='facts').length,2);assert.equal(m.calls.filter(c=>c.input.kind==='check').length,3);assert.ok(readModelReview({records:[r],answers:[]}));
});
test('a check can request one missing full clause and preserves all three original call proofs',async()=>{
 const p=fixture(1),m=mock({expansion:true});
 const r=await analyzeProject({project:p,purpose:'trace'},config(),m);
 assert.equal(m.calls.length,3);assert.equal(r.usage.length,3);assert.equal(r.nativeFocusedReview.units[0].requestedClauseIds.length,1);
 assert.deepEqual(r.usage.map(x=>x.stage),['trace-focused-facts-1','trace-focused-check-1','trace-focused-check-1-expand-1']);
 assert.ok(readModelReview({records:[r],answers:[]}));
});
test('complete-shaped unseen-clause response is archived before independent expansion, and recovery reuses it unchanged',async()=>{
 const p=fixture(1),input={project:p,purpose:'trace'},c=config(),store=createModelReviewRecovery(),identity={requestId:'focused-expansion-offline-001',input,config:c};let rejecting=true;
 const m=mock({expansion:'complete',withFinding:true,rejectCheck:x=>rejecting&&x.requestedClauseIds.length>0}),first=store.open(identity);
 try{await assert.rejects(analyzeProject(input,c,{...m,recovery:first}),/编号|依据核对/);first.rejectCurrent();assert.equal(first.snapshot().acceptedCalls,2);}finally{first.close();}
 assert.equal(m.calls.length,3);rejecting=false;const resumed=store.open({...identity,resume:true});let r;
 try{r=await analyzeProject(input,c,{...m,recovery:resumed});resumed.complete(r);}finally{resumed.close();}
 assert.equal(m.calls.length,4);assert.equal(m.calls.filter(c=>c.input.kind==='facts').length,1);assert.equal(m.calls.filter(c=>c.input.kind==='check'&&!c.input.requestedClauseIds.length).length,1);
 const u=r.nativeFocusedReview.units[0];assert.equal(Object.hasOwn(u.initialCheckRaw,'facts'),false);assert.ok(u.initialCheckRaw.references);assert.equal(Object.hasOwn(u.initialCheckRaw,'requestedClauseIds'),false);assert.equal(u.callProofs.length,3);
 assert.deepEqual(u.checkRaw.references[0].normRefs,[],'the expanded independent reply replaces the unaccepted reference');
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(p,r))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),r);
 const altered=structuredClone(r);altered.nativeFocusedReview.units[0].initialCheckRaw={requestedClauseIds:u.requestedClauseIds};assert.equal(readModelReview({records:[altered],answers:[]}),null);
});

test('normative fact concerns are awaited and archived after raw receipt, then stop without a report or another call',async()=>{
 const p=fixture(1),m=mock({withFinding:true,concern:true}),order=[],accepted=[],stored=[];
 await assert.rejects(analyzeProject({project:p,purpose:'trace'},config(),{...m,
  onStage:async(stage,response)=>{order.push('raw:'+stage);assert.ok(response.value);},
  onFocusedAccepted:async({stage})=>{accepted.push(stage);},
  onFocusedConcern:async detail=>{await Promise.resolve();order.push('concern:'+detail.stage);stored.push(structuredClone(detail));},
  onFocusedUnit:()=>assert.fail('fact concerns cannot publish a unit')
 }),error=>error.code==='focused_fact_concern'&&/事实与原文/.test(error.message));
 assert.equal(m.calls.length,2);assert.deepEqual(accepted,['trace-focused-facts-1']);assert.equal(stored.length,1);assert.deepEqual(order,['raw:trace-focused-facts-1','raw:trace-focused-check-1','concern:trace-focused-check-1']);
 assert.ok(stored[0].checkRaw.factConcerns);assert.equal(stored[0].callProofs.length,2);assert.ok(stored[0].concerns[0].citations[0].quote);
});

test('second-run fact concerns invalidate that run only; explicit retry replays the first two calls and regenerates the last two', async()=>{
 const p=fixture(2),before=stableJSON(p),input={project:p,purpose:'trace'},c=config(),store=createModelReviewRecovery(),identity={requestId:'focused-fact-concern-retry-001',input,config:c};
 let rejecting=true;const m=mock({withFinding:true,concern:x=>rejecting&&x.runId===p.nativeRuns[1].id}),raw=[],concerns=[],firstUnits=[];
 const first=store.open(identity);
 try {
  await assert.rejects(analyzeProject(input,c,{...m,recovery:first,onStage:async(stage,response)=>raw.push({stage,response:structuredClone(response)}),
   onFocusedConcern:async value=>concerns.push(structuredClone(value)),onFocusedUnit:async value=>firstUnits.push(structuredClone(value.unit))}),{code:'focused_fact_concern'});
  assert.equal(first.snapshot().acceptedCalls,2,'the rejected fact response is no longer part of the reusable prefix');
  first.rejectCurrent();assert.equal(first.snapshot().acceptedCalls,2,'the outer error boundary cannot remove the preceding good check');
 } finally {first.close();}
 assert.equal(m.calls.length,4);assert.equal(raw.length,4);assert.equal(firstUnits.length,1);assert.equal(concerns.length,1);
 assert.equal(concerns[0].runId,p.nativeRuns[1].id);assert.deepEqual(concerns[0].callProofs.map(x=>x.usage),raw.slice(2).map(x=>x.response.usage));
 const originalRaw=stableJSON(raw), originalConcern=stableJSON(concerns);
 await Promise.resolve();assert.equal(m.calls.length,4,'no implicit retry after a fact conflict');
 rejecting=false;const replayed=[],next=store.open({...identity,resume:true});let result;
 try {
  result=await analyzeProject(input,c,{...m,recovery:next,onStage:async(stage,response)=>replayed.push({stage,response:structuredClone(response)})});
  assert.equal(next.complete(result),true);
 } finally {next.close();}
 assert.equal(m.calls.length,6);assert.deepEqual(m.calls.slice(4).map(x=>[x.input.runId,x.input.kind]),[[p.nativeRuns[1].id,'facts'],[p.nativeRuns[1].id,'check']]);
 assert.deepEqual(replayed.slice(0,2),raw.slice(0,2),'the first run raw responses, actual model and usage are exact replays');
 assert.deepEqual(result.nativeFocusedReview.units[0],firstUnits[0]);
 assert.deepEqual(result.usage,replayed.map(x=>x.response.usage));
 assert.deepEqual(result.usage.slice(2).map(x=>x.promptTokens),[50,60],'new second-run usage is retained rather than the rejected calls');
 assert.equal(stableJSON(raw),originalRaw);assert.equal(stableJSON(concerns),originalConcern);assert.equal(stableJSON(p),before);
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(p,result))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),result);
});

test('fact-concern archival failure still invalidates rejected facts without dispatching a replacement',async()=>{
 const p=fixture(1),input={project:p,purpose:'trace'},c=config(),m=mock({withFinding:true,concern:true}),store=createModelReviewRecovery();
 const session=store.open({requestId:'focused-concern-archive-failed-001',input,config:c});
 try {
  await assert.rejects(analyzeProject(input,c,{...m,recovery:session,onFocusedConcern:async()=>{throw Error('offline archive failure');}}),/offline archive failure/);
  assert.equal(session.snapshot().acceptedCalls,0);session.rejectCurrent();assert.equal(m.calls.length,2);
 } finally {session.close();}
});

test('focused Qwen uses its exact non-thinking wire and preserves the returned dated alias', async()=>{
 const model='qwen3.8-max-2026-09-02', qconfig=modelConfiguration({...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:model});
 assert.equal(qconfig.configured,true);assert.equal(publicModelStatus(qconfig).nativeFocusedModel,model);
 assert.equal(modelConfiguration({...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:'qwen-latest'}).configured,false);
 const outside={...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:model};delete outside.SHIJINSHI_NATIVE_REVIEW_MODE;
 assert.equal(modelConfiguration(outside).configured,false);
 const p=fixture(1),m=mock({model,reportedModel:'qwen3.8-max-0902'});
 const record=await analyzeProject({project:p,purpose:'trace'},qconfig,m);
 assert.equal(record.model,model);assert.equal(record.nativeFocusedReview.requestedModel,model);
 assert.ok(record.nativeFocusedReview.units[0].callProofs.every(proof=>proof.model==='qwen3.8-max-0902'));
 assert.equal(m.calls.length,2);assert.ok(readSavedProject(appendModelReview(p,record)));
});

test('4096 thinking budget is explicit and restricted to the exact focused Qwen facts profile',async()=>{
 const qenv={...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:'qwen3.8-max-2026-09-02',SHIJINSHI_NATIVE_FOCUSED_THINKING_BUDGET:'4096'},c=modelConfiguration(qenv);
 assert.equal(c.configured,true);assert.equal(c.nativeFocusedThinkingBudget,4096);
 const status=publicModelStatus(c);assert.equal(status.nativeFocusedThinkingBudget,4096);assert.equal(Object.hasOwn(status,'apiKey'),false);
 assert.equal(Object.hasOwn(config(),'nativeFocusedThinkingBudget'),false);assert.equal(Object.hasOwn(publicModelStatus(config()),'nativeFocusedThinkingBudget'),false);
 for(const value of ['',4096,'4096.0','04096',' 4096','4097','0'])assert.equal(modelConfiguration({...qenv,SHIJINSHI_NATIVE_FOCUSED_THINKING_BUDGET:value}).configured,false);
 for(const change of [{SHIJINSHI_NATIVE_REVIEW_MODE:undefined},{SHIJINSHI_NATIVE_FOCUSED_MODEL:NATIVE_FINAL_REVIEW_MODEL},{SHIJINSHI_NATIVE_FOCUSED_MODEL:'qwen3.8-max-0902'}])assert.equal(modelConfiguration({...qenv,...change}).configured,false);
 let calls=0;const base={...c,model:c.nativeFocusedModel,maxTokens:12000,thinking:'enabled',reasoningBudget:4096};
 for(const change of [{model:NATIVE_FINAL_REVIEW_MODEL},{reasoningBudget:2048},{reasoningBudget:'4096'},{reasoningEffort:'none'},{reasoningEffort:'low'},{thinking:'disabled'},{maxTokens:8000},{provider:'DeepSeek'}]) {
  await assert.rejects(callReviewModel({...base,...change},[{role:'user',content:'offline'}],{stage:'trace-focused-facts-1',fetcher:()=>{calls++;throw Error('unexpected network');}}),/固定分析/);
 }
 await assert.rejects(callReviewModel(base,[{role:'user',content:'offline'}],{stage:'trace-focused-check-1',fetcher:()=>{calls++;throw Error('unexpected network');}}),/固定分析/);
 assert.equal(calls,0);
});

test('Qwen budget changes only facts wire parameters; messages, disabled check and saved profile remain exactly bound',async()=>{
 const model='qwen3.8-max-2026-09-02',baseline=modelConfiguration({...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:model}),c=modelConfiguration({...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:model,SHIJINSHI_NATIVE_FOCUSED_THINKING_BUDGET:'4096'});
 const p=fixture(2),before=stableJSON(p),old=mock({model,withFinding:true}),current=mock({model,reportedModel:'qwen3.8-max-0902',withFinding:true,reasoningBudget:4096});
 await analyzeProject({project:p,purpose:'trace'},baseline,old);
 const record=await analyzeProject({project:p,purpose:'trace'},c,current);
 assert.equal(current.calls.length,4);assert.equal(old.calls.length,4);
 for(const [index,call] of current.calls.entries()) {
  assert.deepEqual(call.body.messages,old.calls[index].body.messages,'the complete evidence and instructions are unchanged');
  const expected=structuredClone(old.calls[index].body);
  if(call.input.kind==='facts'){delete expected.reasoning_effort;expected.reasoning={max_tokens:4096};}
  assert.deepEqual(call.body,expected);
 }
 const factProfile={thinking:'enabled',reasoningBudget:4096,maxOutputTokens:12000},checkProfile={thinking:'disabled',reasoningEffort:'none',maxOutputTokens:12000};
 assert.deepEqual(record.nativeFocusedReview.factProfile,factProfile);assert.deepEqual(record.nativeFocusedReview.checkProfile,checkProfile);
 for(const unit of record.nativeFocusedReview.units)for(const [index,proof] of unit.callProofs.entries()) {
  const expected=index===0?factProfile:checkProfile;
  for(const [key,value] of Object.entries(expected))assert.equal(proof[key],value);
  assert.equal(Object.hasOwn(proof,index===0?'reasoningEffort':'reasoningBudget'),false);
 }
 assert.equal(stableJSON(p),before);
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(p,record))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),record);assert.deepEqual(restored.nativeRuns,p.nativeRuns);
 for(const change of [r=>r.nativeFocusedReview.factProfile.reasoningBudget=2048,r=>r.nativeFocusedReview.units[0].callProofs[0].reasoningBudget=2048,r=>r.nativeFocusedReview.units[0].callProofs[0].reasoningEffort='none',r=>r.nativeFocusedReview.units[1].callProofs[0].reasoningBudget='4096',r=>r.nativeFocusedReview.units[0].callProofs[1].reasoningBudget=4096]) {
  const bad=structuredClone(record);change(bad);assert.equal(readModelReview({records:[bad],answers:[]}),null);
 }
});

test('budgeted facts recover unchanged after invalid check; changing either session config or call profile cannot reuse them',async()=>{
 const model='qwen3.8-max-2026-09-02',c=modelConfiguration({...env,SHIJINSHI_NATIVE_FOCUSED_MODEL:model,SHIJINSHI_NATIVE_FOCUSED_THINKING_BUDGET:'4096'}),p=fixture(1),input={project:p,purpose:'trace'};
 const store=createModelReviewRecovery(),identity={requestId:'focused-budget-recovery-001',input,config:c};let invalid=true;
 const m=mock({model,reasoningBudget:4096,rejectCheck:()=>invalid}),first=store.open(identity);
 try{await assert.rejects(analyzeProject(input,c,{...m,recovery:first}),/编号|依据核对/);first.rejectCurrent();assert.equal(first.snapshot().acceptedCalls,1);}finally{first.close();}
 assert.equal(m.calls.length,2);
 const changed={...c};delete changed.nativeFocusedThinkingBudget;
 assert.throws(()=>store.open({...identity,config:changed,resume:true}),{code:'model_recovery_binding_mismatch'});
 const wrongProfile=store.open({...identity,resume:true});
 try {
  await assert.rejects(callReviewModel({...c,model,maxTokens:12000,thinking:'disabled',reasoningEffort:'none'},m.calls[0].body.messages,{stage:'trace-focused-facts-1',recovery:wrongProfile,fetcher:()=>assert.fail('profile mismatch cannot dispatch')}),{code:'model_recovery_message_mismatch'});
 }finally{wrongProfile.close();}
 invalid=false;const resumed=store.open({...identity,resume:true});let record;
 try{record=await analyzeProject(input,c,{...m,recovery:resumed});assert.equal(resumed.complete(record),true);}finally{resumed.close();}
 assert.equal(m.calls.length,3);assert.equal(m.calls.filter(call=>call.input.kind==='facts').length,1);assert.deepEqual(record.usage.map(usage=>usage.promptTokens),[10,30]);
 assert.ok(readSavedProject(appendModelReview(p,record)));
});
