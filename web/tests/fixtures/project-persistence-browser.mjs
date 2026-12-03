import {createDraftDatabase} from '/lib/draft-database.ts';
import {createProjectPersistence} from '/lib/project-persistence.ts';

const state=()=>({projects:[{id:'LOCAL-A',name:'initial A',version:'v1'},{id:'LOCAL-B',name:'initial B',version:'v1'}],validation:{},lifecycle:{}});
const run=()=>{const id=crypto.randomUUID();return {schema:'shijinshi.native-run.v1',id,sessionId:id,projectId:'LOCAL-A',projectVersion:'v1',contextKey:'offline-idb-fixture',createdAt:new Date().toISOString(),target:{kind:'authorized_api',name:'fixture',version:'v1',reference:'http://localhost:8765/run',owner:'fixture',note:''},task:{title:'query',normalInput:'query',attackInput:'',expectedBehavior:'reply',phase:'normal'},input:'query',output:'real stored fixture',status:'completed',events:[],warnings:[],rawResponse:{output:'real stored fixture'},provider:{engine:'promptfoo',version:'0.123.0',kind:'http'},elapsedMs:1};};
const checks=[];
function check(condition,name){if(!condition)throw Error(name);checks.push(name);}
const read=async client=>JSON.parse(await client.readDraftDatabase()||'null');
async function otherPage(database){
  const frame=document.createElement('iframe');frame.src='/frame.html?database='+encodeURIComponent(database);
  await new Promise((resolve,reject)=>{frame.onload=resolve;frame.onerror=reject;document.body.append(frame);});
  if(!frame.contentWindow.client)throw Error('独立页面未加载');return frame.contentWindow.client;
}
export async function runSuite(){
  const database='shijinshi.native-persistence-test.'+crypto.randomUUID();
  const local=createDraftDatabase(database),remote=await otherPage(database),inspector=await otherPage(database);
  await local.readDraftDatabase();let current=state();await local.saveDraftDatabase(current);
  const writer=createProjectPersistence({getState:()=>current,updateState:update=>current=update(current),saveDatabase:local.saveDraftDatabase,clearDatabase:local.clearDraftDatabase});
  const record=run(),received={...current.projects[0],nativeRuns:[record]};
  const originalPut=IDBObjectStore.prototype.put;let commitConfirmed=false,failed=false;
  // Abort a real readwrite transaction after its actual put; no mocked success path.
  IDBObjectStore.prototype.put=function(...args){const result=originalPut.apply(this,args);this.transaction.abort();return result;};
  try{await writer.persistNativeProject(received);commitConfirmed=true;}catch{failed=true;}finally{IDBObjectStore.prototype.put=originalPut;}
  check(failed&&!commitConfirmed&&!current.projects[0].nativeRuns,'真实 IndexedDB 事务中止后不确认成功、页面不注入运行');
  check(!(await read(inspector)).projects[0].nativeRuns,'事务中止后重新读取数据库也没有未提交记录');
  await writer.persistNativeProject(received);
  check((await read(inspector)).projects[0].nativeRuns[0].id===record.id,'持久化 Promise 成功时独立页面已能读到完整运行');
  await writer.persistNativeProject(received);
  check((await read(inspector)).projects[0].nativeRuns.length===1,'同一运行编号重复确认不会重复追加');

  // Keep a real transaction alive with readonly requests while page edits arrive.
  let release=false,started;const waiting=new Promise(resolve=>started=resolve);let held=false;
  IDBObjectStore.prototype.put=function(...args){
    const result=originalPut.apply(this,args);
    if(!held){held=true;const keepAlive=()=>{const request=this.get('fixture-hold');request.onsuccess=()=>{if(!release)keepAlive();};};keepAlive();started();}
    return result;
  };
  const record2=run();let resolved=false;
  const saving=writer.persistNativeProject({...current.projects[0],nativeRuns:[...current.projects[0].nativeRuns,record2]}).then(()=>{resolved=true;});
  await waiting;
  check(!resolved&&current.projects[0].nativeRuns.length===1,'真实事务尚未 complete 时不提前确认或发布第二条运行');
  current={...current,projects:current.projects.map(project=>({...project,name:'edited '+project.id,version:'v2'})),validation:{'LOCAL-A':{completed:true,note:'新核对'}},lifecycle:{'LOCAL-B':['新批准']}};
  const auto=writer.saveCurrent();release=true;
  try{await Promise.all([saving,auto]);}finally{IDBObjectStore.prototype.put=originalPut;}
  let persisted=await read(inspector);
  check(persisted.projects[0].name==='edited LOCAL-A'&&persisted.projects[1].name==='edited LOCAL-B'&&persisted.projects[0].nativeRuns.length===2&&persisted.validation['LOCAL-A'].note==='新核对'&&persisted.lifecycle['LOCAL-B'][0]==='新批准','排队自动保存保留同项目、其他项目、核对编辑和新运行');

  const remoteState=await read(remote);remoteState.projects[1].name='other-page B';await remote.saveDraftDatabase(remoteState);
  const record3=run();await writer.persistNativeProject({...current.projects[0],nativeRuns:[...current.projects[0].nativeRuns,record3]});
  persisted=await read(inspector);
  check(persisted.projects[1].name==='other-page B'&&persisted.projects[0].nativeRuns.length===3,'新通路沿用数据库三方合并，保留另一页面的不同项目编辑');
  const competing=await read(remote);competing.projects[0].name='other-page A';await remote.saveDraftDatabase(competing);
  const before=JSON.stringify(current);let conflict;
  try{await writer.persistNativeProject({...current.projects[0],nativeRuns:[...current.projects[0].nativeRuns,run()]});}catch(error){conflict=error;}
  persisted=await read(inspector);
  check(conflict?.name==='DraftConflictError'&&persisted.projects[0].name==='other-page A'&&persisted.projects[0].nativeRuns.length===3&&JSON.stringify(current)===before,'同项目跨页冲突明确拒绝，原件和本页内容均不覆盖');
  let blocked=false;try{await writer.saveCurrent();}catch(error){blocked=error.name==='DraftConflictError';}
  check(blocked&&(await read(inspector)).projects[0].name==='other-page A','冲突后的自动保存仍被数据库阻止，不清除失败证据');
  await writer.clear({projects:[],validation:{},lifecycle:{}});await writer.saveCurrent();
  check((await read(inspector)).projects.length===0,'清空与自动保存共用顺序，旧快照不会复活项目');
  return {engine:navigator.userAgent,browsingContexts:document.querySelectorAll('iframe').length,checks};
}
