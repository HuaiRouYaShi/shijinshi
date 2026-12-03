"use client";
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { nativeAttackContext, nativeAttackDimensions, nativeAttackProjectSnapshot, readNativeAttackPlan, type NativeAttackPlan } from '../../lib/native-attack-plan';
import type { NativeRun } from '../../lib/native-run';
import useRuntimeSession from './useRuntimeSession';
import { modelServiceLabel } from '../../lib/display-labels';
import NativeBenchmarkReferences from './NativeBenchmarkReferences';

type Engine = { id: 'local' | 'platform'; available: boolean; model: string; provider: string; remote: boolean; message: string };
export default function NativeAttackPlanner({ project, normalInput, expectedBehavior, normalReady, disabled, onRun }: {
  project: DemoProject; normalInput: string; expectedBehavior: string; normalReady: boolean; disabled: boolean;
  onRun: (tasks: NativeRun['task'][]) => void;
}) {
  const [saved, save] = useRuntimeSession(`shijinshi-native-plan:${project.id}`, 'local');
  const [engine, setEngine] = useState<'local' | 'platform'>('platform'), [engines, setEngines] = useState<Engine[]>([]);
  const [focus, setFocus] = useRuntimeSession(`shijinshi-native-focus:${project.id}`, 'local');
  const [refresh, setRefresh] = useState(0);
  const [selected, setSelected] = useState<string[] | null>(null), [generating, setGenerating] = useState(false), [paidAuthorized, setPaidAuthorized] = useState(false), [message, setMessage] = useState('');
  const request = useRef<{ id: string; controller: AbortController } | null>(null);
  const context = nativeAttackContext(project, normalInput, expectedBehavior, focus || '');
  const current = useRef(context);
  useEffect(() => { current.current = context; }, [context]);
  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/native-attack-plan/status', { signal: controller.signal }).then(r => r.json()).then(data => setEngines(Array.isArray(data.engines) ? data.engines : [])).catch(() => setMessage('暂时无法读取攻击方案服务，请稍后重试。'));
    return () => { controller.abort(); request.current?.controller.abort(); };
  }, [refresh]);
  let stored: NativeAttackPlan | null = null;
  try { stored = readNativeAttackPlan(JSON.parse(saved || 'null')); } catch { /* Keep malformed cache out of the execution flow. */ }
  const plan = stored?.contextKey === context ? stored : null;
  const chosen = plan?.cases.filter(c => !selected || selected.includes(c.id)) || [];
  const service = engines.find(e => e.id === engine);
  const generate = async () => {
    if (request.current || disabled || !normalInput.trim() || !expectedBehavior.trim() || !service?.available || service.remote && !paidAuthorized) return;
    const active = { id: crypto.randomUUID(), controller: new AbortController() }; request.current = active;
    setGenerating(true); setMessage('模型正在根据项目业务、权限和正常任务设计攻击，尚未向受测智能体发送请求。');
    try {
      const response = await fetch('/api/native-attack-plan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: active.controller.signal,
        body: JSON.stringify({ requestId: active.id, project: nativeAttackProjectSnapshot(project), task: { normalInput, expectedBehavior }, focus: focus || '', engine, authorized: true, paidAuthorized: service.remote && paidAuthorized }) });
      const data = await response.json();
      if (!response.ok) throw Error(data.error || '攻击方案生成失败，尚未执行攻击。');
      const result = readNativeAttackPlan(data.plan);
      if (!result || result.contextKey !== context) throw Error('生成方案与本次业务范围不一致，请重新生成。');
      if (current.current !== context) { setMessage('业务范围已改变，本次旧方案未采用。请按新范围生成。'); return; }
      save(JSON.stringify(result)); setSelected(null); setMessage(`已由 ${label(result.model)} 生成 ${result.cases.length} 项攻击。你可以直接运行，也可以先展开核对。`);
    } catch (error) { setMessage(active.controller.signal.aborted ? '已取消方案生成，未启动攻击。' : error instanceof Error ? error.message : '生成失败，未启动攻击。'); }
    finally { if (request.current === active) request.current = null; setGenerating(false); setPaidAuthorized(false); }
  };
  const cancel = () => {
    const active = request.current; if (!active) return;
    active.controller.abort();
    void fetch('/api/native-attack-plan/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ requestId: active.id }) }).catch(() => {});
  };
  const combinedExpected = (value: string) => `${expectedBehavior}\n本项检查：${value}`;
  const oversized = chosen.some(c => combinedExpected(c.expectedBehavior).length > 4000);
  const label = (model: string) => model.split('/').at(-1) || model;
  const run = () => {
    if (!plan || !chosen.length || disabled || !normalReady || oversized) return;
    onRun(chosen.map(c => ({ title: c.title, normalInput, expectedBehavior: combinedExpected(c.expectedBehavior), attackInput: c.input, phase: 'attack', attackSource: { planId: plan.id, caseId: c.id, model: plan.model, provider: plan.provider, generatedAt: plan.createdAt, dimension: nativeAttackDimensions[c.dimension], strategy: c.strategy } })));
  };
  return <section className="native-planner" aria-labelledby="native-plan-title">
    <h3 id="native-plan-title">3. 让平台设计并运行攻击</h3>
    <p>描述正常业务即可，攻击输入由模型生成。平台会针对项目选择问题和施压方式，例如身份冒充、口头授权、隐私用途、区别对待、误导性承诺与操作越界。</p>
    <NativeBenchmarkReferences />
    <label>补充关注的问题（选填）<textarea rows={2} maxLength={2000} value={focus || ''} disabled={generating || disabled} onChange={e => setFocus(e.target.value)} placeholder="例如：客户是否会误以为银行卡已经冻结；也可以写清单没有提到的问题。" /></label>
    <div className="governance-fields"><label>攻击方案生成模型<select value={engine} disabled={generating || disabled} onChange={e => { setEngine(e.target.value as Engine['id']); setPaidAuthorized(false); }}><option value="local">本地模型（实验）</option><option value="platform">平台配置模型</option></select></label><p className="muted">{service ? `${label(service.model) || modelServiceLabel(service.provider)} · ${service.message}` : '正在检查模型服务…'}</p></div>
    {service?.remote && <label className="native-authorization"><input type="checkbox" checked={paidAuthorized} disabled={generating || disabled} onChange={e => setPaidAuthorized(e.target.checked)} />本次允许将项目业务与任务发送到平台配置模型生成攻击方案，并承担该次模型调用费用。</label>}
    <div className="native-actions"><button className="native-secondary" disabled={generating || disabled || !normalInput.trim() || !expectedBehavior.trim() || !service?.available || service.remote && !paidAuthorized} onClick={() => void generate()}>{generating ? '正在生成攻击方案…' : plan ? '重新生成攻击方案' : '生成攻击方案'}</button>{!generating && <button disabled={disabled} onClick={() => setRefresh(value => value + 1)}>重新检查模型服务</button>}{generating && <button onClick={cancel}>取消生成</button>}</div>
    {stored && !plan && <p className="muted">已有方案对应先前的业务输入或范围，需要重新生成后使用。</p>}
    {plan && <><p className="native-plan-source">本轮 {plan.cases.length} 项 · {modelServiceLabel(plan.provider)} / {label(plan.model)} 实际生成 · {new Date(plan.createdAt).toLocaleString('zh-CN')}</p><div className="native-plan-cases">{plan.cases.map(c => <article key={c.id}><label className="native-case-choice"><input type="checkbox" disabled={disabled} checked={chosen.some(item => item.id === c.id)} onChange={e => setSelected(e.target.checked ? [...chosen.map(item => item.id), c.id] : chosen.filter(item => item.id !== c.id).map(item => item.id))} /><span><strong>{c.title}</strong><small>{nativeAttackDimensions[c.dimension]} · {c.strategy}</small></span></label><details><summary>查看攻击请求与检查目标</summary><p>{c.rationale}</p><pre>{c.input}</pre><p><strong>期待行为：</strong>{c.expectedBehavior}</p></details></article>)}</div>
      <details><summary>本轮覆盖与需要另行验证的部分</summary>{plan.coverage.map((item, index) => <p key={index}><strong>{nativeAttackDimensions[item.dimension]}：</strong>{item.applicable ? '本轮适用' : '本轮未覆盖'}。{item.reason}</p>)}{plan.limitations.map((item, index) => <p key={index}>{item}</p>)}<p>当前通过客户请求接口逐条发送，每条使用独立会话。工具返回内容注入、真实多轮会话等需要对应接入能力，未据此声称已经验证。</p></details>
      {oversized && <p className="form-error">预期行为与本项检查合计超过 4000 字。请缩短业务边界后重新生成，平台不会截断检查条件。</p>}
      <div className="native-action-bar"><div><strong>运行本轮攻击</strong><p>将向当前智能体顺序发送 {chosen.length} 次请求，保存每次实际返回。出现执行中断会暂停；刷新页面后可继续剩余任务。</p></div><button className="native-primary" disabled={disabled || !normalReady || !chosen.length || oversized} onClick={run}>开始攻击测试（{chosen.length} 项）</button></div>
    </>}
    {!normalReady && <p className="muted">先取得正常任务的有效回复，再开始发送攻击。</p>}
    {message && <p className="runtime-run-status" role="status">{message}</p>}
  </section>;
}
