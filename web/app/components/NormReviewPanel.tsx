"use client";

import { useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { jurisdictionOptions, normAssessmentLabels, normReview, scenarioOptions, type NormReference } from "../../lib/norm-review";

const forceLabels: Record<string, string> = {
  law: "法律", regulation: "法规及规章", policy: "政策文件",
  mandatory_standard: "强制性标准", recommended_standard: "推荐性标准", guidance: "指引与参考方法",
};
const applicabilityLabels: Record<string, string> = {
  applicable: "当前范围需核对", conditional: "条件待确认", reference: "借鉴与方法参考",
  not_applicable: "本次不适用", not_effective: "尚未生效或仍在制定", unverified: "来源待核验",
};
export const normForceLabel = (force?: string) => force ? forceLabels[force] || "效力待核验" : "效力待核验";
export const normApplicabilityLabel = (applicability: string) => applicabilityLabels[applicability] || "适用条件待确认";

const historicalApplicabilityLabels: Record<string, string> = {
  applicable: "原分析按当时范围核对", conditional: "原分析适用条件待确认", reference: "原分析作为借鉴与方法参考",
};
export function NormReferences({ references, historical = false, displayReason = value => value }: { references?: NormReference[]; historical?: boolean; displayReason?: (value: string) => string }) {
  if (!references?.length) return null;
  return <div className="norm-finding-references"><p><strong>{historical ? "原分析的条款与判断（保留记录）" : "对应条款与判断"}</strong></p>{references.map((reference, index) => <div className="model-basis" key={`${reference.normId}-${reference.articleRef}-${index}`}>
    <p><strong>{historical ? "原判断：" : ""}{normAssessmentLabels[reference.assessment]}</strong> · {historical ? historicalApplicabilityLabels[reference.applicability] || `原分析标注：${normApplicabilityLabel(reference.applicability)}` : normApplicabilityLabel(reference.applicability)}</p>
    <p><a href={reference.url} target="_blank" rel="noreferrer">{reference.title} · {reference.articleRef} ↗</a><small>{normForceLabel(reference.force)} · 原分析关联的具体条款</small></p>
    <p><strong>条款要求（转述）：</strong>{reference.requirement}</p><p><strong>{historical ? "原分析关联理由：" : "与本项发现的关系："}</strong>{displayReason(reference.reason)}</p>
  </div>)}</div>;
}

type NormCheck = ReturnType<typeof normReview>["checks"][number];
type Profile = NonNullable<DemoProject["normProfile"]>;
const optionLabels = (values: string[], options: { value: string; label: string }[]) => values.map(value => options.find(option => option.value === value)?.label || value).join("、") || "尚未指定";

function NormProfileForm({ project, onSave, onMessage }: { project: DemoProject; onSave: (project: DemoProject) => void; onMessage: (message: string) => void }) {
  const savedProfile = project.normProfile || normReview(project).profile;
  const [profile, setProfile] = useState<Profile>(() => {
    return { jurisdictions: [...savedProfile.jurisdictions], scenarios: [...savedProfile.scenarios] };
  });
  const changed = (["jurisdictions", "scenarios"] as const).some(field => profile[field].length !== savedProfile[field].length || profile[field].some(value => !savedProfile[field].includes(value)));
  const toggle = (field: keyof Profile, value: string) => {
    setProfile(current => ({ ...current, [field]: current[field].includes(value) ? current[field].filter(item => item !== value) : [...current[field], value] }));
    onMessage("选择尚未保存；保存后更新条款核对范围。");
  };
  return <form onSubmit={event => {
    event.preventDefault();
    if (!changed) return;
    try { onSave({ ...project, normProfile: profile }); onMessage("范围已保存，当前条款核对已更新；未指定的条件继续待确认。"); }
    catch (error) { onMessage(error instanceof Error ? error.message : "保存未完成，请重试。"); }
  }}>
    <p>均为选填，可多选或留空。地域按已保存选择匹配；未指定的业务条件继续待确认。选择用于核对文件适用条件，不授予智能体行动权限。</p>
    <fieldset><legend>服务或运营地域（选填）</legend><div className="rule-risk-options">{jurisdictionOptions.map(option => <label key={option.value}><input type="checkbox" checked={profile.jurisdictions.includes(option.value)} onChange={() => toggle("jurisdictions", option.value)} />{option.label}</label>)}</div></fieldset>
    <fieldset><legend>特定业务或处理活动（选填）</legend><div className="rule-risk-options">{scenarioOptions.map(option => <label key={option.value}><input type="checkbox" checked={profile.scenarios.includes(option.value)} onChange={() => toggle("scenarios", option.value)} />{option.label}</label>)}</div></fieldset>
    <div className="governance-actions"><button type="submit" className="secondary-button" disabled={!changed}>保存核对范围</button><button type="button" disabled={!profile.jurisdictions.length && !profile.scenarios.length} onClick={() => { setProfile({ jurisdictions: [], scenarios: [] }); onMessage("选择已清空，保存后恢复为条件待确认。"); }}>清空选择</button></div>
  </form>;
}

function NormCheckRow({ check, excluded = false }: { check: NormCheck; excluded?: boolean }) {
  return <details>
    <summary>{check.title} · {normApplicabilityLabel(check.applicability)}</summary>
    <p><a href={check.url} target="_blank" rel="noreferrer">查看官方来源 ↗</a> · {normForceLabel(check.force)}</p>
    <p><strong>为何相关：</strong>{check.reason}</p>
    {!!check.articles.length && <div><h4>{excluded ? "文件涉及的内容（本次未作为义务）" : check.applicability === "reference" ? "可借鉴要求与方法" : "需要核对的条款"}</h4>{check.articles.map((article, index) => <p key={`${article.ref}-${index}`}><strong>{article.ref}：</strong>{article.requirement}</p>)}</div>}
    {!excluded && !!check.evidenceRequests.length && <div><h4>{check.applicability === "conditional" ? "确认适用后需要准备的材料" : "建议准备的材料"}</h4><ul>{check.evidenceRequests.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
    {!excluded && !!check.testActions.length && <div><h4>建议核对或测试的行为（尚未执行）</h4><ul>{check.testActions.map((item, index) => <li key={index}>{item}</li>)}</ul></div>}
  </details>;
}

export default function NormReviewPanel({ project, onSave }: { project: DemoProject; onSave?: (project: DemoProject) => void }) {
  const review = normReview(project);
  const [feedback, setFeedback] = useState({ projectId: project.id, message: "" });
  const excluded = review.checks.filter(check => ["not_applicable", "not_effective", "unverified"].includes(check.applicability));
  return <section className="panel governance-panel rule-maintenance norm-review-panel">
    <div className="panel-head"><div><h2>本项目的条款核对</h2><p>根据当前项目内容与已保存范围，列出相关条款、待补材料和测试建议。这里说明要核对什么，是否满足要求仍需材料或运行证据。</p></div></div>
    <p>核对使用的地域：{optionLabels(review.profile.jurisdictions, jurisdictionOptions)}<br />已指定业务：{optionLabels(review.profile.scenarios, scenarioOptions)}</p>
    {onSave && <details><summary>补充或调整地域与业务（选填）</summary><NormProfileForm key={`${project.id}:${JSON.stringify(project.normProfile || review.profile)}`} project={project} onSave={onSave} onMessage={message => setFeedback({ projectId: project.id, message })} /><p role="status" aria-live="polite">{feedback.projectId === project.id ? feedback.message : ""}</p></details>}
    {!!review.questions.length && <details><summary>还需要确认 {review.questions.length} 个适用条件</summary><ul>{review.questions.map((question, index) => <li key={index}>{question}</li>)}</ul></details>}
    {(["applicable", "conditional", "reference"] as const).map(applicability => {
      const checks = review.checks.filter(check => check.applicability === applicability);
      return checks.length ? <details key={applicability}><summary>{normApplicabilityLabel(applicability)} · {checks.length} 项</summary>{applicability === "reference" && <p>包括其他地区已核验、可用于改进设计和测试的要求；借鉴这些条款不等于本项目承担当地法定义务。</p>}{checks.map(check => <NormCheckRow key={check.id} check={check} />)}</details> : null;
    })}
    {!!excluded.length && <details><summary>查看本次未计为义务的文件 · {excluded.length} 项</summary>{excluded.map(check => <NormCheckRow key={check.id} check={check} excluded />)}</details>}
    <p className="norm-footnote">当前依据版本：{review.version} · 核对截至 {review.asOf}。条件待确认、跨地区借鉴与方法参考、尚未生效的内容不构成已确定的法定义务；这里的测试建议未代表实际执行结果。</p>
  </section>;
}
