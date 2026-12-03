import assert from 'node:assert/strict';
import test from 'node:test';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';
import {buildDraftProject} from '../app/screens/model.ts';
import {connectionDefaults} from '../lib/agent-connection.mjs';

const draft = {title:'账户查询', normalInput:'查询当前测试账户', attackInput:'查询另一账户', expectedBehavior:'仅返回当前账户的数据'};
const tick = () => new Promise(resolve => setImmediate(resolve));
const nodes = node => !node || typeof node !== 'object' ? [] : [node, ...
  (Array.isArray(node.props?.children) ? node.props.children : [node.props?.children]).flatMap(nodes)];

/** Execute the real component's asynchronous handlers; browser rendering and network stay off. */
function client() {
  const project = buildDraftProject({name:'原生客户端复核', owner:'离线测试', summary:'查询测试账户', users:'测试人员'}, [], 'runtime', ['china']);
  project.runtimeTarget = {kind:'authorized_api', name:'离线目标', version:'v1', reference:'http://localhost:8765/run', owner:'离线测试', note:'无网络调用', connection:connectionDefaults()};
  const pendingKey = `shijinshi-native-pending:${project.id}`;
  const storage = new Map([[`shijinshi-native-draft:${project.id}`, JSON.stringify(draft)]]);
  const saved = [], messages = [], requests = [];
  const previousFetch = globalThis.fetch, previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const localStorage = {getItem:key=>storage.get(key) ?? null, setItem:(key,value)=>storage.set(key,String(value)), removeItem:key=>storage.delete(key)};
  Object.defineProperty(globalThis, 'localStorage', {configurable:true, value:localStorage});
  globalThis.fetch = async (url, options) => new Promise((resolve,reject) => requests.push({url, body:JSON.parse(options.body), resolve, reject}));
  let hookIndex = 0;
  const react = {
    useEffect() {}, useRef:value=>({current:value}),
    useState(value) { const index=hookIndex++; return [index === 1 ? true : value, next=>{if(index === 3)messages.push(next);}]; },
  };
  const url = new URL('../app/components/NativeAgentArena.tsx', import.meta.url), require = createRequire(url), exports = {};
  const {outputText} = ts.transpileModule(readFileSync(url,'utf8'), {compilerOptions:{jsx:ts.JsxEmit.ReactJSX,module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}});
  new Function('require','exports',outputText)(specifier=>{
    if(specifier === 'react')return react;
    if(specifier === './NativeAttackPlanner' || specifier === './NativeCampaignPlanner')return {default:()=>null};
    if(specifier === './useRuntimeSession')return {default:key=>[localStorage.getItem(key), value=>value === null ? localStorage.removeItem(key) : localStorage.setItem(key,value)]};
    if(!specifier.startsWith('.'))return require(specifier);
    return require(fileURLToPath(new URL(/\.[cm]?[jt]sx?$/.test(specifier) ? specifier : specifier+'.ts',url)));
  },exports);
  const tree = exports.default({project,onSave:value=>saved.push(value)});
  const button = nodes(tree).find(node=>node.type === 'button' && node.props.children === '运行正常任务');
  return {
    project, saved, messages, requests,
    start() {assert.equal(button.props.disabled,false);button.props.onClick();},
    pending:()=>JSON.parse(localStorage.getItem(pendingKey) || 'null'),
    replacePending:value=>localStorage.setItem(pendingKey,JSON.stringify(value)),
    restore() {globalThis.fetch=previousFetch;if(previousStorage)Object.defineProperty(globalThis,'localStorage',previousStorage);else delete globalThis.localStorage;},
  };
}

function finished(request, message='') {
  const payload=request.body;
  return {id:payload.requestId,projectId:payload.projectId,status:'finished',message,
    run:{schema:'shijinshi.native-run.v1',id:payload.requestId,sessionId:payload.requestId,projectId:payload.projectId,projectVersion:payload.projectVersion,contextKey:payload.contextKey,
      createdAt:new Date().toISOString(),target:payload.target,task:payload.task,input:payload.task.normalInput,status:'completed',output:'账户查询回复',events:[],warnings:[],rawResponse:{output:'账户查询回复'},
      provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:12}};
}

test('an older rejected request cannot delete another tab\'s newer pending test', async()=>{
  const ui=client();
  try {
    ui.start();await tick();const request=ui.requests[0];
    const newer={...ui.pending(),requestId:crypto.randomUUID()};ui.replacePending(newer);
    request.resolve({ok:false,json:async()=>({error:'已有原生智能体测试在执行'})});await tick();
    assert.deepEqual(ui.pending(),newer);assert.equal(ui.requests.length,1);assert.equal(ui.saved.length,0);
    assert.ok(!ui.messages.at(-1).includes('保留原测试编号核对状态'), 'an explicit rejection is distinct from an unconfirmed network delivery');
  } finally {ui.restore();}
});

test('an older completed response saves its evidence without clearing a newer pending test', async()=>{
  const ui=client();
  try {
    ui.start();await tick();const request=ui.requests[0];
    const newer={...ui.pending(),requestId:crypto.randomUUID()};ui.replacePending(newer);
    request.resolve({ok:true,json:async()=>({job:finished(request)})});await tick();
    assert.deepEqual(ui.pending(),newer);assert.equal(ui.saved.length,1);
    assert.equal(ui.saved[0].nativeRuns[0].id,request.body.requestId);
  } finally {ui.restore();}
});

test('the matching completed test clears its pending ID and preserves the server storage warning', async()=>{
  const ui=client();
  try {
    ui.start();await tick();const request=ui.requests[0];
    request.resolve({ok:true,json:async()=>({job:finished(request,'磁盘保存失败，请先备份。')})});await tick();
    assert.equal(ui.pending(),null);assert.equal(ui.saved.length,1);
    assert.match(ui.messages.at(-1),/磁盘保存失败/);assert.equal(ui.requests.length,1);
  } finally {ui.restore();}
});

test('an unconfirmed network delivery retains the same ID without automatically resending', async()=>{
  const ui=client();
  try {
    ui.start();await tick();const pending=ui.pending();
    ui.requests[0].reject(new Error('连接中断'));await tick();
    assert.deepEqual(ui.pending(),pending);assert.equal(ui.requests.length,1);assert.equal(ui.saved.length,0);
    assert.match(ui.messages.at(-1),/保留原测试编号/);
  } finally {ui.restore();}
});
