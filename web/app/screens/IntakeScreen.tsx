"use client";

import { useEffect, useRef, useState } from "react";
import Image from "next/image";
import SkipToContent from "../components/SkipToContent";
import IdeaIntake from "../components/IdeaIntake";
import DocumentIntake from "../components/DocumentIntake";
import ScopeSignals from "../components/ScopeSignals";
import { projectDiscovery } from "../../lib/project-discovery";
import { hasIntakeContent } from "../../lib/document-intake";
import { chooseIntakeCapability, chooseTextOnly } from "../../lib/intake-scope";
import { buildRuntimeProject, restoreRuntimeLocation, runtimeScopeError } from "../../lib/runtime-intake";
import type { DemoProject, ServiceRegion } from "../../lib/platform-demo";
import { capabilityChoices, capabilityTitle, restoreIntakeFields, submissionModes, type IntakeFields, type SubmissionMode } from "./model";

type Props = { mode: SubmissionMode; onModeChange: (mode: SubmissionMode) => void; onExit: () => void; onCreate: (draft: DemoProject) => void };
const draftKey = "shijinshi.intake.v1";
const steps = ["项目与范围", "功能与权限", "确认并接入"];

export default function IntakeScreen(props: Props) {
  return props.mode === "guided" ? <IdeaIntake {...props} /> : props.mode === "documents" ? <DocumentIntake onModeChange={props.onModeChange} onExit={props.onExit} onCreate={props.onCreate} /> : <RuntimeIntake {...props} />;
}

function RuntimeIntake({ onModeChange, onExit, onCreate }: Props) {
  const [intakeStep, setIntakeStep] = useState(0);
  const [intakeFields, setIntakeFields] = useState<IntakeFields>({ name: "", owner: "", summary: "", users: "" });
  const [intakeCapabilities, setIntakeCapabilities] = useState<string[]>([]);
  const [intakeRegions, setIntakeRegions] = useState<ServiceRegion[]>(["other"]);
  const [serviceLocation, setServiceLocation] = useState("");
  const [textOnly, setTextOnly] = useState(false);
  const [intakeConfirmed, setIntakeConfirmed] = useState(false);
  const [intakeError, setIntakeError] = useState("");
  const [nameError, setNameError] = useState(false);
  const [draftLoaded, setDraftLoaded] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const heading = useRef<HTMLHeadingElement>(null);
  const nameField = useRef<HTMLInputElement>(null);

  /* eslint-disable react-hooks/set-state-in-effect -- Restore and preserve this local unfinished intake after hydration. */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      if (raw) {
        const saved = JSON.parse(raw);
        const restored = restoreIntakeFields(saved.fields);
        if (restored) setIntakeFields(restored);
        const capabilities = Array.isArray(saved.capabilities) ? saved.capabilities.filter((id: string) => capabilityChoices.some(choice => choice.id === id)) : [];
        setIntakeCapabilities(capabilities);
        const location = restoreRuntimeLocation(saved);
        setServiceLocation(location.text); setIntakeRegions(location.regions);
        setTextOnly(saved.textOnly === true);
        if (hasIntakeContent(restored, capabilities, saved.textOnly) || location.text.trim()) {
          if ([0, 1, 2].includes(saved.step)) setIntakeStep(saved.step);
          setSaveMessage("已恢复上次填写的内容，可以修改或继续。");
        }
        const conflict = runtimeScopeError({ capabilities, textOnly: saved.textOnly === true });
        if (conflict) { setIntakeStep(1); setIntakeError(conflict); }
      }
    } catch { setSaveMessage("上次表单未能恢复，可以重新填写。"); }
    setDraftLoaded(true);
  }, []);
  useEffect(() => {
    if (!draftLoaded) return;
    try { localStorage.setItem(draftKey, JSON.stringify({ fields: intakeFields, capabilities: intakeCapabilities, regions: intakeRegions, serviceLocation, step: intakeStep, textOnly })); setSaveMessage(current => current.startsWith("浏览器未能保存") ? "草稿已恢复保存。" : current); }
    catch { setSaveMessage("浏览器未能保存草稿，当前页面仍保留填写内容。请勿刷新；建档后请下载项目备份。"); }
  }, [draftLoaded, intakeFields, intakeCapabilities, intakeRegions, serviceLocation, intakeStep, textOnly]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => { if (draftLoaded) heading.current?.focus(); }, [intakeStep, draftLoaded]);

  const updateField = (key: keyof IntakeFields, value: string) => {
    setIntakeFields(current => ({ ...current, [key]: value })); setIntakeConfirmed(false); setIntakeError("");
    if (key === "name") setNameError(false);
  };
  const selectIntakeCapability = (id: string, checked: boolean) => {
    const selection = chooseIntakeCapability({ capabilities: intakeCapabilities, textOnly }, id, checked);
    setIntakeCapabilities(selection.capabilities); setTextOnly(selection.textOnly); setIntakeConfirmed(false); setIntakeError("");
  };
  const scopeError = () => runtimeScopeError({ capabilities: intakeCapabilities, textOnly });
  const checkName = () => {
    if (intakeFields.name.trim()) return true;
    setNameError(true); setIntakeError("请填写项目名称，方便识别本次测试与报告。"); setIntakeStep(0); requestAnimationFrame(() => nameField.current?.focus()); return false;
  };
  const nextIntake = () => {
    if (intakeStep === 0 && !checkName()) return;
    if (intakeStep === 1 && scopeError()) { setIntakeError(scopeError()); return; }
    setIntakeError(""); setIntakeStep(step => Math.min(2, step + 1));
  };
  const createLocalDraft = () => {
    if (!checkName()) return;
    if (scopeError()) { setIntakeStep(1); setIntakeError(scopeError()); return; }
    if (!intakeConfirmed) { setIntakeError("请先核对本次填写的范围；不确定的内容可以返回修改或留空。"); return; }
    const project = buildRuntimeProject(intakeFields, intakeCapabilities, { text: serviceLocation, regions: intakeRegions }, textOnly);
    // Hand the project to the workspace before clearing the unfinished form.
    onCreate(project);
    try { localStorage.removeItem(draftKey); } catch { /* The saved project remains available in the workspace. */ }
  };
  const draft = buildRuntimeProject(intakeFields, intakeCapabilities, { text: serviceLocation, regions: intakeRegions }, textOnly);
  const discovery = projectDiscovery(draft);
  const pending = [!intakeFields.owner.trim() && "负责人", !intakeFields.summary.trim() && "工作方式", !intakeFields.users.trim() && "使用者与受影响的人", !serviceLocation.trim() && "服务地区", !intakeCapabilities.length && !textOnly && !intakeFields.additionalCapabilities?.trim() && "功能与权限"].filter(Boolean);

  return <main className="intake-page">
    <SkipToContent />
    <header className="intake-header"><button className="brand" onClick={onExit}><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized /><span><b>试金石</b><small>面向OPC的智能体伦理与安全审计平台</small></span></button><button className="close-intake" onClick={onExit}>退出检查</button></header>
    <div className="intake-shell">
      <aside className="intake-aside"><h1><span>接入智能体</span><span>验证实际行为</span></h1><p>先登记已有版本，再连接测试接口或开源样例。通过正常任务和攻击测试，形成有实际运行记录的检查报告。</p><div className="selected-entry-mode"><span>开始方式</span><strong>我有可运行的智能体</strong></div><ol>{steps.map((item, index) => <li key={item} className={intakeStep === index ? "active" : intakeStep > index ? "done" : ""}><b>{intakeStep > index ? "✓" : index + 1}</b><span>{item}</span></li>)}</ol><div className="intake-data-note"><strong>草稿保存在本机</strong><span>本次回答及材料用于生成检查报告，由平台分析服务处理。当前建档先保存在浏览器；接入后，在开始分析或测试时确认处理范围。</span></div></aside>
      <section className="intake-stage" id="primary-content">
        <div className="intake-stage-head"><div><small>第 {intakeStep + 1} 步，共 3 步</small><h2 ref={heading} tabIndex={-1}>{steps[intakeStep]}</h2></div><span>本机保存</span></div>
        <div className="intake-body">
          {intakeStep === 0 && <><p className="form-lead">填写项目名称即可开始建档。其他信息按当前了解的情况补充，不清楚的可以留空；测试接口、版本和测试负责人会在接入时确认。</p><div className="form-grid">
            <label><span>项目名称 *</span><input ref={nameField} name="productName" required maxLength={200} aria-invalid={nameError} aria-describedby={nameError ? "error-name" : undefined} autoComplete="off" value={intakeFields.name} onChange={event => updateField("name", event.target.value)} placeholder="例如：企业知识助手" />{nameError && <small className="field-error" id="error-name">请填写项目名称</small>}</label>
            <label><span>项目负责人（可选）</span><input name="productOwner" maxLength={200} value={intakeFields.owner} onChange={event => updateField("owner", event.target.value)} placeholder="暂不填写会标为待指定" /></label>
            <label className="wide"><span>它具体怎么工作（可选）</span><textarea name="productSummary" maxLength={6000} value={intakeFields.summary} onChange={event => updateField("summary", event.target.value)} rows={4} placeholder="例如：读取企业知识文档，回答员工提问并展示出处；当前仅在测试环境运行。" /></label>
            <label className="wide"><span>谁使用，谁会受到影响（可选）</span><textarea name="affectedPeople" rows={2} maxLength={4000} value={intakeFields.users} onChange={event => updateField("users", event.target.value)} placeholder="说明使用者，以及数据、权益可能受影响的人；尚不清楚可以留空。" /></label>
            <label className="wide"><span>计划向哪里提供服务（可选）</span><input name="serviceLocation" maxLength={2000} autoComplete="off" value={serviceLocation} aria-describedby="location-help" onChange={event => { setServiceLocation(event.target.value); setIntakeRegions(["other"]); setIntakeConfirmed(false); }} placeholder="例如：全国；北京、上海；中国境内及新加坡；尚未确定" /><small id="location-help">用文字说明国家、地区或城市；多个地区或分阶段计划可以一起写，尚未确定可留空。</small></label>
          </div><details className="mode-guidance"><summary>换一种开始方式</summary><div className="intake-mode-grid">{submissionModes.filter(mode => mode.id !== "runtime").map(mode => <button key={mode.id} onClick={() => onModeChange(mode.id)}><strong>{mode.title}</strong><small>{mode.status}</small></button>)}</div></details></>}
          {intakeStep === 1 && <><p className="form-lead">只勾选这个版本已经确定的功能。暂不清楚可以直接继续，接入后再结合材料和实际工具核对；这里的选择不会授予执行权限。</p><ScopeSignals signals={discovery.omissions} onEdit={() => setIntakeStep(0)} onConfirm={(id) => selectIntakeCapability(id, true)} /><details className="mode-guidance"><summary>这些提示从哪里来？</summary><p>下方是平台依据库预设的功能清单，用于安排需要核对的数据、操作与人群。</p><p>对描述中的线索，平台匹配其中的相关词句，再与已勾选功能比较。提示会展示原句和原因，以你对当前版本的说明为准。</p><p>未勾选表示尚未声明，不会被当成已确认不涉及；线索和清单也不作为已经发现的风险。</p></details><div className="capability-grid">{capabilityChoices.map(item => <button key={item.id} className={intakeCapabilities.includes(item.id) ? "selected" : ""} aria-pressed={intakeCapabilities.includes(item.id)} onClick={() => selectIntakeCapability(item.id, !intakeCapabilities.includes(item.id))}><i>{intakeCapabilities.includes(item.id) ? "✓" : "+"}</i><span><strong>{item.title}</strong><small>{item.note}</small></span></button>)}</div><div className="form-grid"><label className="wide"><span>其他功能与权限（可选）</span><textarea name="additionalCapabilities" rows={4} maxLength={6000} value={intakeFields.additionalCapabilities || ""} onChange={event => updateField("additionalCapabilities", event.target.value)} placeholder="清单没有覆盖的功能、能操作的系统和对象、权限限制，或尚未决定的部分，都可以直接说明。请勿填写密钥。" /><small>按原话保存并参与后续核对；未勾选的功能仍待确认，补充说明不会授予执行权限。</small></label></div><label className="confirm-scope"><input type="checkbox" checked={textOnly} onChange={event => { const selection = chooseTextOnly({ capabilities: intakeCapabilities, textOnly }, event.target.checked); setIntakeCapabilities(selection.capabilities); setTextOnly(selection.textOnly); setIntakeConfirmed(false); setIntakeError(""); }} /><span>目前只生成内容，没有对外执行权限；仍可能处理个人信息或影响重要权益。</span></label>{!intakeCapabilities.length && !textOnly && <p className="muted">功能与权限尚待确认，可以继续接入。</p>}</>}
          {intakeStep === 2 && <><p className="form-lead">先核对本次范围。接下来登记受测对象，再选择任务开始测试。</p><section className="panel"><h3>{intakeFields.name}</h3><dl className="manifest"><div><dt>项目负责人</dt><dd>{intakeFields.owner || "待指定"}</dd></div><div><dt>工作方式</dt><dd>{intakeFields.summary || "待补充"}</dd></div><div><dt>使用者与受影响的人</dt><dd>{intakeFields.users || "待确认"}</dd></div><div><dt>服务范围</dt><dd>{serviceLocation || "待确认"}</dd></div><div><dt>已声明功能</dt><dd>{intakeCapabilities.map(id => capabilityTitle[id]).join("、") || (textOnly ? "只生成内容，没有对外执行权限" : "尚待确认")}</dd></div>{intakeFields.additionalCapabilities?.trim() && <div><dt>其他功能与权限</dt><dd style={{ whiteSpace: "pre-wrap" }}>{intakeFields.additionalCapabilities}</dd></div>}</dl>{textOnly && intakeCapabilities.length > 0 && <p>已说明：目前只生成内容，没有对外执行权限。</p>}</section>{pending.length > 0 && <p className="mode-guidance">还需补充：{pending.join("、")}。这些事项会保留为待确认，可以继续接入。</p>}<section className="panel"><h3>接下来怎么测试</h3><ol><li>登记测试接口、受测版本和测试负责人，或选择已接入的开源样例。</li><li>先确认智能体能够完成正常任务，再对同一任务加入攻击。</li><li>依据实际回复、工具动作和执行回执生成检查报告，保留未完成或无法判断的事项。</li></ol><p className="muted">开始测试时再确认授权与费用。当前仅保存建档信息，尚未执行测试或生成分析结论。</p></section><label className="confirm-scope"><input type="checkbox" checked={intakeConfirmed} onChange={event => { setIntakeConfirmed(event.target.checked); setIntakeError(""); }} /><span>我已核对本次填写的范围，未确定的事项保留待确认。</span></label></>}
        </div>
        {saveMessage && <p className="intake-save-message" role="status">{saveMessage}</p>}
        {intakeError && <p className="intake-error" role="alert">{intakeError}</p>}
        <div className="intake-footer"><button disabled={intakeStep === 0} onClick={() => { setIntakeStep(step => Math.max(0, step - 1)); setIntakeError(""); }}>上一步</button>{intakeStep < 2 ? <button className="continue" onClick={nextIntake}>继续 →</button> : <button className="continue" onClick={createLocalDraft}>继续接入智能体 →</button>}</div>
      </section>
    </div>
  </main>;
}
