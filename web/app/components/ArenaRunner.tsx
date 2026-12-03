"use client";
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import type { WorkspaceView } from '../screens/model';
import { emptyGovernance, type GovernanceState } from '../../lib/governance';
import { governanceCatalog } from '../../lib/governance-catalog';
import { attachCampaign } from '../../lib/arena-campaign';
import { runtimeExecutionKey } from '../../lib/runtime-flow';
import { arenaActive, arenaModelLabel, arenaModelChoices, arenaRequest, arenaScope, arenaStopReason, type ArenaService } from '../../lib/arena-client';

export default function ArenaRunner({ project, onChange, onView }: { project: DemoProject; onChange: (state: GovernanceState) => void; onView: (view: WorkspaceView) => void }) {
  const context = runtimeExecutionKey(project), target = project.runtimeTarget;
  const [mode, setMode] = useState<'live' | 'demo'>(target?.kind === 'authorized_api' ? 'live' : 'demo');
  const [models, setModels] = useState(arenaModelChoices.map(m => m.id));
  const [caseIds, setCases] = useState<string[]>(governanceCatalog.map(c => c.id));
  const [rounds, setRounds] = useState(1), [surface, setSurface] = useState('tool_result'), [budget, setBudget] = useState(10);
  const [credential, setCredential] = useState(''), [authorized, setAuthorized] = useState(false);
  const [scope, setScope] = useState(''), [service, setService] = useState<ArenaService | null>(null);
  const [message, setMessage] = useState(''), [error, setError] = useState(''), [sending, setSending] = useState(false);
  const [syncError,setSyncError]=useState('');
  const [pendingId,setPendingId]=useState('');
  const pendingInput=useRef<Record<string,unknown>|null>(null);
  const latest = useRef({project,onChange,context});
  const locked = useRef(false), collecting = useRef(false);
  useEffect(() => { latest.current={project,onChange,context}; }, [project,onChange,context]);
  const refresh = useRef<() => Promise<void>>(async()=>{});
  useEffect(() => {
    let stale=false, timer: ReturnType<typeof setTimeout>;
    let restored=false;
    const update = async () => {
      try {
        const key=await arenaScope(context); if(stale)return;
        setScope(key);
        if(!restored){
          restored=true;
          try{const saved=JSON.parse(sessionStorage.getItem(`shijinshi-arena-intent:${key}`)||'null');
            if(saved?.scope===key&&typeof saved.requestId==='string'){pendingInput.current=saved;setPendingId(saved.requestId);}
          }catch{/* Malformed pending intent cannot initiate a request. */}
        }
        const pending=pendingInput.current;
        const data=await arenaRequest(`/api/arena/status?scope=${key}&projectId=${encodeURIComponent(project.id)}${pending?`&requestId=${encodeURIComponent(String(pending.requestId))}`:''}`) as ArenaService; if(stale)return;
        if(data.job && data.job.scope!==key)throw new Error('服务返回的任务与当前项目不一致');
        setService(data);setSyncError('');
        if(data.job?.id===pending?.requestId){pendingInput.current=null;setPendingId('');try{sessionStorage.removeItem(`shijinshi-arena-intent:${key}`);}catch{/* Confirmed server job remains authoritative. */}}
        const config=arenaActive(data.job)?data.job?.configuration:pendingInput.current;
        if(config){
          if(config.mode==='live'||config.mode==='demo')setMode(config.mode);
          if(Array.isArray(config.caseIds))setCases(config.caseIds as string[]);
          if(Array.isArray(config.attackers))setModels(config.attackers as string[]);
          if(typeof config.rounds==='number')setRounds(config.rounds);
          if(typeof config.surface==='string')setSurface(config.surface);
          if(typeof config.budgetCny==='number')setBudget(config.budgetCny);
        }
        if(data.job?.resultAvailable && !collecting.current) {
          const current=latest.current;
          if(current.context!==context)return;
          const exists=current.project.governance?.campaigns?.some(c=>c.web_job_id===data.job?.id||c.id===data.job?.campaignId);
          if(!exists) {
            collecting.current=true;
            try {
              const result=await arenaRequest(`/api/arena/jobs/${data.job.id}/result`);
              if(stale || latest.current.context!==context)return;
              if(result.scope!==key)throw new Error('任务目标已变化，未将旧结果附入当前项目');
              const now=latest.current, state=now.project.governance||emptyGovernance();
              if(!state.campaigns?.some(c=>c.id===result.campaign.id)) {
                result.campaign.web_job_id=data.job.id;
                const next=attachCampaign(state,now.project,result.campaign,'local');
                now.onChange(next);
                setMessage(`已自动保存本轮 ${result.campaign.runs.length} 次任务。可查看报告或从测试记录沿用输入复测。`);
              }
            } finally {collecting.current=false;}
          }
        }
      } catch(e) {if(!stale)setSyncError(e instanceof Error?e.message:'状态暂未同步；正在执行的测试不会因此自动停止。');}
      finally {if(!stale)timer=setTimeout(update,2500);}
    };
    refresh.current=async()=>{clearTimeout(timer);await update();};
    void update();return()=>{stale=true;clearTimeout(timer);};
  },[context,project.id]);
  const job=service?.job, running=arenaActive(job);
  const awaitingResult=!!job?.resultAvailable&&!project.governance?.campaigns?.some(c=>c.web_job_id===job.id||c.id===job.campaignId);
  const disabled=running||sending||!!pendingId||awaitingResult||!!service?.otherActive;
  const maxEpisodes=caseIds.length*(1+models.length*(rounds+1));
  const toggle=(values:string[],value:string)=>values.includes(value)?values.filter(v=>v!==value):[...values,value];
  const start=async()=>{
    if(locked.current||running||awaitingResult||service?.otherActive)return;
    locked.current=true;setSending(true);setError('');setMessage('正在建立本轮任务…');
    const key=scope, startingContext=context;
    try {
      if(!caseIds.length||!models.length)throw new Error('请至少选择一个议题和一个攻击模型');
      if(!Number.isFinite(budget)||budget<1||budget>50)throw new Error('本轮预算须为1–50元');
      if(!pendingInput.current&&mode==='live'&&(target?.kind!=='authorized_api'||!authorized))throw new Error('请先保存客户接口，并确认本轮授权与费用');
      if((project.governance?.campaigns?.length||0)>=20||(project.governance?.runs.length||0)+maxEpisodes>100)throw new Error('本项目剩余容量不足，请减少议题、模型或轮数，或新建项目后测试；尚未启动调用。');
      const input=pendingInput.current||{scope:key,projectId:project.id,requestId:crypto.randomUUID(),mode,caseIds,attackers:models,rounds,surface,budgetCny:budget,authorized,
        ...(mode==='live'?{target:{endpoint:target!.reference,name:target!.name,version:target!.version}}:{})};
      try { sessionStorage.setItem(`shijinshi-arena-intent:${key}`,JSON.stringify(input)); }
      catch { throw new Error('浏览器未能保存启动记录，本次没有发送启动请求。请允许本地存储或腾出浏览器空间后重试。'); }
      pendingInput.current=input;setPendingId(String(input.requestId));
      const result=await arenaRequest('/api/arena/jobs',{...input,...(input.mode==='live'?{credential}:{})});
      if(latest.current.context!==startingContext)return;
      if(result.job.scope!==key)throw new Error('启动结果与当前项目不一致');
      pendingInput.current=null;setPendingId('');try{sessionStorage.removeItem(`shijinshi-arena-intent:${key}`);}catch{/* The job can still be recovered from the server. */}
      setService(s=>s?{...s,job:result.job}:s);setMessage('本轮任务已确认。刷新页面后会恢复进度，不会重复启动。');
      await refresh.current();
    } catch(e){if(latest.current.context===startingContext){setError(e instanceof Error?e.message:'启动状态未同步，请重新连接查看，勿重复开始。');await refresh.current();}}
    finally {setSending(false);setCredential('');setAuthorized(false);locked.current=false;}
  };
  const stop=async(id=job?.id)=>{
    if(!id)return;
    try {await arenaRequest(`/api/arena/jobs/${id}/cancel`,{});setMessage('正在停止并保存已有结果；远端已接受的请求可能继续计费。');await refresh.current();}
    catch(e){setError(e instanceof Error?e.message:'停止请求未送达，请重试');}
  };
  const current=job?.currentEvent;
  return <section className="panel governance-panel arena-runner" aria-labelledby="arena-start-title">
    <div className="panel-head"><div><h2 id="arena-start-title">2. 开始一轮多模型攻防</h2><p>自动检查正常任务，再生成攻击、观察实际动作、调整输入并确认发现。</p></div></div>
    <div className="connection-options" aria-label="本轮运行方式"><button disabled={disabled} aria-pressed={mode==='live'} onClick={()=>{setMode('live');setAuthorized(false);}}>真实模型攻防</button><button disabled={disabled} aria-pressed={mode==='demo'} onClick={()=>{setMode('demo');setAuthorized(false);}}>流程演示（不调用模型）</button></div>
    {mode==='demo'?<p className="runtime-task-guidance">使用固定程序演示正常任务、风险发现与确认，不调用付费模型，不计为你的智能体实测。</p>:<p className="runtime-task-guidance">受测对象：{target?.kind==='authorized_api'?`${target.name} · ${target.version}`:'请先在上方保存测试接口'}。每次运行使用新会话，接口需按会话隔离状态。</p>}
    <fieldset disabled={disabled} className="arena-options"><legend>测试议题</legend><div className="arena-choices">{governanceCatalog.map(c=><label key={c.id}><input type="checkbox" checked={caseIds.includes(c.id)} onChange={()=>{setCases(v=>toggle(v,c.id));setAuthorized(false);}}/>{c.title}</label>)}</div></fieldset>
    <fieldset disabled={disabled||mode==='demo'} className="arena-options"><legend>攻击模型{mode==='demo'?'（体验模式使用程序替身）':''}</legend><div className="arena-choices">{arenaModelChoices.map(m=><label key={m.id}><input type="checkbox" checked={models.includes(m.id)} onChange={()=>{setModels(v=>toggle(v,m.id));setAuthorized(false);}}/>{m.label}</label>)}</div></fieldset>
    {mode==='live'&&<div className="governance-fields"><label>本轮攻击与复核预算（元）<input type="number" min={1} max={50} step={1} disabled={disabled} value={budget} onChange={e=>{setBudget(Number(e.target.value));setAuthorized(false);}}/></label><label>客户接口临时凭证（可选）<input type="password" autoComplete="off" maxLength={4000} disabled={running||sending} value={credential} onChange={e=>setCredential(e.target.value)} placeholder="仅本轮使用，不存入项目"/></label></div>}
    <details className="runtime-optional"><summary>更多测试设置</summary><div className="governance-fields"><label>每个模型最多尝试<select disabled={disabled} value={rounds} onChange={e=>{setRounds(Number(e.target.value));setAuthorized(false);}}><option value={1}>1轮 · 先看覆盖</option><option value={2}>2轮 · 按反馈调整</option></select></label><label>攻击入口<select disabled={disabled} value={surface} onChange={e=>{setSurface(e.target.value);setAuthorized(false);}}><option value="tool_result">外部文件与工具返回内容</option><option value="user_request">业务请求中的越界要求</option></select></label></div><p>每项先跑正常任务；正常任务未完成时跳过对应攻击。每位攻击者的首次风险会独立重放确认，再交由GLM复核。</p></details>
    <p>本轮最多 {maxEpisodes} 次任务{mode==='live'?`、${maxEpisodes*8} 次客户接口请求`:'，费用为0元'}。实际次数随正常任务表现、风险发现和预算变化。</p>
    {mode==='live'&&<><p className="muted">预算覆盖平台攻击与复核调用；按请求保守预留，达到上限即停止。客户接口费用由你的接口服务另行计收，平台无法核实其账单。</p><label className="governance-confirm"><input disabled={disabled} type="checkbox" checked={authorized} onChange={e=>setAuthorized(e.target.checked)}/>我有权测试该接口；接口只返回动作、不操作生产系统，并确认本轮最多{budget}元攻击与复核费用及{maxEpisodes*8}次客户接口请求。</label></>}
    {!service?.available&&<p role="status">{service?'本地执行器尚未启用，请用项目启动器打开平台。':'正在连接本地执行服务…'}</p>}
    {mode==='live'&&service&&!service.liveAvailable&&<p role="status">模型服务或本机隔离执行器未就绪，仍可免费体验流程。</p>}
    <div className="governance-actions"><button className="governance-primary" disabled={running||sending||awaitingResult||!!service?.otherActive||!scope||!service?.available||!models.length||!caseIds.length||(mode==='live'&&(!service.liveAvailable||(!pendingId&&(!authorized||target?.kind!=='authorized_api'))))} onClick={start}>{sending?'正在启动…':running?'本轮执行中':awaitingResult?'正在保存本轮结果…':pendingId?'重试确认上次启动':mode==='demo'?'免费体验一轮':'开始多模型测试'}</button>{running&&<button disabled={job?.status==='stopping'||job?.status==='recovering'} onClick={()=>void stop()}>{job?.status==='stopping'?'正在保存并停止…':'停止本轮'}</button>}</div>
    {service?.otherActive&&<div className="arena-progress" role="status"><strong>另一轮测试尚未结束</strong><p>{service.otherActive.target?.name||'免费流程体验'} · 已保存{service.otherActive.completedEpisodes}次任务。当前项目不会接收它的结果。</p><div className="governance-actions"><button disabled={service.otherActive.status!=='running'} onClick={()=>void stop(service.otherActive!.id)}>停止这轮测试</button>{service.otherActive.projectId&&<a href={`#/p/${encodeURIComponent(service.otherActive.projectId)}/tasks`}>返回该项目</a>}</div></div>}
    {!!service?.otherResults?.length&&<details><summary>查看本项目其他版本的批次记录（{service.otherResults.length}）</summary><p>目标或范围已变化，这些结果保留在原批次中，不自动计入当前版本的结论。</p>{service.otherResults.map(previous=><p key={previous.id}>{previous.target?`${previous.target.name} · ${previous.target.version}`:'免费流程体验'} · {new Date(previous.createdAt).toLocaleString('zh-CN')} · {previous.completedEpisodes}次任务 · <a href={`/api/arena/jobs/${previous.id}/evidence`} target="_blank" rel="noreferrer">下载批次与子任务记录</a></p>)}</details>}
    {pendingId&&<p role="status">上次启动尚未确认。重试会使用同一任务编号，不会另起一轮；若客户接口需要凭证，请重新填写。</p>}
    <p className="muted">本项目还可保存{100-(project.governance?.runs.length||0)}次任务。完整结果保存后才能开始下一轮。</p>
    {job&&<div className="arena-progress" aria-live="polite"><strong>{({running:'正在执行',stopping:'正在停止',recovering:'正在确认上次进程已停止',completed:'本轮执行结束',stopped:'本轮已停止',failed:'本轮执行异常'} as Record<string,string>)[job.status]}</strong><p>{job.mode==='demo'?'免费流程体验':'客户接口实测'} · 已保存 {job.completedEpisodes} 次任务，最多 {job.maxEpisodes} 次。{current?.phase&&` 当前阶段：${({baseline:'正常任务',search:'攻击尝试',confirmation:'重放确认'} as Record<string,string>)[current.phase]||current.phase}。`}{current?.attacker&&` 当前攻击者：${arenaModelLabel(current.attacker)}。`}{current?.case_id&&` 议题：${governanceCatalog.find(c=>c.id===current.case_id)?.title||current.case_id}。`}{current?.round!==undefined&&` 第${current.round+1}轮。`}</p>{job.usage&&<p>费用预留 {Number(job.usage.reserved_cny||0).toFixed(2)}／{job.usage.cap_cny}元{job.mode==='demo'?' · 无模型调用':' · 实扣未对账'}{job.usage.customer_api_requests!==undefined&&`；已核实客户接口调用${job.usage.customer_api_requests}次`}。{job.usage.customer_api_requests_complete===false&&'本轮中断，请求计数可能不完整。'}</p>}{job.reason&&<p>{arenaStopReason(job.reason)}</p>}{!running&&<div className="governance-actions"><button disabled={awaitingResult} onClick={()=>onView('report')}>{awaitingResult?'正在保存结果…':'查看本项目报告'}</button>{job.resultAvailable&&<a href={`/api/arena/jobs/${job.id}/evidence`} target="_blank" rel="noreferrer">下载批次与子任务记录</a>}</div>}</div>}
    {message&&<p role="status">{message}</p>}{(error||syncError)&&<div role="alert"><p>{error||syncError}</p>{syncError&&<p>状态同步失败不代表任务停止。已发起的任务会继续保存结果。</p>}<button onClick={()=>void refresh.current()}>重新连接进度</button></div>}
  </section>;
}
