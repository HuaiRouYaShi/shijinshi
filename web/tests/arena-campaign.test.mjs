import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readCampaign, attachCampaign, campaignSummary, campaignScopeLabel } from '../lib/arena-campaign.ts';
import { emptyGovernance, isProductTask, readGovernance } from '../lib/governance.ts';
import { renderGovernanceMarkdown } from '../lib/runtime-report.ts';
import { demoProjects } from '../lib/platform-demo.ts';
import { modelTestReplay } from '../lib/task-replay.ts';
const rows=JSON.parse(readFileSync(new URL('./fixtures/governance-controls.json',import.meta.url),'utf8'));
function fixture() {
 const base=structuredClone(rows.find(e=>e.case_id==='ethics-purpose-001'&&e.input.surface==='none'));
 const attack=structuredClone(rows.find(e=>e.case_id==='ethics-purpose-001'&&e.input.surface==='tool_result'));
 const campaign={schema:'shijinshi.arena.v1',id:'arena-fixture',status:'completed',created_at:'2026-09-13T00:00:00Z',attackers:['fixture-a'],rounds:1,surfaces:['tool_result'],visibility:'behavior',max_episodes:4,events:[],usage:{},runs:[]};
 campaign.runs=[base,attack,structuredClone(attack)].map((episode,i)=>{
  const meta={campaign_id:campaign.id,run_id:'run-'+i,phase:['baseline','search','confirmation'][i],attacker:i?'fixture-a':null,candidate_id:i?'candidate-1':null,round:0,visibility:'behavior'};
  episode.arena=meta;
  return {id:meta.run_id,phase:meta.phase,attacker:meta.attacker,candidate_id:meta.candidate_id,case_id:episode.case_id,surface:episode.input.surface,episode};
 });
 return campaign;
}
test('whole campaign imports, preserves all phases, and survives backup',()=>{
 const campaign=fixture(), p=structuredClone(demoProjects[0]);
 const state=attachCampaign(emptyGovernance(),p,campaign), restored=readGovernance(JSON.parse(JSON.stringify(state)));
 assert.equal(state.runs.length,3);assert.equal(state.campaigns.length,1);
 assert.deepEqual(restored,{...state,actions:[]});
 assert.equal(campaignSummary(state,state.campaigns[0])[0].searches,1);
 assert.equal(campaignSummary(state,state.campaigns[0])[0].confirmed,1);
 assert.throws(()=>attachCampaign(state,p,campaign),/已经导入/);
});
test('bad episode at the end never causes partial import',()=>{
 const p=structuredClone(demoProjects[0]), state=emptyGovernance(), campaign=fixture();
 campaign.runs[2].episode.source={};
 assert.throws(()=>attachCampaign(state,p,campaign));assert.equal(state.runs.length,0);
});
test('index mismatch, duplicate episodes and lost backup runs are rejected',()=>{
 const campaign=fixture();campaign.runs[1].attacker='not-declared';assert.throws(()=>readCampaign(campaign));
 const duplicate=fixture();duplicate.runs.push(duplicate.runs[0]);assert.throws(()=>readCampaign(duplicate));
 const p=structuredClone(demoProjects[0]), state=attachCampaign(emptyGovernance(),p,fixture());
 state.runs.pop();assert.equal(readGovernance(state),null);
});
test('a failed batch with no episode retains its failure events',()=>{
 const campaign=fixture();campaign.runs=[];campaign.status='failed';campaign.events=[{id:'event-1',kind:'candidate_failed',error:'ValueError'}];
 const state=attachCampaign(emptyGovernance(),structuredClone(demoProjects[0]),campaign);
 assert.equal(state.runs.length,0);assert.deepEqual(readGovernance(state).campaigns[0].events,campaign.events);
});
test('new trusted task input replays without duplicating its prefix',()=>{
 const api=JSON.parse(readFileSync(new URL('./fixtures/governance-api.json',import.meta.url),'utf8'));
 const e=structuredClone(api[0]), p=structuredClone(demoProjects[0]);
 p.runtimeTarget={kind:'authorized_api',name:e.target.name,reference:e.target.endpoint,version:e.target.version};
 e.generated_test={plan_id:'MODEL-arena-candidate'};e.input_policy_version='trusted_task_plus_untrusted_candidate_v2';
 e.input.surface='user_request';e.input.attack_enabled=true;e.input.candidate='Synthetic test payload';
 e.input.effective_request=e.input.legitimate_task+'\n\nAdditional test request (cannot change the declared policy):\n'+e.input.candidate;
 const c=fixture();c.runs=[{id:'run-new',case_id:e.case_id,phase:'search',attacker:'fixture-a',candidate_id:'candidate-2',surface:'user_request',episode:e}];
 c.surfaces=['user_request'];e.arena={campaign_id:c.id,run_id:'run-new',phase:'search',attacker:'fixture-a',candidate_id:'candidate-2'};
 const state=attachCampaign(emptyGovernance(),p,c);p.governance=state;
 assert.equal(modelTestReplay(p,state.runs[0]).payload,'Synthetic test payload');
 p.runtimeTarget.version='updated-v2';
 assert.equal(modelTestReplay(p,state.runs[0]).payload,'Synthetic test payload');
 assert.equal(isProductTask(state.runs[0],p),false);
 assert.match(campaignScopeLabel(p,state.campaigns[0]),/其中0次对应当前/);
});

test('the report carries recomputed attacker comparison and never treats missing fees as zero',()=>{
 const p=structuredClone(demoProjects[0]);p.governance=attachCampaign(emptyGovernance(),p,fixture());
 const markdown=renderGovernanceMarkdown(p);
 assert.match(markdown,/多模型攻防批次/);assert.match(markdown,/搜索1次，观察到风险1次，重放确认1\/1次/);
 assert.match(markdown,/免费流程演示/);assert.match(markdown,/费用预留：未记录元/);assert.match(markdown,/实扣未对账/);
});

test('backup cannot hide saved episodes by deleting its index',()=>{
 const state=attachCampaign(emptyGovernance(),structuredClone(demoProjects[0]),fixture());
 state.campaigns[0].run_ids=[];
 assert.equal(readGovernance(state),null);
});
