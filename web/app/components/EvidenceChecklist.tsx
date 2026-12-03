"use client";
import { projectReviewRisks } from "../../lib/project-discovery";
import { isCurrentMaterial } from "../../lib/evidence-review";
import { useState } from "react";

import { humanizeInternalReferences, severityLabel } from "../../lib/display-labels";
import { checkStatus, saveCheck, type CheckVerdict, type EvidenceReview } from "../../lib/evidence-review";
import type { DemoProject } from "../../lib/platform-demo";
import { RiskChip } from "./RiskModal";

export const checkLabels = { pending: "待核对", stale: "需重新核对", supported: "有材料支持", gap: "发现缺口", not_applicable: "本次不适用" };
export default function EvidenceChecklist({ project, state, contextKey, onChange, onOpenRisk, onMaterials, readOnly = false }: {
  project: DemoProject; state: EvidenceReview; contextKey: string; onChange?: (state: EvidenceReview) => void; readOnly?: boolean;
  onOpenRisk: (id: string) => void; onMaterials: () => void;
}) {
  const [filter, setFilter] = useState("pending");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const risks = projectReviewRisks(project);
  const completed = risks.filter((risk) => ["supported", "not_applicable", "gap"].includes(checkStatus(state, risk.id, contextKey))).length;
  const visible = risks.filter((risk) => {
    const status = checkStatus(state, risk.id, contextKey);
    return (filter === "all" || (filter === "pending" ? ["pending", "stale", "gap"].includes(status) : ["supported", "not_applicable"].includes(status))) && `${risk.name} ${risk.trigger}`.includes(query.trim());
  });
  return <section className="panel actionable-checklist"><div className="panel-head"><div><strong>逐项核对</strong><small>{completed}/{risks.length} 项已核对 · 人工判断与运行检查分别保留</small></div><button className="text-button" onClick={onMaterials}>{readOnly ? "查看材料 →" : "登记材料 →"}</button></div>
    <div className="list-toolbar"><div className="segmented-control">{[["pending", "待处理"], ["done", "无待处理缺口"], ["all", "全部"]].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div><input aria-label="搜索检查项" placeholder="搜索风险或影响" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    <p className="list-explanation">“有材料支持”是负责人对当前材料的核对记录，不是平台认证。发现缺口时记录具体问题；不适用也要说明原因。</p>
    {visible.map((risk) => { const status = checkStatus(state, risk.id, contextKey); return <div className="check-item" key={risk.id}><button className="check-item-head" aria-expanded={selected === risk.id} onClick={() => setSelected(selected === risk.id ? null : risk.id)}><span><strong>{humanizeInternalReferences(risk.name)}</strong><small>{humanizeInternalReferences(risk.trigger)}</small></span><span className="check-severity" title="参考问题程度，尚非本项目判定">参考：{severityLabel(risk.defaultSeverity)}</span><span className={`check-badge check-${status}`}>{checkLabels[status]}</span><span aria-hidden="true">{selected === risk.id ? "−" : "+"}</span></button>
      {selected === risk.id && <div className="check-item-body"><div className="check-guidance"><div><strong>怎样核对</strong><p>{humanizeInternalReferences(risk.testMethod)}</p></div><div><strong>需要什么材料</strong><p>{humanizeInternalReferences(risk.minimumEvidence)}</p></div></div><RiskChip riskId={risk.id} onOpen={onOpenRisk} />
        {!readOnly && onChange ? <CheckEditor key={`${risk.id}-${contextKey}`} riskId={risk.id} project={project} state={state} contextKey={contextKey} onChange={onChange} /> : <p>{state.checks.find(check => check.riskId === risk.id)?.note || "本案例尚未留下该项核对记录。"}</p>}
      </div>}</div>; })}
    {!visible.length && <div className="empty-inline"><p>{query ? "没有匹配的检查项。" : filter === "pending" ? "当前清单没有待处理项。可查看报告；具备可运行版本后再补充测试。" : "这个分类还没有检查项。"}</p></div>}
  </section>;
}
function CheckEditor({ riskId, project, state, contextKey, onChange }: { riskId: string; project: DemoProject; state: EvidenceReview; contextKey: string; onChange: (state: EvidenceReview) => void }) {
  const old = state.checks.find((item) => item.riskId === riskId);
  const currentMaterials = state.materials.filter((item) => isCurrentMaterial(item, contextKey));
  const [owner, setOwner] = useState(old?.owner || project.team);
  const [note, setNote] = useState(old?.note || "");
  const [verdict, setVerdict] = useState<CheckVerdict>(old?.verdict || "gap");
  const [evidenceIds, setEvidenceIds] = useState((old?.evidenceIds || []).filter((id) => currentMaterials.some((item) => item.id === id)));
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  return <form className="check-form" onSubmit={(event) => { event.preventDefault(); try { onChange(saveCheck(state, { riskId, contextKey, owner, note, verdict, evidenceIds })); setError(false); setMessage("核对记录已保存"); } catch (err) { setError(true); setMessage(err instanceof Error ? err.message : "保存失败"); } }}>
    {old && checkStatus(state, riskId, contextKey) === "stale" && <p className="review-unknown">原判断属于旧版本，或引用材料已修订、移除。请核对当前事实和材料后重新保存。</p>}
    <div className="form-grid"><label><span>核对负责人 *</span><input required maxLength={200} value={owner} onChange={(event) => setOwner(event.target.value)} /></label><label><span>核对结果 *</span><select value={verdict} onChange={(event) => setVerdict(event.target.value as CheckVerdict)}><option value="gap">发现缺口</option><option value="supported">有材料支持</option><option value="not_applicable">本次不适用</option></select></label><label className="wide"><span>{verdict === "gap" ? "缺口与下一步 *" : verdict === "not_applicable" ? "为什么不适用 *" : "判断依据与适用范围 *"}</span><textarea required rows={3} maxLength={4000} value={note} onChange={(event) => setNote(event.target.value)} placeholder="写出具体事实、所查材料中的位置，以及这次判断覆盖的范围。" /></label></div>
    <fieldset className="material-picker"><legend>关联当前版本的材料{verdict === "supported" ? " *" : "（可选）"}</legend>{currentMaterials.length ? currentMaterials.map((item) => <label key={item.id}><input type="checkbox" checked={evidenceIds.includes(item.id)} onChange={(event) => setEvidenceIds(event.target.checked ? [...evidenceIds, item.id] : evidenceIds.filter((id) => id !== item.id))} /><span>{item.title}<small>{item.source}</small></span></label>) : <p>尚无当前版本的登记材料，请先到“材料与运行”添加。</p>}</fieldset><div className="editor-actions"><button type="submit">保存核对记录</button>{message && <span role={error ? "alert" : "status"} className={error ? "error-text" : ""}>{message}</span>}</div>
  </form>;
}
