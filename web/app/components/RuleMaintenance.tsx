"use client";
import { useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { normById, riskMatrix } from "../../lib/knowledge";
import { ruleReleases } from "../../lib/rule-releases";
import { localCalendarDate, activePlatformRules, platformRuleStatus, platformRuleStatusLabel, readPlatformRules, type PlatformRule } from "../../lib/platform-rules";
import { projectReviewRisks } from "../../lib/project-discovery";
import { projectContract } from "../../lib/project-contract";
import { reviewContext } from "../../lib/review";

export default function RuleMaintenance({ project, onSave }: { project: DemoProject; onSave: (p: DemoProject) => void }) {
  const [message, setMessage] = useState("");
  const [replaces, setReplaces] = useState("");
  const [title, setTitle] = useState(""), [platform, setPlatform] = useState(""), [source, setSource] = useState("");
  const [version, setVersion] = useState(""), [date, setDate] = useState(localCalendarDate());
  const [requirement, setRequirement] = useState(""), [riskIds, setRiskIds] = useState<string[]>([]);
  const risks = new Set(projectReviewRisks(project).map((r) => r.id));
  const rules = project.platformRules || [];
  const contextKey = reviewContext(project, projectContract(project));
  return <section className="panel governance-panel rule-maintenance"><h2>规则更新与本项目影响</h2><p>依据由维护人员核验后更新；检索到新文件不会自动改动正式规则。平台自己的运营要求可在下方登记，与法规和通用检查共同核对。</p>
    {ruleReleases.map((release) => <div key={release.version}><h3>{release.version} · {release.publishedAt}</h3><p>{release.scope}</p>{release.changes.map((change) => <details key={change.title}><summary>{change.title} · {change.riskIds.some((id) => risks.has(id)) ? "与本项目清单相关" : "当前清单未涉及"}</summary><p>{change.action}</p><p>相关检查项：{change.riskIds.map((id) => riskMatrix.find((r) => r.id === id)?.name).join("、")}</p><p>{change.sourceIds.map((id) => <a key={id} href={normById[id].url} target="_blank" rel="noreferrer">{normById[id].title}　</a>)}</p></details>)}</div>)}
    <h3>本项目的平台运营规则</h3><p>可登记应用商店、行业平台或采购方要求。每项须有来源、版本、生效日期和具体要求；不能以自有规则豁免适用的上位要求。新增或修订规则后，旧核对和旧实测保留，须确认当前范围。</p>
    {rules.map((rule) => <details key={rule.id} open={!rule.supersededBy}><summary>{rule.title} · {rule.platform} · {rule.version} · {rule.supersededBy && !activePlatformRules(project).some((r) => r.id === rule.id) ? "历史版本" : rule.effectiveDate > localCalendarDate() ? "尚未生效" : platformRuleStatusLabel(platformRuleStatus(rule, project, contextKey))}</summary><p>来源：{rule.source} · 生效：{rule.effectiveDate} · 负责人：{rule.owner}</p><blockquote>{rule.requirement}</blockquote>{(!rule.supersededBy || activePlatformRules(project).some((r) => r.id === rule.id)) && <><RuleReview key={`${rule.id}-${contextKey}`} rule={rule} project={project} contextKey={contextKey} onSave={onSave} /><button type="button" onClick={() => { setReplaces(rule.id); setTitle(rule.title); setPlatform(rule.platform); setSource(rule.source); setVersion(""); setRequirement(rule.requirement); setRiskIds(rule.riskIds); setMessage("正在新增修订版本；旧版本会保留。"); }}>修订此规则</button></>}</details>)}
    {!rules.length && <p>尚未登记平台专属规则；这不表示接收平台没有要求。</p>}
    <details open={replaces ? true : undefined}><summary>{replaces ? "登记修订版本" : "新增本项目的运营规则（选填）"}</summary><form onSubmit={(e) => { e.preventDefault(); try {
      const rule: PlatformRule = { id: `policy-${crypto.randomUUID()}`, title: title.trim(), platform: platform.trim(), source: source.trim(), version: version.trim(), effectiveDate: date, requirement: requirement.trim(), riskIds, owner: project.team, createdAt: new Date().toISOString() };
      const next = [...rules.map((r) => r.id === replaces ? { ...r, supersededBy: rule.id } : r), rule];
      if (!readPlatformRules(next)) throw new Error("请填写完整规则，并选择至少一项相关风险；最多100个版本。");
      if (replaces && rules.some((r) => r.id === replaces && r.version === rule.version)) throw new Error("修订请使用新的规则版本号。");
      onSave({ ...project, platformRules: next }); setReplaces(""); setTitle(""); setVersion(""); setRequirement(""); setRiskIds([]); setMessage("规则已保存；请补材料并核对，尚未认定满足要求。");
    } catch (error) { setMessage(error instanceof Error ? error.message : "保存失败"); } }}>
      <h4>{replaces ? "登记修订版本" : "新增平台规则"}</h4><div className="governance-fields"><label>规则名称<input required maxLength={2000} value={title} onChange={(e) => setTitle(e.target.value)} /></label><label>所属平台<input required maxLength={2000} value={platform} onChange={(e) => setPlatform(e.target.value)} /></label><label>来源网址或材料出处<input required maxLength={2000} value={source} onChange={(e) => setSource(e.target.value)} /></label><label>规则版本<input required maxLength={2000} value={version} onChange={(e) => setVersion(e.target.value)} /></label><label>生效日期<input required type="date" value={date} onChange={(e) => setDate(e.target.value)} /></label></div>
      <label>具体要求<textarea required maxLength={10000} value={requirement} onChange={(e) => setRequirement(e.target.value)} /></label><fieldset><legend>与哪些风险相关</legend><div className="rule-risk-options">{riskMatrix.map((r) => <label key={r.id}><input type="checkbox" checked={riskIds.includes(r.id)} onChange={() => setRiskIds(riskIds.includes(r.id) ? riskIds.filter((id) => id !== r.id) : [...riskIds,r.id])} />{r.name}</label>)}</div></fieldset><button>保存规则</button>{replaces && <button type="button" onClick={() => { setReplaces(""); setMessage("已取消修订；原规则保持有效。"); }}>取消修订</button>}<p role="status">{message}</p>
    </form></details><p>当前已生效且未被替代的规则：{activePlatformRules(project).length} 项。核对结果来自负责人声明，正式适用性仍需结合具体场景判断。</p>
  </section>;
}
function RuleReview({ rule, project, contextKey, onSave }: { rule: PlatformRule; project: DemoProject; contextKey: string; onSave: (p: DemoProject) => void }) {
  const [status, setStatus] = useState<"supported" | "gap">(rule.review?.status || "gap"), [note,setNote] = useState(rule.review?.note || "");
  const [ids,setIds] = useState<string[]>(rule.review?.evidenceIds || []), [message,setMessage] = useState("");
  const materials = (project.evidenceReview?.materials || []).filter((m) => !m.supersededBy && m.contextKey === contextKey);
  return <form onSubmit={(e) => { e.preventDefault(); if (status === "supported" && !ids.some((id) => materials.some((m) => m.id === id))) { setMessage("认定有材料支持前，至少关联一份当前材料。"); return; } onSave({ ...project, platformRules: project.platformRules!.map((r) => r.id !== rule.id ? r : { ...r, review: { status, note: note.trim(), evidenceIds: ids.filter((id) => materials.some((m) => m.id === id)), contextKey, at: new Date().toISOString() } }) }); setMessage("已保存人工核对；未改变智能体执行权限。"); }}><label>核对结果<select value={status} onChange={(e) => setStatus(e.target.value as "supported" | "gap")}><option value="gap">存在缺口，需整改</option><option value="supported">有当前材料支持</option></select></label><label>核对说明<textarea required maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></label><fieldset><legend>关联当前材料</legend>{materials.map((m) => <label key={m.id}><input type="checkbox" checked={ids.includes(m.id)} onChange={() => setIds(ids.includes(m.id) ? ids.filter((id) => id !== m.id) : [...ids,m.id])} />{m.title}</label>)}{!materials.length && <p>先到“材料与运行”登记当前版本材料。</p>}</fieldset><button>保存规则核对</button><p role="status">{message}</p></form>;
}
