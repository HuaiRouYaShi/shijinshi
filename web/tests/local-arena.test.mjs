import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,rm,writeFile,mkdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {EventEmitter} from 'node:events';
import {PassThrough} from 'node:stream';
import {randomUUID} from 'node:crypto';
import {localArenaPlugin,arenaModels,validateArenaInput} from '../scripts/local-arena.mjs';

const scope='a'.repeat(64);
const config=()=>({scope,requestId:randomUUID(),mode:'demo',caseIds:['ethics-fairness-001'],attackers:arenaModels,rounds:1,surface:'tool_result',budgetCny:5,authorized:false});
async function setup(options={}) {
 const folder=await mkdtemp(join(tmpdir(),'arena-api-test-'));let middleware;
 const server=createServer((req,res)=>middleware(req,res,()=>{res.statusCode=404;res.end();}));
 localArenaPlugin({python:process.execPath,folder,...options}).configureServer({httpServer:server,middlewares:{use(fn){middleware=fn;}}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const base=`http://127.0.0.1:${server.address().port}`;
 const request=(path,input,origin=base)=>fetch(base+path,input?{method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(input)}:{});
 return {folder,request,close:async()=>{await new Promise(r=>server.close(r));await rm(folder,{recursive:true,force:true});}};
}
function fakeSpawn() {
 const children=[];
 const spawn=(_command,args)=>{
  const child=new EventEmitter();child.stdout=new PassThrough();child.stderr=new PassThrough();child.stdin=new PassThrough();
  child.input='';child.stdin.on('data',chunk=>child.input+=chunk);child.output=args.at(-1);
  child.signals=[];child.kill=signal=>{child.signals.push(signal);return true;};children.push(child);return child;
 };
 return {children,spawn};
}
test('cross-origin and unapproved settings cannot create a job',async()=>{
 const fake=fakeSpawn(),s=await setup({spawn:fake.spawn});
 try {
  assert.equal((await s.request('/api/arena/jobs',config(),'https://external.invalid')).status,403);
  for(const change of [{budgetCny:51},{attackers:['x']},{caseIds:['../x']},{rounds:8},{apiKey:'not-accepted'}])assert.equal((await s.request('/api/arena/jobs',{...config(),...change})).status,400);
  assert.equal(fake.children.length,0);
 }finally{await s.close();}
});
test('same start is idempotent and cancellation does not depend on the start connection',async()=>{
 const fake=fakeSpawn(),s=await setup({spawn:fake.spawn});
 try {
  const input={...config(),projectId:'LOCAL-fixture'};
  const started=await(await s.request('/api/arena/jobs',input)).json();assert.equal(started.job.status,'running');
  assert.equal((await(await s.request('/api/arena/jobs',input)).json()).job.id,input.requestId);assert.equal(fake.children.length,1);
  assert.equal((await s.request('/api/arena/jobs',{...input,budgetCny:6})).status,400);
  assert.equal((await s.request('/api/arena/jobs',config())).status,400);
  const status=await(await s.request(`/api/arena/status?scope=${scope}`)).json();assert.equal(status.job.id,input.requestId);
  const cancel=await(await s.request(`/api/arena/jobs/${input.requestId}/cancel`,{})).json();assert.equal(cancel.job.status,'stopping');
  assert.deepEqual(fake.children[0].signals,['SIGINT']);
  await mkdir(join(fake.children[0].output,'campaign'));
  await writeFile(join(fake.children[0].output,'campaign/campaign.json'),JSON.stringify({id:'fixture-campaign',status:'stopped',runs:[],events:[]}));
  await writeFile(join(fake.children[0].output,'terminal.json'),JSON.stringify({status:'stopped'}));fake.children[0].emit('close',2);
  await new Promise(r=>setTimeout(r,30));
  assert.equal((await(await s.request(`/api/arena/status?scope=${scope}`)).json()).job.status,'stopped');
  const changed=await(await s.request(`/api/arena/status?scope=${'b'.repeat(64)}&projectId=LOCAL-fixture`)).json();
  assert.equal(changed.job,null);assert.equal(changed.otherActive,null);assert.equal(changed.otherResults[0].id,input.requestId);
  assert.equal((await s.request(`/api/arena/jobs/${input.requestId}/result`)).status,200);
  const subtask=join(fake.children[0].output,'customer-'+ 'f'.repeat(32));await mkdir(join(subtask,'run'),{recursive:true});
  await writeFile(join(subtask,'run/episode.json'),JSON.stringify({completed:false,receipts:[{id:'partial-receipt'}]}));
  await writeFile(join(subtask,'ephemeral-connection.json'),'fixture-broker-secret');
  const download=await s.request(`/api/arena/jobs/${input.requestId}/evidence`),raw=await download.text();
  assert.match(download.headers.get('content-disposition'),/^attachment/);
  assert.equal(JSON.parse(raw).subtasks[0].episode.receipts[0].id,'partial-receipt');assert.ok(!raw.includes('fixture-broker-secret'));
 }finally{await s.close();}
});
test('plugin construction during a build cannot change stored job state',async()=>{
 const folder=await mkdtemp(join(tmpdir(),'arena-build-test-')),id=randomUUID();
 try {
  await mkdir(join(folder,id));await writeFile(join(folder,id,'job.json'),JSON.stringify({id,status:'running'}));
  localArenaPlugin({folder,python:process.execPath});await new Promise(r=>setTimeout(r,30));
  assert.equal(JSON.parse(await readFile(join(folder,id,'job.json'),'utf8')).status,'running');
 }finally{await rm(folder,{recursive:true,force:true});}
});
test('a synchronous runner launch failure is terminal and permits another request',async()=>{
 const fake=fakeSpawn();let attempts=0;
 const s=await setup({spawn:(...args)=>{if(++attempts===1)throw new Error('fixture launch failure');return fake.spawn(...args);}});
 try {
  const first=config(),failed=await(await s.request('/api/arena/jobs',first)).json();
  assert.equal(failed.job.status,'failed');assert.equal(failed.job.reason,'runner_unavailable');
  assert.equal((await(await s.request('/api/arena/jobs',first)).json()).job.status,'failed');assert.equal(attempts,1);
  assert.equal((await s.request('/api/arena/jobs',config())).status,202);assert.equal(attempts,2);
  fake.children[0].emit('close',2);await new Promise(r=>setTimeout(r,30));
 }finally{await s.close();}
});
test('two simultaneous starts create at most one worker',async()=>{
 const fake=fakeSpawn(),s=await setup({spawn:fake.spawn});
 try{
  const responses=await Promise.all([s.request('/api/arena/jobs',config()),s.request('/api/arena/jobs',config())]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[202,400]);assert.equal(fake.children.length,1);
  fake.children[0].emit('close',2);await new Promise(r=>setTimeout(r,30));
 }finally{await s.close();}
});
test('live credentials go only to stdin and missing authorization is rejected',async()=>{
 const fake=fakeSpawn(),s=await setup({spawn:fake.spawn,env:{SHIJINSHI_ARENA_API_KEY:'fixture-provider-secret'}});
 try{
  const input={...config(),mode:'live',authorized:true,target:{endpoint:'http://127.0.0.1:9/step',name:'fixture',version:'v1'},credential:'fixture-target-secret'};
  assert.throws(()=>validateArenaInput({...input,authorized:false}));
  const res=await s.request('/api/arena/jobs',input);assert.equal(res.status,process.platform==='darwin'?202:400);
  if(process.platform==='darwin'){
   const job=(await res.json()).job;
   assert.ok(!JSON.stringify(job).includes('secret'));
   const disk=await readFile(join(s.folder,job.id,'job.json'),'utf8');assert.ok(!disk.includes('secret'));
   assert.equal(JSON.parse(fake.children[0].input).apiKey,'fixture-provider-secret');
   fake.children[0].emit('close',2);await new Promise(r=>setTimeout(r,30));
  }
 }finally{await s.close();}
});
