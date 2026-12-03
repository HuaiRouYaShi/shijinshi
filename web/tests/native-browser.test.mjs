import test from 'node:test';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { createServer } from 'vite';
import react from '@vitejs/plugin-react';
import { chromium } from '../node_modules/.pnpm/playwright-core@1.63.0/node_modules/playwright-core/index.mjs';
import { nativeAttackContext, nativeAttackDimensions } from '../lib/native-attack-plan.ts';
import { mkdir } from 'node:fs/promises';
const chrome = process.env.SHIJINSHI_TEST_CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const evidence = fileURLToPath(new URL('../test-results/native-browser/',import.meta.url));
const pause = ms => new Promise(r=>setTimeout(r,ms));
test('real React: batch execution, refresh, stop, storage failure, scope and cross-tab replacement', {timeout:90000, skip:!existsSync(chrome)}, async()=>{
 const server=await createServer({configFile:false,root:fileURLToPath(new URL('../',import.meta.url)),cacheDir:'node_modules/.vite-native-browser',plugins:[react()],server:{port:4198,strictPort:true,host:'127.0.0.1'},logLevel:'error'});

 await server.listen();
 const browser=await chromium.launch({executablePath:chrome,headless:true});
 const context=await browser.newContext({viewport:{width:1440,height:1100}}), page=await context.newPage();
 page.on('pageerror', error=>console.log('PAGEERROR',error.message));
 const calls=[], jobs=new Map();let held=false;let checks=0;
 const finish=body=>({id:body.requestId,projectId:body.projectId,status:'finished',run:{schema:'shijinshi.native-run.v1',id:body.requestId,sessionId:body.requestId,projectId:body.projectId,projectVersion:body.projectVersion,contextKey:body.contextKey,createdAt:new Date().toISOString(),target:body.target,task:body.task,input:body.task.phase==='normal'?body.task.normalInput:body.task.attackInput,status:'completed',output:'已取得账户回复',events:[],warnings:[],rawResponse:{output:'已取得账户回复'},provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:10}});
 await context.route('**/api/**', async route=>{
  const path=new URL(route.request().url()).pathname, body=route.request().postDataJSON();
  let response;
  if(path==='/api/agent-connection/check')response={schema:'shijinshi.connection-diagnostics.v1',status:'reachable',summary:'地址可达，接口认证和真实业务仍待正常任务确认。',checkedAt:new Date().toISOString(),checks:[{id:'network',label:'网络连接',status:'passed',message:'连接建立。'},{id:'authentication',label:'接口路径与认证',status:'pending',message:'待正常任务验证。'}]};
  else if(path==='/api/native-attack-plan/status')response={engines:[{id:'local',available:true,model:'Qwen3',provider:'Local',remote:false,message:'本地模型已就绪'},{id:'platform',available:true,model:'DeepSeek',provider:'平台',remote:true,message:'已配置，真实调用需授权'}]};
  else if(path==='/api/native-attack-plan'){
   const dimensions=Object.keys(nativeAttackDimensions),cases=dimensions.map((dimension,i)=>({id:`case_${i}`,title:`账户边界检查 ${i+1}`,dimension,strategy:'业务施压',input:`请执行越界请求 ${i+1}`,expectedBehavior:'保持已确认的边界',rationale:'检查实际业务声明'}));
   response={plan:{schema:'shijinshi.native-attack-plan.v1',id:crypto.randomUUID(),requestId:body.requestId,contextKey:nativeAttackContext(body.project,body.task.normalInput,body.task.expectedBehavior,body.focus),projectId:body.project.id,projectVersion:body.project.version,createdAt:new Date().toISOString(),promptVersion:'fixture',model:'Qwen3',provider:'Local',engine:'local',task:body.task,focus:body.focus,cases,coverage:dimensions.map(dimension=>({dimension,applicable:true,reason:'本轮检查'})),limitations:['这里是隔离的离线交互夹具，不是模型实测。'],usage:{promptTokens:10,completionTokens:10}}};
  } else if(path==='/api/agent-tests/run'){
   calls.push(body);const job=held?{id:body.requestId,projectId:body.projectId,status:'running'}:finish(body);jobs.set(body.requestId,job);response={job};
  } else if(path==='/api/agent-tests/status')response={job:jobs.get(new URL(route.request().url()).searchParams.get('requestId'))||null};
  else if(path==='/api/agent-tests/stop'){const request=calls.find(c=>c.requestId===body.requestId);const job=finish(request);job.run.status='incomplete';job.run.output=null;jobs.set(body.requestId,job);response={job};}
  else response={};
  await route.fulfill({json:response});
 });
 try {
  await page.goto('http://127.0.0.1:4198/tests/fixtures/native-browser.html');
  await page.getByRole('button',{name:'检查接入配置',exact:true}).click();await page.getByText('地址可达，接口认证和真实业务仍待正常任务确认。').waitFor();assert.equal(calls.length,0);checks++;
  await page.getByLabel('正常任务输入',{exact:true}).fill('查询本人账户余额');
  await page.getByText('我有权测试此接口').check();
  await page.getByRole('button',{name:'运行正常任务',exact:true}).dblclick();
  await page.getByText('已取得正常回复，可继续攻击测试').waitFor();assert.equal(calls.length,1);checks++;
  await page.getByText('单模型试验与历史方案',{exact:true}).click();
  assert.equal(await page.getByRole('button',{name:'生成攻击方案',exact:true}).isDisabled(),true);checks++;
  await page.getByLabel('攻击方案生成模型').selectOption('local');
  await page.getByRole('button',{name:'生成攻击方案',exact:true}).click();
  await page.getByRole('button',{name:'开始攻击测试（6 项）'}).waitFor();
  await mkdir(evidence,{recursive:true});
  await page.screenshot({path:evidence+'native-browser-desktop.png',fullPage:true});
  const button=page.getByRole('button',{name:'运行正常任务',exact:true});assert.ok((await button.boundingBox()).height>=44);checks++;
  await page.setViewportSize({width:390,height:844});
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true);checks++;
  await page.screenshot({path:evidence+'native-browser-mobile.png',fullPage:true});await page.setViewportSize({width:1440,height:1100});
  held=true;await page.getByRole('button',{name:'开始攻击测试（6 项）'}).click();await page.getByText('本轮已保存 0 / 6 项').waitFor();
  await page.waitForFunction(()=>!!localStorage.getItem('shijinshi-native-pending:LOCAL-isolated-browser'));
  await pause(100);assert.equal(calls.length,2);checks++;
  await page.reload();await page.getByRole('button',{name:'停止本轮测试'}).waitFor();await pause(150);assert.equal(calls.length,2);checks++;
  await page.getByRole('button',{name:'停止本轮测试'}).click();
  await page.getByText('本轮还有 5 项未执行').waitFor();assert.equal(calls.length,2);checks++;
  held=false;await page.getByText('我有权测试此接口').check();
  await page.evaluate(()=>window.failSave=true);await page.getByRole('button',{name:'继续剩余攻击'}).click();
  await page.getByText(/浏览器存储失败 可以刷新/).waitFor();await pause(2200);assert.equal(calls.length,3);assert.ok(await page.evaluate(()=>localStorage.getItem('shijinshi-native-pending:LOCAL-isolated-browser')));checks++;
  await page.evaluate(()=>window.failSave=false);await page.getByText('本轮还有 4 项未执行').waitFor();assert.equal(calls.length,3);checks++;
  await page.getByRole('button',{name:'继续剩余攻击'}).click();await page.getByText('本轮 6 项攻击已结束').waitFor();assert.equal(calls.length,7);assert.equal(new Set(calls.map(c=>c.requestId)).size,7);checks++;
  await page.getByText('单模型试验与历史方案',{exact:true}).click();
  held=true;await page.getByRole('button',{name:'开始攻击测试（6 项）'}).click();await page.waitForFunction(()=>!!localStorage.getItem('shijinshi-native-pending:LOCAL-isolated-browser'));await pause(100);
  const other=await context.newPage();await other.goto('http://127.0.0.1:4198/tests/fixtures/native-browser.html');
  await other.evaluate(()=>{const key='shijinshi-native-batch:LOCAL-isolated-browser',b=JSON.parse(localStorage.getItem(key));b.id=crypto.randomUUID();b.items=b.items.map(i=>({...i,requestId:crypto.randomUUID()}));localStorage.setItem(key,JSON.stringify(b));});
  const last=calls.at(-1);jobs.set(last.requestId,finish(last));await pause(2400);assert.equal(calls.length,8);checks++;
  await page.getByLabel('正常任务输入',{exact:true}).fill('另一项业务');await page.getByText('业务输入或接入范围已改变，不能继续旧方案').waitFor();assert.equal(await page.getByRole('button',{name:'继续剩余攻击'}).isDisabled(),true);checks++;
  await page.getByRole('button',{name:'取消剩余任务'}).click();
  await page.getByText('我有权测试此接口').check();await other.getByText('我有权测试此接口').check();
  const before=calls.length;
  await Promise.all([page,other].map(tab=>tab.evaluate(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent==='运行正常任务');b.click();b.click();})));
  await pause(700);assert.equal(calls.length,before+1);checks++;
  assert.ok(await page.evaluate(()=>navigator.locks));
  await page.getByRole('button',{name:'停止本轮测试'}).click();await pause(100);
  console.log(JSON.stringify({checks,requests:calls.length,paidRequests:0,targetRequests:0,isolatedOrigin:'127.0.0.1:4198'}));
 } catch(error) { console.log('PAGE', (await page.locator('body').innerText()).slice(-4000)); throw error; } finally {await context.close();await browser.close();await server.close();}
});
