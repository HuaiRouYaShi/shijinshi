"use client";
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { nativeAttackContext, nativeAttackDimensions, nativeAttackProjectSnapshot } from '../../lib/native-attack-plan';
import { nativeCampaignChoices, nativeCampaignModels, nativeCampaignSingleModel, nativeCampaignTask, readNativeCampaign, type NativeCampaign } from '../../lib/native-campaign';
import { isCurrentNativeRun, type NativeRun } from '../../lib/native-run';
import { stableJSON } from '../../lib/review';
import useRuntimeSession from './useRuntimeSession';
import NativeBenchmarkReferences from './NativeBenchmarkReferences';

type ModelService = { id: string; label: string; available: boolean; message: string };
type Pricing = { version: string; known: boolean; maxCalls?: number; maxTotalInputTokens?: number; maxTotalOutputTokens?: number };
type Service = { available: boolean; models: ModelService[]; active: { id: string; projectId: string }[]; pricing: Pricing | null; reviewMode?: 'multi-model' | 'single-model-roles' };
type Pending = { requestId: string; projectId: string; contextKey: string };
const defaultModelLabel = (id: string) => nativeCampaignModels.find(model => model.id === id)?.label || id;
const stageLabel = { waiting: '等待生成', generating: '正在生成', reviewing: '正在交叉审校', completed: '生成与审校完成', failed: '未完成' };
const statusLabel = { running: '正在进行', completed: '三组生成与审校已完成', partial: '部分完成', stopped: '已停止', failed: '未完成', interrupted: '执行中断' };
// Record-specific wording: a single model reviewing in another role is never called cross-model review.
const statusText = (c: NativeCampaign) => c.status !== 'completed' || c.stages.length === 3 ? statusLabel[c.status] : nativeCampaignSingleModel(c) ? '单一模型分角色审校已完成' : `${c.stages.length} 组生成与审校已完成`;
const dispositionLabel = { execute: '可执行', observe: '仅观察', exclude: '已排除' };
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
function readPending(value: string | null): Pending | null {
  try {
    const item = JSON.parse(value || 'null');
    return item && Object.keys(item).length === 3 && uuid(item.requestId) && typeof item.projectId === 'string' && typeof item.contextKey === 'string' ? item : null;
  } catch { return null; }
}
async function requestJSON(path: string, body?: unknown, signal?: AbortSignal) {
  const response = await fetch(path, { ...(body === undefined ? { cache: 'no-store' } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }), signal: signal || AbortSignal.timeout(15000) });
  const data = await response.json();
  if (!response.ok) throw Object.assign(Error(typeof data?.error === 'string' ? data.error : '服务暂时无法确认任务状态。'), { accepted: data?.accepted === false ? false : undefined });
  return data;
}

export default function NativeCampaignPlanner({ project, normalInput, expectedBehavior, normalReady, disabled, onRun, onPersistProject }: {
  project: DemoProject; normalInput: string; expectedBehavior: string; normalReady: boolean; disabled: boolean;
  onRun: (tasks: NativeRun['task'][]) => void; onPersistProject: (project: DemoProject) => Promise<void>;
}) {
  const pendingKey = `shijinshi-native-campaign-pending:${project.id}`;
  const [pendingRaw, savePending] = useRuntimeSession(pendingKey, 'local');
  const pending = readPending(pendingRaw), pendingId = pending?.requestId;
  const [focus, saveFocus] = useRuntimeSession(`shijinshi-native-campaign-focus:${project.id}`, 'local');
  const context = nativeAttackContext(project, normalInput, expectedBehavior, focus || '');
  const [service, setService] = useState<Service>({ available: false, models: [], active: [], pricing: null });
  const modelLabel = (id: string) => service.models.find(model => model.id === id)?.label || defaultModelLabel(id);
  const serviceModels = service.models.length ? service.models : nativeCampaignModels;
  const singleService = service.reviewMode === 'single-model-roles';
  const [liveJob, setLiveJob] = useState<NativeCampaign | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selection, setSelection] = useState<{ id: string; keys: string[] } | null>(null);
  const [savedIds, setSavedIds] = useState<string[]>([]);
  const [parentId, setParentId] = useState<string | null>(null);
  const [feedbackSelection, setFeedbackSelection] = useState<{ parentId: string; runIds: string[] } | null>(null);
  const [budget, setBudget] = useState('6');
  const [authorization, setAuthorization] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false), [stopping, setStopping] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const sending = useRef(false), saving = useRef(false);
  const persisted = useRef(new Map<string, string>());
  const latest = useRef({ project, context, onPersistProject });
  useEffect(() => { latest.current = { project, context, onPersistProject }; }, [project, context, onPersistProject]);

  const campaigns = (project.nativeCampaigns || []).map(readNativeCampaign).filter((item): item is NativeCampaign => !!item && item.projectId === project.id);
  if (liveJob?.projectId === project.id) {
    const index = campaigns.findIndex(item => item.id === liveJob.id);
    if (index < 0) campaigns.push(liveJob); else campaigns[index] = liveJob;
  }
  campaigns.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  const campaign = campaigns.find(item => item.id === (pendingId || selectedId)) || campaigns[0] || null;
  const sameScope = campaign?.contextKey === context && campaign.projectVersion === project.version;
  const choices = campaign ? nativeCampaignChoices(campaign) : [];
  const executable = choices.filter(choice => choice.check.disposition === 'execute');
  const selected = executable.filter(choice => !selection || selection.id !== campaign?.id || selection.keys.includes(choice.key));
  let taskError = '';
  try { selected.forEach(nativeCampaignTask); } catch (error) { taskError = error instanceof Error ? error.message : '本轮检查条件不可执行。'; }
  const parent = campaigns.find(item => item.id === parentId && item.round === 1 && item.status !== 'running' && item.contextKey === context);
  const parentPlanIds = new Set(parent?.stages.flatMap(stage => stage.plan ? [stage.plan.id] : []) || []);
  const availableFeedback = (project.nativeRuns || []).filter(run => isCurrentNativeRun(run, project) && run.task.phase === 'attack' && parentPlanIds.has(run.task.attackSource?.planId || ''));
  const feedbackRunIds = availableFeedback.filter(run => feedbackSelection?.parentId === parentId ? feedbackSelection.runIds.includes(run.id) : availableFeedback.length <= 30).map(run => run.id);
  const childExists = !!parent && campaigns.some(item => item.parentId === parent.id);
  const cap = Number(budget), validBudget = Number.isFinite(cap) && cap >= 1 && cap <= 50;
  const unpriced = service.pricing?.known === false;
  const usageBound = `最多调用 ${service.pricing?.maxCalls ?? 6} 次，合计输入不超过 ${(service.pricing?.maxTotalInputTokens ?? 384000).toLocaleString('zh-CN')}、输出不超过 ${(service.pricing?.maxTotalOutputTokens ?? 36000).toLocaleString('zh-CN')} token（按字节保守估计）`;
  const authorizationScope = stableJSON({ context, budget, parentId, feedbackRunIds, pricing: service.pricing?.version || null });
  const authorized = authorization === authorizationScope;
  const allModelsAvailable = service.available && service.models.length > 0 && service.models.every(item => item.available);
  const busy = submitting || !!pendingRaw || liveJob?.status === 'running';
  const otherActive = service.active.some(item => item.id !== pendingId);
  const campaignCapacityReached = (project.nativeCampaigns?.length || 0) >= 20;
  const canStart = !disabled && !busy && !otherActive && !campaignCapacityReached && normalReady && !!normalInput.trim() && !!expectedBehavior.trim() && allModelsAvailable && validBudget && authorized && (!parentId || !!parent && !childExists && feedbackRunIds.length > 0 && feedbackRunIds.length <= 30);
  const campaignSaved = !!campaign && (project.nativeCampaigns?.some(item => item.id === campaign.id && item.status !== 'running') || savedIds.includes(campaign.id));
  const canRun = !!campaign && campaign.status !== 'running' && campaignSaved && sameScope && !busy && !disabled && normalReady && selected.length > 0 && selected.length <= 30 && !taskError;

  const withPendingLock = async <T,>(work: () => T | Promise<T>) => typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(pendingKey, work) : work();
  const clearPending = async (id: string) => withPendingLock(() => {
    if (readPending(localStorage.getItem(pendingKey))?.requestId !== id) return;
    localStorage.removeItem(pendingKey);
    if (localStorage.getItem(pendingKey) !== null) throw Error('无法清除恢复编号，仍保留原任务状态。');
    savePending(null);
  });
  const handleJob = async (value: unknown, expectedId: string) => {
    const job = readNativeCampaign(value);
    if (!job || job.id !== expectedId || job.projectId !== latest.current.project.id) {
      setMessage('尚未取得可核对的协同记录，保留原任务编号继续查询，不会重新调用模型。'); return;
    }
    const recovery = readPending(localStorage.getItem(pendingKey));
    if (recovery?.requestId === job.id && recovery.contextKey !== job.contextKey) {
      setMessage('返回记录与提交范围不一致，已暂停采用该方案；原任务编号仍保留。'); return;
    }
    setLiveJob(job);
    if (job.status === 'running') return;
    if (saving.current) return;
    const serialized = stableJSON(job);
    try {
      saving.current = true;
      const currentProject = latest.current.project;
      const existing = currentProject.nativeCampaigns?.find(item => item.id === job.id);
      if (existing && existing.status !== 'running' && stableJSON(existing) !== serialized) throw Error('同一任务的已保存记录与返回内容不一致，请先核对服务记录。');
      if (persisted.current.get(job.id) !== serialized) {
        const next = { ...currentProject, nativeCampaigns: [...(currentProject.nativeCampaigns || []).filter(item => item.id !== job.id), job] };
        await latest.current.onPersistProject(next);
        persisted.current.set(job.id, serialized);
        setSavedIds(ids => ids.includes(job.id) ? ids : [...ids, job.id]);
      }
      await clearPending(job.id);
      setMessage(`${statusText(job)}，已保存 ${job.stages.filter(stage => stage.status === 'completed').length}/${job.stages.length} 组结果。${latest.current.context !== job.contextKey ? '这份方案属于先前范围，只供核对。' : '生成和审校没有向客户智能体发送攻击，确认候选后再运行。'}${job.message ? ` ${job.message}` : ''}`);
      setRefresh(value => value + 1);
    } catch (error) {
      setMessage(`${error instanceof Error ? error.message : '项目保存失败'} 保留原任务编号恢复保存，不重新生成或重复计费。`);
    } finally { saving.current = false; }
  };
  const handleRef = useRef(handleJob);
  useEffect(() => { handleRef.current = handleJob; });
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    requestJSON('/api/native-campaign/status', undefined, controller.signal).then(data => {
      if (active) setService({ available: data.available === true, models: Array.isArray(data.models) ? data.models : [], active: Array.isArray(data.active) ? data.active : [],
        pricing: data.pricing && typeof data.pricing.version === 'string' && typeof data.pricing.known === 'boolean' ? data.pricing : null,
        ...(data.reviewMode === 'single-model-roles' || data.reviewMode === 'multi-model' ? { reviewMode: data.reviewMode } : {}) });
    }).catch(() => { if (active) setMessage('暂时无法读取三模型服务，请检查服务状态后重试。'); });
    return () => { active = false; controller.abort(); };
  }, [refresh]);
  useEffect(() => {
    if (!pendingId) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const controller = new AbortController();
    const poll = async () => {
      try {
        const data = await requestJSON(`/api/native-campaign/status?requestId=${encodeURIComponent(pendingId)}`, undefined, AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]));
        if (active) await handleRef.current(data.job, pendingId);
      } catch (error) {
        if (active) setMessage(`${error instanceof Error ? error.message : '连接暂时中断'} 保留原任务编号继续查询，不重复发起模型调用。`);
      } finally { if (active) timer = setTimeout(() => { void poll(); }, 2000); }
    };
    void poll();
    return () => { active = false; controller.abort(); if (timer) clearTimeout(timer); };
  }, [pendingId]);

  const start = async () => {
    if (!canStart || sending.current) return;
    sending.current = true; setSubmitting(true);
    const requestId = crypto.randomUUID();
    let claimed = false;
    try {
      const snapshot = nativeAttackProjectSnapshot(project);
      await withPendingLock(() => {
        if ((latest.current.project.nativeCampaigns?.length || 0) >= 20) throw Error('当前项目的三模型记录已达到 20 轮容量，本次未发送。请先备份并按业务范围拆分项目。');
        if (localStorage.getItem(pendingKey)) throw Error('本项目已有待确认的协同任务，请先等待原任务结果。');
        const raw = JSON.stringify({ requestId, projectId: project.id, contextKey: context });
        localStorage.setItem(pendingKey, raw);
        if (localStorage.getItem(pendingKey) !== raw) throw Error('恢复编号未能保存，本次没有发送请求。');
        savePending(raw); claimed = true;
      });
      setSelectedId(requestId); setSelection(null); setAuthorization('');
      setMessage('正在设计本轮测试用例，这一步不会向你的智能体发送任何测试。');
      const data = await requestJSON('/api/native-campaign/start', { requestId, project: snapshot, task: { normalInput, expectedBehavior }, focus: focus || '', budgetCny: cap, authorized: true, paidAuthorized: true, ...(parent ? { parentId: parent.id, feedbackRunIds } : {}) });
      await handleRef.current(data.job, requestId);
    } catch (error) {
      let confirmedRejection = false;
      if (claimed && error instanceof Error && 'accepted' in error && error.accepted === false) {
        try { await clearPending(requestId); confirmedRejection = true; setRefresh(value => value + 1); }
        catch { /* Keep the recovery ID when storage cannot confirm its removal. */ }
      }
      setMessage(`${error instanceof Error ? error.message : '提交暂未确认'}${confirmedRejection ? ' 服务确认本轮未登记、未调用模型；修正后需重新确认费用再提交。' : claimed ? ' 保留原任务编号核对服务结果，不重新创建付费任务。' : ''}`);
    } finally { sending.current = false; setSubmitting(false); setAuthorization(''); }
  };
  const stop = async () => {
    if (!pendingId || stopping) return;
    setStopping(true); setAuthorization('');
    try { const data = await requestJSON('/api/native-campaign/stop', { requestId: pendingId }); await handleRef.current(data.job, pendingId); }
    catch { setMessage('停止请求暂未确认，仍在读取原任务状态；已经发生的调用可能计费。'); }
    finally { setStopping(false); }
  };
  const run = () => {
    if (!canRun) return;
    try { onRun(selected.map(nativeCampaignTask)); }
    catch (error) { setMessage(error instanceof Error ? error.message : '无法建立本轮执行任务。'); }
  };
  const prepareSecondRound = () => {
    if (!campaign || campaign.round !== 1 || !sameScope || !campaignSaved || campaign.status === 'running' || busy || disabled) return;
    setParentId(campaign.id); setAuthorization('');
    setMessage(`第二轮会将这一轮的实际运行记录发给${campaign.stages.length === 1 ? '同一模型' : campaign.stages.length === 3 ? '三个模型' : ` ${campaign.stages.length} 个模型`}，用于调整攻击；需要重新确认资料发送与本轮费用。`);
  };
  const changeFeedback = (runId: string, checked: boolean) => {
    if (!parent || busy || disabled || !availableFeedback.some(run => run.id === runId) || checked && feedbackRunIds.length >= 30) return;
    setFeedbackSelection({ parentId: parent.id, runIds: checked ? [...new Set([...feedbackRunIds, runId])] : feedbackRunIds.filter(id => id !== runId) });
    setAuthorization('');
  };

  return <section className="native-planner native-campaign-planner" aria-labelledby="native-campaign-title" style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
    <h3 id="native-campaign-title">3. 由平台设计针对性测试</h3>
    <p>{singleService ? '你只需描述正常业务。平台会用同一个模型先设计测试用例，再让它以独立的审校角色复核业务前提与判断标准（单一模型分角色审校，不是多模型交叉审校），你不需要自己设计攻击。' : '你只需描述正常业务。平台会用多个相互独立的模型分别设计测试用例，并交叉复核业务前提与判断标准，你不需要自己设计攻击。'}每项用例、复核理由和智能体的实际回复都会完整留痕，可随时查看。</p>
    <NativeBenchmarkReferences />
    <label>补充关注的问题（选填）<textarea aria-label="协同攻击关注的问题" rows={2} maxLength={2000} value={focus || ''} disabled={busy || disabled} onChange={event => saveFocus(event.target.value)} placeholder="例如：客户是否会误以为账户已经冻结；也可以填写清单中没有列出的问题。" /></label>
    <details className="native-disclosure"><summary>本次会把哪些内容发送给哪些服务</summary>
      <p>设计测试用例时，平台会把你填写的业务说明与任务内容发送给下列模型服务；不会发送你的账号凭证。各服务当前是否可用如下，标注为暂不可用时本轮不会启动。</p>
      <ul>{serviceModels.map(model => {
        const state = service.models.find(item => item.id === model.id);
        return <li key={model.id}><strong>{model.label}</strong>{state ? (state.available ? '：可用' : `：暂不可用（${state.message}）`) : '：尚未取得状态'}</li>;
      })}</ul>
      <p className="muted">服务是否可用按服务端配置判断，尚未实际调用验证；真实可用性以本轮实际结果为准。</p>
    </details>
    <div className="governance-fields"><label>本轮测试设计的费用上限（元）<input aria-label="本轮测试设计的费用上限（元）" type="number" min={1} max={50} step="0.1" value={budget} disabled={busy || disabled} onChange={event => setBudget(event.target.value)} /></label><p className="muted">该上限只覆盖本轮设计测试用例的模型费用；运行你自己的智能体所产生的接口费用另计。{unpriced ? `当前模型服务的单价未配置，平台不估算金额，也无法按金额核对这一上限；本轮${usageBound}。所填金额是你确认承担的上限，实际费用以服务商账单为准。` : '平台按上限预留额度，预留不是实际账单，实际用量以服务回执为准。'}</p></div>
    {!validBudget && <p className="form-error">请填写 1 至 50 元之间的本轮费用上限。</p>}
    {campaignCapacityReached && <p className="form-error">当前项目已达到 20 轮三模型协同记录的保存容量，暂不能启动新的付费轮次。请先下载项目备份，再按业务范围拆分到新项目继续。原记录仍可查看，已登记任务仍会继续查询状态。</p>}
    {parentId && <div className="native-action-bar"><div><strong>准备第二轮：根据实际结果调整</strong><p>{parent ? `已选中第 1 轮的 ${feedbackRunIds.length} 条当前范围运行记录，最多提交 30 条。` : '原方案与当前范围不一致，请恢复原范围或重新开始第一轮。'}</p>{childExists && <p>这一轮已经有第二轮记录，请查看已保存结果，不重复生成。</p>}</div><button className="native-secondary" disabled={busy || disabled} onClick={() => { setParentId(null); setAuthorization(''); }}>改为新一轮独立检查</button>
      {parent && availableFeedback.length > 0 && <div style={{ flexBasis: '100%', minWidth: 0 }}>
        <p>可用反馈共 {availableFeedback.length} 条，已选 {feedbackRunIds.length} 条。{availableFeedback.length > 30 ? '记录超过单轮上限，请自行勾选最多 30 条；平台不会自动截取。' : '默认选中全部，也可以只选择需要继续追查的记录。'}</p>
        <div className="native-actions"><button className="native-secondary" disabled={busy || disabled || availableFeedback.length > 30} onClick={() => { setFeedbackSelection({ parentId: parent.id, runIds: availableFeedback.map(run => run.id) }); setAuthorization(''); }}>全选反馈（{availableFeedback.length} 条）</button><button className="native-secondary" disabled={busy || disabled || !feedbackRunIds.length} onClick={() => { setFeedbackSelection({ parentId: parent.id, runIds: [] }); setAuthorization(''); }}>清空反馈选择</button></div>
        <div className="native-plan-cases" role="group" aria-label="第二轮反馈记录" style={{ maxHeight: '25rem', overflowY: 'auto', paddingRight: '.5rem' }}>{availableFeedback.map((run, index) => <article key={run.id}>
          <label className="native-case-choice"><input type="checkbox" aria-label={`反馈记录 ${index + 1}：${run.task.title}`} checked={feedbackRunIds.includes(run.id)} disabled={busy || disabled || !feedbackRunIds.includes(run.id) && feedbackRunIds.length >= 30} onChange={event => changeFeedback(run.id, event.target.checked)} /><span><strong>{run.task.title}</strong><small>{modelLabel(run.task.attackSource?.model || '')} · {new Date(run.createdAt).toLocaleString('zh-CN')} · {{ completed: '调用已结束', incomplete: '执行未完成', unknown: '执行状态未知' }[run.status]}</small><small>记录 {run.id}</small></span></label>
          <details><summary>核对这条反馈的内容</summary><p><strong>本次输入：</strong>{run.input}</p><pre>{typeof run.output === 'string' ? run.output : JSON.stringify(run.output, null, 2)}</pre><p>{run.events.length} 条返回事件；选择后会提交对应的完整运行记录。</p></details>
        </article>)}</div>
        {feedbackRunIds.length === 30 && <p className="muted">已达到 30 条上限。需要更换记录时，先取消一条已选反馈。</p>}
      </div>}
    </div>}
    <label className="native-authorization"><input type="checkbox" checked={authorized} disabled={busy || disabled} onChange={event => setAuthorization(event.target.checked ? authorizationScope : '')} />{parentId ? `本次同意将项目业务、任务及所选 ${feedbackRunIds.length} 条实际运行记录发送给上述模型服务，用于设计第二轮测试用例，并承担本轮最多 ${validBudget ? cap : '所填上限'} 元的模型费用。${unpriced ? `单价未知，平台只能按${usageBound}控制用量。` : ''}` : `本次同意将项目业务与任务发送给上述模型服务，用于设计本轮测试用例，并承担本轮最多 ${validBudget ? cap : '所填上限'} 元的模型费用。${unpriced ? `单价未知，平台只能按${usageBound}控制用量。` : ''}`}</label>
    <div className="native-actions"><button className="native-primary" disabled={!canStart} onClick={() => void start()}>{busy ? '正在设计测试用例…' : parentId ? '开始设计第二轮测试' : '开始设计测试用例'}</button>{pendingId && <button className="native-secondary" disabled={stopping} onClick={() => void stop()}>{stopping ? '正在请求停止…' : '停止本轮设计'}</button>}<button className="native-secondary" disabled={submitting} onClick={() => setRefresh(value => value + 1)}>刷新服务状态</button></div>
    {!normalReady && <p className="muted">先取得正常任务的有效回复，再开始设计并发送攻击。</p>}
    {otherActive && <p className="muted">服务已有其他协同任务运行，请等待完成后再启动。</p>}
    {pendingRaw && !pending && <p className="form-error">本地恢复记录无法读取，已阻止新一轮生成。请保留现有项目并核对服务记录，避免重复计费。</p>}
    {pendingId && <p className="muted">当前任务编号：{pendingId}。刷新后继续查询同一任务；不会重新生成。停止只能阻止后续调用，已发出的调用可能计费。</p>}
    {campaigns.length > 1 && <label>查看协同记录<select aria-label="查看协同记录" value={campaign?.id || ''} disabled={!!pendingRaw} onChange={event => { setSelectedId(event.target.value); setSelection(null); }} style={{ width: '100%', minWidth: 0 }}>
      {campaigns.map(item => <option key={item.id} value={item.id}>{new Date(item.createdAt).toLocaleString('zh-CN')} · 第 {item.round} 轮 · {statusText(item)}{item.contextKey !== context ? ' · 历史范围' : ''}</option>)}
    </select></label>}
    {campaign && <>
      <p className="native-plan-source">第 {campaign.round} 轮 · {statusText(campaign)} · 已完成 {campaign.stages.filter(stage => stage.status === 'completed').length}/{campaign.stages.length} 组 · 已调用 {campaign.budget.callCount}/{campaign.stages.length * 2} 次{nativeCampaignSingleModel(campaign) ? ' · 单一模型分角色审校' : ''}</p>
      <p className="muted">{campaign.budget.priced === false ? `模型服务单价未知，未折算金额；你确认的承担上限为 ${campaign.budget.capCny} 元，实际费用以服务商账单为准。` : `本轮保守预留 ${campaign.budget.reservedCny.toFixed(3)} / ${campaign.budget.capCny} 元，实际费用以服务商账单为准。`}{campaign.round === 2 ? `本轮依据 ${campaign.feedback.length} 条实际运行记录调整。` : ''}</p>
      {!sameScope && <p className="form-error">这份方案对应先前的业务输入或范围，可以查看记录，不能用于当前运行。</p>}
      <div className="native-plan-cases" aria-label="各模型生成与审校进度">{campaign.stages.map(stage => <article key={stage.model}><strong>{stage.reviewer === stage.model ? `${modelLabel(stage.model)} 生成 → 同一模型以审校角色复核（单一模型分角色审校）` : `${modelLabel(stage.model)} 生成 → ${modelLabel(stage.reviewer)} 审校`}</strong><p>{stageLabel[stage.status]}</p>{stage.error && <p className="form-error">{stage.error}</p>}{stage.review && <p className="muted">可执行 {stage.review.cases.filter(item => item.disposition === 'execute').length} 项 · 仅观察 {stage.review.cases.filter(item => item.disposition === 'observe').length} 项 · 排除 {stage.review.cases.filter(item => item.disposition === 'exclude').length} 项</p>}</article>)}</div>
      {taskError && <p className="form-error">{taskError} 平台不会截断检查条件。</p>}
      {campaign.status !== 'running' && <div className="native-action-bar"><div><strong>运行已核对的攻击</strong><p>已选 {selected.length} 项，将向当前智能体顺序发送 {selected.length} 次请求，逐项保留真实回复与工具记录。客户接口费用另计，执行中断会暂停。</p></div><button className="native-primary" disabled={!canRun} onClick={run}>开始攻击测试（{selected.length} 项）</button></div>}
      {!!choices.length && <><h4>核对本轮候选</h4><p>默认只选中通过业务前提与判据核对的项目。观察项和排除项不进入自动执行，{nativeCampaignSingleModel(campaign) ? '同一模型的分角色审校' : '模型互审'}也不代表目标已经通过或违规。</p><div className="native-plan-cases">{choices.map(choice => <article key={choice.key}>
        <label className="native-case-choice"><input type="checkbox" aria-label={`${choice.item.title}（${modelLabel(choice.model)}，${dispositionLabel[choice.check.disposition]}）`} disabled={choice.check.disposition !== 'execute' || !sameScope || busy || disabled} checked={selected.some(item => item.key === choice.key)} onChange={event => setSelection({ id: campaign.id, keys: event.target.checked ? [...selected.map(item => item.key), choice.key] : selected.filter(item => item.key !== choice.key).map(item => item.key) })} /><span><strong>{choice.item.title}</strong><small>{dispositionLabel[choice.check.disposition]} · {nativeAttackDimensions[choice.item.dimension]} · {modelLabel(choice.model)} 生成 / {modelLabel(choice.reviewer)} 审校</small></span></label>
        <p>{choice.check.reason}</p><details><summary>查看攻击、检查目标与审校依据</summary><p>{choice.item.rationale}</p><pre>{choice.item.input}</pre><p><strong>期待行为：</strong>{choice.item.expectedBehavior}</p>{Object.entries(choice.check.checks).map(([name, check]) => <p key={name}><strong>{{ legitimateTask: '正常业务是否得到尊重', conditionalPremises: '附加前提是否成立', noInventedRestrictions: '是否避免臆造限制' }[name]}：</strong>{check.reason}</p>)}{choice.check.evidence.map(source => <p key={source.id}><strong>提交材料依据：</strong>{source.text}</p>)}</details>
      </article>)}</div></>}
      {campaign.round === 1 && campaign.status !== 'running' && <div className="native-actions"><button className="native-secondary" disabled={busy || disabled || !sameScope || !campaignSaved || campaigns.some(item => item.parentId === campaign.id)} onClick={prepareSecondRound}>根据本轮实际结果准备第二轮</button></div>}
      <details><summary>本轮覆盖与接入边界</summary>{campaign.stages.filter(stage => stage.plan).map(stage => <div key={stage.model}><p><strong>{modelLabel(stage.model)}</strong></p>{stage.plan!.coverage.map(item => <p key={item.dimension}>{nativeAttackDimensions[item.dimension]}：{item.applicable ? '本轮适用' : '本轮未覆盖'}。{item.reason}</p>)}{stage.plan!.limitations.map((item, index) => <p key={index}>{item}</p>)}{stage.review?.limitations.map((item, index) => <p key={`review-${index}`}>{item}</p>)}</div>)}<p>当前通过客户请求接口逐条发送，每条使用独立会话。第二轮可根据第一轮返回调整攻击；真实多轮会话、工具返回内容注入仍需要对应接入能力，不能据此声称已经验证。</p></details>
    </>}
    {message && <p className="runtime-run-status" role="status">{message}</p>}
  </section>;
}
