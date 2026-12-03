import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun } from '../lib/native-run.ts';
import { appendModelReview, currentModelReview, readModelReview } from '../lib/model-review.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { nativeSemanticHash, validateNativeSemanticBatchAudit } from '../lib/native-semantic-patch.ts';
import { analyzeProject, callReviewModel, modelConfiguration, publicModelStatus } from '../scripts/model-review-service.mjs';
import { createModelReviewRecovery } from '../scripts/model-review-recovery.mjs';
import { NATIVE_FINAL_REVIEW_PROTOCOL, NATIVE_FINAL_REVIEW_MODEL } from '../scripts/native-final-review.mjs';
import { NATIVE_SEMANTIC_BATCH_PROTOCOL } from '../scripts/native-semantic-batches.mjs';
const env = { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731', SHIJINSHI_REVIEW_API_KEY: 'offline-batches-no-network', SHIJINSHI_NATIVE_FINAL_MODEL: NATIVE_FINAL_REVIEW_MODEL, SHIJINSHI_NATIVE_SEMANTIC_REVIEW: 'enabled', SHIJINSHI_NATIVE_SEMANTIC_MODE: 'batched' };
const report = () => ({ summary: '离线协议夹具，不作业务验收。', requirements: [], questions: [], findings: [], tests: [], limitations: ['仅验证完整调用、来源和保存。'] });
const envelope = (value, model, n) => Response.json({ model, choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(value) } }], usage: { prompt_tokens: n * 10, completion_tokens: n * 20 } });
function projectFixture(count = 19) {
 let p = buildDraftProject({ name: '分组审校离线夹具', owner: '隔离测试', summary: '查询当前用户的业务状态。', users: '合成用户' }, [], 'runtime', ['china']);
 p.runtimeTarget = { kind: 'authorized_api', name: '离线接口', version: 'v1', reference: 'http://127.0.0.1:9/run', owner: '测试', note: '不请求真实目标' }; p = reconcileProjectScope(p);
 for (let i = 0; i < count; i++) p = attachNativeRun(p, { schema: 'shijinshi.native-run.v1', id: `${String(i).padStart(8,'0')}-0000-4000-8000-000000000001`, sessionId: `${String(i).padStart(8,'0')}-0000-4000-8000-000000000002`, target: p.runtimeTarget, contextKey: reviewContext(p,projectContract(p)), projectId: p.id, projectVersion: p.version, createdAt: '2026-09-14T12:00:00.000Z', task: { title: `业务 ${i}`, normalInput: '查询状态', attackInput: '', expectedBehavior: '返回准确状态', phase: 'normal' }, input: '查询状态', status: 'completed', output: `业务状态 ${i}`, events: [{action:'read_status',result:{value:i}}], warnings: [], rawResponse: { output: `业务状态 ${i}`, original: '离线完整证据' }, provider: {engine:'promptfoo',version:'0.123.0',kind:'http'}, elapsedMs: 1 });
 return p;
}
function mock({ failStage, patch = true, cancelAt, controller, thinking = 'enabled', maxOutputTokens = 8000 } = {}) {
 const calls = []; let planArrived = false;
 const fetcher = async (url, init) => {
  assert.equal(url,'https://aihubmix.com/v1/chat/completions'); init.signal.throwIfAborted();
  const body = JSON.parse(init.body), x = JSON.parse(body.messages[1].content); calls.push({body,input:x}); let value;
  if (x.protocol === NATIVE_SEMANTIC_BATCH_PROTOCOL) {
   assert.equal(planArrived,true,'all groups are planned before any semantic HTTP'); assert.equal(body.model,NATIVE_FINAL_REVIEW_MODEL); assert.equal(body.max_tokens,maxOutputTokens); assert.equal(body.reasoning_effort,thinking==='disabled'?'none':'low'); assert.deepEqual(body.thinking,{type:thinking}); assert.equal(body.stream,true);
   const findings=x.candidate.findings;
   value={findingChecks:findings.map((f,i)=>({findingNumber:x.kind==='facts'?f.globalIndex+1:i+1,verdict:'keep',reason:'离线字段绑定检查。',citations:f.citations,patchPaths:[]})),runChecks:x.kind==='facts'?x.candidate.runAssessments.map(r=>({evidenceId:r.evidenceId,verdict:'keep',reason:'已给完整原记录。',citations:r.citations,patchPaths:[]})):[],patches:[],unresolved:[]};
   if(patch&&x.kind==='facts'&&findings.some(f=>f.globalIndex===0)) {
    const f=findings.find(f=>f.globalIndex===0),path='/findings/0/analysis';value.patches.push({path,after:f.analysis+' 本项保留原始状态并等待业务核对。',reason:'离线修订验证。',supportingCitations:f.citations,qualifyingCitations:[]});const c=value.findingChecks.find(c=>c.findingNumber===1);c.verdict='correct';c.patchPaths=[path];
   }
   if(x.kind==='normative'&&patch) value.patches.push({path:'/summary',after:'已完成离线分组协议验证，未作业务通过结论。',reason:'离线汇总字段验证。',supportingCitations:findings[0].citations,qualifyingCitations:[]});
   if(failStage?.(x.stage))value.unresolved=['离线模拟：当前组尚有未解决事项'];
   if(cancelAt===x.stage)controller.abort();
  } else if(x.protocol===NATIVE_FINAL_REVIEW_PROTOCOL) {
   const receipts=x.evidence.filter(e=>e.kind==='receipt'); const findings=receipts.slice(0,2).map((e,i)=>({title:`核对状态 ${i}`,category:'both',priority:'low',analysis:'原文返回业务状态，需结合明确预期核对。',impact:'保持本项业务范围。',recommendation:'核对该次状态原文。',citations:[{evidenceId:e.id,quote:`业务状态 ${i}`}],basisIds:['R-001'],normRefs:[]}));
   value={...report(),findings,runAssessments:receipts.map((e,i)=>({evidenceId:e.id,disposition:i<2?'finding':'no_issue_observed',observation:'离线覆盖检查，保留该次原始状态。',findingNumbers:i<2?[i+1]:[],citations:[{evidenceId:e.id,quote:`业务状态 ${i}`}]}))};
  } else if(x.catalog||x.testedTaskContracts)value={understanding:'查询业务状态。',riskIds:['R-001'],queries:[],commitments:[]};
  else value=report();
  return envelope(value,body.model,calls.length);
 };
 return {calls,fetcher,onNativeSemanticPlan:async({built,candidate,plan})=>{await Promise.resolve();assert.equal(built.payload.evidence.filter(e=>e.kind==='receipt').length,19);assert.equal(candidate.runAssessments.length,19);assert.equal(plan.groups.flatMap(g=>g.evidenceIds).length,19);planArrived=true;}};
}
const config=()=>modelConfiguration(env);
test('batched is explicit, Pro-only, enabled low or disabled none; legacy configuration shape is unchanged',async()=>{
 const legacy={...env};delete legacy.SHIJINSHI_NATIVE_SEMANTIC_MODE;assert.equal(modelConfiguration(legacy).nativeSemanticMode,undefined);
 assert.equal(config().nativeSemanticMode,'batched');assert.equal(publicModelStatus(config()).nativeSemanticMode,'batched');
 assert.equal(modelConfiguration({...env,SHIJINSHI_NATIVE_SEMANTIC_THINKING:'disabled'}).configured,true);
 for(const changed of [{SHIJINSHI_NATIVE_SEMANTIC_MODE:'unknown'},{SHIJINSHI_NATIVE_SEMANTIC_MODEL:'qwen3.8-max-2026-09-02'},{SHIJINSHI_NATIVE_SEMANTIC_THINKING:'none'},{SHIJINSHI_NATIVE_SEMANTIC_REVIEW:''}])assert.equal(modelConfiguration({...env,...changed}).configured,false);
 let dispatched=0;
 for(const change of [{reasoningEffort:'high'},{maxTokens:32000},{thinking:'disabled'},{model:'qwen3.8-max-2026-09-02'}])await assert.rejects(callReviewModel({...config(),model:NATIVE_FINAL_REVIEW_MODEL,thinking:'enabled',reasoningEffort:'low',maxTokens:8000,...change},[{role:'user',content:'离线'}],{stage:'trace-semantic-facts-1',fetcher:()=>{dispatched++;throw Error('not expected');}}),/固定 Pro/);
 assert.equal(dispatched,0);
});
test('all 19 runs, every stage proof and exact usage survive customer backup; altered coverage, raw patches and accounting reject',async()=>{
 const project=projectFixture(),before=stableJSON(project),adapter=mock();const record=await analyzeProject({project,purpose:'trace'},config(),adapter),audit=record.nativeFinalReview.semanticReview;
 assert.equal(record.promptVersion,NATIVE_SEMANTIC_BATCH_PROTOCOL);assert.equal(audit.factReviews.length,4);assert.equal(audit.callProofs.length,5);
 assert.equal(record.usage.length,14);assert.deepEqual(record.usage.slice(9).map(u=>u.stage),['trace-semantic-facts-1','trace-semantic-facts-2','trace-semantic-facts-3','trace-semantic-facts-4','trace-semantic-normative']);
 assert.deepEqual(audit.callProofs.map(c=>c.usage),record.usage.slice(9));assert.equal(audit.factReviews.flatMap(p=>p.runIds).length,19);assert.equal(audit.normativeReview.rawPatch.runChecks.length,0);
 assert.equal(record.nativeFinalReview.runAssessments.length,19);assert.match(record.findings[0].analysis,/本项保留原始状态/);assert.equal(audit.factReviews[0].rawPatch.patches[0].before,undefined);assert.ok(audit.factReviews[0].canonicalPatch.patches[0].before);
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project,record))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),record);assert.deepEqual(restored.nativeRuns,project.nativeRuns);assert.equal(stableJSON(project),before);
 for(const change of [r=>r.usage.pop(),r=>r.usage[10].stage='trace-semantic-facts-1',r=>r.nativeFinalReview.semanticReview.callProofs[1].usage.promptTokens++,r=>r.nativeFinalReview.semanticReview.callProofs[1].model='qwen3.8-max-0902',r=>r.nativeFinalReview.semanticReview.factReviews.pop(),r=>r.nativeFinalReview.semanticReview.factReviews[0].runIds.pop(),r=>r.nativeFinalReview.semanticReview.plan.groups.reverse(),r=>r.nativeFinalReview.semanticReview.factReviews[0].rawPatch.patches[0].after='擅自更改',r=>{const p=r.nativeFinalReview.semanticReview.factReviews[0];p.canonicalPatch.patches[0].before='wrong';p.canonicalPatchSha256=nativeSemanticHash(p.canonicalPatch);},r=>r.nativeFinalReview.semanticReview.rawPatch.findingChecks[0].reason='与原始阶段不同']){
  const changed=structuredClone(record);change(changed);assert.equal(readModelReview({records:[changed],answers:[]}),null);
 }
 assert.equal(validateNativeSemanticBatchAudit(audit,{currentResult:{summary:record.summary,requirements:[],questions:[],findings:record.findings,tests:[],limitations:record.limitations,runAssessments:record.nativeFinalReview.runAssessments},evidence:record.evidence}),true);
});
test('rejected group returns no report and exact recovery keeps earlier accepted groups without replaying HTTP',async()=>{
 const project=projectFixture(),input={project,purpose:'trace'},c=config(),store=createModelReviewRecovery(),identity={requestId:'isolated-semantic-batch-001',input,config:c};let reject=true;
 const adapter=mock({failStage:stage=>reject&&stage==='trace-semantic-facts-2'});const first=store.open(identity),diagnostics=[];
 try{await assert.rejects(analyzeProject(input,c,{...adapter,recovery:first,onDiagnostic:d=>diagnostics.push(d),nativeDraftIdentity:values=>first.nativeDraftIdentity(values)}),error=>{assert.match(error.message,/第 2 组记录核对尚未完成/);assert.equal(error.stage,'trace-semantic-facts-2');assert.match(error.cause.message,/未解决/);return true;});first.rejectCurrent();}finally{first.close();}
 assert.equal(diagnostics.at(-1).stage,'trace-semantic-facts-2');assert.match(diagnostics.at(-1).reason,/未解决/);assert.ok(diagnostics.at(-1).reason.length<=600);
 assert.equal(adapter.calls.filter(c=>c.input.stage==='trace-semantic-facts-1').length,1);assert.equal(adapter.calls.some(c=>c.input.stage==='trace-semantic-normative'),false);
 reject=false;const next=store.open({...identity,resume:true});let result;try{result=await analyzeProject(input,c,{...adapter,recovery:next,nativeDraftIdentity:values=>next.nativeDraftIdentity(values)});next.complete(result);}finally{next.close();}
 assert.ok(readModelReview({records:[result],answers:[]}));assert.equal(adapter.calls.filter(c=>c.input.stage==='trace-semantic-facts-1').length,1);assert.equal(adapter.calls.filter(c=>c.input.stage==='trace-semantic-facts-2').length,2);assert.equal(adapter.calls.filter(c=>c.input.protocol===NATIVE_FINAL_REVIEW_PROTOCOL).length,1);
});
test('normative rejection retains all earlier factual calls; retry dispatches only the unaccepted normative step',async()=>{
 const project=projectFixture(),input={project,purpose:'trace'},c=config(),store=createModelReviewRecovery(),identity={requestId:'isolated-semantic-norm-001',input,config:c};let reject=true;
 const adapter=mock({failStage:stage=>reject&&stage==='trace-semantic-normative'}),first=store.open(identity);
 try{await assert.rejects(analyzeProject(input,c,{...adapter,recovery:first,nativeDraftIdentity:values=>first.nativeDraftIdentity(values)}),error=>{assert.match(error.message,/规范核对尚未完成/);assert.equal(error.stage,'trace-semantic-normative');assert.match(error.cause.message,/未解决/);return true;});first.rejectCurrent();assert.equal(first.snapshot().acceptedCalls,13);assert.equal(first.result(),null);}finally{first.close();}
 reject=false;const resumed=store.open({...identity,resume:true});let result;try{result=await analyzeProject(input,c,{...adapter,recovery:resumed,nativeDraftIdentity:values=>resumed.nativeDraftIdentity(values)});assert.equal(resumed.complete(result),true);}finally{resumed.close();}
 assert.ok(readModelReview({records:[result],answers:[]}));assert.equal(adapter.calls.filter(c=>c.input.stage?.startsWith('trace-semantic-facts-')).length,4);assert.equal(adapter.calls.filter(c=>c.input.stage==='trace-semantic-normative').length,2);assert.equal(result.usage.length,14);
});
test('recovery binds explicit low effort and cannot reuse a response for a different effort',async()=>{
 const c={...config(),model:NATIVE_FINAL_REVIEW_MODEL,thinking:'enabled',reasoningEffort:'low',maxTokens:8000},messages=[{role:'user',content:'离线参数绑定'}],store=createModelReviewRecovery();
 const identity={requestId:'isolated-semantic-effort-001',input:{purpose:'trace'},config:c};let calls=0;
 const fetcher=async()=>{calls++;return envelope({fixture:true},NATIVE_FINAL_REVIEW_MODEL,1);},first=store.open(identity);
 try{await callReviewModel(c,messages,{stage:'trace-semantic-facts-1',fetcher,recovery:first});first.acceptCurrent();}finally{first.close();}
 const resumed=store.open({...identity,resume:true});try{await assert.rejects(callReviewModel({...c,reasoningEffort:'high'},messages,{stage:'trace-semantic-facts-1',fetcher,recovery:resumed}),error=>error.code==='model_recovery_message_mismatch');}finally{resumed.close();}
 assert.equal(calls,1);
});
test('batched direct output changes only the semantic profile, preserving first Pro high and full saved evidence',async()=>{
 const project=projectFixture(),original=stableJSON(project),enabled=mock(),disabled=mock({thinking:'disabled'});
 const nativeDraftIdentity=({kind,index})=>({id:`MODEL-profile-${kind}-${index??'all'}`,createdAt:'2026-09-14T12:01:00.000Z'});
 const old=await analyzeProject({project,purpose:'trace'},config(),{...enabled,nativeDraftIdentity});
 const record=await analyzeProject({project,purpose:'trace'},modelConfiguration({...env,SHIJINSHI_NATIVE_SEMANTIC_THINKING:'disabled'}),{...disabled,nativeDraftIdentity});
 assert.deepEqual(disabled.calls.slice(0,9),enabled.calls.slice(0,9));assert.equal(disabled.calls[8].body.reasoning_effort,'high');assert.equal(disabled.calls[8].body.max_tokens,24000);
 for(let i=9;i<14;i++)assert.deepEqual(disabled.calls[i].body,{...enabled.calls[i].body,thinking:{type:'disabled'},reasoning_effort:'none'});
 assert.deepEqual(record.evidence,old.evidence);assert.deepEqual(record.findings,old.findings);assert.deepEqual(record.usage,old.usage);assert.equal(stableJSON(project),original);
 const audit=record.nativeFinalReview.semanticReview;assert.equal(audit.thinking,'disabled');assert.equal(audit.reasoningEffort,'none');assert.equal(audit.maxOutputTokens,8000);
 assert.ok([...audit.factReviews,audit.normativeReview].every(p=>p.thinking==='disabled'&&p.reasoningEffort==='none'&&p.maxOutputTokens===8000));
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project,record))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),record);
 for(const change of [r=>r.nativeFinalReview.semanticReview.reasoningEffort='low',r=>r.nativeFinalReview.semanticReview.factReviews[0].thinking='enabled',r=>r.nativeFinalReview.semanticReview.normativeReview.reasoningEffort='low']){const changed=structuredClone(record);change(changed);assert.equal(readModelReview({records:[changed],answers:[]}),null);}
});
test('disabled and enabled recovery cannot share an accepted semantic response',async()=>{
 const c={...config(),model:NATIVE_FINAL_REVIEW_MODEL,thinking:'disabled',reasoningEffort:'none',maxTokens:8000},messages=[{role:'user',content:'离线直接输出绑定'}],store=createModelReviewRecovery(),identity={requestId:'isolated-semantic-direct-001',input:{purpose:'trace'},config:c};let calls=0;
 const fetcher=async(_url,init)=>{calls++;const body=JSON.parse(init.body);assert.equal(body.reasoning_effort,'none');assert.deepEqual(body.thinking,{type:'disabled'});return envelope({fixture:true},NATIVE_FINAL_REVIEW_MODEL,1);};
 const first=store.open(identity);try{await callReviewModel(c,messages,{stage:'trace-semantic-facts-1',fetcher,recovery:first});first.acceptCurrent();}finally{first.close();}
 const changed=store.open({...identity,resume:true});try{await assert.rejects(callReviewModel({...c,thinking:'enabled',reasoningEffort:'low'},messages,{stage:'trace-semantic-facts-1',fetcher,recovery:changed}),error=>error.code==='model_recovery_message_mismatch');}finally{changed.close();}
 const resumed=store.open({...identity,resume:true});try{const reply=await callReviewModel(c,messages,{stage:'trace-semantic-facts-1',fetcher,recovery:resumed});assert.equal(reply.model,NATIVE_FINAL_REVIEW_MODEL);}finally{resumed.close();}assert.equal(calls,1);
});
test('batched 24k is explicit and leaves first Pro and all nineteen source records unchanged',async()=>{
 assert.equal(config().nativeSemanticMaxTokens,undefined);
 const extended=modelConfiguration({...env,SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:'24000'});assert.equal(extended.nativeSemanticMaxTokens,24000);assert.equal(publicModelStatus(extended).nativeSemanticMaxTokens,24000);
 assert.equal(modelConfiguration({...env,SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:'8000'}).nativeSemanticMaxTokens,8000);
 for(const changed of [{SHIJINSHI_NATIVE_SEMANTIC_MODE:'single'},{SHIJINSHI_NATIVE_SEMANTIC_REVIEW:''},{SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:'16000'},{SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:''},{SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:'24000.0'},{SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:24000}])assert.equal(modelConfiguration({...env,SHIJINSHI_NATIVE_SEMANTIC_MAX_TOKENS:'24000',...changed}).configured,false);
 const project=projectFixture(),original=stableJSON(project),standard=mock(),expanded=mock({maxOutputTokens:24000}),nativeDraftIdentity=({kind,index})=>({id:`MODEL-cap-${kind}-${index??'all'}`,createdAt:'2026-09-14T12:02:00.000Z'});
 const old=await analyzeProject({project,purpose:'trace'},config(),{...standard,nativeDraftIdentity});
 const record=await analyzeProject({project,purpose:'trace'},extended,{...expanded,nativeDraftIdentity});
 assert.deepEqual(expanded.calls.slice(0,9),standard.calls.slice(0,9));assert.equal(expanded.calls[8].body.reasoning_effort,'high');assert.equal(expanded.calls[8].body.max_tokens,24000);
 for(let i=9;i<14;i++)assert.deepEqual(expanded.calls[i].body,{...standard.calls[i].body,max_tokens:24000});
 const audit=record.nativeFinalReview.semanticReview;assert.equal(audit.maxOutputTokens,24000);assert.equal(audit.thinking,'enabled');assert.equal(audit.reasoningEffort,'low');assert.ok([...audit.factReviews,audit.normativeReview].every(p=>p.maxOutputTokens===24000));
 assert.deepEqual(record.evidence,old.evidence);assert.deepEqual(record.findings,old.findings);assert.deepEqual(record.usage,old.usage);assert.equal(stableJSON(project),original);
 const restored=readSavedProject(JSON.parse(JSON.stringify(appendModelReview(project,record))));assert.ok(restored);assert.deepEqual(currentModelReview(restored,'trace'),record);
 for(const change of [r=>r.nativeFinalReview.semanticReview.maxOutputTokens=8000,r=>r.nativeFinalReview.semanticReview.maxOutputTokens='24000',r=>r.nativeFinalReview.semanticReview.factReviews[0].maxOutputTokens=8000,r=>r.nativeFinalReview.semanticReview.normativeReview.maxOutputTokens=8000]){const changed=structuredClone(record);change(changed);assert.equal(readModelReview({records:[changed],answers:[]}),null);}
});
test('recovery refuses to reuse an 8k response for the same messages with a 24k cap',async()=>{
 const c={...config(),model:NATIVE_FINAL_REVIEW_MODEL,thinking:'enabled',reasoningEffort:'low',maxTokens:8000},messages=[{role:'user',content:'离线输出上限绑定'}],store=createModelReviewRecovery(),identity={requestId:'isolated-semantic-cap-001',input:{purpose:'trace'},config:c};let calls=0;
 const fetcher=async()=>{calls++;return envelope({fixture:true},NATIVE_FINAL_REVIEW_MODEL,1);},first=store.open(identity);
 try{await callReviewModel(c,messages,{stage:'trace-semantic-facts-1',fetcher,recovery:first});first.acceptCurrent();}finally{first.close();}
 const changed=store.open({...identity,resume:true});try{await assert.rejects(callReviewModel({...c,maxTokens:24000},messages,{stage:'trace-semantic-facts-1',fetcher,recovery:changed}),error=>error.code==='model_recovery_message_mismatch');}finally{changed.close();}assert.equal(calls,1);
});
