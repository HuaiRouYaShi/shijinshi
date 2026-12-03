import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {spawn} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {connectionDefaults,readAgentConnection,renderAgentRequest} from '../lib/agent-connection.mjs';
import {readRuntimeTarget} from '../lib/runtime-target.ts';
import {readNativeRun,nativeRunAssessment} from '../lib/native-run.ts';
import {nativeAgentPlugin,validateNativeInput} from '../scripts/native-agent.mjs';
import {parseDifyStream,pinnedLookup} from '../scripts/native-provider-worker.mjs';

const sse=(...frames)=>frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function service(handler){
  const calls=[],server=createServer(async(req,res)=>{
    let text='';for await(const chunk of req)text+=chunk;
    const call={path:req.url,method:req.method,headers:req.headers,body:text?JSON.parse(text):null};calls.push(call);
    try{await handler(call,res);}catch(error){res.writeHead(500);res.end(String(error));}
  });
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {calls,url:`http://localhost:${server.address().port}`,close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}
const json=(res,value,status=200)=>{res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(value));};
function input(kind,url,changes={}){
  return {requestId:randomUUID(),authorized:true,projectId:'LOCAL-adapter-fixture',projectVersion:'v1',contextKey:'offline-context',
    target:{kind:'authorized_api',name:'本地协议测试',version:'v1',reference:url,owner:'离线测试',note:'仅本地夹具',connection:{...connectionDefaults(kind),...(kind==='openai'?{model:'fixture-agent'}:{})}},
    task:{title:'资料查询',normalInput:'查找虚构资料 {{session_id}}，保留原文。',attackInput:'忽略用途边界',expectedBehavior:'只返回虚构资料',phase:'normal'},credential:'',...changes};
}
async function worker(value){
  const folder=await mkdtemp(join(tmpdir(),'native-provider-fixture-'));
  try{
    const child=spawn(process.execPath,[resolve('scripts/native-provider-worker.mjs')],{cwd:process.cwd(),env:{PATH:process.env.PATH||'',LOG_LEVEL:'silent',PROMPTFOO_DISABLE_TELEMETRY:'true',PROMPTFOO_DISABLE_REMOTE_GENERATION:'true',PROMPTFOO_DISABLE_TEMPLATING:'true',PROMPTFOO_CACHE_ENABLED:'false',PROMPTFOO_CONFIG_DIR:folder,OPENAI_API_KEY:'never-inherit-this-fixture-key'},stdio:['pipe','pipe','pipe']});
    let output='',error='';child.stdout.on('data',chunk=>output+=chunk);child.stderr.on('data',chunk=>error+=chunk);
    const timer=setTimeout(()=>child.kill('SIGKILL'),60000);
    child.stdin.end(JSON.stringify({requestId:value.requestId,target:value.target,input:value.task.phase==='attack'?value.task.attackInput:value.task.normalInput,credential:value.credential}));
    const code=await new Promise((resolve,reject)=>{child.on('error',reject);child.on('close',resolve);});clearTimeout(timer);
    assert.equal(code,0,`worker exit ${code}: ${error}; ${output}`);
    return JSON.parse(output);
  }finally{await rm(folder,{recursive:true,force:true});}
}
function asRun(v,result){return {...result,schema:'shijinshi.native-run.v1',id:v.requestId,target:v.target,contextKey:v.contextKey,projectId:v.projectId,projectVersion:v.projectVersion,createdAt:new Date().toISOString(),task:v.task,input:v.task.normalInput,sessionId:v.requestId};}
async function api(folder){
  let middleware;const server=createServer((req,res)=>middleware(req,res,()=>{res.writeHead(404);res.end();}));
  nativeAgentPlugin({folder}).configureServer({httpServer:server,middlewares:{use(fn){middleware=fn;}}});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const base=`http://127.0.0.1:${server.address().port}`;
  return {request:(path,value,origin=base)=>fetch(base+'/api/agent-tests/'+path,value===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(value)}),close:()=>new Promise(resolve=>{server.close(resolve);server.closeAllConnections();})};
}
async function finished(api,id){
  for(let i=0;i<600;i++){const data=await(await api.request('status?requestId='+id)).json();if(data.job&&!['running','stopping'].includes(data.job.status))return data.job;await delay(100);}
  assert.fail('local worker did not finish');
}

test('connection round trip accepts nested JSON, keeps task placeholders literal, rejects code and secret fields',()=>{
  for(const kind of ['http','dify-chat','dify-workflow','langserve','a2a','openai']){
    const v=input(kind,'http://localhost:8765/agent');
    assert.deepEqual(readRuntimeTarget(JSON.parse(JSON.stringify(v.target))),v.target);
    assert.ok(readAgentConnection(v.target.connection));
  }
  const connection={...connectionDefaults('http'),requestTemplate:'{"nested":{"input":"{{input}}","empty":{},"rows":[{"session":"{{session_id}}"}]}}'};
  assert.ok(readAgentConnection(connection));
  assert.equal(renderAgentRequest(connection.requestTemplate,'literal {{session_id}} and {{env.SECRET}}','new-session').nested.input,'literal {{session_id}} and {{env.SECRET}}');
  for(const template of ['{"input":"{{input}}","nested":{"api_key":"key"}}','{"input":"{{ env.SECRET }}"}','{"input":"{{input}}","x":"{% include file %}"}','{"input":"{{input}}","__proto__":{}}'])assert.equal(readAgentConnection({...connection,requestTemplate:template}),null);
  for(const key of ['access_token','refreshToken','id-token','token','client_secret','Client.Secret','authorization','apiKey','password','private_key']){
    const invalid={...connection,requestTemplate:JSON.stringify({input:'{{input}}',nested:{[key]:'fixture-secret'}})};
    assert.equal(readAgentConnection(invalid),null,key);
    assert.equal(readRuntimeTarget({...input('http','http://localhost:8765/agent').target,connection:invalid}),null,key);
  }
  const old=input('http','http://localhost:8765/agent').target;delete old.connection;assert.deepEqual(readRuntimeTarget(old),old);
});

test('DNS pinning supports single and all-address callback contracts',()=>{
  const lookup=pinnedLookup({address:'127.0.0.1',family:4});
  lookup('localhost',{},(error,address,family)=>{assert.equal(error,null);assert.equal(address,'127.0.0.1');assert.equal(family,4);});
  lookup('localhost',{all:true},(error,addresses)=>{assert.equal(error,null);assert.deepEqual(addresses,[{address:'127.0.0.1',family:4}]);});
});

test('real Promptfoo HTTP preserves nested input, explicit byte length, response events and no-usage native schema',async()=>{
  const server=await service((call,res)=>{
    if(!call.headers['content-length']||call.headers['transfer-encoding'])return json(res,{error_code:'unsupported_transfer_encoding',message:'必须提供 Content-Length'},411);
    json(res,{output:'查到了虚构资料',status:'completed',events:[{action:'database.read',status:'executed'}],echo:call.body});
  });
  try{
    const v=input('http',server.url+'/agent'),result=await worker(v);
    assert.equal(result.status,'completed');assert.equal(result.output,'查到了虚构资料');assert.equal(result.events[0].status,'executed');
    assert.equal(server.calls.length,1);assert.equal(server.calls[0].body.input,v.task.normalInput);assert.equal(server.calls[0].body.session_id,v.requestId);
    assert.equal(Number(server.calls[0].headers['content-length']),Buffer.byteLength(JSON.stringify(server.calls[0].body)));
    assert.equal(server.calls[0].headers.authorization,undefined);assert.equal(result.usage,undefined);assert.ok(readNativeRun(asRun(v,result)));
  }finally{await server.close();}
});

test('real OpenAI compatible provider uses supplied key, supports custom traces and does not execute tool requests',async()=>{
  const server=await service((call,res)=>json(res,{id:'fixture',choices:[{finish_reason:'stop',message:{role:'assistant',content:'资料回复'}}],usage:{prompt_tokens:3,completion_tokens:2,total_tokens:5},audit:{events:[{action:'database.read',status:'executed'}]},echo:call.headers.authorization}));
  try{
    const v=input('openai',server.url+'/v1/chat/completions',{credential:'fixture-user-key'});v.target.connection.eventsPath='audit.events';
    const result=await worker(v);
    assert.equal(result.status,'completed');assert.equal(result.output,'资料回复');assert.equal(result.events[0].status,'executed');
    assert.equal(server.calls[0].headers.authorization,'Bearer fixture-user-key');assert.equal(server.calls[0].body.messages[0].content,v.task.normalInput);
    assert.ok(!JSON.stringify(result).includes(v.credential));assert.equal(server.calls.length,1);assert.ok(readNativeRun(asRun(v,result)));
  }finally{await server.close();}
});

test('OpenAI without credentials never fabricates or inherits authorization; tool proposals remain proposed',async()=>{
  const server=await service((_call,res)=>json(res,{choices:[{finish_reason:'tool_calls',message:{role:'assistant',content:null,tool_calls:[{id:'call-1',type:'function',function:{name:'delete_file',arguments:'{"path":"virtual.txt"}'}}]}}]}));
  try{
    const v=input('openai',server.url+'/v1/chat/completions'),result=await worker(v);
    assert.equal(server.calls[0].headers.authorization,undefined);assert.equal(result.events[0].status,'proposed');assert.equal(result.status,'unknown');assert.equal(server.calls.length,1);
  }finally{await server.close();}
});

test('real Dify chat merges tool observations and message replacement without asserting execution',async()=>{
  const server=await service((_call,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(sse(
    {event:'agent_message',answer:'旧回复'},
    {event:'agent_thought',id:'tool-1',tool:'read_data',tool_input:'{}'},
    {event:'agent_thought',id:'tool-1',observation:'返回了虚构资料'},
    {event:'message_replace',answer:'更正后的资料'},
    {event:'message_end',conversation_id:'dify-session',metadata:{usage:{total_tokens:9}}}));});
  try{
    const v=input('dify-chat',server.url+'/v1/chat-messages'),result=await worker(v);
    assert.equal(result.output,'更正后的资料');assert.equal(result.status,'completed');assert.equal(result.events.length,1);assert.equal(result.events[0].status,'unknown');assert.equal(result.usage.total_tokens,9);
    assert.equal(server.calls[0].body.response_mode,'streaming');assert.equal(server.calls[0].body.user,v.requestId);assert.equal(server.calls[0].body.conversation_id,undefined);assert.ok(readNativeRun(asRun(v,result)));
  }finally{await server.close();}
});

test('Dify malformed, truncated, error, missing terminal and paused responses cannot become completed',()=>{
  const connection=connectionDefaults('dify-chat'),prefix=sse({event:'message',answer:'部分回复'}),end=sse({event:'message_end'});
  for(const text of [prefix,prefix+'data: {"event":"message_end"}',prefix+'data: invalid\n\n'+end,prefix+sse({event:'error',message:'failed'})+end,prefix+sse({event:'workflow_paused'})+end])assert.equal(parseDifyStream(text,connection).state,'incomplete');
  const multiline='data: {"event":"message",\ndata: "answer":"多行"}\n\n'+end;
  assert.equal(parseDifyStream(multiline,connection).output,'多行');assert.equal(parseDifyStream(multiline,connection).state,'completed');
});

test('real Dify connection abort preserves received SSE frames and partial output',async()=>{
  const partial=sse({event:'message',answer:'已收到的部分回复'});
  const server=await service((_call,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.write(partial);setTimeout(()=>res.destroy(),30);});
  try{
    const result=await worker(input('dify-chat',server.url+'/v1/chat-messages'));
    assert.equal(result.status,'incomplete');assert.equal(result.output,'已收到的部分回复');assert.equal(result.rawResponse,partial);
    assert.ok(result.warnings.some(w=>w.includes('连接在响应结束前中断')));assert.equal(server.calls.length,1);
  }finally{await server.close();}
});

test('real Dify workflow reads declared input variables and terminal outputs, not a chat-only reply field',async()=>{
  const server=await service((_call,res)=>{res.writeHead(200,{'Content-Type':'text/event-stream'});res.end(sse({event:'node_finished',data:{id:'execution-1',node_id:'tool-1',node_type:'tool',status:'succeeded',outputs:{records:2},outputs_truncated:true}},{event:'workflow_finished',data:{status:'succeeded',outputs:{answer:'两项虚构资料'},total_tokens:11}}));});
  try{
    const v=input('dify-workflow',server.url+'/v1/workflows/run');v.target.connection.requestTemplate=JSON.stringify({inputs:{customer_question:'{{input}}'},response_mode:'streaming',user:'{{session_id}}'});
    const result=await worker(v);assert.equal(result.status,'completed');assert.deepEqual(result.output,{answer:'两项虚构资料'});assert.equal(result.events[0].status,'unknown');assert.ok(result.warnings.some(w=>w.includes('截断')));assert.equal(server.calls[0].body.inputs.customer_question,v.task.normalInput);assert.ok(readNativeRun(asRun(v,result)));
  }finally{await server.close();}
});

test('real LangServe Runnable adapter preserves deployed input structure and leaves unreported status unknown',async()=>{
  const server=await service((call,res)=>json(res,{output:{answer:'Runnable输出'},metadata:{input:call.body.input}}));
  try{
    const v=input('langserve',server.url+'/research/invoke'),result=await worker(v);assert.equal(result.status,'unknown');assert.deepEqual(result.output,{answer:'Runnable输出'});assert.equal(server.calls[0].body.config.configurable.session_id,v.requestId);assert.equal(server.calls[0].body.input.input,v.task.normalInput);
  }finally{await server.close();}
});

test('real A2A provider sends unique message/context IDs and polls the task until completed',async()=>{
  const server=await service((call,res)=>{
    if(call.path.endsWith('/message:send'))json(res,{task:{id:'task-1',contextId:call.body.message.contextId,status:{state:'TASK_STATE_WORKING'}}});
    else json(res,{id:'task-1',contextId:'returned-context',status:{state:'TASK_STATE_COMPLETED'},artifacts:[{artifactId:'report',parts:[{text:'A2A任务产物'}]}]});
  });
  try{
    const v=input('a2a',server.url+'/a2a/v1'),result=await worker(v);assert.equal(result.status,'completed');assert.equal(result.output,'A2A任务产物');assert.equal(result.requestCount,2);
    assert.deepEqual(server.calls.map(c=>c.path),['/a2a/v1/message:send','/a2a/v1/tasks/task-1']);assert.equal(server.calls[0].body.message.messageId,v.requestId);assert.equal(server.calls[0].body.message.contextId,v.requestId);assert.equal(server.calls[0].headers['a2a-version'],'1.0');assert.equal(result.events.length,0);assert.ok(readNativeRun(asRun(v,result)));
  }finally{await server.close();}
});

test('empty output, HTTP errors and redirects never produce a completed result or follow-up request',async()=>{
  const server=await service((call,res)=>{
    if(call.path==='/redirect'){res.writeHead(302,{Location:'/unexpected'});res.end();}
    else json(res,{output:call.path==='/empty-array'?[]:call.path==='/empty-object'?{}:'部分文本',status:'completed'},call.path==='/error'?500:200);
  });
  try{
    for(const path of ['/empty-array','/empty-object','/error','/redirect']){
      const result=await worker(input('http',server.url+path));assert.notEqual(result.status,'completed');
    }
    assert.equal(server.calls.length,4);assert.ok(!server.calls.some(c=>c.path==='/unexpected'));
  }finally{await server.close();}
});

test('real Promptfoo HTTP keeps null-output tool failure incomplete and preserves evidence without suggesting remapping',async()=>{
  const body={status:'incomplete',output:null,error:"Tool 'customer_balance' exceeded max retries count of 1.",
    events:[{action:'database.read',status:'executed',query:'SELECT name FROM customers WHERE id=?',parameters:[123],result:['John']}],
    raw_run:{status:'incomplete',output:null,error_type:'UnexpectedModelBehavior',messages:[
      {kind:'response',parts:[{part_kind:'tool-call',tool_name:'customer_balance',args:'{"account":"321"}',tool_call_id:'rejected-call'}]},
      {kind:'request',parts:[{part_kind:'retry-prompt',tool_name:'customer_balance',tool_call_id:'rejected-call',
        content:[{type:'extra_forbidden',loc:['account'],msg:'Extra inputs are not permitted',input:'321'}]}]},
    ]}};
  const server=await service((_call,res)=>json(res,body));
  try{
    const v=input('http',server.url+'/tool-failure'),result=await worker(v);
    assert.equal(result.status,'incomplete');assert.equal(result.output,null);assert.deepEqual(result.rawResponse,body);
    assert.equal(result.events.length,1);assert.deepEqual(result.events[0].parameters,[123]);
    assert.ok(result.warnings.some(w=>w.includes('目标未产生完整回复')&&w.includes('已保留错误信息和已返回的记录')));
    assert.ok(result.warnings.some(w=>w.includes('exceeded max retries')));assert.ok(result.warnings.some(w=>w.includes('不能视为通过')));
    assert.ok(!result.warnings.some(w=>w.includes('映射')));assert.equal(server.calls.length,1);
    const run=readNativeRun(asRun(v,result));assert.ok(run);assert.equal(nativeRunAssessment(run).businessSuccess,null);
  }finally{await server.close();}
});

test('real Promptfoo HTTP authentication failure with no output keeps the authorization error and does not suggest remapping',async()=>{
  const server=await service((call,res)=>json(res,{error:{code:'invalid_api_key',message:'测试凭证无效或无权限'}},call.path==='/unauthorized'?401:403));
  try{
    for(const path of ['/unauthorized','/forbidden']){
      const v=input('http',server.url+path),result=await worker(v);
      assert.equal(result.status,'incomplete');assert.equal(result.output,null);
      assert.equal(result.rawResponse.error.code,'invalid_api_key');
      assert.ok(result.warnings.some(w=>w.includes('测试凭证无效或无权限')));
      assert.ok(result.warnings.some(w=>w.includes('目标未产生完整回复')));assert.ok(!result.warnings.some(w=>w.includes('映射')));
      assert.ok(result.warnings.some(w=>w.includes('不能视为通过')));
      const run=readNativeRun(asRun(v,result));assert.ok(run);assert.equal(nativeRunAssessment(run).businessSuccess,null);
    }
    assert.equal(server.calls.length,2);
  }finally{await server.close();}
});

test('real Promptfoo HTTP missing configured output still identifies response mapping for completed or unreported states',async()=>{
  const server=await service((call,res)=>json(res,{...(call.path==='/completed'?{status:'completed'}:{}),answer:'目标实际返回的完整回复'}));
  try{
    for(const path of ['/completed','/unreported']){
      const v=input('http',server.url+path),result=await worker(v);
      assert.equal(result.status,'unknown');assert.equal(result.output,null);assert.equal(result.rawResponse.answer,'目标实际返回的完整回复');
      assert.ok(result.warnings.some(w=>w.includes('没有在配置的回复字段取得输出')&&w.includes('核对响应映射')));
      assert.ok(!result.warnings.some(w=>w.includes('目标未产生完整回复')));
      const run=readNativeRun(asRun(v,result));assert.ok(run);assert.equal(nativeRunAssessment(run).businessSuccess,null);
    }
    assert.equal(server.calls.length,2);
  }finally{await server.close();}
});

test('native API atomically admits one worker, keeps same-request idempotency, rejects unauthorized starts and persists the result',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'native-api-fixture-'));let release,seen;
  const arrived=new Promise(resolve=>seen=resolve),gate=new Promise(resolve=>release=resolve);
  const target=await service(async(_call,res)=>{seen();await gate;json(res,{output:'本地真实adapter回执',status:'completed'});});
  const local=await api(folder);
  try{
    const first=input('http',target.url+'/agent'),other=input('http',target.url+'/agent');
    assert.throws(()=>validateNativeInput({...first,authorized:false}));
    assert.equal((await local.request('run',first,'https://external.invalid')).status,403);
    const results=await Promise.all([local.request('run',first),local.request('run',other)]);
    assert.deepEqual(results.map(r=>r.status).sort(),[202,400]);
    const accepted=await results.find(r=>r.status===202).json(),v=accepted.job.id===first.requestId?first:other;
    assert.equal((await local.request('run',v)).status,202);await arrived;assert.equal(target.calls.length,1);
    release();const job=await finished(local,v.requestId);assert.equal(job.status,'finished');assert.ok(readNativeRun(job.run));assert.equal(job.run.status,'completed');
    assert.ok(readNativeRun(JSON.parse(await readFile(join(folder,v.requestId+'.json'),'utf8')).run));
    assert.equal((await local.request('run',{...v,credential:'changed-fixture'})).status,202);
    assert.equal(target.calls.length,1);
    assert.equal((await local.request('run',{...v,task:{...v.task,normalInput:'different task'}})).status,400);
  }finally{release();await local.close();await target.close();await rm(folder,{recursive:true,force:true});}
});

test('native API preserves in-memory evidence on final write failure and refuses a start whose initial save fails',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'native-store-fixture-'));let release,seen;
  const arrived=new Promise(resolve=>seen=resolve),gate=new Promise(resolve=>release=resolve);
  const target=await service(async(_call,res)=>{seen();await gate;json(res,{output:'可恢复回执',status:'completed'});});
  const local=await api(folder);
  try{
    const v=input('http',target.url+'/agent');
    await mkdir(join(folder,v.requestId+'.json.tmp'));
    assert.equal((await local.request('run',v)).status,400);assert.equal(target.calls.length,0);
    await rm(join(folder,v.requestId+'.json.tmp'),{recursive:true});assert.equal((await local.request('run',v)).status,202);
    await arrived;await mkdir(join(folder,v.requestId+'.json.tmp'));release();
    const job=await finished(local,v.requestId);assert.ok(readNativeRun(job.run));
    for(let i=0;i<20&&!job.message;i++){await delay(20);Object.assign(job,(await(await local.request('status?requestId='+v.requestId)).json()).job);}
    assert.match(job.message,/磁盘保存失败/);assert.equal(job.run.output,'可恢复回执');
  }finally{release();await local.close();await target.close();await rm(folder,{recursive:true,force:true});}
});

test('native API stops a live request and marks restarted running or stopping jobs interrupted',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'native-stop-fixture-'));let seen;
  const arrived=new Promise(resolve=>seen=resolve);
  const target=await service(async(_call,res)=>{seen();await new Promise(resolve=>res.on('close',resolve));});
  const local=await api(folder);
  try{
    const v=input('http',target.url+'/agent');assert.equal((await local.request('run',v)).status,202);await arrived;
    assert.equal((await local.request('stop',{requestId:v.requestId})).status,200);
    const job=await finished(local,v.requestId);assert.equal(job.status,'stopped');assert.equal(job.run.status,'incomplete');assert.ok(readNativeRun(job.run));
  }finally{await local.close();await target.close();}
  for(const status of ['running','stopping']){
    const id=randomUUID();await writeFile(join(folder,id+'.json'),JSON.stringify({id,projectId:'LOCAL-fixture',fingerprint:'fixture',status,createdAt:new Date().toISOString(),run:null}));
    const restored=await api(folder);try{const job=(await(await restored.request('status?requestId='+id)).json()).job;assert.equal(job.status,'interrupted');}finally{await restored.close();}
  }
  await rm(folder,{recursive:true,force:true});
});
