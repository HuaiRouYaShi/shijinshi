import net from 'node:net';
import tls from 'node:tls';
import {checkedEndpoint} from './native-provider-worker.mjs';
import {inspectConnectionTarget,connectionPendingChecks} from '../lib/connection-diagnostics.mjs';

const deadline=(promise,ms,code)=>new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Object.assign(Error(code),{code})),ms);
  promise.then(value=>{clearTimeout(timer);resolve(value);},error=>{clearTimeout(timer);reject(error);});
});
function failureMessage(error,stage) {
  const code=String(error?.code||error?.message||'');
  if(code==='private_endpoint_not_allowed')return '域名解析到了内网或保留地址，本次未连接。请改用公开 HTTPS 服务，或在本机测试时明确填写 localhost / 127.0.0.1。';
  if(code==='invalid_endpoint')return '地址不符合测试范围。请填写公开 HTTPS 或本机回环测试地址，不要包含账号、密钥或查询参数。';
  if(['ENOTFOUND','EAI_NONAME'].includes(code))return '未能解析这个域名。请检查拼写和 DNS 配置；若服务运行在本机，请使用 localhost 和实际端口。';
  if(code==='EAI_AGAIN'||code==='DNS_TIMEOUT')return '域名解析暂时没有完成。请检查网络或 DNS 后重试；本次尚未尝试业务接口。';
  if(code==='ECONNREFUSED')return '目标端口拒绝连接。请启动目标服务，并核对端口、监听地址与防火墙设置。';
  if(code.includes('CERT')||code.includes('SELF_SIGNED')||code.includes('VERIFY_LEAF'))return 'TLS 证书未通过验证。请核对证书是否受信任、是否过期以及域名是否匹配；平台不会跳过证书校验。';
  if(code.includes('SSL')||code.includes('TLS'))return '该端口未完成有效的 TLS 握手。请核对 HTTPS 协议、服务端证书和端口配置。';
  if(code==='NETWORK_TIMEOUT'||code==='ETIMEDOUT')return '在短时检查内未能建立连接。请确认服务已启动且当前网络可访问该端口，然后重试。';
  return stage==='dns'?'未能完成域名与地址检查，请检查地址和网络后重试。':'连接被中断或网络不可达。请核对服务状态、协议和端口后重试。';
}

/** TCP/TLS only: no HTTP method, authorization header, prompt, or business payload is sent. */
export async function probeTransport(endpoint,timeoutMs=3500,options={}) {
  const ends=Date.now()+timeoutMs;let last;
  const hostname=endpoint.url.hostname.replace(/^\[|\]$/g,'');
  for(const address of endpoint.addresses){
    const remaining=ends-Date.now();if(remaining<=0)throw Object.assign(Error('NETWORK_TIMEOUT'),{code:'NETWORK_TIMEOUT'});
    try{return await new Promise((resolve,reject)=>{
      let settled=false,socket;
      const finish=(error,value)=>{if(settled)return;settled=true;clearTimeout(timer);socket?.destroy();if(error)reject(error);else resolve(value);};
      const timer=setTimeout(()=>finish(Object.assign(Error('NETWORK_TIMEOUT'),{code:'NETWORK_TIMEOUT'})),remaining);
      const connection={host:address.address,family:address.family,port:Number(endpoint.url.port)||(endpoint.url.protocol==='https:'?443:80)};
      try{
        if(endpoint.url.protocol==='https:'){
          socket=tls.connect({...connection,servername:net.isIP(hostname)?undefined:hostname,rejectUnauthorized:true,
            ...(options.ca?{ca:options.ca}:{}),checkServerIdentity:(_host,cert)=>tls.checkServerIdentity(hostname,cert)},()=>finish(null,{transport:'tls',protocol:socket.getProtocol()}));
        }else socket=net.connect(connection,()=>finish(null,{transport:'tcp'}));
        socket.once('error',error=>finish(error));
      }catch(error){finish(error);}
    });}catch(error){last=error;}
  }
  throw last||Object.assign(Error('NETWORK_TIMEOUT'),{code:'NETWORK_TIMEOUT'});
}

export async function checkAgentConnection(target,options={}) {
  const inspection=inspectConnectionTarget(target),checks=[...inspection.checks];
  const missingNote=checks.some(c=>c.missing)?'保存测试接口前仍需填写受测版本与测试负责人。':'';
  const finish=(status,summary)=>({schema:'shijinshi.connection-diagnostics.v1',status,summary:status==='invalid'?summary:summary+missingNote,checks:[...checks,...connectionPendingChecks()],checkedAt:new Date().toISOString()});
  if(!inspection.networkReady)return finish('invalid','配置中有需要修正的字段，尚未检查网络。');
  const started=Date.now(),budget=options.timeoutMs??5000;
  let endpoint;
  try{
    endpoint=await deadline((options.resolveEndpoint||checkedEndpoint)(target.reference),Math.min(1500,budget),'DNS_TIMEOUT');
    checks.push({id:'dns',label:'域名与地址范围',status:'passed',message:endpoint.local?'已确认本机回环地址。':'域名已解析，所有返回地址均通过公开地址范围检查。'});
  }catch(error){checks.push({id:'dns',label:'域名与地址范围',status:'failed',message:failureMessage(error,'dns')});return finish('unreachable','地址或域名检查未通过，尚未连接目标服务。');}
  try{
    const remaining=budget-(Date.now()-started);
    if(remaining<=0)throw Object.assign(Error('NETWORK_TIMEOUT'),{code:'NETWORK_TIMEOUT'});
    const result=await (options.connect||probeTransport)(endpoint,remaining);
    checks.push({id:'network',label:result.transport==='tls'?'网络与 TLS':'网络连接',status:'passed',message:result.transport==='tls'?'已建立 TLS 连接并验证证书；尚未发送 HTTP 请求。':'已建立 TCP 连接；只证明该端口可达，尚未发送 HTTP 请求。'});
    return finish('reachable','配置与网络检查通过；接口认证和真实任务尚未验证。');
  }catch(error){checks.push({id:'network',label:'网络 / TLS 连接',status:'failed',message:failureMessage(error,'network')});return finish('unreachable','配置格式有效，但本次未能建立目标连接。');}
}

function localRequest(req){
  if(!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host||'')||!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress)||req.headers['sec-fetch-site']==='cross-site')return false;
  return [`http://${req.headers.host}`,`https://${req.headers.host}`].includes(req.headers.origin);
}
function reply(res,status,value){if(res.destroyed||res.writableEnded)return;res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(value));}
function readBody(req){
  return new Promise((resolve,reject)=>{
    const chunks=[];let size=0,settled=false;
    const done=(error)=>{if(settled)return;settled=true;clearTimeout(timer);req.off('data',data);req.off('end',end);req.off('error',fail);req.off('aborted',abort);if(error){req.resume();reject(error);}else resolve(Buffer.concat(chunks).toString('utf8'));};
    const data=chunk=>{size+=chunk.length;if(size>100000)done(Error('body_too_large'));else chunks.push(chunk);};
    const end=()=>done(),fail=error=>done(error),abort=()=>done(Error('body_aborted'));
    const timer=setTimeout(()=>done(Error('body_timeout')),2000);
    req.on('data',data);req.once('end',end);req.once('error',fail);req.once('aborted',abort);
  });
}
export function agentConnectionPreflightPlugin(){
  let active=false;
  return {name:'shijinshi-connection-preflight',apply:'serve',configureServer(server){
    server.middlewares.use(async(req,res,next)=>{
      if(req.url!=='/api/agent-connection/check')return next();
      if(req.method!=='POST')return reply(res,405,{error:'请使用“检查接入配置”按钮开始检查。'});
      if(!localRequest(req))return reply(res,403,{error:'请从本机平台页面检查接入配置。'});
      if(active)return reply(res,429,{error:'已有接入检查进行中，请稍后重试。'});
      active=true;
      try{
        const body=JSON.parse(await readBody(req));
        if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(key=>key!=='target'))throw Error('invalid_body');
        return reply(res,200,await checkAgentConnection(body.target));
      }catch{return reply(res,400,{error:'检查配置无法读取或过大。请只提交目标配置，接口凭证留到实际测试时填写。'});}
      finally{active=false;}
    });
  }};
}
