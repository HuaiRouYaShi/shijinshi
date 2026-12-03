import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import tls from 'node:tls';
import {execFileSync} from 'node:child_process';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {renderToStaticMarkup} from 'react-dom/server';
import ts from 'typescript';
import {connectionDefaults} from '../lib/agent-connection.mjs';
import {inspectConnectionTarget,readConnectionDiagnostic} from '../lib/connection-diagnostics.mjs';
import {checkAgentConnection,probeTransport,agentConnectionPreflightPlugin} from '../scripts/agent-connection-preflight.mjs';

const target=(reference='http://127.0.0.1:8765/agent',kind='http')=>({kind:'authorized_api',name:'离线接入检查',version:'v1.0',reference,owner:'测试负责人',note:'仅本地夹具',connection:{...connectionDefaults(kind),...(kind==='openai'?{model:'fixture'}:{})}});
const byId=(result,id)=>result.checks.find(check=>check.id===id);
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function listen(server){
  const sockets=new Set();server.on('connection',socket=>{sockets.add(socket);socket.on('close',()=>sockets.delete(socket));});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  return {port:server.address().port,url:`http://127.0.0.1:${server.address().port}`,close:()=>new Promise(resolve=>{server.close(resolve);for(const socket of sockets)socket.destroy();})};
}
function assertPending(result){for(const id of ['authentication','response','tools'])assert.equal(byId(result,id).status,'pending');}

test('static checks reject pasted fences, malformed templates and secret fields before DNS',async()=>{
  let resolutions=0;const options={resolveEndpoint(){resolutions++;throw Error('must_not_resolve');}};
  for(const version of ['```v1.0','`v1.0`','v1.0\n','v1\u0000']){
    const result=await checkAgentConnection({...target(),version},options);
    assert.equal(result.status,'invalid');assert.equal(byId(result,'version').status,'failed');assert.match(byId(result,'version').message,/反引号/);assertPending(result);
  }
  for(const requestTemplate of ['```json\n{"input":"{{input}}"}\n```','{"input":"{{input}}",}','[]',JSON.stringify({input:'{{input}}',access_token:'fixture-secret'}),JSON.stringify({input:'{{input}}',nested:{'Client.Secret':'fixture-secret'}}),JSON.stringify({input:'{{env.SECRET}}'})]){
    const v=target();v.connection.requestTemplate=requestTemplate;const result=await checkAgentConnection(v,options);
    assert.equal(result.status,'invalid');assert.doesNotMatch(JSON.stringify(result),/fixture-secret|env\.SECRET/);
  }
  const extra=target();extra.connection.credential='fixture-secret';assert.equal(inspectConnectionTarget(extra).valid,false);
  assert.equal(resolutions,0);
  const nested=target();nested.connection.requestTemplate='{"nested":{"input":"{{input}}","empty":{},"rows":[{"id":"{{session_id}}"}]}}';
  assert.equal(inspectConnectionTarget(nested).valid,true);
});

test('URL and protocol checks catch addresses which a URL parser alone accepts',()=>{
  for(const reference of ['http://example.com/run','http://localhost:4178/run','https://user:fixture-secret@example.com/run','https://example.com/run?token=fixture-secret','https://example.com/#run','```https://example.com/run```','https://example.com/ space',' https://example.com/run']){
    const result=inspectConnectionTarget(target(reference));assert.equal(result.valid,false,reference);assert.equal(byId(result,'url').status,'failed');assert.doesNotMatch(JSON.stringify(result),/fixture-secret/);
  }
  assert.equal(inspectConnectionTarget(target('http://[::1]:8765/run')).valid,true);
  for(const [kind,path] of [['openai','/v1/chat/completions'],['dify-chat','/v1/chat-messages'],['dify-workflow','/v1/workflows/run'],['langserve','/chain/invoke'],['a2a','/agent']]){
    assert.equal(inspectConnectionTarget(target('https://example.com'+path,kind)).valid,true,kind);
  }
  for(const kind of ['openai','dify-chat','dify-workflow','langserve'])assert.equal(inspectConnectionTarget(target('https://example.com/wrong-path',kind)).valid,false,kind);
  for(const path of ['/message:send','/.well-known/agent-card.json'])assert.equal(inspectConnectionTarget(target('https://example.com'+path,'a2a')).valid,false);
  const wrong=target();wrong.connection.outputPath='output[0]';assert.equal(byId(inspectConnectionTarget(wrong),'outputPath').status,'failed');
});

test('a reachable local HTTP service receives a connection and zero HTTP requests or payload bytes',async()=>{
  let requests=0,connections=0,bytes=0;
  const server=http.createServer((req,res)=>{requests++;res.end('this handler must not run');});
  server.on('connection',socket=>{connections++;socket.on('data',chunk=>bytes+=chunk.length);});
  const service=await listen(server);
  try{
    const result=await checkAgentConnection(target(service.url+'/missing-business-path'));
    await delay(20);
    assert.equal(result.status,'reachable');assert.equal(byId(result,'dns').status,'passed');assert.equal(byId(result,'network').status,'passed');assertPending(result);
    assert.match(result.summary,/尚未验证/);assert.equal(connections,1);assert.equal(requests,0);assert.equal(bytes,0);
    assert.ok(readConnectionDiagnostic(result));
  }finally{await service.close();}
});

test('private address, DNS failure and DNS deadline never start a transport or business request',async()=>{
  let connections=0;const connect=()=>{connections++;throw Error('must_not_connect');};
  const blocked=await checkAgentConnection(target('https://10.0.0.1/run'),{connect});
  assert.equal(blocked.status,'unreachable');assert.match(byId(blocked,'dns').message,/内网或保留地址/);
  const missing=await checkAgentConnection(target('https://offline.invalid/run'),{connect,resolveEndpoint:async()=>{throw Object.assign(Error('fixture-secret'),{code:'ENOTFOUND'});}});
  assert.match(byId(missing,'dns').message,/未能解析/);assert.doesNotMatch(JSON.stringify(missing),/fixture-secret/);
  const started=Date.now();const timeout=await checkAgentConnection(target(),{connect,timeoutMs:40,resolveEndpoint:()=>new Promise(()=>{})});
  assert.match(byId(timeout,'dns').message,/暂时没有完成/);assert.ok(Date.now()-started<1500);assertPending(timeout);assert.equal(connections,0);
});

test('refused TCP port and a stalled TLS handshake report actionable failures within the deadline',async()=>{
  const closed=await listen(net.createServer());const url=closed.url;await closed.close();
  const refused=await checkAgentConnection(target(url+'/run'),{timeoutMs:300});
  assert.equal(refused.status,'unreachable');assert.match(byId(refused,'network').message,/拒绝连接/);assertPending(refused);
  const stall=await listen(net.createServer());
  try{
    const started=Date.now();const result=await checkAgentConnection(target(stall.url.replace('http:','https:')+'/run'),{timeoutMs:100});
    assert.equal(result.status,'unreachable');assert.match(byId(result,'network').message,/短时检查/);assert.ok(Date.now()-started<1500);assertPending(result);
  }finally{await stall.close();}
});

test('TLS validates trust and hostnames; even successful TLS sends no application data',async()=>{
  const folder=await mkdtemp(join(tmpdir(),'connection-tls-fixture-'));let service;
  try{
    const config=join(folder,'openssl.cnf'),key=join(folder,'key.pem'),cert=join(folder,'cert.pem');
    await writeFile(config,'[req]\ndistinguished_name=dn\n[dn]\n[v3]\nsubjectAltName=DNS:localhost,IP:127.0.0.1\nbasicConstraints=critical,CA:TRUE\nkeyUsage=digitalSignature,keyEncipherment,keyCertSign\nextendedKeyUsage=serverAuth\n');
    execFileSync('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-keyout',key,'-out',cert,'-days','1','-subj','/CN=localhost','-config',config,'-extensions','v3'],{stdio:'ignore'});
    const ca=await readFile(cert),privateKey=await readFile(key);let applicationBytes=0;
    const server=tls.createServer({key:privateKey,cert:ca},socket=>socket.on('data',chunk=>applicationBytes+=chunk.length));
    server.on('tlsClientError',()=>{});service=await listen(server);
    const result=await checkAgentConnection(target(service.url.replace('http:','https:')+'/run'),{timeoutMs:1000});
    assert.equal(result.status,'unreachable');assert.match(byId(result,'network').message,/证书未通过验证/);assertPending(result);
    const endpoint={url:new URL(`https://localhost:${service.port}/run`),local:true,addresses:[{address:'127.0.0.1',family:4}]};
    assert.equal((await probeTransport(endpoint,1000,{ca})).transport,'tls');
    await assert.rejects(probeTransport({...endpoint,url:new URL(`https://wrong-host.invalid:${service.port}/run`)},1000,{ca}),{code:'ERR_TLS_CERT_ALTNAME_INVALID'});
    await delay(20);assert.equal(applicationBytes,0);
  }finally{await service?.close();await rm(folder,{recursive:true,force:true});}
});

async function diagnosticApi(){
  let middleware;const server=http.createServer((req,res)=>middleware(req,res,()=>{res.writeHead(404);res.end();}));
  agentConnectionPreflightPlugin().configureServer({middlewares:{use(fn){middleware=fn;}}});
  const service=await listen(server);
  return {...service,request:(body,changes={})=>fetch(service.url+'/api/agent-connection/check',{method:'POST',headers:{'Content-Type':'application/json',Origin:service.url,...changes.headers},body:JSON.stringify(body),...changes})};
}

test('diagnostic route requires same-origin local POST, rejects credentials, and does not execute the target',async()=>{
  let requests=0;const destination=await listen(http.createServer((req,res)=>{requests++;res.end('must not run');}));const api=await diagnosticApi();
  try{
    const v=target(destination.url+'/agent');
    assert.equal((await fetch(api.url+'/api/agent-connection/check')).status,405);
    assert.equal((await api.request({target:v},{headers:{Origin:'https://foreign.example'}})).status,403);
    const secret=await api.request({target:v,credential:'fixture-secret'});assert.equal(secret.status,400);assert.doesNotMatch(await secret.text(),/fixture-secret/);
    const valid=await api.request({target:v});assert.equal(valid.status,200);const result=await valid.json();assert.equal(result.status,'reachable');assertPending(result);assert.equal(requests,0);
    const invalid=await api.request({target:{...v,version:'```v1'}});assert.equal(invalid.status,200);assert.equal((await invalid.json()).status,'invalid');
  }finally{await api.close();await destination.close();}
});

test('an unfinished request body expires and releases the local diagnostic slot',async()=>{
  const api=await diagnosticApi();
  try{
    const started=Date.now();
    const slow=await new Promise((resolve,reject)=>{
      const req=http.request(api.url+'/api/agent-connection/check',{method:'POST',headers:{Origin:api.url,'Content-Type':'application/json','Content-Length':300}},res=>{let text='';res.on('data',chunk=>text+=chunk);res.on('end',()=>{req.destroy();resolve({status:res.statusCode,text});});});
      req.on('error',error=>{if(error.code!=='ECONNRESET')reject(error);});req.write('{');
    });
    assert.equal(slow.status,400);assert.ok(Date.now()-started<3500);
    const result=await api.request({target:{...target(),version:'```'}});assert.equal(result.status,200);assert.equal((await result.json()).status,'invalid');
  }finally{await api.close();}
});

// Exercise the component's event handlers with React hook state kept in memory.
// No browser, project store, network provider, or paid service is involved.
function runtimeForm(project,onSave){
  const hooks=[];let cursor=0;const cleanups=[];
  const react={useState(initial){const index=cursor++;if(!(index in hooks))hooks[index]=typeof initial==='function'?initial():initial;return [hooks[index],value=>{hooks[index]=typeof value==='function'?value(hooks[index]):value;}];},useRef(initial){const index=cursor++;return hooks[index]??=( {current:initial} );},useEffect(effect){const index=cursor++;if(!(index in hooks)){hooks[index]=true;cleanups.push(effect());}}};
  const url=new URL('../app/components/RuntimeSetup.tsx',import.meta.url),require=createRequire(url),exports={};
  const {outputText}=ts.transpileModule(readFileSync(url,'utf8'),{compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  new Function('require','exports',outputText)(specifier=>specifier==='react'?react:specifier.startsWith('.')?require(fileURLToPath(new URL(/\.[cm]?[jt]s$/.test(specifier)?specifier:`${specifier}.ts`,url))):require(specifier),exports);
  return {render(){cursor=0;return exports.default({project,onSave});},close(){for(const cleanup of cleanups)cleanup?.();}};
}
function elements(tree,predicate){
  if(Array.isArray(tree))return tree.flatMap(node=>elements(node,predicate));
  if(!tree||typeof tree!=='object')return [];
  return [...(predicate(tree)?[tree]:[]),...elements(tree.props?.children,predicate)];
}
const field=(tree,name)=>elements(tree,node=>node.props?.id===`runtime-connection-${name}`)[0];
const checkButton=tree=>elements(tree,node=>node.type==='button'&&node.props.type==='button')[0];

test('the form rejects fenced versions on save, shows an inline error, and saving is not labelled connected',()=>{
  const original=globalThis.requestAnimationFrame;globalThis.requestAnimationFrame=callback=>{callback();return 1;};
  const saves=[],form=runtimeForm({name:'fixture',team:'tester',runtimeTarget:{...target(),version:'```v1'}},value=>saves.push(value));
  try{
    let tree=form.render();elements(tree,node=>node.type==='form')[0].props.onSubmit({preventDefault(){}});tree=form.render();
    assert.equal(saves.length,0);assert.equal(field(tree,'version').props['aria-invalid'],true);assert.match(renderToStaticMarkup(tree),/删除 Markdown 反引号/);
    field(tree,'version').props.onChange({target:{value:'v1'}});tree=form.render();elements(tree,node=>node.type==='form')[0].props.onSubmit({preventDefault(){}});
    assert.equal(saves.length,1);assert.equal(saves[0].runtimeTarget.version,'v1');assert.match(renderToStaticMarkup(form.render()),/配置已保存，尚不代表接口已接通/);
  }finally{form.close();globalThis.requestAnimationFrame=original;}
});

test('editing configuration invalidates an in-flight diagnostic and its late result cannot label the new target reachable',async()=>{
  const originalFetch=globalThis.fetch,originalRaf=globalThis.requestAnimationFrame;let release,submitted;
  globalThis.requestAnimationFrame=callback=>{callback();return 1;};
  globalThis.fetch=(_url,options)=>{submitted=JSON.parse(options.body);return new Promise(resolve=>release=resolve);};
  const form=runtimeForm({name:'fixture',team:'tester',runtimeTarget:target()},()=>assert.fail('diagnostics must not save a project'));
  try{
    const waiting=checkButton(form.render()).props.onClick();
    field(form.render(),'reference').props.onChange({target:{value:'http://127.0.0.1:9876/changed'}});
    assert.deepEqual(Object.keys(submitted),['target']);
    release({ok:true,json:async()=>({schema:'shijinshi.connection-diagnostics.v1',status:'reachable',summary:'stale-reachable-result',checks:[]})});await waiting;
    const html=renderToStaticMarkup(form.render());assert.doesNotMatch(html,/stale-reachable-result|正在检查配置/);assert.match(html,/9876\/changed/);
  }finally{form.close();globalThis.fetch=originalFetch;globalThis.requestAnimationFrame=originalRaf;}
});
