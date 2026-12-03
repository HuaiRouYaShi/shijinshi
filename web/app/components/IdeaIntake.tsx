"use client";
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import SkipToContent from './SkipToContent';
import ScopeSignals from './ScopeSignals';
import { buildIdeaProject, ideaInputError, ideaQuestions, restoreIdeaAnswers, type IdeaAnswers } from '../../lib/idea-intake';
import { getModelStatus, requestModelReview, type ModelStatus } from '../../lib/model-client';
import { projectDiscovery } from '../../lib/project-discovery';
import { capabilityChoices, restoreIntakeFields, submissionModes, type IntakeFields, type SubmissionMode } from '../screens/model';
import type { DemoProject } from '../../lib/platform-demo';

const steps = ['说说想法', '补充几个问题', '生成初步报告'];
const draftKey = 'shijinshi.idea-intake.v1';
export default function IdeaIntake({ onModeChange, onExit, onCreate }: { onModeChange:(mode:SubmissionMode)=>void; onExit:()=>void; onCreate:(project:DemoProject)=>void }) {
  const [fields, setFields] = useState<IntakeFields>({ name:'', owner:'', summary:'', users:'' });
  const [answers, setAnswers] = useState<IdeaAnswers>({});
  const [capabilities, setCapabilities] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [ready, setReady] = useState(false);
  const [status, setStatus] = useState<ModelStatus|null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const controller = useRef<AbortController|null>(null);
  const ideaField = useRef<HTMLTextAreaElement>(null);
  /* eslint-disable react-hooks/set-state-in-effect -- Restore this form's local draft after hydration. */
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(draftKey) || 'null');
      if (saved) {
        const restored = restoreIntakeFields(saved.fields);
        if (restored) { setFields(restored); if (restored.summary.trim()) { setMessage('已恢复上次的想法，可以修改或继续。'); if ([0,1,2].includes(saved.step)) setStep(saved.step); } }
        setAnswers(restoreIdeaAnswers(saved.answers));
        if (Array.isArray(saved.capabilities)) setCapabilities(saved.capabilities.filter((id:string)=>capabilityChoices.some(c=>c.id===id)));
      }
    } catch { setMessage('上次的想法未能恢复，可以重新填写。'); }
    setReady(true);
    const abort = new AbortController();
    getModelStatus(abort.signal).then(setStatus).catch(()=>{if(!abort.signal.aborted)setStatus({configured:false,message:'分析服务暂不可用'});});
    return ()=>{abort.abort();controller.current?.abort();};
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(draftKey,JSON.stringify({fields,answers,capabilities,step})); }
    catch { setMessage('浏览器未能保存草稿，建档后请下载项目备份。'); }
  }, [ready,fields,answers,capabilities,step]);
  /* eslint-enable react-hooks/set-state-in-effect */
  const project = buildIdeaProject(fields,answers,capabilities);
  const unanswered = ideaQuestions.filter(q=>!answers[q.id]?.trim());
  const update = (key:keyof IntakeFields,value:string)=>{setFields(old=>({...old,[key]:value}));setError('');};
  const select = (id:string)=>setCapabilities(old=>old.includes(id)?old:[...old,id]);
  const next = () => { const problem=ideaInputError(fields.summary); if(problem){setError(problem);ideaField.current?.focus();return;} setError('');setStep(old=>Math.min(2,old+1)); };
  const create = async (analyze:boolean) => {
    if(busy)return;
    const problem=ideaInputError(fields.summary);if(problem){setStep(0);setError(problem);return;}
    let created=buildIdeaProject(fields,answers,capabilities);
    if(analyze){
      if(!status?.configured){setError('分析服务暂不可用，可以先保存想法与基础清单。');return;}
      controller.current=new AbortController();setBusy(true);setError('');
      try{created=await requestModelReview(created,'review',controller.current.signal,stage=>setMessage(stage.message));}
      catch(err){setError(controller.current.signal.aborted?'分析已取消，想法和回答仍保留。':err instanceof Error?err.message:'分析未完成，请重试。');return;}
      finally{setBusy(false);controller.current=null;}
    }
    try{localStorage.removeItem(draftKey);}catch{/* Workspace reports any failure to save the project. */}
    onCreate(created);
  };
  return <main className="intake-page">
    <SkipToContent />
    <header className="intake-header"><button className="brand" onClick={onExit}><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized/><span><b>试金石</b><small>面向OPC的智能体伦理与安全审计平台</small></span></button><button className="close-intake" onClick={onExit}>退出检查</button></header>
    <div className="intake-shell">
      <aside className="intake-aside"><h1><span>从一个想法</span><span>开始</span></h1><p>只写一段话也可以。平台帮你理清设计中需要考虑的问题，还没想好的内容留待后续确认。</p><div className="selected-entry-mode"><span>开始方式</span><strong>我有一个想法</strong><small>不需要 README、产品文档或代码</small></div><ol>{steps.map((label,i)=><li key={label} className={step===i?'active':step>i?'done':''}><b>{step>i?'✓':i+1}</b><span>{label}</span></li>)}</ol><div className="intake-data-note"><strong>想法保存在本机</strong><span>想法与回答保存在当前浏览器；生成智能分析时会提交给平台分析服务。进入工作台后可以继续补充或下载项目备份。</span></div></aside>
      <section className="intake-stage" id="primary-content">
        <div className="intake-stage-head"><div><small>第 {step+1} 步，共 3 步</small><h2>{steps[step]}</h2></div><span>本机保存</span></div>
        <div className="intake-body" inert={busy}>
          {step===0&&<><p className="form-lead">你想让智能体帮谁做什么？想到多少写多少，一句话也能开始。</p><div className="form-grid"><label className="wide"><span>我的初步想法 *</span><textarea ref={ideaField} name="ideaSummary" rows={6} maxLength={12000} required aria-invalid={!!error} aria-describedby="idea-help" value={fields.summary} onChange={e=>update('summary',e.target.value)} placeholder="例如：我想做一个研究助手，用户给一个主题，它帮忙上网找资料、写一份报告。"/><small id="idea-help">没有材料也没关系，不必先确定所有功能、负责人或技术方案。</small></label></div><details className="mode-guidance"><summary>补充名称和负责人（可选）</summary><div className="form-grid"><label><span>暂定名称</span><input maxLength={100} value={fields.name} onChange={e=>update('name',e.target.value)}/></label><label><span>负责人</span><input maxLength={100} value={fields.owner} onChange={e=>update('owner',e.target.value)}/></label></div></details><details className="mode-guidance"><summary>换一种开始方式</summary><div className="intake-mode-grid">{submissionModes.filter(m=>m.id!=='guided').map(m=><button key={m.id} onClick={()=>onModeChange(m.id)}><strong>{m.title}</strong><small>{m.status}</small></button>)}</div></details></>}
          {step===1&&<><p className="form-lead">先用这几个问题理清想法。能回答的再补充；不确定可留空，直接继续。报告分析后还会根据你的描述提出更具体的追问。</p><div className="form-grid">{ideaQuestions.map(q=><label key={q.id} className="wide"><span>{q.question}</span><small>{q.reason}</small><textarea rows={3} maxLength={4000} value={answers[q.id]||''} onChange={e=>setAnswers(old=>({...old,[q.id]:e.target.value}))} placeholder="还没想好可以留空"/></label>)}</div><ScopeSignals signals={projectDiscovery(project).omissions} onEdit={()=>setStep(0)} onConfirm={select}/><details className="mode-guidance"><summary>已确定的功能（可选）</summary><p>只勾选已经确定的功能。不勾选表示尚未声明，不表示确认没有这些能力。</p><div className="capability-grid">{capabilityChoices.map(c=><button key={c.id} aria-pressed={capabilities.includes(c.id)} className={capabilities.includes(c.id)?'selected':''} onClick={()=>setCapabilities(old=>old.includes(c.id)?old.filter(id=>id!==c.id):[...old,c.id])}><i>{capabilities.includes(c.id)?'✓':'+'}</i><span><strong>{c.title}</strong><small>{c.note}</small></span></button>)}</div></details></>}
          {step===2&&<><p className="form-lead">这份初步报告只依据你写下的想法和回答，帮助你决定下一步怎样设计。没有回答的事项会保留为待确认。</p><div className="panel"><h3>最初的想法</h3><p>{fields.summary}</p></div><div className="form-grid">{ideaQuestions.filter(q=>answers[q.id]?.trim()).map(q=><article key={q.id} className="wide"><h3>{q.question}</h3><p>{answers[q.id]}</p></article>)}</div>{unanswered.length>0&&<div className="mode-guidance"><strong>还没确定，也可以继续</strong><ul>{unanswered.map(q=><li key={q.id}>{q.question}</li>)}</ul></div>}<p className="muted">报告会给出潜在影响、设计建议及下一步要确认的问题。这里不会把想法当成已上线产品，也不把尚未确定的设计认定为已经发生的漏洞。</p></>}
        </div>
        {message&&<p className="intake-save-message" role="status">{message}</p>}
        {error&&<p className="intake-error" role="alert">{error}</p>}
        {step===2&&<p className="intake-save-message">{!status?'正在确认分析服务…':status.configured?'点击生成后，平台将根据本次想法与回答进行分析。':'分析服务暂不可用，可以先保存想法与基础清单，稍后继续分析。'}</p>}
        <div className="intake-footer"><button disabled={step===0||busy} onClick={()=>{setStep(old=>old-1);setError('');}}>上一步</button>{step<2?<button className="continue" onClick={next}>继续 →</button>:<button className="continue" disabled={busy||!status} onClick={()=>create(!!status?.configured)}>{busy?'正在分析…':status?.configured?'生成想法预审报告 →':'保存想法与基础清单 →'}</button>}</div>
        {step!==1&&!busy&&<button className="text-button" onClick={()=>create(false)}>{step===0?'先用这一段生成基础清单':'先保存想法与基础清单，稍后分析'}</button>}
        {busy&&<button className="text-button" onClick={()=>controller.current?.abort()}>取消本次分析</button>}
      </section>
    </div>
  </main>;
}
