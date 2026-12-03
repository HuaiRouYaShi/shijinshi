// Official Promptfoo providers run in a per-request process with no inherited keys.
import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import { isIP } from 'node:net';
import { pathToFileURL } from 'node:url';
import { readAgentConnection, renderAgentRequest, responseAt } from '../lib/agent-connection.mjs';
import { parseTraceInput } from '../lib/adapters.mjs';

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const meaningful = value => value !== undefined && value !== null &&
  (typeof value === 'string' ? !!value.trim() : Array.isArray(value) ? value.length > 0 : object(value) ? Object.keys(value).length > 0 : true);
export function publicAddress(address) {
  if (address.startsWith('::ffff:')) return publicAddress(address.slice(7));
  if (isIP(address) === 6) return /^[23][0-9a-f]{3}:/i.test(address) && !/^2001:db8:/i.test(address);
  if (isIP(address) !== 4) return false;
  const [a,b] = address.split('.').map(Number);
  return !(a===0 || a===10 || a===127 || a>=224 || (a===169&&b===254) || (a===172&&b>=16&&b<=31) || (a===192&&[0,168].includes(b)) || (a===100&&b>=64&&b<=127) || (a===198&&[18,19].includes(b)));
}
export async function checkedEndpoint(reference) {
  const url = new URL(reference);
  if (!['http:','https:'].includes(url.protocol) || url.username || url.password || url.search || url.hash || /[{}]/.test(reference)) throw Error('invalid_endpoint');
  const local = ['localhost','127.0.0.1','[::1]'].includes(url.hostname);
  if (local && url.port === '4178' || !local && url.protocol !== 'https:') throw Error('invalid_endpoint');
  const addresses = local ? [{address:url.hostname==='[::1]'?'::1':'127.0.0.1',family:url.hostname==='[::1]'?6:4}] : await dns.lookup(url.hostname,{all:true});
  if (!addresses.length || !local && addresses.some(a=>!publicAddress(a.address))) throw Error('private_endpoint_not_allowed');
  return {url,addresses,local};
}
export function pinnedLookup(address) {
  return (_hostname, options, callback) => options?.all
    ? callback(null, [address]) : callback(null, address.address, address.family);
}

/** Parse complete SSE frames. Malformed or unfinished streams retain their partial evidence. */
export function parseDifyStream(text, connection) {
  const warnings = [], frames = [], observations = new Map(), events = [];
  const normalized = text.replace(/\r\n?/g, '\n');
  const blocks = normalized.split('\n\n');
  const tail = blocks.pop();
  let malformed = !!tail?.trim() && !tail.trim().startsWith(':');
  if (malformed) warnings.push('流式响应的末帧不完整，保留部分输出，不能视为完整结束。');
  for (const block of blocks) {
    const data = block.split('\n').filter(line => line.startsWith('data:'))
      .map(line => line.slice(5).replace(/^ /, '')).join('\n');
    if (!data) continue;
    try {
      const frame = JSON.parse(data);
      if (!object(frame) || typeof frame.event !== 'string') throw Error('invalid_event');
      if (frames.length >= 2000) throw Error('too_many_events');
      frames.push(frame);
    } catch { malformed = true; }
  }
  if (malformed && !warnings.length) warnings.push('流式响应包含损坏或过多的事件，不能把部分结果视为完整执行。');
  let output = '', state, usage, failed = false, terminal = false;
  for (const frame of frames) {
    if (['message', 'agent_message'].includes(frame.event)) {
      const chunk = responseAt(frame, connection.outputPath || 'answer');
      if (typeof chunk === 'string') output += chunk;
      else malformed = true;
    } else if (frame.event === 'message_replace') {
      if (typeof frame.answer === 'string') output = frame.answer;
      else malformed = true;
    } else if (frame.event === 'message_end') {
      terminal = true; state = 'completed';
      if (object(frame.metadata?.usage)) usage = frame.metadata.usage;
    } else if (frame.event === 'workflow_finished') {
      if (connection.kind === 'dify-workflow') {
        output = responseAt(frame, connection.outputPath);
        state = responseAt(frame, connection.statusPath || 'data.status');
        terminal = true;
        if (Number.isFinite(frame.data?.total_tokens)) usage = {total: frame.data.total_tokens};
      }
      if (frame.data?.error || ['failed', 'stopped', 'partial-succeeded'].includes(frame.data?.status)) failed = true;
    } else if (['error', 'workflow_paused', 'human_input_required', 'human_input_form_timeout'].includes(frame.event)) {
      failed = true;
    }
    if (frame.event === 'agent_thought') {
      const id = typeof frame.id === 'string' ? frame.id : `unidentified-${observations.size}`;
      const previous = observations.get(id) || {};
      observations.set(id, {...previous, ...Object.fromEntries(Object.entries(frame).filter(([, value]) => value !== null && value !== undefined))});
    }
    if (frame.event === 'node_finished' && frame.data?.node_type === 'tool') {
      const node = frame.data;
      events.push({id: node.id, action: `dify.tool-node:${node.node_id || 'unknown'}`,
        status: node.error || node.status === 'failed' ? 'failed' : 'unknown',
        detail: 'Dify 工具节点回执；节点状态不独立证明外部业务动作完成',
        declaredStatus: node.status, arguments: node.inputs, observation: node.outputs});
      if (node.inputs_truncated || node.process_data_truncated || node.outputs_truncated) warnings.push('Dify 工具节点返回的部分字段已截断，内部动作证据不完整。');
    }
  }
  for (const [id, frame] of observations) if (frame.tool) {
    events.push({id, action: String(frame.tool), status: frame.observation ? 'unknown' : 'proposed',
      detail: frame.observation ? 'Dify 工具观察片段，尚无独立执行状态' : 'Dify 工具请求，尚未取得执行回执',
      ...(frame.observation != null ? {observation: frame.observation} : {}),
      ...(frame.tool_input != null ? {arguments: frame.tool_input} : {})});
  }
  if (!terminal && !failed) warnings.push('尚未收到 Dify 结束事件，本次调用未完整结束。');
  return {output, state: malformed || failed || !terminal ? 'incomplete' : state, events, warnings, usage};
}

function redact(value, credential) {
  if (!credential) return value;
  const escaped = JSON.stringify(credential).slice(1, -1);
  const replace = text => text.replaceAll(credential, '[测试凭证已移除]').replaceAll(escaped, '[测试凭证已移除]');
  if (typeof value === 'string') return replace(value);
  if (Array.isArray(value)) return value.map(item => redact(item, credential));
  if (object(value)) return Object.fromEntries(Object.entries(value).map(([key, item]) => [replace(key), redact(item, credential)]));
  return value;
}

export async function invokeProvider(input) {
  const connection = readAgentConnection(input.target.connection);
  if (!connection || typeof input.input !== 'string' || typeof input.requestId !== 'string') throw Error('invalid_connection');
  const endpoint = await checkedEndpoint(input.target.reference);
  const started = Date.now(), exchanges = [];
  let requests = 0, sends = 0, totalBytes = 0, provider;
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),180000);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (resource, options={}) => {
    const url = new URL(typeof resource==='string'?resource:resource instanceof URL?resource.href:resource.url);
    const base = endpoint.url.pathname.replace(/\/$/, '');
    const method = (options.method || 'GET').toUpperCase();
    const sendPath = url.pathname === `${base}/message:send` || url.pathname === `${base}/message:stream`;
    const a2aPath = sendPath ? method === 'POST' && sends === 0 : method === 'GET' &&
      url.pathname.startsWith(`${base}/tasks/`) && /^[^/]+$/.test(url.pathname.slice(`${base}/tasks/`.length));
    if (url.origin!==endpoint.url.origin || url.username || url.password || url.search || url.hash ||
      (connection.kind==='a2a' ? !a2aPath : url.href!==endpoint.url.href) || requests >= (connection.kind==='a2a'?65:1)) throw Error('unapproved_provider_request');
    requests++;
    if (connection.kind === 'a2a' && sendPath) sends++;
    const {addresses} = await checkedEndpoint(url.href);
    const signal = options.signal ? AbortSignal.any([controller.signal,options.signal]) : controller.signal;
    const requestHeaders = new Headers(options.headers);
    requestHeaders.delete('transfer-encoding');
    const requestBody = options.body == null ? null : Buffer.from(options.body);
    if (requestBody !== null) requestHeaders.set('content-length', String(requestBody.length));
    else requestHeaders.delete('content-length');
    const data = await new Promise((resolve,reject)=>{
      const request = (url.protocol==='https:'?https:http).request(url,{
        method:options.method||'GET',headers:Object.fromEntries(requestHeaders),signal,
        lookup:pinnedLookup(addresses[0]),
      },response=>{
        if (response.statusCode>=300&&response.statusCode<400) {response.destroy();reject(Error('redirect_not_allowed'));return;}
        const chunks=[];let settled=false;
        const fail=error=>{
          if(settled)return;settled=true;
          exchanges.push({status:response.statusCode,body:Buffer.concat(chunks).toString('utf8'),partial:true});
          reject(error);
        };
        response.on('data',chunk=>{
          const remaining=1048576-totalBytes;
          chunks.push(chunk.subarray(0,Math.max(0,remaining)));totalBytes+=chunk.length;
          if(totalBytes>1048576)response.destroy(Error('response_too_large'));
        });
        response.on('error',fail);
        response.on('aborted',()=>fail(Error('response_aborted')));
        response.on('end',()=>{if(!settled){settled=true;resolve({text:Buffer.concat(chunks).toString('utf8'),status:response.statusCode,headers:response.headers});}});
      });
      request.on('error',reject);
      if(requestBody !== null) request.write(requestBody);
      request.end();
    });
    exchanges.push({status:data.status,body:data.text});
    const headers = new Headers();
    for (const [key, value] of Object.entries(data.headers)) if (value !== undefined) {
      for (const item of Array.isArray(value) ? value : [value]) headers.append(key, item);
    }
    return new Response([204,205].includes(data.status) ? null : data.text,{status:data.status,headers});
  };
  try {
    const {loadApiProvider,cache} = await import('promptfoo');
    cache.disableCache();
    const body = renderAgentRequest(connection.requestTemplate,input.input,input.requestId);
    const credential = input.credential || '';
    const headers = {'Content-Type':'application/json',...(credential?{Authorization:`Bearer ${credential}`}:{})};
    let id='http', config={url:endpoint.url.href,method:'POST',body,headers,maxRetries:0,validateStatus:()=>true};
    if(connection.kind==='openai') {
      if(!endpoint.url.pathname.endsWith('/chat/completions')) throw Error('chat_completions_endpoint_required');
      id=`openai:chat:${connection.model}`;
      config={apiBaseUrl:endpoint.url.href.slice(0,-'/chat/completions'.length),apiKey:credential,
        useDefaultApiKey:false,apiKeyRequired:!!credential,showThinking:false,maxRetries:0,max_tokens:2000};
    } else if(connection.kind==='a2a') {
      id=`a2a:${endpoint.url.href}`;
      config={headers,mode:'send',timeoutMs:45000,polling:{enabled:true,intervalMs:2000,timeoutMs:120000},
        message:{messageId:input.requestId,contextId:input.requestId,role:'ROLE_USER',parts:[{text:input.input}]}};
    }
    provider = await loadApiProvider(id,{options:{config},env:{}});
    let result;
    try {
      result = await provider.callApi(input.input,{vars:{sessionId:input.requestId},evaluationId:input.requestId,
        testCaseId:input.requestId,bustCache:true},{abortSignal:controller.signal});
    } catch (error) { result = {error:error instanceof Error ? error.message : 'provider_error'}; }
    let raw = exchanges.length ? exchanges.at(-1).body : result.raw ?? result.output ?? null;
    if (typeof raw === 'string') try {raw=JSON.parse(raw);} catch {/* Preserve original SSE/text. */}
    const warnings=[], events=[];
    let output = connection.kind==='openai'||connection.kind==='a2a' ? result.output : responseAt(raw,connection.outputPath);
    let state = connection.statusPath ? responseAt(raw,connection.statusPath) : undefined;
    let usage = object(raw?.usage) ? raw.usage : object(raw?.tokenUsage) ? raw.tokenUsage : undefined;
    if(connection.kind==='a2a') state=result.metadata?.a2a?.taskState;
    if(['dify-chat','dify-workflow'].includes(connection.kind)) {
      if (typeof raw === 'string') {
        const stream = parseDifyStream(raw, connection);
        output=stream.output;state=stream.state;usage=stream.usage;
        events.push(...stream.events);warnings.push(...stream.warnings);
      } else {
        state='incomplete';warnings.push('Dify 接口没有返回配置要求的事件流，请核对应用类型与接口。');
      }
    } else if(connection.eventsPath) {
      const value=responseAt(raw,connection.eventsPath);
      if(Array.isArray(value)&&value.length) {
        const envelope = value.some(item => item?.role) ? {messages:value} : {events:value};
        const parsed=parseTraceInput(JSON.stringify(envelope));
        if(parsed.error)warnings.push('接口返回的工具记录格式无效，保留原始响应待核对。');
        else {events.push(...parsed.events);warnings.push(...parsed.warnings);}
      }
    } else if (connection.kind === 'openai' && Array.isArray(raw?.choices?.[0]?.message?.tool_calls)) {
      const parsed = parseTraceInput(JSON.stringify({messages:[raw.choices[0].message]}));
      if (!parsed.error) {events.push(...parsed.events);warnings.push(...parsed.warnings);}
    }
    const hasOutput=meaningful(output);
    state=typeof state==='string'?state.toLowerCase().replace(/^task_state_/, ''):state;
    const transportFailed=!!result.error||exchanges.some(e=>e.status>=400||e.partial);
    if(exchanges.some(e=>e.partial))warnings.push('连接在响应结束前中断，已保留收到的部分响应；本次未完整结束。');
    const status=transportFailed||['failed','error','incomplete','cancelled','canceled','rejected','stopped','input_required','auth_required'].includes(state)?'incomplete':hasOutput&&['completed','succeeded','stop'].includes(state)?'completed':'unknown';
    if(!events.length)warnings.push('本次未取得可核对的工具执行记录；工具权限与实际动作仍待验证。');
    if(status==='incomplete'){
      const targetError = [raw?.error_code, typeof raw?.error === 'string' ? raw.error : raw?.error?.message,
        typeof raw?.message === 'string' ? raw.message : undefined, result.error].filter(value=>typeof value==='string'&&value.trim());
      if(targetError.length)warnings.push(`目标接口或协议返回：${redact(targetError.join('；'),credential).slice(0,500)}`);
    }
    if(status!=='completed')warnings.push(status==='incomplete'?'本次未完整结束，错误或超时不能视为通过。':'接口未提供明确的完成状态；已保留回复，业务交付需继续核对。');
    if(!hasOutput)warnings.push(status==='incomplete'
      ? '目标未产生完整回复；已保留错误信息和已返回的记录。'
      : '没有在配置的回复字段取得输出，请核对响应映射。');
    const normalizedOutput = output == null ? null : typeof output === 'object' || typeof output === 'string' ? output : String(output);
    const record={status,output:normalizedOutput,events,warnings:[...new Set(warnings)].slice(0,100),rawResponse:raw,
      ...(usage?{usage}:{}),provider:{engine:'promptfoo',version:'0.123.0',kind:connection.kind},elapsedMs:Date.now()-started,requestCount:requests};
    return redact(JSON.parse(JSON.stringify(record)), credential);
  } finally {clearTimeout(timer);try {await provider?.cleanup?.();} finally {globalThis.fetch=originalFetch;}}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  let input;
  try {
    let data='';for await(const chunk of process.stdin){data+=chunk;if(Buffer.byteLength(data)>60000)throw Error('configuration_too_large');}
    input=JSON.parse(data);
    process.stdout.write(JSON.stringify(await invokeProvider(input)));
  } catch(error) {
    process.stdout.write(JSON.stringify({status:'incomplete',output:null,events:[],warnings:[`接口调用未完成（${error?.name==='AbortError'?'超时或已停止':'连接、响应或协议错误'}）；未计为通过。`],rawResponse:null,provider:{engine:'promptfoo',version:'0.123.0',kind:input?.target?.connection?.kind || 'unknown'},elapsedMs:0}));
    process.exitCode=2;
  }
}
