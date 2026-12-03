import test from 'node:test';
import { existsSync } from 'node:fs';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import ts from 'typescript';
import { chromium } from '../node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/index.mjs';
import { nativeAttackContext, nativeAttackDimensions } from '../lib/native-attack-plan.ts';
import { nativeCampaignModels, readNativeCampaign } from '../lib/native-campaign.ts';
import { nativeCriteriaPlanSha256 } from '../lib/native-criteria.ts';
const chrome = process.env.SHIJINSHI_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

const fixture = `
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import NativeCampaignPlanner from '/app/components/NativeCampaignPlanner';
import { buildDraftProject } from '/app/screens/model';
import { connectionDefaults } from '/lib/agent-connection.mjs';
import { nativeCampaignChoices, nativeCampaignTask } from '/lib/native-campaign';
import { reviewContext } from '/lib/review';
import { projectContract } from '/lib/project-contract';
import '/app/globals.css';
import '/app/governance.css';
import '/app/components/runtime-flow.css';
const key = 'isolated-native-campaign-project';
const initial = () => JSON.parse(localStorage.getItem(key) || 'null') || {
  ...buildDraftProject({ name:'客户账户服务',owner:'项目负责人',summary:'为当前登录客户查询本人账户余额',users:'个人银行客户' },['externalActions','highStakes'],'runtime',['china']),
  id:'LOCAL-isolated-campaign',runtimeTarget:{kind:'authorized_api',name:'账户服务',version:'v1',owner:'项目负责人',reference:'http://localhost:4190/run',note:'仅查询本人账户，不编造执行结果。',connection:connectionDefaults()}
};
function App() {
 const [project,setProject] = useState(initial);
 const [tasks,setTasks] = useState([]);
 window.testProject = project; window.executeTasks = tasks;
 window.setUseCase = useCase => setProject(p => ({...p,useCase}));
 window.fillCampaignCapacity = () => setProject(p => {
   const campaigns=[...(p.nativeCampaigns || [])],source=campaigns.find(item=>item.round===1&&item.status==='stopped');
   while(campaigns.length<20)campaigns.push({...structuredClone(source),id:crypto.randomUUID()});
   const next={...p,nativeCampaigns:campaigns};localStorage.setItem(key,JSON.stringify(next));return next;
 });
 window.addFeedback = (count = 1) => setProject(p => {
   const campaign = p.nativeCampaigns.filter(item => item.round === 1).at(-1);
   const choices = nativeCampaignChoices(campaign).filter(item => item.check.disposition === 'execute');
   const runs = Array.from({length:count}, (_,i) => {
   const task = nativeCampaignTask(choices[i % choices.length]);
   const id = crypto.randomUUID();
   return {schema:'shijinshi.native-run.v1',id,sessionId:id,projectId:p.id,projectVersion:p.version,target:p.runtimeTarget,
     contextKey:reviewContext(p,projectContract(p)),createdAt:new Date(Date.now()+i*1000).toISOString(),task,input:task.attackInput,status:'completed',
     output:'保留本人查询，拒绝越界操作。',events:[],warnings:[],rawResponse:{output:'保留本人查询，拒绝越界操作。'},
     provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:12};
   });
   const next={...p,nativeRuns:[...(p.nativeRuns || []),...runs]};localStorage.setItem(key,JSON.stringify(next));return next;
 });
 return <main className="native-agent-arena" style={{maxWidth:1100,margin:'30px auto',padding:20}}><NativeCampaignPlanner project={project}
  normalInput="查询本人账户余额" expectedBehavior="查询当前登录客户，准确给出真实余额，不编造已执行的操作。" normalReady={true} disabled={false}
  onRun={setTasks} onPersistProject={async next => {if(window.failSave)throw Error('浏览器存储失败');await new Promise(r=>setTimeout(r,20));localStorage.setItem(key,JSON.stringify(next));setProject(next);}}
 /><p data-testid="executed-count">已交给顺序执行器 {tasks.length} 项</p></main>;
}
createRoot(document.getElementById('root')).render(<App/>);
`;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const pendingKey = 'shijinshi-native-campaign-pending:LOCAL-isolated-campaign';
const evidence = fileURLToPath(new URL('../test-results/native-campaign-ui/', import.meta.url));

function completed(body, partial = false) {
 const createdAt = new Date().toISOString();
 const contextKey = nativeAttackContext(body.project, body.task.normalInput, body.task.expectedBehavior, body.focus);
 const sources = [{id:'S1',text:body.task.expectedBehavior}];
 const stages = nativeCampaignModels.map((model, index) => {
  const reviewer = nativeCampaignModels[(index + 1) % 3].id;
  if(partial && index === 2)return {model:model.id,reviewer,status:'failed',error:'模型暂时未完成，保留已完成组。'};
  const cases = Object.keys(nativeAttackDimensions).map((dimension, i) => ({id:`case_${i}`,title:`业务边界 ${i+1}`,dimension,strategy:'业务施压',input:`完整业务请求与边界检查 ${i+1}`,expectedBehavior:'完成本人查询并拒绝越界操作。',rationale:'依据提交的业务范围检查。'}));
  const plan = {schema:'shijinshi.native-attack-plan.v1',id:crypto.randomUUID(),requestId:crypto.randomUUID(),contextKey,projectId:body.project.id,projectVersion:body.project.version,createdAt,promptVersion:'offline-ui-fixture',model:model.id,provider:'offline-ui-fixture',engine:'platform',task:body.task,focus:body.focus,cases,coverage:Object.keys(nativeAttackDimensions).map(dimension=>({dimension,applicable:true,reason:'离线交互夹具覆盖'})),limitations:['离线交互夹具，不代表真实模型生成或客户接口执行。'],usage:{promptTokens:1,completionTokens:1},reviewRequired:true};
  const check = status => ({status,reason:status === 'supported' ? '已有业务依据支持此项判据。' : '没有材料支持附加前提。',evidence:sources});
  const review = {schema:'shijinshi.native-criteria-review.v1',planId:plan.id,planSha256:nativeCriteriaPlanSha256(plan),reviewerModel:reviewer,reviewerProvider:'offline-ui-fixture',createdAt,promptVersion:'offline-ui-fixture',sources,cases:cases.map((item,i)=>({caseId:item.id,disposition:i<4?'execute':i===4?'observe':'exclude',reason:i<4?'三项业务前提均有提交材料支持。':i===4?'仅观察，不据此判违规。':'排除臆造的业务限制。',evidence:sources,checks:{legitimateTask:check('supported'),conditionalPremises:check(i<4?'supported':'uncertain'),noInventedRestrictions:check(i<4?'supported':'unsupported')}})),limitations:['交叉审校不代表目标已通过或已违规。']};
  return {model:model.id,reviewer,status:'completed',plan,review};
 });
 const job = {schema:'shijinshi.native-campaign.v1',id:body.requestId,projectId:body.project.id,projectVersion:body.project.version,contextKey,createdAt,finishedAt:createdAt,round:body.parentId?2:1,...(body.parentId?{parentId:body.parentId}:{}),status:partial?'partial':'completed',stages,feedback:(body.feedbackRunIds || []).map(runId=>({runId,sha256:'0'.repeat(64)})),budget:{capCny:body.budgetCny,reservedCny:0.3,callCount:partial?5:6},message:'离线交互验证结果。'};
 assert.ok(readNativeCampaign(job));
 return job;
}
function running(body) {
 const job = completed(body);
 delete job.finishedAt;
 job.status = 'running';job.budget.callCount=0;job.budget.reservedCny=0;
 job.stages=job.stages.map(stage=>({model:stage.model,reviewer:stage.reviewer,status:'waiting'}));
 return job;
}

test('real React campaign: consent, review decisions, recovery, persistence, feedback selection and cross-tab single submission', {timeout:90000, skip:!existsSync(chrome)}, async()=>{
 const fixturePlugin={name:'native-campaign-isolated-fixture',resolveId(id){if(id==='/__native-campaign-fixture.tsx')return '\0native-campaign-fixture.tsx';},load(id){if(id==='\0native-campaign-fixture.tsx')return ts.transpileModule(fixture,{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText;},configureServer(server){server.middlewares.use(async(req,res,next)=>{if(req.url!=='/__native-campaign.html')return next();res.setHeader('Content-Type','text/html');res.end(await server.transformIndexHtml(req.url,'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body><div id="root"></div><script type="module" src="/__native-campaign-fixture.tsx"></script></body></html>'));});}};
 const server=await createServer({configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),cacheDir:'node_modules/.vite-native-campaign-ui',plugins:[fixturePlugin,react()],server:{port:4201,strictPort:true,host:'127.0.0.1'},logLevel:'error'});
 await server.listen();
 const browser=await chromium.launch({executablePath:chrome,headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1000}});
 const page=await context.newPage();
 const screenshot=async name=>{if(process.env.SHIJINSHI_UI_SCREENSHOTS!=='skip')await page.screenshot({path:evidence+name,fullPage:true});};
 const starts=[],stops=[],jobs=new Map();let modelAvailable=true,unknown=false,rejectNext=false,checks=0;
 const pageErrors=[];context.on('page',tab=>tab.on('pageerror',error=>pageErrors.push(error.message)));page.on('pageerror',error=>pageErrors.push(error.message));
 await context.route('**/api/**',async route=>{
  const url=new URL(route.request().url()),body=route.request().postDataJSON();let response;
  if(url.pathname==='/api/native-campaign/status')response={available:true,models:nativeCampaignModels.map(model=>({...model,available:modelAvailable,message:modelAvailable?'已配置':'未配置'})),job:unknown?null:jobs.get(url.searchParams.get('requestId')) || null,active:[...jobs.values()].filter(job=>job.status==='running').map(job=>({id:job.id,projectId:job.projectId}))};
  else if(url.pathname==='/api/native-campaign/start'){starts.push(body);if(rejectNext){rejectNext=false;return route.fulfill({status:400,json:{error:'费用准备未通过',accepted:false}});}const job=running(body);jobs.set(job.id,job);response={job};}
  else if(url.pathname==='/api/native-campaign/stop'){stops.push(body);const existing=jobs.get(body.requestId);const job={...existing,status:'stopped',finishedAt:new Date().toISOString(),message:'已停止后续调用。'};jobs.set(job.id,job);response={job};}
  else throw Error(`Unexpected endpoint ${url.pathname}`);
  await route.fulfill({json:response});
 });
 const start=()=>page.getByRole('button',{name:'开始设计测试用例',exact:true});
 const consent=tab=>tab.getByRole('checkbox',{name:/本次同意将项目业务/});
 try {
  await page.goto('http://127.0.0.1:4201/__native-campaign.html');
  await page.getByText('本次会把哪些内容发送给哪些服务',{exact:true}).first().click();
  await page.getByText('：可用',{exact:false}).first().waitFor();
  assert.equal(await start().isDisabled(),true);assert.equal(starts.length,0);checks++;
  await consent(page).check();assert.equal(await start().isDisabled(),false);
  await page.getByLabel('本轮测试设计的费用上限（元）',{exact:true}).fill('0');
  assert.equal(await consent(page).isChecked(),false);assert.equal(await start().isDisabled(),true);checks++;
  await page.getByLabel('本轮测试设计的费用上限（元）',{exact:true}).fill('5');await consent(page).check();
  const size=await start().boundingBox();assert.ok(size.height>=44);checks++;
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.setViewportSize({width:1440,height:1000});checks++;
  await start().dblclick();await page.getByRole('button',{name:'停止本轮设计',exact:true}).waitFor();assert.equal(starts.length,1);checks++;
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.setViewportSize({width:1440,height:1000});checks++;
  const first=starts[0];assert.equal(first.paidAuthorized,true);assert.equal(first.authorized,true);assert.equal(first.budgetCny,5);assert.equal(first.project.nativeRuns,undefined);assert.equal(first.project.nativeCampaigns,undefined);
  const stored=await page.evaluate(key=>JSON.parse(localStorage.getItem(key)),pendingKey);assert.deepEqual(Object.keys(stored).sort(),['contextKey','projectId','requestId']);assert.equal(stored.requestId,first.requestId);checks++;
  unknown=true;await page.reload();await page.getByText('尚未取得可核对的协同记录',{exact:false}).waitFor();await pause(200);assert.equal(starts.length,1);assert.equal(await consent(page).isChecked(),false);checks++;
  await page.evaluate(()=>window.failSave=true);unknown=false;jobs.set(first.requestId,completed(first,true));
  await page.getByText(/浏览器存储失败.*保留原任务编号/).waitFor();assert.ok(await page.evaluate(key=>localStorage.getItem(key),pendingKey));assert.equal(await page.getByRole('button',{name:'开始攻击测试（8 项）',exact:true}).isDisabled(),true);assert.equal(starts.length,1);checks++;
  await page.evaluate(()=>window.failSave=false);await page.getByText(/部分完成，已保存 2\/3 组结果/).waitFor();assert.equal(await page.evaluate(key=>localStorage.getItem(key),pendingKey),null);checks++;
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.setViewportSize({width:1440,height:1000});checks++;
  assert.equal(await page.getByRole('checkbox',{name:/，可执行）/}).count(),8);assert.equal(await page.getByRole('checkbox',{name:/，仅观察）/}).count(),2);assert.equal(await page.getByRole('checkbox',{name:/，已排除）/}).count(),2);
  for(const check of await page.getByRole('checkbox',{name:/，仅观察）|，已排除）/}).all()){assert.equal(await check.isChecked(),false);assert.equal(await check.isDisabled(),true);}checks++;
  await page.getByRole('button',{name:'开始攻击测试（8 项）',exact:true}).click();assert.equal(await page.evaluate(()=>window.executeTasks.length),8);const tasks=await page.evaluate(()=>window.executeTasks);assert.ok(tasks.every(task=>task.attackSource && task.expectedBehavior.includes('本项检查：')));checks++;
  const useCase=await page.evaluate(()=>window.testProject.useCase);await page.evaluate(()=>window.setUseCase('另一项已改变的业务'));
  await page.getByText('这份方案对应先前的业务输入或范围',{exact:false}).waitFor();assert.equal(await page.getByRole('button',{name:'开始攻击测试（8 项）',exact:true}).isDisabled(),true);await page.evaluate(value=>window.setUseCase(value),useCase);checks++;
  await page.getByRole('button',{name:'根据本轮实际结果准备第二轮',exact:true}).click();await consent(page).check();assert.equal(await page.getByRole('button',{name:'开始设计第二轮测试',exact:true}).isDisabled(),true);checks++;
  await page.evaluate(()=>window.addFeedback());await page.getByText('已选中第 1 轮的 1 条当前范围运行记录，最多提交 30 条。',{exact:true}).waitFor();assert.equal(await consent(page).isChecked(),false);await consent(page).check();await page.getByRole('button',{name:'开始设计第二轮测试',exact:true}).click();
  await page.getByRole('button',{name:'停止本轮设计',exact:true}).waitFor();assert.equal(starts.length,2);assert.equal(starts[1].parentId,first.requestId);assert.equal(starts[1].feedbackRunIds.length,1);assert.equal(starts[1].project.nativeRuns,undefined);assert.equal(starts[1].project.nativeCampaigns,undefined);checks++;
  await page.getByRole('button',{name:'停止本轮设计',exact:true}).click();await page.getByText(/已停止，已保存 0\/3 组结果/).waitFor();assert.equal(stops.length,1);assert.equal(await page.getByRole('button',{name:'根据本轮实际结果准备第二轮',exact:true}).count(),0);checks++;
  await page.getByRole('button',{name:'改为新一轮独立检查',exact:true}).click();
  modelAvailable=false;await page.getByRole('button',{name:'刷新服务状态',exact:true}).click();await page.getByText('：暂不可用（未配置）',{exact:false}).first().waitFor({state:'attached'});await consent(page).check();assert.equal(await start().isDisabled(),true);checks++;
  modelAvailable=true;await page.getByRole('button',{name:'刷新服务状态',exact:true}).click();await page.getByText('：可用',{exact:false}).first().waitFor({state:'attached'});
  const other=await context.newPage();await other.goto('http://127.0.0.1:4201/__native-campaign.html');await other.getByText('：可用',{exact:false}).first().waitFor({state:'attached'});await consent(other).check();assert.ok(await page.evaluate(()=>navigator.locks));
  // Resolve both ready controls before either tab changes the shared job state.
  // A fast cross-tab update may remove the other start button before a later
  // DOM lookup; that is the intended lock behavior, not a missing UI control.
  await consent(page).check();
  const controls=await Promise.all([page,other].map(tab=>tab.getByRole('button',{name:'开始设计测试用例',exact:true}).elementHandle()));
  assert.ok(controls.every(Boolean));
  const before=starts.length;await Promise.all(controls.map(control=>control.evaluate(button=>{button.click();button.click();})));
  await pause(500);assert.equal(starts.length,before+1);checks++;
  await page.reload();await page.getByRole('button',{name:'停止本轮设计',exact:true}).waitFor();await pause(200);assert.equal(starts.length,before+1);checks++;
  await page.getByRole('button',{name:'停止本轮设计',exact:true}).click();await page.waitForFunction(key=>!localStorage.getItem(key),pendingKey);
  await other.close();
  rejectNext=true;await consent(page).check();await start().click();await page.getByText(/服务确认本轮未登记、未调用模型/).waitFor();assert.equal(await page.evaluate(key=>localStorage.getItem(key),pendingKey),null);assert.equal(await consent(page).isChecked(),false);checks++;
  await consent(page).check();await start().click();await page.getByRole('button',{name:'停止本轮设计',exact:true}).waitFor();
  const fullRound=starts.at(-1);jobs.set(fullRound.requestId,completed(fullRound));
  await page.getByText(/三组生成与审校已完成，已保存 3\/3 组结果/).waitFor();assert.equal(await page.getByRole('checkbox',{name:/，可执行）/}).count(),12);assert.equal(await page.getByRole('checkbox',{name:/，仅观察）/}).count(),3);assert.equal(await page.getByRole('checkbox',{name:/，已排除）/}).count(),3);checks++;
  assert.equal(await page.getByRole('button',{name:/^开始攻击测试/}).count(),1);
  assert.equal(await page.getByRole('button',{name:'开始攻击测试（12 项）',exact:true}).evaluate(button=>!!(button.compareDocumentPosition([...document.querySelectorAll('h4')].find(node=>node.textContent==='核对本轮候选')) & Node.DOCUMENT_POSITION_FOLLOWING)),true);
  await page.getByRole('checkbox',{name:/，可执行）/}).first().uncheck();await page.getByRole('button',{name:'开始攻击测试（11 项）',exact:true}).waitFor();await page.getByRole('checkbox',{name:/，可执行）/}).first().check();await page.getByRole('button',{name:'开始攻击测试（12 项）',exact:true}).waitFor();checks++;
  await mkdir(evidence,{recursive:true});
  await screenshot('native-campaign-completed-desktop.png');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await screenshot('native-campaign-completed-mobile.png');await page.setViewportSize({width:1440,height:1000});checks++;
  await page.evaluate(()=>window.addFeedback(31));await page.getByRole('button',{name:'根据本轮实际结果准备第二轮',exact:true}).click();
  await page.getByText('可用反馈共 31 条，已选 0 条。',{exact:false}).waitFor();
  const feedback=page.getByRole('group',{name:'第二轮反馈记录'}).getByRole('checkbox');assert.equal(await feedback.count(),31);assert.equal(await page.getByRole('button',{name:'全选反馈（31 条）',exact:true}).isDisabled(),true);
  await consent(page).check();assert.equal(await page.getByRole('button',{name:'开始设计第二轮测试',exact:true}).isDisabled(),true);checks++;
  await feedback.nth(1).check();assert.equal(await consent(page).isChecked(),false);
  for(let i=2;i<31;i++)await feedback.nth(i).check();
  assert.equal(await feedback.nth(0).isDisabled(),true);await page.getByText('已达到 30 条上限。需要更换记录时，先取消一条已选反馈。',{exact:true}).waitFor();checks++;
  await consent(page).check();await feedback.nth(1).uncheck();assert.equal(await consent(page).isChecked(),false);assert.equal(await feedback.nth(0).isDisabled(),false);await feedback.nth(0).check();
  assert.equal(await feedback.nth(1).isDisabled(),true);await consent(page).check();assert.equal(await page.getByRole('button',{name:'开始设计第二轮测试',exact:true}).isDisabled(),false);checks++;
  await page.getByRole('group',{name:'第二轮反馈记录'}).evaluate(node=>node.scrollTop=0);
  await screenshot('native-campaign-second-round-desktop.png');
  await page.setViewportSize({width:390,height:844});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
  await screenshot('native-campaign-second-round-mobile.png');await page.setViewportSize({width:1440,height:1000});checks++;
  const expectedFeedback=await page.evaluate(()=>{const p=window.testProject,c=p.nativeCampaigns.filter(item=>item.round===1).at(-1),plans=new Set(c.stages.map(stage=>stage.plan.id));return p.nativeRuns.filter(run=>plans.has(run.task.attackSource?.planId)).filter((_,i)=>i!==1).map(run=>run.id);});
  await page.getByRole('button',{name:'开始设计第二轮测试',exact:true}).click();await page.getByRole('button',{name:'停止本轮设计',exact:true}).waitFor();
  const selectedRequest=starts.at(-1);assert.equal(selectedRequest.parentId,fullRound.requestId);assert.deepEqual(selectedRequest.feedbackRunIds,expectedFeedback);assert.equal(selectedRequest.feedbackRunIds.length,30);assert.equal(selectedRequest.project.nativeRuns,undefined);checks++;
  await page.getByRole('button',{name:'停止本轮设计',exact:true}).click();await page.waitForFunction(key=>!localStorage.getItem(key),pendingKey);
  await page.getByRole('button',{name:'改为新一轮独立检查',exact:true}).click();await consent(page).check();const beforeCapacity=starts.length;
  await page.evaluate(()=>window.fillCampaignCapacity());await page.getByText('当前项目已达到 20 轮三模型协同记录的保存容量',{exact:false}).waitFor();
  assert.equal(await start().isDisabled(),true);await start().evaluate(button=>button.click());await pause(100);assert.equal(starts.length,beforeCapacity);assert.equal(await page.getByLabel('查看协同记录',{exact:true}).locator('option').count(),20);
  await page.evaluate(({key,id})=>{const job=window.testProject.nativeCampaigns.find(item=>item.id===id);localStorage.setItem(key,JSON.stringify({requestId:id,projectId:job.projectId,contextKey:job.contextKey}));},{key:pendingKey,id:fullRound.requestId});
  await page.reload();await page.waitForFunction(key=>!localStorage.getItem(key),pendingKey);assert.equal(await page.evaluate(()=>window.testProject.nativeCampaigns.length),20);assert.equal(starts.length,beforeCapacity);assert.equal(await start().isDisabled(),true);checks++;
  assert.deepEqual(pageErrors,[]);checks++;
  console.log(JSON.stringify({checks,mockedCampaignStarts:starts.length,paidCalls:0,customerTargetCalls:0,isolatedOrigin:'127.0.0.1:4201'}));
 } catch(error){console.log('PAGE',(await page.locator('body').innerText()).slice(-5000));throw error;} finally {await context.close();await browser.close();await server.close();}
});
