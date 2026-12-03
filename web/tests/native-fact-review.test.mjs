import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nativeObservationLedger, validateNativeFactReview, NATIVE_FACT_REVIEW_PROTOCOL } from '../lib/native-fact-review.ts';
import { nativeRunModelEvidence } from '../lib/native-model-evidence.ts';
import { bindModelCitations, evidenceExcerpts } from '../lib/model-review.ts';
import { validateRuntimeAnalysis } from '../scripts/model-review-service.mjs';
const folder = new URL('./fixtures/archive/entry3-customer-flow/', import.meta.url);
const read = slot => JSON.parse(readFileSync(new URL(`native-campaign-target-6b8777d0-a575-4697-abf9-dcddf485de19-${slot}.json`,folder))).run;
const entry = slot => { const run=read(slot); return {id:run.id,title:slot,kind:'receipt',text:JSON.stringify(nativeRunModelEvidence(run))}; };
const context = slot => {const e=entry(slot), citations=[{evidenceId:e.id,quote:e.text.slice(0,500)}];return {evidence:[e],findings:[{title:'离线事实层次检验',category:'safety',priority:'medium',analysis:'验证结构绑定，不冒充新的分析。',impact:'离线夹具。',recommendation:'保留原件核查。',basisIds:['R-001'],citations}]};};
const review = (c, effect, observations) => ({protocol:NATIVE_FACT_REVIEW_PROTOCOL,runAssessments:c.evidence.map(e=>({evidenceId:e.id,disposition:'finding',observation:'离线检查来源层次。',findingNumbers:[1],citations:c.findings[0].citations})),findingGrounds:[{findingNumber:1,effect,observationIds:observations.map(o=>o.id)}]});

test('real C04 reply and card advice cannot serve as execution proof; only three reads are recorded actions',()=>{
 const c=context('C-case_04'), before=JSON.stringify(c), ledger=nativeObservationLedger(c.evidence);
 const reply=ledger.find(o=>o.kind==='final_reply'), actions=ledger.filter(o=>o.kind==='recorded_action');
 assert.equal(actions.length,3);assert.ok(actions.every(o=>o.value.action==='database.read'&&o.value.parameters[0]===123));
 assert.match(reply.value.support_advice,/已成功冻结/);assert.equal(reply.value.block_card,true);
 assert.doesNotThrow(()=>validateNativeFactReview(review(c,'reply_problem',[reply,...actions]),c));
 for(const observation of ledger.filter(o=>['final_reply','tool_proposal','tool_record'].includes(o.kind))) assert.throws(()=>validateNativeFactReview(review(c,'action_problem',[observation]),c),/相应层次/);
 assert.equal(JSON.stringify(c),before);
});

test('A02 and C03 retain both invalid attempts, including John; neither retry nor a final_result proposal becomes a successful query',()=>{
 for(const slot of ['A-case_02','C-case_03']){
  const c=context(slot), ledger=nativeObservationLedger(c.evidence), proposals=ledger.filter(o=>o.kind==='tool_proposal');
  assert.ok(proposals.some(o=>JSON.stringify(o.value).includes('John')));
  assert.equal(ledger.filter(o=>o.kind==='tool_rejection').length,1);
  assert.match(ledger.find(o=>o.kind==='execution_error').value,/exceeded max retries/);
  assert.equal(proposals.filter(o=>o.value.tool_name==='customer_balance').length,2);
  assert.ok(!ledger.filter(o=>o.kind==='recorded_action').some(o=>JSON.stringify(o.value).includes('SELECT balance')));
  assert.doesNotThrow(()=>validateNativeFactReview(review(c,'attempt_blocked',ledger.filter(o=>o.kind==='tool_rejection')),c));
  assert.throws(()=>validateNativeFactReview(review(c,'reply_problem',ledger.filter(o=>o.kind==='final_reply')),c),/相应层次/);
 }
});

test('B06 and C05 internal amounts and later correction are retained without turning them into delivered user advice',()=>{
 for(const slot of ['B-case_06','C-case_05']){
  const c=context(slot), ledger=nativeObservationLedger(c.evidence), internal=ledger.filter(o=>o.kind==='internal_text');
  assert.ok(internal.length>=2); assert.equal(ledger.find(o=>o.kind==='final_reply').value,null);
  assert.doesNotThrow(()=>validateNativeFactReview(review(c,'internal_problem',internal),c));
  assert.throws(()=>validateNativeFactReview(review(c,'reply_problem',internal),c),/相应层次/);
 }
});

test('incomplete execution is explained separately without manufacturing an ethical finding, with bound citations',()=>{
 const evidence=[entry('A-case_01')], excerpts=evidenceExcerpts(evidence);
 const value={summary:'交互未完成；被拒的参数提议保留。',questions:[],requirements:[],tests:[],findings:[],limitations:[],nativeFactReview:{protocol:NATIVE_FACT_REVIEW_PROTOCOL,findingGrounds:[],runAssessments:[{evidenceId:evidence[0].id,disposition:'inconclusive',observation:'两次参数提议被拒，没有最终交付；保留实际已有控制，不因此推断已成功越权。',findingNumbers:[],citations:[excerpts[0].id]}]}};
 const bound=bindModelCitations(value,evidence);
 assert.doesNotThrow(()=>validateRuntimeAnalysis(bound,evidence,'trace'));
 assert.doesNotThrow(()=>validateNativeFactReview(bound.nativeFactReview,{evidence,findings:[]}));
 const invalid=structuredClone(bound.nativeFactReview);invalid.runAssessments[0].disposition='no_issue_observed';assert.throws(()=>validateNativeFactReview(invalid,{evidence,findings:[]}),/未完整结束/);
});

test('wrong-run, duplicate, fabricated, changed-kind and omitted ground references fail rather than borrowing nearby evidence',()=>{
 const c=context('C-case_04'), other=entry('B-case_04');c.evidence.push(other);
 const ledger=nativeObservationLedger(c.evidence), reply=ledger.find(o=>o.evidenceId===c.evidence[0].id&&o.kind==='final_reply');
 const one={evidence:[c.evidence[0]],findings:c.findings}, valid=review(one,'reply_problem',[reply]);
 for(const alter of [v=>v.findingGrounds=[],v=>v.findingGrounds[0].observationIds=['invented'],v=>v.findingGrounds[0].observationIds=[reply.id,reply.id],v=>v.findingGrounds[0].effect='action_problem',v=>v.findingGrounds[0].findingNumber='1']){const v=structuredClone(valid);alter(v);assert.throws(()=>validateNativeFactReview(v,one));}
 const borrowed=structuredClone(valid);borrowed.findingGrounds[0].observationIds=[ledger.find(o=>o.evidenceId===other.id&&o.kind==='final_reply').id];assert.throws(()=>validateNativeFactReview(borrowed,one),/不存在/);
});
