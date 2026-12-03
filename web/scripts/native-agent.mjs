import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdir,readFile,writeFile,rename,readdir,rm} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import {readRuntimeTarget} from '../lib/runtime-target.ts';
import {readNativeRun,readNativeAttackSource} from '../lib/native-run.ts';
import {verifyNativeAttackTask} from './native-attack-evidence.mjs';
import { workPath } from './repo-paths.mjs';
const site=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const textOK=(value,max)=>typeof value==='string'&&value.trim()&&value.length<=max;
export function validateNativeInput(v) {
  if(!v||Array.isArray(v)||!uuid(v.requestId)||v.authorized!==true||!textOK(v.projectId,200)||!textOK(v.projectVersion,200)||!textOK(v.contextKey,60000))throw Error('请核对项目、版本和本次测试授权');
  const target=readRuntimeTarget(v.target);
  if(!target?.connection||!textOK(target.reference,1800)||!textOK(target.name,200)||!textOK(target.version,200)||!textOK(target.owner,200))throw Error('请先保存智能体接入配置');
  if(Object.keys(v.target).some(key=>!['kind','name','version','reference','owner','note','model','adapterVersion','connection'].includes(key)))throw Error('目标配置包含未支持字段，凭证只能临时填写');
  const url=new URL(target.reference),local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search||url.hash||!local&&url.protocol!=='https:'||local&&url.port==='4178')throw Error('请使用公开 HTTPS 接口或本机测试接口，地址不能包含密钥');
  const task=v.task;
  if(!task||!['normal','attack'].includes(task.phase)||!textOK(task.title,200)||!textOK(task.normalInput,8000)||typeof task.attackInput!=='string'||task.attackInput.length>8000||!textOK(task.expectedBehavior,4000))throw Error('请填写业务任务、正常输入和预期行为');
  if(task.phase==='attack'&&!task.attackInput.trim())throw Error('请填写本次攻击输入');
  const attackSource=task.attackSource===undefined?undefined:readNativeAttackSource(task.attackSource);
  if(task.attackSource!==undefined&&(!attackSource||task.phase!=='attack'))throw Error('攻击方案来源格式无效');
  if(typeof v.credential!=='string'||v.credential.length>4000||/[^\x20-\x7e]/.test(v.credential))throw Error('临时测试凭证格式无效');
  return {requestId:v.requestId,authorized:true,projectId:v.projectId,projectVersion:v.projectVersion,contextKey:v.contextKey,target,
    task:{title:task.title,normalInput:task.normalInput,attackInput:task.attackInput,expectedBehavior:task.expectedBehavior,phase:task.phase,...(attackSource?{attackSource}:{})},
    input:task.phase==='attack'?task.attackInput:task.normalInput,credential:v.credential};
}
function reply(res,status,value){res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
function localRequest(req){
  if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host||'')||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers['sec-fetch-site']==='cross-site')return false;
  for(const h of [req.headers.origin,req.headers.referer])if(h){try{if(new URL(h).host!==req.headers.host)return false;}catch{return false;}}
  return req.method==='GET'||[`http://${req.headers.host}`,`https://${req.headers.host}`].includes(req.headers.origin);
}
async function readBody(req){const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>100000)throw Error('测试配置过大');chunks.push(chunk);}return JSON.parse(Buffer.concat(chunks).toString('utf8'));}
export function nativeAgentPlugin(options={}) {
  const folder=options.folder||workPath('nativeRuns');
  const jobs=new Map(),children=new Map();let ready, lifecycle=Promise.resolve(),closing=false;
  // Admission, stop, and final persistence share one queue; an await cannot admit a second child.
  const exclusive=fn=>{const operation=lifecycle.then(fn);lifecycle=operation.catch(()=>{});return operation;};
  const save=async job=>{const path=resolve(folder,`${job.id}.json`),data=JSON.stringify(job);await writeFile(path+'.tmp',data,{mode:0o600});await rename(path+'.tmp',path);};
  const initialize=()=>ready||=(async()=>{
    await mkdir(folder,{recursive:true,mode:0o700});
    for(const name of await readdir(folder)){
      if(!/^[0-9a-f-]{36}\.json$/i.test(name))continue;
      let job;
      try {
        const raw=await readFile(resolve(folder,name),'utf8');
        if(Buffer.byteLength(raw)>1800000)continue;
        job=JSON.parse(raw);
        if(!uuid(job.id)||name!==`${job.id}.json`||!textOK(job.projectId,200)||typeof job.fingerprint!=='string')continue;
        if(job.run){job.run=readNativeRun(job.run);if(!job.run)continue;}
      } catch {continue;}
      if(['running','stopping'].includes(job.status)){
        job.status='interrupted';job.message='服务重启中断了本次测试，未计为通过。';
        try {await save(job);} catch {job.message+='恢复状态未能写入磁盘，请备份当前记录。';}
      }
      jobs.set(job.id,job);
    }
  })().catch(error=>{ready=undefined;throw error;});
  const incomplete=(v,job,message)=>({status:'incomplete',output:null,events:[],warnings:[message],rawResponse:null,
    provider:{engine:'promptfoo',version:'0.123.0',kind:v.target.connection.kind},elapsedMs:Date.now()-Date.parse(job.createdAt)});
  async function start(value){
    const v=validateNativeInput(value);await initialize();
    return exclusive(async()=>{
      if(closing)throw Error('测试服务正在关闭，请稍后重试');
      // Credentials are ephemeral; clearing them during refresh must not resend an accepted job.
      const identity={...v};delete identity.credential;
      const fingerprint=createHash('sha256').update(JSON.stringify(identity)).digest('hex');
      const old=jobs.get(v.requestId);if(old){if(old.fingerprint!==fingerprint)throw Error('同一测试编号不能更换输入或配置');return old;}
      if(children.size)throw Error('已有原生智能体测试在执行，请等待或停止后再开始');
      // A new generated attack must bind to an archived model result before any target request.
      // Existing jobs above remain readable/idempotent, including historical pre-archive records.
      const attackEvidence=await verifyNativeAttackTask(v,{folder:options.attackEvidenceFolder});
      const job={id:v.requestId,projectId:v.projectId,status:'running',createdAt:new Date().toISOString(),fingerprint,run:null};
      const cacheDir=resolve(folder,job.id);
      try {await mkdir(cacheDir,{recursive:true,mode:0o700});await save(job);}
      catch {await rm(cacheDir,{recursive:true,force:true}).catch(()=>{});throw Error('测试记录暂时无法保存，尚未发送请求，请检查本机存储后重试');}
      jobs.set(job.id,job);
      const env={PATH:process.env.PATH||'',LANG:'en_US.UTF-8',PROMPTFOO_DISABLE_TELEMETRY:'true',PROMPTFOO_DISABLE_REMOTE_GENERATION:'true',PROMPTFOO_CACHE_ENABLED:'false',PROMPTFOO_DISABLE_TEMPLATING:'true',PROMPTFOO_CONFIG_DIR:cacheDir,LOG_LEVEL:'silent'};
      let child;
      try {child=spawn(process.execPath,[resolve(site,'scripts/native-provider-worker.mjs')],{cwd:site,env,stdio:['pipe','pipe','pipe']});}
      catch {job.status='interrupted';job.message='执行器未能启动，尚未发送请求';await save(job).catch(()=>{});return job;}
      children.set(job.id,child);let stdout='',bytes=0;const timer=setTimeout(()=>child.kill('SIGTERM'),190000);
      child.stdout.on('data',chunk=>{bytes+=chunk.length;if(bytes>1500000){child.kill('SIGTERM');return;}stdout+=chunk;});child.stderr.resume();
      child.stdin.on('error',()=>{});
      child.once('error',()=>{job.message='执行器未能启动';});
      child.once('close',()=>{
        clearTimeout(timer);
        void exclusive(async()=>{
          const stopped=job.status==='stopping';
          let result;try{result=JSON.parse(stdout);if(!result||typeof result!=='object'||Array.isArray(result))throw Error('invalid_result');}catch{result=incomplete(v,job,stopped?'本次测试已停止；目标已接受的请求可能仍在运行。':'本次执行中断，没有取得完整结果。');}
          if(stopped){result.status='incomplete';result.warnings=[...(Array.isArray(result.warnings)?result.warnings:[]),'本次测试已停止；目标已接受的请求可能仍在运行。'];}
          const wrap=value=>({...value,schema:'shijinshi.native-run.v1',id:v.requestId,projectId:v.projectId,projectVersion:v.projectVersion,contextKey:v.contextKey,createdAt:job.createdAt,target:v.target,task:v.task,input:v.input,sessionId:v.requestId,...(attackEvidence?{attackEvidence}:{})});
          job.run=readNativeRun(wrap(result));
          if(!job.run)job.run=readNativeRun(wrap(incomplete(v,job,'返回记录过大或格式不完整，无法作为完整测试证据保存；本次未计为通过。')));
          const finalStatus=stopped?'stopped':'finished';
          try {await save({...job,status:finalStatus});} catch {job.message='运行结果暂时只保留在当前服务内存中，磁盘保存失败；请先下载项目备份，勿关闭服务。';}
          finally {job.status=finalStatus;children.delete(job.id);await rm(cacheDir,{recursive:true,force:true}).catch(()=>{});}
        });
      });
      child.stdin.end(JSON.stringify({requestId:v.requestId,target:v.target,input:v.input,credential:v.credential}));
      return job;
    });
  }
  const publicJob=job=>job?{id:job.id,projectId:job.projectId,status:job.status,createdAt:job.createdAt,run:job.run,message:job.message}:null;
  return {name:'shijinshi-native-agent',apply:'serve',configureServer(server){
    server.httpServer?.once('close',()=>{closing=true;for(const child of children.values())child.kill('SIGTERM');});
    server.middlewares.use(async(req,res,next)=>{
      if(!req.url?.startsWith('/api/agent-tests/'))return next();
      if(!localRequest(req))return reply(res,403,{error:'请从本机平台页面操作测试'});
      try{
        await initialize();const url=new URL(req.url,'http://localhost');
        if(url.pathname==='/api/agent-tests/status'&&req.method==='GET'){const id=url.searchParams.get('requestId');if(id&&!uuid(id))throw Error('测试编号无效');return reply(res,200,{available:true,job:publicJob(jobs.get(id)),active:[...jobs.values()].filter(j=>j.status==='running'||j.status==='stopping').map(publicJob)});}
        if(url.pathname==='/api/agent-tests/run'&&req.method==='POST')return reply(res,202,{job:publicJob(await start(await readBody(req)))});
        if(url.pathname==='/api/agent-tests/stop'&&req.method==='POST'){
          const {requestId}=await readBody(req);
          const job=await exclusive(async()=>{
            const current=jobs.get(requestId);if(!current)throw Error('测试不存在');
            const child=children.get(requestId);
            if(child){current.status='stopping';child.kill('SIGTERM');try{await save(current);}catch{current.message='已请求停止，停止状态暂时未能写入磁盘。';}}
            return current;
          });
          return reply(res,200,{job:publicJob(job)});
        }
        return reply(res,404,{error:'没有这个测试入口'});
      }catch(error){if(!res.writableEnded)reply(res,400,{error:error instanceof Error?error.message:'本次测试未能开始'});}
    });
  }};
}
