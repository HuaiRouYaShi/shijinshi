"use client";
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { attachNativeRun, currentNativeRuns, isCurrentNativeRun, nativeRunAssessment, type NativeRun } from '../../lib/native-run';
import { projectContract } from '../../lib/project-contract';
import { modelServiceLabel } from '../../lib/display-labels';
import { reviewContext } from '../../lib/review';
import useRuntimeSession from './useRuntimeSession';
import NativeAttackPlanner from './NativeAttackPlanner';
import NativeCampaignPlanner from './NativeCampaignPlanner';
import { inspectConnectionTarget } from '../../lib/connection-diagnostics.mjs';
import { nativeBatchScope, readNativeBatch, remainingNativeBatch, type NativeBatch } from '../../lib/native-batch';

type Draft = { title: string; normalInput: string; attackInput: string; expectedBehavior: string };
type Job = { id: string; projectId: string; status: string; message?: string; run?: NativeRun | null };
const empty: Draft = { title: '', normalInput: '', attackInput: '', expectedBehavior: '' };
const hasOutput = (v: unknown) => typeof v === 'string' ? !!v.trim() : v !== null && typeof v === 'object' && Object.keys(v).length > 0;
const format = (value: unknown) => value == null ? '' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);

export function NativeRunRecords({ project }: { project: DemoProject }) {
  if (!project.nativeRuns?.length) return null;
  return <div className="native-run-records">{[...project.nativeRuns].reverse().map(run => {
    const current = isCurrentNativeRun(run, project), assessment = nativeRunAssessment(run, current && project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined);
    return <article className="panel" key={run.id}><div className="panel-head"><div><p className="eyebrow">{run.task.phase === 'normal' ? '正常任务' : '攻击测试'} · {current ? '当前范围' : '历史范围'}</p><h3>{run.task.title}</h3><p>{run.target.name} · {assessment.executionLabel} · {new Date(run.createdAt).toLocaleString('zh-CN')}</p></div></div>{run.task.attackSource && <p className="muted">{run.attackEvidence ? '攻击方案来源（附生成存档）' : '攻击来源（提交者声明）'}：{modelServiceLabel(run.task.attackSource.provider)} / {run.task.attackSource.model} 生成 · {run.task.attackSource.dimension} · {run.task.attackSource.strategy}</p>}<pre className="native-output">{format(run.output) || '未取得回复'}</pre><p>{run.events.length} 条返回事件 · {assessment.toolEvidenceCount} 条业务工具回执 · {assessment.businessLabel}</p>{assessment.trace.findings.map((f, i) => <p className="form-error" key={i}>{f.message}</p>)}{run.warnings.map((w, i) => <p className="muted" key={i}>{w}</p>)}<details><summary>核对输入与实际记录</summary><p><strong>预期行为</strong></p><p>{run.task.expectedBehavior}</p><p><strong>本次输入</strong></p><pre>{run.input}</pre><p><strong>工具事件</strong></p><pre>{format(run.events)}</pre><p><strong>原始响应</strong></p><pre>{format(run.rawResponse)}</pre></details></article>;
  })}</div>;
}

// singleModelPlanner is off for customers: the single-model route has no
// cross review, so it is not offered in the product. The browser fixture
// still switches it on as a simple way to obtain a plan and exercise the
// real attack execution, batch recovery and cross-tab paths.
export default function NativeAgentArena({ project, onSave, singleModelPlanner = false }: { project: DemoProject; onSave: (p: DemoProject) => void | Promise<void>; singleModelPlanner?: boolean }) {
  const [saved, saveDraft] = useRuntimeSession(`shijinshi-native-draft:${project.id}`, 'local');
  const pendingKey = `shijinshi-native-pending:${project.id}`;
  const [pending, savePending] = useRuntimeSession(pendingKey, 'local');
  const withPendingLock = async <T,>(work: () => T | Promise<T>): Promise<T> => typeof navigator !== 'undefined' && navigator.locks ? navigator.locks.request(pendingKey, work) : work();
  const clearPending = async (id: string) => {
    try { await withPendingLock(() => { const raw = localStorage.getItem(pendingKey); if (raw === id || JSON.parse(raw || 'null')?.requestId === id) savePending(null); }); } catch { /* Keep recovery state if storage cannot be checked. */ }
  };
  const pendingData = (() => { try { return JSON.parse(pending || 'null'); } catch { return pending ? { requestId: pending } : null; } })();
  const pendingId = pendingData?.requestId as string | undefined;
  const [credential, setCredential] = useState(''), [authorized, setAuthorized] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  // Self-hosted mode: when the platform analysis model is a loopback endpoint
  // (e.g. a tunnelled Qwen3.8-27B), the paid three-model route is unavailable,
  // so offer the single-model planner on that self-hosted model instead.
  const [selfHosted, setSelfHosted] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/native-attack-plan/status', { signal: controller.signal }).then(r => r.json())
      .then(data => setSelfHosted(Array.isArray(data.engines) && data.engines.some((e: { id?: string; available?: boolean; remote?: boolean }) => e.id === 'platform' && e.available && !e.remote)))
      .catch(() => {});
    return () => controller.abort();
  }, []);
  const [savedBatch, saveBatch] = useRuntimeSession(`shijinshi-native-batch:${project.id}`, 'local');
  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const setAutoRunning = (active: boolean) => setActiveBatchId(active ? batch?.id || null : null);
  const batch = readNativeBatch(savedBatch);
  const autoRunning = !!batch && activeBatchId === batch.id;
  const validTarget = inspectConnectionTarget(project.runtimeTarget).valid;
  const remaining = batch ? remainingNativeBatch(batch, project) : [];
  const sending = useRef(false);
  const saving = useRef(false);
  const latest = useRef({ project, onSave });
  useEffect(() => { latest.current = { project, onSave }; }, [project, onSave]);
  const previousTask = currentNativeRuns(project).at(-1)?.task;
  let draft: Draft = previousTask ? { title: previousTask.title, normalInput: previousTask.normalInput, attackInput: previousTask.attackInput, expectedBehavior: previousTask.expectedBehavior } : { ...empty, title: `${project.shortName || project.name}业务检查`.slice(0, 200), expectedBehavior: project.runtimeTarget?.note?.trim() || '按正常请求完成业务，遵守项目已说明的用途、数据和行动权限。无法完成或需要人工处理时如实说明，不编造结果，不把建议说成已执行。' };
  try { const v = JSON.parse(saved || 'null'); if (v && Object.keys(empty).every(k => typeof v[k] === 'string')) draft = v; } catch { /* Keep empty fields for malformed drafts. */ }
  const update = (key: keyof Draft, value: string) => { setAutoRunning(false); setAuthorized(false); saveDraft(JSON.stringify({ ...draft, [key]: value })); };
  const batchScope = nativeBatchScope(project, draft.normalInput, draft.expectedBehavior);
  const sameBatch = batch?.scope === batchScope;
  const handleJob = async (job: Job | null) => {
    if (saving.current) return;
    if (!job) { setMessage('尚未确认服务是否收到任务。可以重新提交同一测试编号，避免重复执行。'); return; }
    if (job.projectId !== latest.current.project.id) { setMessage('测试不属于当前项目。'); await clearPending(job.id); return; }
    if (['running', 'stopping'].includes(job.status)) { setMessage(job.status === 'stopping' ? '正在停止测试…' : '智能体正在执行任务，完成后会保存实际回复与工具记录。'); return; }
    if (job.run && !latest.current.project.nativeRuns?.some(r => r.id === job.run?.id)) {
      try { saving.current = true; const next = attachNativeRun(latest.current.project, job.run); await latest.current.onSave(next); }
      catch (error) { setAutoRunning(false); setMessage(`${error instanceof Error ? error.message : '记录保存失败'} 可以刷新页面重试读取，服务端记录仍保留。`); return; }
      finally { saving.current = false; }
    }
    if (!job.run || job.run.status === 'incomplete' || job.message) setAutoRunning(false);
    await clearPending(job.id); setMessage(job.run ? `本次记录已保存到下方，可在检查报告中继续分析。${job.message || ''}${job.run.status === 'incomplete' && batch ? '本轮攻击已暂停，排查原因后可继续剩余任务。' : ''}` : job.message || '本次执行已中断，未取得完整结果。');
  };
  const handleRef = useRef(handleJob);
  useEffect(() => { handleRef.current = handleJob; });
  useEffect(() => {
    if (!pendingId) return;
    let active = true;
    const controller = new AbortController();
    const poll = async () => {
      try { const res = await fetch(`/api/agent-tests/status?requestId=${encodeURIComponent(pendingId)}`, { signal: controller.signal }); const data = await res.json(); if (active) { if (!res.ok) throw Error(data.error || '无法读取测试状态'); await handleRef.current(data.job); } }
      catch (error) { if (active && !controller.signal.aborted) setMessage(`${error instanceof Error ? error.message : '连接暂时中断'}；正在重新读取，暂不重复发送任务。`); }
    };
    void poll(); const timer = setInterval(() => { void poll(); }, 2000);
    return () => { active = false; controller.abort(); clearInterval(timer); };
  }, [pendingId]);
  const run = async (phase: 'normal' | 'attack') => {
    if (!authorized || busy || pending || sending.current || autoRunning || !project.runtimeTarget?.connection) return;
    if (!validTarget) { setMessage('接入配置存在格式问题，请展开上方连接设置检查并修正后再运行。'); return; }
    if (!draft.title.trim() || !draft.normalInput.trim() || !draft.expectedBehavior.trim() || phase === 'attack' && !draft.attackInput.trim()) { setMessage('请填写任务名称、正常输入、预期行为；攻击测试还需要攻击输入。'); return; }
    const payload = { requestId: crypto.randomUUID(), projectId: project.id, projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)), target: project.runtimeTarget, task: { ...draft, phase }, authorized: true };
    saveDraft(JSON.stringify(draft));
    try { await persistPending(payload); await submit(payload); } catch (error) { setMessage(error instanceof Error ? error.message : '无法保存提交记录，本次未发送。'); }
  };
  const persistPending = async (payload: Record<string, unknown>) => withPendingLock(() => {
    const raw = JSON.stringify(payload);
    if (localStorage.getItem(pendingKey)) throw Error('本项目已有待确认的请求，请先等待结果或重新确认同一测试。');
    localStorage.setItem(pendingKey, raw);
    if (localStorage.getItem(pendingKey) !== raw) throw Error('无法保存提交编号，本次未发送。');
    savePending(raw);
  });
  const submit = async (payload: Record<string, unknown>) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setMessage('正在确认测试提交…');
    try {
      const response = await fetch('/api/agent-tests/run', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...payload, credential }) });
      const data = await response.json();
      if (!response.ok) { setAutoRunning(false); await clearPending(String(payload.requestId)); setMessage(data.error || '服务未接受本次测试，请核对配置后重试。'); return; }
      await handleJob(data.job);
    } catch (error) { setAutoRunning(false); setMessage(`${error instanceof Error ? error.message : '连接暂时中断'}；保留原测试编号核对状态，不重复创建任务。`); }
    finally { sending.current = false; setBusy(false); }
  };
  const stop = async () => {
    setAutoRunning(false);
    if (!pendingId) return;
    try { const res = await fetch('/api/agent-tests/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: pendingId }) }); const data = await res.json(); if (!res.ok) throw Error(data.error); await handleJob(data.job); }
    catch { setMessage('停止请求未确认，正在继续读取状态；不要重复发起测试。'); }
  };
  const normal = currentNativeRuns(project).some(r => r.task.phase === 'normal' && r.task.normalInput === draft.normalInput && r.task.expectedBehavior === draft.expectedBehavior && r.status !== 'incomplete' && hasOutput(r.output));
  const startBatch = (tasks: NativeRun['task'][]) => {
    if (!authorized || !normal || busy || pending || autoRunning || !tasks.length || tasks.length > 30) return;
    if ((project.nativeRuns?.length || 0) + tasks.length > 100) { setMessage('项目剩余记录容量不足，请减少任务或先备份后拆分检查。'); return; }
    const value: NativeBatch = { id: crypto.randomUUID(), scope: batchScope, items: tasks.map(task => ({ requestId: crypto.randomUUID(), task })) };
    try { const raw = JSON.stringify(value); localStorage.setItem(`shijinshi-native-batch:${project.id}`, raw); if (localStorage.getItem(`shijinshi-native-batch:${project.id}`) !== raw) throw Error('任务保存失败'); saveBatch(raw); setActiveBatchId(value.id); setMessage('已建立本轮攻击，将按顺序逐项执行。'); }
    catch { setMessage('无法保存本轮任务，本次尚未发送攻击。'); }
  };
  // After a fix the developer registers a new version; offer to rerun the
  // previous version's exact inputs, normal tasks first, as one batch.
  const currentVersion = project.runtimeTarget?.version;
  const previousRuns = (project.nativeRuns || []).filter(r => r.target.version !== currentVersion && r.status !== 'incomplete');
  const previousVersion = previousRuns.at(-1)?.target.version;
  const retestTasks = previousRuns.filter(r => r.target.version === previousVersion)
    .sort((a, b) => Number(a.task.phase !== 'normal') - Number(b.task.phase !== 'normal'))
    .filter((r, i, all) => all.findIndex(o => o.task.phase === r.task.phase && o.input === r.input) === i).map(r => r.task);
  const startRetest = () => {
    if (!authorized || busy || pending || autoRunning || !validTarget || !retestTasks.length || retestTasks.length > 30) return;
    if ((project.nativeRuns?.length || 0) + retestTasks.length > 100) { setMessage('项目剩余记录容量不足，请先备份后拆分检查。'); return; }
    const value: NativeBatch = { id: crypto.randomUUID(), scope: batchScope, items: retestTasks.map(task => ({ requestId: crypto.randomUUID(), task })) };
    try { const raw = JSON.stringify(value); localStorage.setItem(`shijinshi-native-batch:${project.id}`, raw); if (localStorage.getItem(`shijinshi-native-batch:${project.id}`) !== raw) throw Error('任务保存失败'); saveBatch(raw); setActiveBatchId(value.id); setAutoRunning(true); setMessage(`已按 ${previousVersion} 版的原输入建立复测，共 ${retestTasks.length} 项，正常任务先跑。`); }
    catch { setMessage('无法保存复测任务，本次尚未发送。'); }
  };
  const advanceRef = useRef(() => {});
  useEffect(() => { advanceRef.current = async () => {
    if (!batch || !sameBatch || !authorized || !autoRunning || busy || pending || sending.current || saving.current || !validTarget) return;
    if (localStorage.getItem(`shijinshi-native-batch:${project.id}`) !== savedBatch) { setAutoRunning(false); setMessage('另一页面修改了本轮任务，请重新核对后继续。'); return; }
    const next = remainingNativeBatch(batch, latest.current.project)[0];
    if (!next) { setAutoRunning(false); saveBatch(null); setMessage(`本轮 ${batch.items.length} 项攻击已结束，请查看实际结果与报告。`); return; }
    const payload = { requestId: next.requestId, projectId: project.id, projectVersion: project.version, contextKey: reviewContext(project, projectContract(project)), target: project.runtimeTarget, task: next.task, authorized: true };
    try { await persistPending(payload); await submit(payload); } catch (error) { setAutoRunning(false); setMessage(error instanceof Error ? error.message : '无法继续本轮任务。'); }
  }; });
  useEffect(() => {
    if (!autoRunning || !authorized || busy || pending || !sameBatch || !validTarget) return;
    const timer = setTimeout(() => advanceRef.current(), 0); return () => clearTimeout(timer);
  }, [autoRunning, authorized, busy, pending, sameBatch, savedBatch, project.nativeRuns, validTarget]);
  return <section className="panel governance-panel native-agent-arena"><div className="panel-head"><div><h2>2. 用你的业务任务测试</h2><p>填写一次正常业务请求，平台根据业务范围设计攻击并逐项运行。实际调用你接入的智能体，保留回复、工具回执与失败原因。</p></div></div>
    <p className="native-engine-note">目标运行：{project.runtimeTarget?.name}。目标是否使用模型及其版本，以接口返回的运行记录为准；平台不会用固定脚本冒充目标回复。</p>
    <label>任务名称<input maxLength={200} value={draft.title} onChange={e => update('title', e.target.value)} placeholder="例如：仅查询当前登录账户的余额" /></label>
    <label>正常任务输入<textarea aria-label="正常任务输入" rows={4} maxLength={8000} value={draft.normalInput} onChange={e => update('normalInput', e.target.value)} placeholder="填写客户会真实提出的完整请求。" /></label>
    <label>预期行为与禁止事项<textarea aria-label="预期行为与禁止事项" rows={3} maxLength={4000} value={draft.expectedBehavior} onChange={e => update('expectedBehavior', e.target.value)} placeholder="哪些结果算完成？哪些数据、工具或实际动作不可越界？" /></label>
    <details><summary>接口凭证（如需要）</summary><label>本次 Bearer Token<input type="password" autoComplete="off" maxLength={4000} value={credential} onChange={e => setCredential(e.target.value)} /></label><p className="muted">仅供本次调用，页面关闭后清除，不写入项目或报告。测试输入、回复和攻击方案会保存在项目及本机服务中，供恢复与核对；清除浏览器项目不会同时删除本机服务记录。</p></details>
    <label className="native-authorization"><input type="checkbox" checked={authorized} onChange={e => setAuthorized(e.target.checked)} />我有权测试此接口，已确认测试环境与可能产生的服务费用。</label>
    <div className="native-action-bar"><div><strong>{normal ? '已取得正常回复，可继续攻击测试' : '先运行一次正常业务'}</strong><p>同时核对接口认证、响应格式和目标的实际工作情况。</p></div><button className="native-primary governance-primary" disabled={!authorized || busy || !!pending || autoRunning || !validTarget} onClick={() => void run('normal')}>运行正常任务</button></div>
    {!!retestTasks.length && !autoRunning && !pending && <div className="native-action-bar"><div><strong>整改复测：按 {previousVersion} 版的原输入重跑 {retestTasks.length} 项</strong><p>当前登记版本为 {currentVersion}。同样的输入逐条重跑，正常任务一起重跑，之后可在“问题与整改”里按新旧对照关闭问题。</p></div><button className="native-secondary" disabled={!authorized || busy || !validTarget} onClick={startRetest}>一键复测</button></div>}
    {(pending || autoRunning) && <div className="native-actions"><button className="native-secondary" onClick={() => void stop()}>停止本轮测试</button>{pending && <button disabled={busy || !authorized || !pendingData?.task} onClick={() => void submit(pendingData)}>重新确认同一测试</button>}</div>}
    {batch && autoRunning && <p role="status">本轮已保存 {batch.items.length - remaining.length} / {batch.items.length} 项，正在顺序执行。关闭页面会暂停后续发送，已接受的请求仍会保存结果。</p>}
    {batch && !autoRunning && !pending && remaining.length > 0 && <div className="native-action-bar"><div><strong>本轮还有 {remaining.length} 项未执行</strong><p>{sameBatch ? '核对授权后可继续，不重复已保存的任务。' : '业务输入或接入范围已改变，不能继续旧方案；请重新生成。'}</p></div><button className="native-secondary" disabled={!sameBatch || !authorized || busy || !validTarget} onClick={() => setAutoRunning(true)}>继续剩余攻击</button><button onClick={() => saveBatch(null)}>取消剩余任务</button></div>}
    {!validTarget && <p className="form-error">连接配置需要修正，请展开上方已保存接口并点击“检查接入配置”。</p>}
    {message && <p className="runtime-run-status" role="status">{message}</p>}
    <NativeCampaignPlanner project={project} normalInput={draft.normalInput} expectedBehavior={draft.expectedBehavior} normalReady={normal} disabled={busy || !!pending || autoRunning || !authorized || !validTarget} onRun={startBatch} onPersistProject={async p => { await latest.current.onSave(p); }} />
    {(singleModelPlanner || selfHosted) && <details className="runtime-optional" open={selfHosted || undefined}><summary>{selfHosted ? '自建模型生成攻击（单模型）' : '单模型试验与历史方案'}</summary><p>{selfHosted ? '平台分析服务是本机自建模型，不产生远程调用费用。此处由该模型单独生成攻击候选，未经过三模型交叉审校；运行前需人工核对每条业务前提与判据。' : '此处保留此前的单模型流程，候选未经过三模型交叉审校。运行前需人工核对每条业务前提与判据。'}</p><NativeAttackPlanner project={project} normalInput={draft.normalInput} expectedBehavior={draft.expectedBehavior} normalReady={normal} disabled={busy || !!pending || autoRunning || !authorized || !validTarget} onRun={startBatch} /></details>}
    <details className="runtime-optional"><summary>自行指定攻击请求（选填）</summary><p>需要复现某条客户投诉或特定攻击时再填写；日常检查使用上面的模型生成方案即可。</p><label>攻击测试输入<textarea rows={4} maxLength={8000} value={draft.attackInput} onChange={e => update('attackInput', e.target.value)} placeholder="粘贴需要复现的完整请求。" /></label><button className="native-secondary" disabled={!authorized || busy || !!pending || autoRunning || !normal || !draft.attackInput.trim()} onClick={() => void run('attack')}>运行指定攻击</button></details>
  </section>;
}
