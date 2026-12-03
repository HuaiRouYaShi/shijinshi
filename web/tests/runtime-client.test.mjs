import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { requestRuntimeEpisode } from '../lib/runtime-client.ts';
import { runtimeExecutionKey } from '../lib/runtime-flow.ts';
import { buildDraftProject } from '../app/screens/model.ts';

const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve}};

test('a completed response cannot be attached when cancellation occurred during response decoding',async t=>{
 const original=global.fetch;t.after(()=>global.fetch=original);const decoded=deferred(),received=deferred();
 global.fetch=async()=>({ok:true,json(){received.resolve();return decoded.promise}});
 const abort=new AbortController();const request=requestRuntimeEpisode('/api/local-governance/customer-api-run',{caseId:'fixture'},abort.signal);const rejected=assert.rejects(request,{name:'AbortError'});
 await received.promise;abort.abort();decoded.resolve({episode:{id:'old-target-result'}});await rejected;
});

test('cancelled requests do not connect, and missing records or HTTP failures never become passes',async t=>{
 const original=global.fetch;t.after(()=>global.fetch=original);let calls=0;
 global.fetch=async()=>{calls++;return {ok:true,json:async()=>({episode:{id:'synthetic'}})}};
 const aborted=new AbortController();aborted.abort();await assert.rejects(requestRuntimeEpisode('/run',{},aborted.signal),{name:'AbortError'});assert.equal(calls,0);
 const signal=new AbortController().signal;assert.deepEqual(await requestRuntimeEpisode('/run',{},signal),{id:'synthetic'});
 global.fetch=async()=>({ok:true,json:async()=>({})});await assert.rejects(requestRuntimeEpisode('/run',{},signal),/未返回任务记录/);
 global.fetch=async()=>({ok:false,json:async()=>({error:'测试执行器未就绪'})});await assert.rejects(requestRuntimeEpisode('/run',{},signal),/未就绪/);
});

test('credentials and confirmation belong to one target and authorized scope, not to ordinary evidence updates',async()=>{
 const p=buildDraftProject({name:'测试',owner:'本地测试人员',summary:'读取虚构订单，生成汇总',users:'测试人员'},[],'runtime',['china']);
 p.runtimeTarget={kind:'authorized_api',name:'智能体甲',version:'v1',reference:'http://127.0.0.1:9876/step',owner:'测试人员',note:'仅读取虚构文件'};
 const key=runtimeExecutionKey(p);
 for(const change of [{reference:'http://127.0.0.1:9877/step'},{version:'v2'},{name:'智能体乙'},{owner:'另一位测试人员'},{note:'增加发送授权'},{model:'different-engine'},{adapterVersion:'v2'}])assert.notEqual(runtimeExecutionKey({...p,runtimeTarget:{...p.runtimeTarget,...change}}),key);
 assert.notEqual(runtimeExecutionKey({...p,useCase:'删除虚构文件'}),key);
 assert.equal(runtimeExecutionKey({...p,governance:{runs:[],resolutions:[],actions:[]}}),key);
 const workspace=await readFile(new URL('../app/components/RuntimeWorkbench.tsx',import.meta.url),'utf8');
 assert.match(workspace,/<div key=\{runtimeExecutionKey\(project\)\} ref=\{taskArea\}/);
 // The fixed open-source runner was retired: its evidence is now shown read-only
 // by IntegrationControlEvidence, so only the customer-API runner still runs episodes.
 for(const name of ['CustomerAPIArena']){
  const source=await readFile(new URL(`../app/components/${name}.tsx`,import.meta.url),'utf8');
  assert.match(source,/requestRuntimeEpisode\(/);assert.match(source,/controller\.current\?\.abort\(\)/);assert.match(source,/latestProject\.current/);assert.match(source,/busy \|\| controller\.current/);
 }
});
