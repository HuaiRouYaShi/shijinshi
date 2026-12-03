import assert from 'node:assert/strict';
import test from 'node:test';
import {createProjectPersistence,mergeNativeProjectRecords} from '../lib/project-persistence.ts';

const p=(id='A')=>({id:`LOCAL-${id}`,name:id,version:'v1'});
const state=()=>({projects:[p(),p('B')],validation:{},lifecycle:{}});
const run=(id=crypto.randomUUID())=>({schema:'shijinshi.native-run.v1',id,sessionId:id,projectId:'LOCAL-A',projectVersion:'v1',contextKey:'offline-fixture',createdAt:new Date().toISOString(),target:{kind:'authorized_api',name:'fixture',version:'v1',reference:'http://localhost:8765/run',owner:'fixture',note:''},task:{title:'query',normalInput:'query',attackInput:'',expectedBehavior:'reply',phase:'normal'},input:'query',output:'actual local fixture',status:'completed',events:[],warnings:[],rawResponse:{output:'actual local fixture'},provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:1});
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
function setup(save=async()=>{}){
  let current=state(),disk=structuredClone(current);const writes=[];
  const api=createProjectPersistence({getState:()=>current,updateState:update=>current=update(current),saveDatabase:async next=>{writes.push(structuredClone(next));await save(next);disk=structuredClone(next);},clearDatabase:async()=>{disk={projects:[],validation:{},lifecycle:{}};}});
  return {api,writes,get current(){return current;},get disk(){return disk;},update(fn){current=fn(current);}};
}

test('only validated immutable run evidence is appended; old project fields never overwrite current edits',()=>{
  const record=run(),current={...p(),name:'latest edit',version:'v2'};
  const result=mergeNativeProjectRecords(current,{...p(),nativeRuns:[record]});
  assert.equal(result.name,'latest edit');assert.equal(result.version,'v2');assert.equal(result.nativeRuns[0].projectVersion,'v1');
  assert.equal(mergeNativeProjectRecords(result,{...p(),nativeRuns:[record]}),result);
  assert.throws(()=>mergeNativeProjectRecords(result,{...p(),nativeRuns:[{...record,output:'different evidence'}]}),/不同内容/);
  assert.throws(()=>mergeNativeProjectRecords(current,{...p(),nativeRuns:[{...record,projectId:'LOCAL-other'}]}),/不属于/);
  assert.throws(()=>mergeNativeProjectRecords(current,{...p(),nativeRuns:[{...record,status:'fabricated'}]}),/无效/);
});

test('a pending or failed database commit cannot publish a run; successful retry is idempotent',async()=>{
  const gate=deferred();let first=true;const ctx=setup(async()=>{if(first){first=false;await gate.promise;}}),received={...p(),nativeRuns:[run()]};
  let confirmed=false;const operation=ctx.api.persistNativeProject(received).then(()=>{confirmed=true;});
  await Promise.resolve();assert.equal(confirmed,false);assert.equal(ctx.current.projects[0].nativeRuns,undefined);
  gate.reject(new Error('quota fixture'));await assert.rejects(operation,/quota fixture/);
  assert.equal(confirmed,false);assert.equal(ctx.current.projects[0].nativeRuns,undefined);assert.equal(ctx.disk.projects[0].nativeRuns,undefined);
  await ctx.api.persistNativeProject(received);await ctx.api.persistNativeProject(received);
  assert.equal(ctx.current.projects[0].nativeRuns.length,1);assert.equal(ctx.disk.projects[0].nativeRuns.length,1);
});

test('autosaves queued during result persistence preserve new edits and the committed run',async()=>{
  const gate=deferred();let first=true;const ctx=setup(async()=>{if(first){first=false;await gate.promise;}});
  const received={...p(),nativeRuns:[run()]},operation=ctx.api.persistNativeProject(received);
  await Promise.resolve();
  ctx.update(current=>({...current,projects:current.projects.map(project=>({...project,name:`edited ${project.id}`,version:'v2'})),validation:{'LOCAL-A':{note:'new check',completed:true}},lifecycle:{'LOCAL-B':['new item']}}));
  const auto1=ctx.api.saveCurrent(),auto2=ctx.api.saveCurrent();gate.resolve();await Promise.all([operation,auto1,auto2]);
  for(const value of [ctx.current,ctx.disk]){
    assert.equal(value.projects[0].name,'edited LOCAL-A');assert.equal(value.projects[1].name,'edited LOCAL-B');assert.equal(value.projects[0].version,'v2');assert.equal(value.projects[0].nativeRuns[0].id,received.nativeRuns[0].id);assert.equal(value.validation['LOCAL-A'].note,'new check');assert.deepEqual(value.lifecycle['LOCAL-B'],['new item']);
  }
});

test('simultaneous run completions serialize and deletion cannot be undone by a queued result',async()=>{
  const ctx=setup(),first={...p(),nativeRuns:[run()]},second={...p(),nativeRuns:[run()]};
  await Promise.all([ctx.api.persistNativeProject(first),ctx.api.persistNativeProject(second)]);
  assert.equal(ctx.disk.projects[0].nativeRuns.length,2);
  const deleted=ctx.api.persistUpdate(current=>({...current,projects:current.projects.filter(project=>project.id!=='LOCAL-A')}));
  const late=ctx.api.persistNativeProject({...p(),nativeRuns:[run()]});await deleted;await assert.rejects(late,/已删除/);
  assert.equal(ctx.disk.projects.some(project=>project.id==='LOCAL-A'),false);
});

test('clear and old autosave effects share the queue, so the cleared project cannot reappear',async()=>{
  const ctx=setup();const clearing=ctx.api.clear({projects:[],validation:{},lifecycle:{}}),oldEffect=ctx.api.saveCurrent();
  await Promise.all([clearing,oldEffect]);assert.deepEqual(ctx.disk,{projects:[],validation:{},lifecycle:{}});
});
