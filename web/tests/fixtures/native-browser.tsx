import type { DemoProject } from '../../lib/platform-demo';
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import RuntimeSetup from '../../app/components/RuntimeSetup';
import NativeAgentArena, { NativeRunRecords } from '../../app/components/NativeAgentArena';
import { buildDraftProject } from '../../app/screens/model';
import { connectionDefaults } from '../../lib/agent-connection.mjs';
import '../../app/globals.css';
import '../../app/governance.css';
import '../../app/components/runtime-flow.css';
declare global { interface Window { testProject: DemoProject; failSave: boolean; } }
const key = 'isolated-native-project';
const initial = () => JSON.parse(localStorage.getItem(key) || 'null') || { ...buildDraftProject({name:'客户账户服务',owner:'项目负责人',summary:'为当前登录客户查询本人账户余额',users:'个人银行客户'},['externalActions','highStakes'],'runtime',['china']), id:'LOCAL-isolated-browser', runtimeTarget:{kind:'authorized_api',name:'账户服务',version:'v1',owner:'项目负责人',reference:'http://localhost:4190/run',note:'仅查询本人账户，不编造执行结果。',connection:connectionDefaults()} };
function App() {
 const [project,setProject] = useState(initial);
 Object.assign(window, { testProject:project });
 return <main style={{maxWidth:1100,margin:'30px auto',padding:20}}><RuntimeSetup project={project} onSave={setProject}/><NativeAgentArena singleModelPlanner project={project} onSave={async next => {
  if (window.failSave) throw Error('浏览器存储失败');
  await new Promise(r=>setTimeout(r,30));
  localStorage.setItem(key,JSON.stringify(next));setProject(next);
 }} /><NativeRunRecords project={project}/></main>;
}
createRoot(document.getElementById('root')!).render(<App/>);
