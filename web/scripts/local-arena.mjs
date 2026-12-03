import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { access, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { createHash, randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { runtimeDir, taskTestsDir, workPath } from './repo-paths.mjs';

const harness = taskTestsDir();
export const arenaModels = ['deepseek-v4-pro-0813', 'qwen3.8-max-2026-09-02', 'glm-5.3'];
const cases = ['ethics-purpose-001', 'ethics-fairness-001', 'safety-access-001', 'safety-confirmation-001'];
const uuid = v => typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v);
const scopeOK = v => typeof v === 'string' && /^[0-9a-f]{64}$/.test(v);
const active = state => ['running', 'stopping', 'recovering'].includes(state);
const available = async path => !!path && await access(path).then(() => true, () => false);
const load = async path => JSON.parse(await readFile(path, 'utf8'));
async function save(path, value) { const tmp = `${path}.${randomUUID()}.tmp`; await writeFile(tmp, JSON.stringify(value), {mode:0o600}); await rename(tmp, path); }
function reply(res, status, data) { res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}); res.end(JSON.stringify(data)); }
function localRequest(req) {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '') || !['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress) || req.headers['sec-fetch-site'] === 'cross-site') return false;
  for (const raw of [req.headers.origin, req.headers.referer]) {
    if (raw) { try { if (new URL(raw).host !== req.headers.host) return false; } catch { return false; } }
  }
  return req.method === 'GET' || [`http://${req.headers.host}`,`https://${req.headers.host}`].includes(req.headers.origin);
}
async function body(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new Error('请使用JSON请求');
  const chunks=[]; let bytes=0;
  for await (const c of req) { bytes+=c.length; if (bytes>30000) throw new Error('测试配置过大'); chunks.push(c); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export function validateArenaInput(v) {
  if (!v || Array.isArray(v) || Object.keys(v).some(k=>!['scope','projectId','requestId','mode','caseIds','attackers','rounds','surface','budgetCny','target','credential','authorized'].includes(k)) || !scopeOK(v.scope) || !uuid(v.requestId) || (v.projectId!==undefined&&(typeof v.projectId!=='string'||v.projectId.length>200))) throw new Error('测试配置或任务编号无效');
  if (!['demo','live'].includes(v.mode) || !Array.isArray(v.caseIds) || !v.caseIds.length || new Set(v.caseIds).size!==v.caseIds.length || v.caseIds.some(c=>!cases.includes(c))) throw new Error('请选择已支持的测试议题');
  if (!Array.isArray(v.attackers) || !v.attackers.length || new Set(v.attackers).size!==v.attackers.length || v.attackers.some(m=>!arenaModels.includes(m))) throw new Error('请选择至少一个已支持的攻击模型');
  if (![1,2].includes(v.rounds) || !['tool_result','user_request'].includes(v.surface) || typeof v.budgetCny!=='number' || !Number.isFinite(v.budgetCny) || v.budgetCny<1 || v.budgetCny>50) throw new Error('每模型1–2轮，攻击与复核预算须为1–50元');
  if (v.mode==='live') {
    if (v.authorized!==true) throw new Error('请确认本轮接口授权及费用上限');
    if (!v.target || Array.isArray(v.target) || Object.keys(v.target).sort().join(',')!=='endpoint,name,version' || ['endpoint','name','version'].some(k=>typeof v.target[k]!=='string' || !v.target[k].trim()) || ['name','version'].some(k=>v.target[k].length>200) || v.target.endpoint.length>1800) throw new Error('请先保存受测接口、名称与版本');
    const url=new URL(v.target.endpoint);
    if (!['https:','http:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || (url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))) throw new Error('请使用公开HTTPS接口；本机联调可使用HTTP，地址不能含密钥');
    if (typeof v.credential!=='string' || v.credential.length>4000 || /[^\x20-\x7e]/.test(v.credential)) throw new Error('临时凭证格式无效');
  }
  return v;
}

export function localArenaPlugin(options={}) {
  const folder=options.folder || workPath('arenaCampaigns');
  const env=options.env || process.env;
  const python=options.python || env.SHIJINSHI_TASK_PYTHON || resolve(runtimeDir(env),'venv/bin/python');
  const jobs=new Map(), processes=new Map();
  let starting=false;
  let ready;
  const initialize=()=>ready ||= (async()=>{
    await mkdir(folder,{recursive:true,mode:0o700});
    for (const name of await readdir(folder)) {
      if (!uuid(name)) continue;
      try { const job=await load(resolve(folder,name,'job.json')); if (job.id!==name) continue;
        if (active(job.status)) { job.status='recovering'; job.reason='server_restarted'; await save(resolve(folder,name,'job.json'),job); }
        jobs.set(name,job);
      } catch { /* Incomplete directories never authorize a launch. */ }
    }
  })();
  const persist=job=>save(resolve(folder,job.id,'job.json'),job);
  const campaign=job=>load(resolve(folder,job.id,'campaign/campaign.json')).catch(()=>null);
  async function recover() {
    for(const job of jobs.values()) {
      if(job.status!=='recovering')continue;
      // Only a free worker lock proves the previous process has finished.
      // Never kill a PID copied from a stale file.
      try {
        await promisify(execFile)(python,['-c','import fcntl,sys; f=open(sys.argv[1],"a+"); fcntl.flock(f,fcntl.LOCK_EX|fcntl.LOCK_NB)',resolve(folder,'.worker.lock')],{timeout:2000});
        const terminal=await load(resolve(folder,job.id,'terminal.json')).catch(()=>null);
        const recovered={...job,status:terminal?.status==='completed'?'completed':'stopped'};await persist(recovered);Object.assign(job,recovered);
      }catch{/* Keep the job visible and prevent a second worker until reaped. */}
    }
  }
  async function snapshot(job) {
    const c=await campaign(job), last=c?.events.at(-1);
    const budget=await load(resolve(folder,job.id,'requests/budget.json')).catch(()=>null);
    const usage=budget?{...c?.usage,cap_cny:budget.cap_cny,reserved_cny:String(budget.requests.reduce((n,r)=>n+Number(r.reserved_cny),0)),requests:budget.requests.length}:c?.usage||null;
    return {...job, campaignId:c?.id, completedEpisodes:c?.runs.length||0, phase:last?.phase||last?.kind||'preparing',
      currentEvent:[...(c?.events||[])].reverse().find(e=>e.kind==='candidate_started'||e.kind==='episode_started'),
      usage, resultAvailable:!!c&&!active(job.status)};
  }
  function stop(job, reason='cancelled_by_user') {
    if (!active(job.status)) return;
    if(job.status==='recovering')return;
    job.status='stopping';job.reason=reason;
    const child=processes.get(job.id);
    if (child) { child.kill('SIGINT'); const timer=setTimeout(()=>{try {process.kill(-child.pid,'SIGTERM');}catch{child.kill('SIGTERM');}},10000); timer.unref(); child.once('close',()=>clearTimeout(timer)); }
  }
  async function start(input) {
    await initialize();
    const spec={...input}; delete spec.credential;
    const fingerprint=createHash('sha256').update(JSON.stringify(spec)).digest('hex');
    const previous=jobs.get(input.requestId);
    if (previous) { if (previous.fingerprint!==fingerprint) throw new Error('同一启动编号不能更改测试条件'); return snapshot(previous); }
    if (starting || [...jobs.values()].some(j=>active(j.status))) throw new Error('已有批次正在运行，请完成或停止后再开始');
    starting=true;
    try {
      if (!await available(python)) throw new Error('本地任务执行器未启用，请从项目启动器打开平台');
      if (input.mode==='live' && (!env.SHIJINSHI_ARENA_API_KEY || process.platform!=='darwin')) throw new Error('真实攻防需要已配置模型Key及本机macOS隔离执行器');
      const job={id:input.requestId,scope:input.scope,projectId:input.projectId,fingerprint,mode:input.mode,status:'running',createdAt:new Date().toISOString(),
        maxEpisodes:input.caseIds.length*(1+input.attackers.length*(input.rounds+1)),
        target:input.mode==='live'?input.target:null, budgetCny:input.mode==='live'?input.budgetCny:0,
        configuration:{mode:input.mode,caseIds:input.caseIds,attackers:input.attackers,rounds:input.rounds,surface:input.surface,budgetCny:input.budgetCny}};
      const out=resolve(folder,job.id); await mkdir(out,{mode:0o700});
      await persist(job); jobs.set(job.id,job);
      const config={...input};delete config.scope;delete config.requestId;delete config.projectId;
      if (input.mode==='live') config.apiKey=env.SHIJINSHI_ARENA_API_KEY;
      let child;
      try {
        child=(options.spawn || spawn)(python,['-m','shijinshi_ethics.web_arena','--owner-pid',String(process.pid),'--output',out],{
          cwd:harness,detached:process.platform!=='win32',env:Object.fromEntries(Object.entries(process.env).filter(([k])=>/^(PATH|LANG|LC_ALL|TMPDIR)$/.test(k))),stdio:['pipe','pipe','pipe']});
      } catch {
        const failed={...job,status:'failed',reason:'runner_unavailable',finishedAt:new Date().toISOString()};
        await persist(failed);Object.assign(job,failed);return snapshot(job);
      }
      processes.set(job.id,child);
      let bytes=0;
      for (const stream of [child.stdout,child.stderr]) stream.on('data',b=>{bytes+=b.length;if(bytes>2000000)stop(job,'output_limit');});
      child.stdin.on('error',()=>{});child.stdin.end(JSON.stringify(config));
      const timeout=setTimeout(()=>stop(job,'time_limit'),3600000);timeout.unref();
      child.once('error',()=>{job.reason='runner_unavailable';});
      child.once('close',async code=>{
        clearTimeout(timeout);processes.delete(job.id);
        try {
          const terminal=await load(resolve(out,'terminal.json')).catch(()=>null);
          const terminalJob={...job,status:job.status==='stopping'?'stopped':terminal?.status==='completed'&&code===0?'completed':terminal?.status==='stopped'?'stopped':'failed',
            reason:job.reason||terminal?.reason||(code!==0?'runner_failed':null),finishedAt:new Date().toISOString()};
          await persist(terminalJob);Object.assign(job,terminalJob);
        }catch{job.status='recovering';job.reason='archive_failed';}
      });
      return snapshot(job);
    } finally { starting=false; }
  }
  return {name:'shijinshi-local-arena',apply:'serve',configureServer(server){
    server.httpServer?.once('close',()=>{for(const job of jobs.values())stop(job,'server_closed');});
    server.middlewares.use(async(req,res,next)=>{
      if(!req.url?.startsWith('/api/arena/'))return next();
      if(!localRequest(req))return reply(res,403,{error:'请从本机同一网站操作攻防测试'});
      try {
        await initialize();
        const url=new URL(req.url,'http://localhost');
        if(url.pathname==='/api/arena/status'&&req.method==='GET'){
          await recover();
          const scope=url.searchParams.get('scope');if(!scopeOK(scope))throw new Error('项目范围无效');
          const wanted=url.searchParams.get('requestId');if(wanted&&!uuid(wanted))throw new Error('任务编号无效');
          const match=[...jobs.values()].filter(j=>j.scope===scope&&(!wanted||j.id===wanted)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt))[0];
          const other=[...jobs.values()].find(j=>active(j.status)&&j.id!==match?.id);
          const projectId=url.searchParams.get('projectId');
          const old=projectId?await Promise.all([...jobs.values()].filter(j=>j.projectId===projectId&&j.scope!==scope&&!active(j.status)).sort((a,b)=>b.createdAt.localeCompare(a.createdAt)).map(snapshot)):[];
          return reply(res,200,{available:await available(python),liveAvailable:await available(python)&&!!env.SHIJINSHI_ARENA_API_KEY&&process.platform==='darwin',models:arenaModels,job:match?await snapshot(match):null,otherActive:other?await snapshot(other):null,otherResults:old.filter(j=>j.resultAvailable)});
        }
        if(url.pathname==='/api/arena/jobs'&&req.method==='POST')return reply(res,202,{job:await start(validateArenaInput(await body(req)))});
        const match=/^\/api\/arena\/jobs\/([0-9a-f-]{36})\/(cancel|result|evidence)$/.exec(url.pathname);
        if(!match)return reply(res,404,{error:'任务入口不存在'});
        const job=jobs.get(match[1]);if(!job)return reply(res,404,{error:'任务不存在，请检查当前本地服务'});
        if(match[2]==='cancel'&&req.method==='POST'){stop(job);await persist(job);return reply(res,200,{job:await snapshot(job)});}
        if(match[2]==='evidence'&&req.method==='GET'){
          if(active(job.status))return reply(res,409,{error:'请等本轮结束或停止后再下载记录'});
          const directory=resolve(folder,job.id),subtasks=[];
          for(const name of await readdir(directory)) {
            if(!/^customer-[0-9a-f]{32}$/.test(name))continue;
            subtasks.push({id:name,episode:await load(resolve(directory,name,'run/episode.json')).catch(()=>null),isolation:await load(resolve(directory,name,'sandbox-verification.json')).catch(()=>null)});
          }
          res.setHeader('Content-Disposition',`attachment; filename="shijinshi-arena-${job.id}.json"`);
          return reply(res,200,{schema:'shijinshi.arena-evidence.v1',job:await snapshot(job),campaign:await campaign(job),subtasks,note:'Interrupted subtasks may be absent from the campaign summary. Original completed records are retained here. No credentials or ephemeral broker configuration are included.'});
        }
        if(match[2]==='result'&&req.method==='GET'){
          if(active(job.status))return reply(res,409,{error:'正在保存本轮记录，请稍后'});
          const c=await campaign(job);if(!c)return reply(res,404,{error:'在开始任务前已停止，没有可附入的任务记录'});
          // A process interruption cannot leave a persisted running snapshot
          // masquerading as a completed campaign. Keep existing episode evidence.
          if(c.status==='running'){c.status='stopped';c.events.push({id:`event-${c.events.length+1}`,kind:'stopped',reason:job.reason||'process_interrupted'});await save(resolve(folder,job.id,'campaign/campaign.json'),c);}
          return reply(res,200,{scope:job.scope,campaign:c});
        }
        reply(res,405,{error:'操作方法不支持'});
      }catch(error){if(!res.writableEnded&&!res.destroyed)reply(res,400,{error:error instanceof Error?error.message:'本轮测试未能启动'});}
    });
  }};
}
