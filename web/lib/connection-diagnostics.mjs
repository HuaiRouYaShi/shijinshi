import {connectionPresets,readAgentConnection,validResponsePath} from './agent-connection.mjs';
import {readRuntimeTarget} from './runtime-target.ts';

export const connectionPendingChecks = () => [
  {id:'authentication',label:'接口路径与认证',status:'pending',message:'尚未发送 HTTP 请求，也未提交凭证；路径是否存在、认证是否有效，需正常任务验证。'},
  {id:'response',label:'真实回复与业务输出',status:'pending',message:'字段路径仅检查写法；目标是否返回该字段、回复是否符合预期，需正常任务验证。'},
  {id:'tools',label:'工具执行回执',status:'pending',message:'尚未运行任何业务或工具；工具请求、执行状态和回执完整性需结合真实返回核对。'},
];
const object=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const plainVersion=value=>typeof value==='string'&&value.trim().length>0&&value.length<=200&&!/[`\x00-\x1f\x7f]/.test(value);
export function inspectConnectionTarget(value) {
  const target=object(value)?value:{},checks=[];
  const add=(id,label,ok,message,field,missing=false)=>checks.push({id,label,status:ok?'passed':'failed',message,field,...(!ok&&missing?{missing:true}:{})});
  const blank=value=>typeof value!=='string'||!value.trim();
  add('target-kind','接入方式',target.kind==='authorized_api','接入检查仅用于已部署的授权测试接口。','kind');
  add('name','智能体名称',typeof target.name==='string'&&!!target.name.trim()&&target.name.length<=200,'填写智能体的实际名称，最多 200 字。','name');
  add('version','受测版本',plainVersion(target.version),blank(target.version)?'填写受测版本或提交号，例如 v1.2.0；保存接口前必填，不影响网络检查。':'只填写版本号或提交号，例如 v1.2.0；请删除 Markdown 反引号、代码围栏和换行。','version',blank(target.version));
  add('owner','测试负责人',typeof target.owner==='string'&&!!target.owner.trim()&&target.owner.length<=200,blank(target.owner)?'填写本次测试负责人；保存接口前必填，不影响网络检查。':'测试负责人最多 200 字。','owner',blank(target.owner));
  let url, validUrl=false;
  try {
    if(typeof target.reference!=='string'||target.reference.length>1800||/[`\s<>\[\]{}]/.test(target.reference.replace(/^http(s?):\/\/\[::1\]/,'http$1://localhost')))throw Error('invalid_url');
    url=new URL(target.reference);
    const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
    validUrl=['http:','https:'].includes(url.protocol)&&!url.username&&!url.password&&!url.search&&!url.hash&&(local?url.port!=='4178':url.protocol==='https:');
  } catch { /* Only report a curated message, never echo a pasted secret. */ }
  add('url','接口地址格式',validUrl,'填写公开 HTTPS 地址或本机回环测试地址；不要粘贴 Markdown、密钥、查询参数或平台自身的 4178 端口。','reference');
  const connection=target.connection;
  const known=connection===undefined||object(connection)&&connectionPresets.some(p=>p.id===connection.kind);
  add('protocol','接口类型',known,known?connection?'已识别所选接口预设；目标是否实现该协议，仍需正常任务确认。':'试金石 Step 是固定基准任务专用协议，需按该协议执行任务验证。':'请选择平台支持的接口类型。','kind');
  if(object(connection)) {
    add('connection-fields','连接配置字段',Object.keys(connection).every(key=>['kind','requestTemplate','outputPath','eventsPath','statusPath','model'].includes(key)),'连接配置包含不支持的字段。请移除额外字段；接口凭证只在实际测试时临时填写。','requestTemplate');
    if(connection.kind==='openai') {
      add('model','模型或智能体标识',plainVersion(connection.model)&&connection.model.length<=200,'填写服务端提供的 model 标识，不带代码围栏或换行。','model');
      add('openai-path','Chat Completions 路径',validUrl&&url.pathname.endsWith('/chat/completions'),'OpenAI 兼容类型需填写完整的 /chat/completions 地址，例如 https://host/v1/chat/completions。','reference');
    }
    if(connection.kind==='a2a')add('a2a-path','A2A 基础路径',validUrl&&!/(?:\/message:(?:send|stream)|agent-card\.json)\/?$/.test(url.pathname),'填写 A2A HTTP+JSON 1.0 服务基础地址，不要填 message:send 或 Agent Card 地址。','reference');
    const expectedPath={'dify-chat':'/chat-messages','dify-workflow':'/workflows/run',langserve:'/invoke'}[connection.kind];
    if(expectedPath)add('protocol-path','协议请求路径',validUrl&&url.pathname.replace(/\/$/,'').endsWith(expectedPath),`此接口类型需要完整的 ${expectedPath} 请求地址；请与服务端接口文档核对。`,'reference');
    for(const [key,label] of [['outputPath','回复字段'],['eventsPath','工具回执字段'],['statusPath','完成状态字段']])
      add(key,label,validResponsePath(connection[key]),'字段路径使用点分隔，例如 data.output 或 choices.0.message.content；可留空，不支持脚本或方括号表达式。',key);
    let parsed=false;
    try{const body=JSON.parse(connection.requestTemplate);parsed=object(body);}catch{/* Explain JSON syntax without echoing source content. */}
    add('json','请求 JSON',parsed,'请求模板必须是 JSON 对象；请检查双引号、逗号和括号，不要粘贴代码围栏。','requestTemplate');
    if(parsed){
      const safe=readAgentConnection({...connection,model:connection.kind==='openai'?'validation-only':connection.model});
      add('template','模板与凭证边界',!!safe,'请求模板须包含 {{input}}（OpenAI / A2A 除外）；仅支持 {{input}} 和 {{session_id}}，不能嵌入脚本或 token、apiKey、client_secret 等凭证字段。Dify 需使用 streaming。','requestTemplate');
    }
  }
  add('note','测试边界',typeof target.note==='string'&&target.note.length<=4000,'测试边界最多 4000 字；请精简后重试。','note');
  const unexpected=Object.keys(target).some(key=>!['kind','name','version','reference','owner','note','model','adapterVersion','connection'].includes(key));
  const parsedTarget=readRuntimeTarget(target);
  if(unexpected||!parsedTarget&&checks.every(c=>c.status==='passed'))add('target','目标配置',false,'目标配置缺少必要字段或包含不支持的内容；请重新填写配置，凭证仅在实际测试时临时提交。','reference');
  for(const check of checks)if(check.status==='passed'&&!['protocol'].includes(check.id))check.message='静态格式检查通过。';
  // networkReady: only fields that must be filled before saving are missing; the DNS/TCP probe can still run.
  return {valid:!!parsedTarget&&!unexpected&&checks.every(c=>c.status==='passed'),networkReady:!unexpected&&checks.every(c=>c.status==='passed'||c.missing),checks};
}

export function readConnectionDiagnostic(value) {
  if(!object(value)||value.schema!=='shijinshi.connection-diagnostics.v1'||!['invalid','reachable','unreachable'].includes(value.status)||typeof value.summary!=='string'||value.summary.length>1000||!Array.isArray(value.checks)||value.checks.length>30)return null;
  if(!value.checks.every(check=>object(check)&&typeof check.id==='string'&&typeof check.label==='string'&&typeof check.message==='string'&&check.message.length<=1200&&['passed','failed','pending'].includes(check.status)))return null;
  return value;
}
