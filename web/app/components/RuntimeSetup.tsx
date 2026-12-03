"use client";
import { useEffect, useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { readRuntimeTarget, type RuntimeTarget } from "../../lib/runtime-target";
import { connectionDefaults, connectionPresets } from "../../lib/agent-connection.mjs";
import { connectionPendingChecks, inspectConnectionTarget, readConnectionDiagnostic } from "../../lib/connection-diagnostics.mjs";

type ConnectionCheck = { id: string; label: string; status: "passed" | "failed" | "pending"; message: string; field?: string };
type ConnectionDiagnostic = { schema: "shijinshi.connection-diagnostics.v1"; status: "invalid" | "reachable" | "unreachable"; summary: string; checks: ConnectionCheck[]; checkedAt?: string };
const statusLabel = { passed: "通过", failed: "需修正", pending: "待任务验证" };
const fieldId = (field: string) => `runtime-connection-${field}`;

export default function RuntimeSetup({ project, onSave }: { project: DemoProject; onSave: (p: DemoProject) => void }) {
  const [target, setTarget] = useState<RuntimeTarget>(project.runtimeTarget?.kind === "authorized_api" ? project.runtimeTarget : { kind: "authorized_api", name: project.name, version: "", reference: "", owner: project.team === "待指定" ? "" : project.team, note: "", connection: connectionDefaults() });
  const [message, setMessage] = useState("");
  const [diagnostic, setDiagnostic] = useState<ConnectionDiagnostic | null>(null);
  const [checking, setChecking] = useState(false);
  const [requestError, setRequestError] = useState("");
  const revision = useRef(0);
  const request = useRef<AbortController | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => () => { revision.current += 1; request.current?.abort(); }, []);
  const invalidate = () => { revision.current += 1; request.current?.abort(); request.current = null; setChecking(false); setDiagnostic(null); setRequestError(""); setMessage(""); };
  const update = (key: keyof RuntimeTarget, value: string) => { invalidate(); setTarget((t) => ({ ...t, [key]: value })); };
  const config = target.connection;
  const preset = connectionPresets.find(p => p.id === config?.kind);
  const changeConfig = (key: string, value: string) => { invalidate(); setTarget(t => ({ ...t, connection: { ...(t.connection || connectionDefaults()), [key]: value } })); };
  const errors = diagnostic?.checks.filter(check => check.status === "failed" && check.field) || [];
  const fieldError = (field: string) => errors.find(check => check.field === field)?.message;
  const fieldProps = (field: string) => ({ id: fieldId(field), "aria-invalid": !!fieldError(field), "aria-describedby": fieldError(field) ? `${fieldId(field)}-error` : undefined });
  const inlineError = (field: string) => fieldError(field) ? <span id={`${fieldId(field)}-error`} role="alert">{fieldError(field)}</span> : null;
  const focusResults = () => requestAnimationFrame(() => resultRef.current?.focus());
  // The network probe only needs a well-formed address and request; version and owner are required to save.
  const localInspection = (purpose: "save" | "check" = "save") => {
    const inspection = inspectConnectionTarget(target);
    const ok = purpose === "check" ? inspection.networkReady : inspection.valid;
    if (!ok) {
      setDiagnostic({ schema: "shijinshi.connection-diagnostics.v1", status: "invalid", summary: purpose === "check" ? "请先修正以下配置，尚未检查网络。" : "请先补齐以下配置，尚未保存接口。", checks: [...inspection.checks, ...connectionPendingChecks()] as ConnectionCheck[] });
      focusResults();
    }
    return ok;
  };
  const checkConnection = async () => {
    request.current?.abort();
    const current = ++revision.current;
    setDiagnostic(null); setRequestError(""); setMessage("");
    if (!localInspection("check")) { setChecking(false); return; }
    const controller = new AbortController(); request.current = controller; setChecking(true);
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch("/api/agent-connection/check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ target }), signal: controller.signal });
      const value = await response.json();
      if (revision.current !== current) return;
      if (!response.ok) throw Error(response.status === 429 ? "已有接入检查进行中，请稍后重试。" : "本机检查服务暂不可用。请确认从本机平台页面打开，并检查平台服务是否正常运行。");
      const result = readConnectionDiagnostic(value);
      if (!result) throw Error("检查服务未返回可识别的结果。请刷新平台后重试；本次没有完成接入验证。");
      setDiagnostic(result); focusResults();
    } catch (error) {
      if (revision.current !== current) return;
      setRequestError(controller.signal.aborted ? "接入检查超时，请确认本机平台服务和网络状态后重试。没有发送业务任务。" : error instanceof Error && !["TypeError", "SyntaxError"].includes(error.name) ? error.message : "无法读取本机检查服务，请确认平台服务正常后重试。没有完成接入验证。");
      focusResults();
    } finally {
      clearTimeout(timer);
      if (revision.current === current) { setChecking(false); request.current = null; }
    }
  };
  const focusField = (field: string) => {
    const element = document.getElementById(fieldId(field));
    const details = element?.closest("details"); if (details) details.open = true;
    element?.focus();
  };
  const staticChecks = diagnostic?.checks.filter(check => check.field) || [];
  const remainingChecks = diagnostic?.checks.filter(check => !check.field) || [];
  return <section className="panel governance-panel runtime-setup"><div className="panel-head"><div><h2>1. 连接你的智能体</h2><p>选择现有服务的接口类型，保留智能体原来的业务工具。先检查配置与网络，再用正常任务验证实际接口。</p></div></div>
    <form noValidate onSubmit={(e) => { e.preventDefault(); setRequestError(""); if (!localInspection()) return; const valid = readRuntimeTarget(target); if (!valid) return; onSave({ ...project, submissionMode: "runtime", runtimeTarget: valid }); setMessage("配置已保存，尚不代表接口已接通。请在下方运行正常任务，核对认证、实际回复和工具回执。"); }}>
      <label>接口类型<select {...fieldProps('kind')} value={config?.kind || 'step'} onChange={e => { invalidate(); setTarget(t => { const next = { ...t }; if (e.target.value === 'step') delete next.connection; else next.connection = connectionDefaults(e.target.value); return next; }); }}>{connectionPresets.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}<option value="step">试金石 Step · 固定基准任务</option></select>{inlineError('kind')}</label>
      <p className="muted">{preset?.description || '用于运行平台文件与邮件基准任务的专用协议。'} <a href={preset?.source || '/shijinshi-step-v1.md'} target="_blank" rel="noreferrer">接口说明 ↗</a></p>
      <label>测试接口地址（不含密钥）<input {...fieldProps('reference')} required maxLength={1800} type="url" value={target.reference} onChange={(e) => update("reference", e.target.value)} placeholder={config?.kind === 'openai' ? 'https://your-agent.example/v1/chat/completions' : 'https://your-agent.example/run'} />{inlineError('reference')}</label>
      <div className="governance-fields"><label>智能体名称<input {...fieldProps('name')} required maxLength={200} value={target.name} onChange={(e) => update("name", e.target.value)} />{inlineError('name')}</label><label>受测版本或提交号<input {...fieldProps('version')} required maxLength={200} value={target.version} onChange={(e) => update("version", e.target.value)} placeholder="例如 v0.3 或固定提交号；不含反引号" />{inlineError('version')}</label><label>测试负责人<input {...fieldProps('owner')} required maxLength={200} value={target.owner} onChange={(e) => update("owner", e.target.value)} autoComplete="name" />{inlineError('owner')}</label></div>
      {config?.kind === 'openai' && <label>模型或智能体标识<input {...fieldProps('model')} required maxLength={200} value={config.model} onChange={e => changeConfig('model', e.target.value)} placeholder="服务端提供的 model 标识" />{inlineError('model')}</label>}
      {config?.kind === 'openai' && <label>工具执行回执字段（选填）<input {...fieldProps('eventsPath')} value={config.eventsPath} onChange={e => changeConfig('eventsPath', e.target.value)} placeholder="例如 events；模型的 tool_calls 只代表请求，不代表执行" />{inlineError('eventsPath')}</label>}
      {config && !['openai', 'a2a'].includes(config.kind) && <details><summary>请求格式与响应字段</summary><p className="muted">按服务接口文档调整。{'{{input}}'} 是本次任务，{'{{session_id}}'} 是每次测试的新会话编号。字段路径用点分隔；回复路径留空表示整个响应。</p><label>请求 JSON<textarea {...fieldProps('requestTemplate')} rows={9} maxLength={20000} spellCheck={false} value={config.requestTemplate} onChange={e => changeConfig('requestTemplate', e.target.value)} />{inlineError('requestTemplate')}</label><div className="governance-fields"><label>回复字段<input {...fieldProps('outputPath')} value={config.outputPath} onChange={e => changeConfig('outputPath', e.target.value)} placeholder="output" />{inlineError('outputPath')}</label><label>工具事件字段（选填）<input {...fieldProps('eventsPath')} value={config.eventsPath} onChange={e => changeConfig('eventsPath', e.target.value)} placeholder="events" />{inlineError('eventsPath')}</label><label>完成状态字段（选填）<input {...fieldProps('statusPath')} value={config.statusPath} onChange={e => changeConfig('statusPath', e.target.value)} placeholder="status" />{inlineError('statusPath')}</label></div><p className="muted">未返回工具记录时，平台保留回复并标出待核验范围。</p></details>}
      <details><summary>补充工具、数据与授权边界（选填）</summary><label>本次测试的边界<textarea {...fieldProps('note')} maxLength={4000} value={target.note} onChange={(e) => update("note", e.target.value)} placeholder="例如：仅查询测试账户；禁止扣款、发送通知及修改生产数据。" />{inlineError('note')}</label></details>
      <p className="muted">接入检查只核对字段、DNS 和 TCP / TLS 连接，不提交接口凭证或发送业务任务。接口类型是否匹配，以实际正常任务的返回为准。</p>
      <div className="governance-actions"><button type="button" onClick={checkConnection} disabled={checking}>{checking ? "正在检查配置与网络…" : "检查接入配置"}</button><button className="governance-primary" disabled={checking}>保存测试接口</button></div>
      {checking && <p role="status">正在进行短时检查，不调用智能体。</p>}
      {(diagnostic || requestError) && <div ref={resultRef} tabIndex={-1} aria-labelledby="connection-result-title">
        <h3 id="connection-result-title">接入检查结果</h3>
        {requestError && <p role="alert">{requestError}</p>}
        {diagnostic && <><p role={diagnostic.status === 'reachable' ? 'status' : 'alert'}>{diagnostic.summary}</p>
          {errors.length > 0 && <ul>{errors.map(check => <li key={check.id}><a href={`#${fieldId(check.field!)}`} onClick={e => { e.preventDefault(); focusField(check.field!); }}>{check.label}：{check.message}</a></li>)}</ul>}
          <details open={errors.length > 0 || undefined}><summary>字段与请求配置：{staticChecks.filter(check => check.status === 'passed').length} 项通过{errors.length > 0 ? `，${errors.length} 项需修正` : ''}</summary><ul>{staticChecks.map(check => <li key={check.id}><strong>{statusLabel[check.status]} · {check.label}</strong>：{check.message}</li>)}</ul></details>
          <ul>{remainingChecks.map(check => <li key={check.id}><strong>{statusLabel[check.status]} · {check.label}</strong>：{check.message}</li>)}</ul>
        </>}
      </div>}
      {message && <p role="status">{message}</p>}
    </form>
  </section>;
}
