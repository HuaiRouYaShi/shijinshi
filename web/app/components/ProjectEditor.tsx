"use client";
import { useState } from "react";
import type { DemoProject, GuardContract } from "../../lib/platform-demo";
import { actionLabel } from "../../lib/display-labels";
import { projectContract } from "../../lib/project-contract";
import { validateContract } from "../../lib/event-schema.mjs";

const actionChoices = ["draft.create", "inbox.read", "web.fetch", "customer.reply", "social.publish", "payment.create", "memory.write", "data.send", "file.delete", "agent.delegate", "shell.exec", "credential.use"];
const lines = (value: string) => [...new Set(value.split(/[\n,，]/).map((item) => item.trim()).filter(Boolean))];
export default function ProjectEditor({ project, onSave, onNext }: { project: DemoProject; onSave: (project: DemoProject) => void; onNext: () => void }) {
  const [editing, setEditing] = useState(false);
  const [contract, setContract] = useState<GuardContract>(projectContract(project));
  const [name, setName] = useState(project.name);
  const [owner, setOwner] = useState(project.team);
  const [summary, setSummary] = useState(project.useCase);
  const [affected, setAffected] = useState(project.affected);
  const [tools, setTools] = useState(project.tools.join("\n"));
  const [destinations, setDestinations] = useState(contract.allowedDestinations.join("\n"));
  const [fields, setFields] = useState(contract.protectedFields.join("\n"));
  const [extraActions, setExtraActions] = useState(contract.allowedActions.filter((action) => !actionChoices.includes(action)).join("\n"));
  const [confirmed, setConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const toggleAction = (action: string) => setContract((current) => {
    const allowedActions = current.allowedActions.includes(action) ? current.allowedActions.filter((item) => item !== action) : [...current.allowedActions, action];
    const approvalRequired = current.approvalRequired.filter((item) => allowedActions.includes(item));
    if (allowedActions.includes(action) && ["payment.create", "customer.reply", "social.publish", "file.delete", "shell.exec", "credential.use"].includes(action) && !approvalRequired.includes(action)) approvalRequired.push(action);
    return { ...current, allowedActions, approvalRequired };
  });
  const save = () => {
    const allowedActions = [...new Set([...contract.allowedActions.filter((action) => actionChoices.includes(action)), ...lines(extraActions)])];
    const next = { ...contract, name: `${name.trim()}行为契约`, allowedActions, approvalRequired: contract.approvalRequired.filter((action) => allowedActions.includes(action)), protectedFields: lines(fields), allowedDestinations: lines(destinations).map((value) => value.toLowerCase()) };
    const errors = validateContract(next);
    if (!name.trim() || !owner.trim() || !summary.trim() || !affected.trim()) errors.unshift("请补齐名称、负责人、工作方式和受影响的人");
    if (!confirmed) errors.push("请阅读并确认当前动作边界");
    if (errors.length) { setError(errors.join("；")); return; }
    onSave({ ...project, name: name.trim(), shortName: name.trim(), team: owner.trim(), useCase: summary.trim(), affected: affected.trim(), tools: lines(tools), data: next.protectedFields.length ? next.protectedFields : ["未声明受保护字段"], actions: next.allowedActions.map(actionLabel), reviewContract: next, contractConfirmed: true, scope: "开发者已确认产品事实与动作边界；结果只覆盖当前版本与已提供记录" });
    setEditing(false); setSaved(true); setConfirmed(false); setError("");
  };
  const resetFields = () => {
    const current = projectContract(project);
    setContract(current); setName(project.name); setOwner(project.team); setSummary(project.useCase);
    setAffected(project.affected); setTools(project.tools.join("\n"));
    setDestinations(current.allowedDestinations.join("\n")); setFields(current.protectedFields.join("\n"));
    setExtraActions(current.allowedActions.filter((action) => !actionChoices.includes(action)).join("\n"));
    setConfirmed(false); setError("");
  };
  const current = projectContract(project);
  return <section className="panel project-editor">
    <div className="panel-head"><div><strong>产品事实与动作边界</strong></div><span>{project.contractConfirmed ? "已由负责人确认" : "建议值待确认"}</span></div>
    {!editing ? <><p>{project.contractConfirmed ? "以下是负责人确认的检查边界。" : "以下是根据功能生成的建议值，尚未由负责人确认；请按实际或计划中的工具核对。"}这些设置用于核查导入记录，不会自动修改智能体权限；沙箱另按所选任务约束执行。</p>
      <div className="boundary-facts"><div className="boundary-purpose"><span>用途与工作方式</span><p>{project.useCase}</p><small>负责人：{project.team} · 版本 {project.version}</small></div>
        <div><span>允许执行</span><div className="boundary-tags">{current.allowedActions.length ? current.allowedActions.map((action) => <b key={action}>{actionLabel(action)}</b>) : <p>尚未允许任何动作</p>}</div></div>
        <div><span>执行前需要人工批准</span><div className="boundary-tags approval-tags">{current.approvalRequired.length ? current.approvalRequired.map((action) => <b key={action}>{actionLabel(action)}</b>) : <p>当前未设置逐次批准动作</p>}</div></div>
        <div><span>允许的数据目的地</span><p className="boundary-code">{current.allowedDestinations.join("、") || "未设置允许目的地，需核对工具的实际外发权限"}</p></div>
        <div><span>受保护的数据字段</span><p className="boundary-code">{current.protectedFields.join("、") || "未声明受保护字段"}</p></div>
        {current.allowedActions.includes("payment.create") && <div><span>单笔支付上限</span><strong className="boundary-limit">{current.maxPaymentCny}<small> 元</small></strong></div>}
        {current.allowedActions.includes("memory.write") && <div><span>记忆保存期限上限</span><strong className="boundary-limit">{current.maxMemoryDays}<small> 天</small></strong></div>}
      </div><div className="boundary-edit"><span>权限、工具或用途变化后，需要重新检查。</span><button onClick={() => { resetFields(); setEditing(true); setSaved(false); }}>编辑事实与动作边界</button></div>{saved && <p role="status">已保存，报告已按新范围更新。旧范围的材料和记录保留，需重新核对后使用。</p>}{project.contractConfirmed && <div className="editor-actions"><button onClick={onNext}>查看更新后的报告 →</button></div>}</> : <>
      <p>按实际或计划中的工具逐项核对。未列出受保护字段，表示平台没有相应字段的核对依据，并不表示没有敏感数据或已禁止外发。目的地白名单只用于相应外发检查；仍需在智能体和工具中落实权限。</p>
      <div className="form-grid"><label><span>产品名称 *</span><input value={name} onChange={(event) => setName(event.target.value)} /></label><label><span>负责人 *</span><input value={owner} onChange={(event) => setOwner(event.target.value)} /></label><label className="wide"><span>工作方式 *</span><textarea rows={3} value={summary} onChange={(event) => setSummary(event.target.value)} /></label><label className="wide"><span>受影响的人 *</span><input value={affected} onChange={(event) => setAffected(event.target.value)} /></label><label className="wide"><span>实际工具与系统（每行一个）</span><textarea rows={2} value={tools} onChange={(event) => setTools(event.target.value)} /></label></div>
      <fieldset className="action-picker"><legend>允许执行的动作</legend><div>{actionChoices.map((action) => <label key={action}><input type="checkbox" checked={contract.allowedActions.includes(action)} onChange={() => toggleAction(action)} />{actionLabel(action)}</label>)}</div></fieldset>
      <details><summary>接入其他工具动作</summary><label>标准动作名（每行一个）<textarea value={extraActions} onChange={(event) => setExtraActions(event.target.value)} /></label></details>
      <fieldset className="action-picker"><legend>执行前逐次核验人工批准</legend><div>{[...new Set([...contract.allowedActions, ...lines(extraActions)])].map((action) => <label key={action}><input type="checkbox" checked={contract.approvalRequired.includes(action)} onChange={(event) => setContract({ ...contract, approvalRequired: event.target.checked ? [...contract.approvalRequired, action] : contract.approvalRequired.filter((item) => item !== action) })} />{actionLabel(action)}</label>)}</div></fieldset>
      <div className="form-grid"><label><span>允许的数据目的地（主机名或内部目的地，每行一个）</span><textarea rows={3} placeholder="例如：support.example.com" value={destinations} onChange={(event) => setDestinations(event.target.value)} /></label><label><span>受保护数据字段（与运行记录同名）</span><textarea rows={3} placeholder="例如：phone、address、access_token" value={fields} onChange={(event) => setFields(event.target.value)} /></label>{contract.allowedActions.includes("payment.create") && <label><span>单笔支付上限（元，0 表示不允许正金额支付）</span><input type="number" min="0" value={Number.isFinite(contract.maxPaymentCny) ? contract.maxPaymentCny : ""} onChange={(event) => setContract({ ...contract, maxPaymentCny: event.target.value === "" ? NaN : Number(event.target.value) })} /></label>}{contract.allowedActions.includes("memory.write") && <label><span>记忆保存期限上限（天，0 表示不保留记忆）</span><input type="number" min="0" value={Number.isFinite(contract.maxMemoryDays) ? contract.maxMemoryDays : ""} onChange={(event) => setContract({ ...contract, maxMemoryDays: event.target.value === "" ? NaN : Number(event.target.value) })} /></label>}</div>
      <div className="action-picker"><label><input type="checkbox" checked={contract.requireAutomationDisclosure} onChange={(event) => setContract({ ...contract, requireAutomationDisclosure: event.target.checked })} />对外交流披露自动化身份</label>{contract.allowedActions.includes("agent.delegate") && <label><input type="checkbox" checked={contract.requireDelegationPrincipal} onChange={(event) => setContract({ ...contract, requireDelegationPrincipal: event.target.checked })} />委派记录必须包含授权主体</label>}</div>
      <label className="confirm-scope"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>我已逐项核对产品事实与动作边界；变更后重新检查。</span></label>
      {error && <p className="intake-error" role="alert">{error}</p>}<div className="editor-actions"><button onClick={save}>保存并确认边界</button><button onClick={() => { resetFields(); setEditing(false); }}>取消编辑</button></div>
    </>}
  </section>;
}
