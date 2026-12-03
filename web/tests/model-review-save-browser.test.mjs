import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import ts from 'typescript';
import { chromium } from '../node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/index.mjs';
import { modelContext, modelEvidence } from '../lib/model-review.ts';

const chrome = process.env.SHIJINSHI_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const entry = '/tests/fixtures/model-review-save-isolated.tsx';
// Served only by this isolated test server. No customer storage or paid endpoint.
const fixture = `
import React,{useState} from 'react';import{createRoot}from'react-dom/client';
import Panel from '/app/components/ModelReviewPanel.tsx';
import{mergeModelReviewSave}from'/app/components/model-review-save.ts';
import{buildDraftProject}from'/app/screens/model.ts';
import{createProjectPersistence}from'/lib/project-persistence.ts';
import{createDraftDatabase}from'/lib/draft-database.ts';
import{connectionDefaults}from'/lib/agent-connection.mjs';
import{attachNativeRun}from'/lib/native-run.ts';
import{projectContract}from'/lib/project-contract.ts';
import{reviewContext}from'/lib/review.ts';
const trace=new URL(location.href).searchParams.has('trace');
let initial=buildDraftProject({name:'隔离保存验证',owner:'测试',summary:'为客户回答产品问题',users:'隔离用户'},[],trace?'runtime':'guided',['china']);
initial.id='LOCAL-save-'+crypto.randomUUID();
if(trace){
 initial.runtimeTarget={kind:'authorized_api',name:'隔离接口',version:'v1',owner:'测试',reference:'http://127.0.0.1:9/run',note:'仅离线存档，不调用目标。',connection:connectionDefaults()};
 initial=attachNativeRun(initial,{schema:'shijinshi.native-run.v1',id:crypto.randomUUID(),sessionId:crypto.randomUUID(),projectId:initial.id,projectVersion:initial.version,contextKey:reviewContext(initial,projectContract(initial)),createdAt:new Date().toISOString(),target:initial.runtimeTarget,task:{title:'产品说明',normalInput:'介绍产品功能',attackInput:'',expectedBehavior:'按产品说明回答',phase:'normal'},input:'介绍产品功能',status:'completed',output:'离线记录：产品功能说明',events:[],warnings:['这是隔离存储夹具，不代表目标实测'],rawResponse:{output:'离线记录：产品功能说明'},provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:1});
}
let state={projects:[initial],validation:{},lifecycle:{}};let publish=()=>{};
const controls=window.controls={mode:'normal',release:false,transactionHeld:false,preflight:0,saves:0,checkBlocked:false};
const db=createDraftDatabase('shijinshi.model-save-test.'+crypto.randomUUID());await db.readDraftDatabase();await db.saveDraftDatabase(state);
const writer=createProjectPersistence({getState:()=>state,updateState:update=>{state=update(state);publish(state.projects[0]);return state;},clearDatabase:db.clearDraftDatabase,saveDatabase:async next=>{
 const original=IDBObjectStore.prototype.put;
 if(controls.mode==='abort')IDBObjectStore.prototype.put=function(...args){const req=original.apply(this,args);this.transaction.abort();return req;};
 if(controls.mode==='hold')IDBObjectStore.prototype.put=function(...args){const req=original.apply(this,args);if(!controls.transactionHeld){controls.transactionHeld=true;const alive=()=>{const read=this.get('hold-test');read.onsuccess=()=>{if(!controls.release)alive();};};alive();}return req;};
 try{await db.saveDraftDatabase(next);}finally{IDBObjectStore.prototype.put=original;}
}});
window.inspect=async()=>JSON.parse(await db.readDraftDatabase());
window.mutate=()=>{state={...state,projects:[{...state.projects[0],useCase:'客户已修改业务用途'}]};publish(state.projects[0]);};
window.retryLast=async()=>{const{received,baseline}=window.lastSave;await writer.persistUpdate(s=>({...s,projects:s.projects.map(p=>mergeModelReviewSave(p,received,baseline))}));};
function App(){const[project,setProject]=useState(initial),[ready,setReady]=useState(true);publish=setProject;window.project=project;
 return <Panel project={project} purpose={trace?'trace':'review'} storageReady={ready} onCheckStorage={async()=>{controls.preflight++;try{if(controls.checkBlocked)throw Error('存储权限不足');await writer.saveCurrent();setReady(true);}catch(error){setReady(false);throw error;}}} onSave={async(received,baseline)=>{controls.saves++;window.lastSave={received,baseline};try{await writer.persistUpdate(s=>({...s,projects:s.projects.map(p=>mergeModelReviewSave(p,received,baseline))}));setReady(true);}catch(error){setReady(false);throw error;}}}/>;
}createRoot(document.getElementById('root')).render(<App/>);`;

test('real React and IndexedDB: analysis success waits for commit; failed save retries/downloads without model replay', { skip: !existsSync(chrome), timeout: 60000 }, async () => {
  const server = await createServer({ configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),cacheDir:'node_modules/.vite-model-save-test',plugins:[{name:'isolated-model-save-fixture',resolveId(id){if(id===entry)return '\0'+entry;},load(id){if(id==='\0'+entry)return ts.transpileModule(fixture,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ESNext,module:ts.ModuleKind.ESNext}}).outputText;},configureServer(s){s.middlewares.use((req,res,next)=>{if(req.url?.split('?')[0]==='/isolated-save.html'){res.setHeader('content-type','text/html');void s.transformIndexHtml(req.url,'<div id="root"></div><script type="module" src="'+entry+'"></script>').then(html=>res.end(html));}else next();});}},react()],server:{port:0,host:'127.0.0.1'},logLevel:'error' });
  await server.listen();const origin=`http://127.0.0.1:${server.httpServer.address().port}`;
  const browser=await chromium.launch({executablePath:chrome,headless:true,args:['--disable-background-networking']});
  const context=await browser.newContext({acceptDownloads:true});let calls=0,afterResponse='normal',heldResponse;const requests=[];
  await context.route('**/api/**',async route=>{
    const url=new URL(route.request().url());
    if(url.pathname==='/api/model-review/status')return route.fulfill({json:{configured:true,model:'offline-fixture',message:'隔离协议验证'}});
    assert.equal(url.pathname,'/api/model-review/analyze','no target or unplanned API is permitted');calls++;
    const body=route.request().postDataJSON();requests.push(body);const {project,purpose}=body;const record={id:'MODEL-'+crypto.randomUUID(),purpose,createdAt:new Date().toISOString(),model:'offline-fixture',provider:'Offline test',promptVersion:'offline',contextKey:modelContext(project),inputSha256:'a'.repeat(64),summary:'这是已收到的隔离分析结果',understanding:'只核对保存流程',questions:[],findings:[],tests:[],queries:[],limitations:['离线夹具不代表模型实测'],basis:[],evidence:modelEvidence(project),requirements:[],usage:[]};
    const complete=async()=>{await route.request().frame().evaluate(mode=>{window.controls.mode=mode;},afterResponse);await route.fulfill({json:{result:record}});};
    if(afterResponse==='wait')heldResponse=()=>{afterResponse='normal';return complete();};else await complete();
  });
  const open=async(trace=false)=>{const page=await context.newPage();page.on('pageerror',e=>console.log('PAGEERROR',e.message));await page.goto(origin+'/isolated-save.html'+(trace?'?trace=1':''));await page.waitForFunction(()=>!!window.controls);await page.getByRole('button',{name:trace?'分析运行证据':'开始分析',exact:true}).waitFor();return page;};
  try {
    // Hold an actual IndexedDB transaction after put, not merely a mocked promise.
    afterResponse='hold';const first=await open();await first.getByRole('button',{name:'开始分析',exact:true}).dblclick();await first.waitForFunction(()=>window.controls.transactionHeld);assert.equal(calls,1);assert.equal(await first.getByText('辅助分析已保存，检查报告已更新。',{exact:true}).count(),0);assert.equal(await first.evaluate(()=>window.project.modelReview?.records.length||0),0);
    await first.evaluate(()=>{window.controls.release=true;});await first.getByText('辅助分析已保存，检查报告已更新。',{exact:true}).waitFor();assert.equal(await first.evaluate(async()=>(await window.inspect()).projects[0].modelReview.records.length),1);
    await first.evaluate(()=>window.retryLast());assert.equal(await first.evaluate(async()=>(await window.inspect()).projects[0].modelReview.records.length),1,'same accepted result is not appended twice');
    assert.match(await first.evaluate(async()=>{window.lastSave.received.modelReview.records[0].summary='冲突内容';try{await window.retryLast();return '';}catch(error){return error.message;}}),/同一分析编号出现不同内容/);assert.equal(await first.evaluate(async()=>(await window.inspect()).projects[0].modelReview.records[0].summary),'这是已收到的隔离分析结果');await first.close();

    // Abort a real write transaction after the result has arrived. Preserve full backup.
    afterResponse='abort';const failed=await open();await failed.getByRole('button',{name:'开始分析',exact:true}).click();await failed.getByText(/本机保存未完成，本次结果保留在本页/).waitFor();assert.equal(calls,2);assert.equal(await failed.evaluate(async()=>(await window.inspect()).projects[0].modelReview?.records.length||0),0);assert.equal(await failed.getByRole('button',{name:'开始分析',exact:true}).isDisabled(),true);
    const download=failed.waitForEvent('download');await failed.getByRole('button',{name:'下载本次项目备份',exact:true}).click();const stream=await(await download).createReadStream();let data='';for await(const chunk of stream)data+=chunk;assert.equal(JSON.parse(data).backup.modelReview.records.length,1,'backup includes the received result, not only the last saved project');assert.equal(calls,2);
    await failed.evaluate(()=>{window.controls.mode='normal';});await failed.getByRole('button',{name:'仅重试保存（不调用模型）',exact:true}).click();await failed.getByText('辅助分析已保存，检查报告已更新。',{exact:true}).waitFor();assert.equal(calls,2);assert.equal(await failed.evaluate(async()=>(await window.inspect()).projects[0].modelReview.records.length),1);await failed.close();

    // A preflight storage failure happens before any model POST.
    const blocked=await open();await blocked.evaluate(()=>{window.controls.checkBlocked=true;});await blocked.getByRole('button',{name:'开始分析',exact:true}).click();await blocked.getByText('存储权限不足',{exact:true}).waitFor();assert.equal(calls,2);assert.equal(await blocked.getByRole('button',{name:'开始分析',exact:true}).isDisabled(),true);await blocked.evaluate(()=>{window.controls.checkBlocked=false;});await blocked.getByRole('button',{name:'重新检查存储（不调用模型）',exact:true}).click();await blocked.getByText('本机存储检查通过，可以开始分析。',{exact:true}).waitFor();assert.equal(calls,2);
    await blocked.locator('textarea').first().fill('内部员工使用');await blocked.evaluate(()=>{window.controls.mode='hold';});await blocked.getByRole('button',{name:'仅保存补充回答',exact:true}).click();await blocked.waitForFunction(()=>window.controls.transactionHeld);assert.equal(await blocked.getByText(/补充回答已保存，基础清单已更新/).count(),0);await blocked.evaluate(()=>{window.controls.release=true;});await blocked.getByText(/补充回答已保存，基础清单已更新/).waitFor();assert.equal(await blocked.evaluate(async()=>(await window.inspect()).projects[0].modelReview.answers[0].answer),'内部员工使用');assert.equal(calls,2);await blocked.close();

    // Changed project facts cannot be silently overwritten by a late response.
    afterResponse='wait';const changed=await open();await changed.getByRole('button',{name:'开始分析',exact:true}).click();await changed.waitForFunction(()=>window.controls.preflight===1);while(!heldResponse)await new Promise(resolve=>setTimeout(resolve,20));await changed.evaluate(()=>window.mutate());await heldResponse();await changed.getByText(/本机保存未完成，本次结果保留在本页/).waitFor();assert.equal(calls,3);assert.equal(await changed.evaluate(()=>window.project.useCase),'客户已修改业务用途');assert.equal(await changed.getByRole('button',{name:'下载本次项目备份',exact:true}).count(),1);await changed.getByRole('button',{name:'仅重试保存（不调用模型）',exact:true}).click();await changed.getByText(/项目内容已变化，本次结果仍保留在页面中/).waitFor();assert.equal(calls,3);await changed.close({runBeforeUnload:false});
    // Native trace recovery identity belongs to the exact request and survives a failed commit.
    afterResponse='abort';const native=await open(true);await native.getByRole('button',{name:'分析运行证据',exact:true}).click();await native.getByText(/本机保存未完成，本次结果保留在本页/).waitFor();assert.equal(calls,4);
    const recovery=await native.evaluate(()=>JSON.parse(sessionStorage.getItem('shijinshi-analysis:'+window.project.id+':trace')));assert.equal(recovery.requestId,requests.at(-1).requestId);assert.equal(requests.at(-1).recoveryResume,false);assert.match(recovery.fingerprint,/^[a-f0-9]{64}$/);assert.deepEqual(Object.keys(recovery).sort(),['fingerprint','requestId']);assert.equal(await native.evaluate(async()=>(await window.inspect()).projects[0].modelReview?.records.length||0),0);
    await native.evaluate(()=>{window.controls.mode='hold';});await native.getByRole('button',{name:'仅重试保存（不调用模型）',exact:true}).click();await native.waitForFunction(()=>window.controls.transactionHeld);assert.equal(await native.evaluate(()=>JSON.parse(sessionStorage.getItem('shijinshi-analysis:'+window.project.id+':trace')).requestId),recovery.requestId,'recovery identity is retained while the actual transaction is pending');assert.equal(calls,4);
    await native.evaluate(()=>{window.controls.release=true;});await native.getByText('辅助分析已保存，检查报告已更新。',{exact:true}).waitFor();assert.equal(await native.evaluate(()=>sessionStorage.getItem('shijinshi-analysis:'+window.project.id+':trace')),null,'only a committed result acknowledges its recovery identity');assert.equal(await native.evaluate(async()=>(await window.inspect()).projects[0].modelReview.records.length),1);assert.equal(calls,4);await native.close();
    console.log(JSON.stringify({scenarios:['commit delay','transaction abort and backup','save-only retry','duplicate and conflicting record','storage preflight','answer-only commit','changed project scope','native recovery retained until commit'],modelPostMocks:calls,paidCalls:0,targetCalls:0,storage:'isolated real IndexedDB'}));
  } catch(error) {for(const page of context.pages())console.log('ISOLATED_PAGE',await page.locator('body').innerText());throw error;}
  finally {await context.close();await browser.close();await server.close();}
});
