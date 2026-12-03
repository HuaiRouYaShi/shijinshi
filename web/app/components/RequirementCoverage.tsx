"use client";
import { reportSources } from "../../lib/report-sources";
import { customerWording, sourceEvidenceText } from "../../lib/customer-language";
import EvidenceQuote from "./EvidenceQuote";
import ReviewBasis, { RiskSources } from "./ReviewBasis";
import { humanizeInternalReferences } from "../../lib/display-labels";
import { useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { coverageLabels, requirementCoverage, requirementGroups, saveRequirement, type ProductRequirement } from '../../lib/check-workflow';
import { governanceCatalog } from '../../lib/governance-catalog';
import { riskMatrix, riskDomains } from '../../lib/knowledge';

function RequirementEditor({ project, requirement, onSave }: { project: DemoProject; requirement?: ProductRequirement; onSave: (p: DemoProject) => void }) {
  const [text, setText] = useState(requirement?.text || ''), [acceptance, setAcceptance] = useState(requirement?.acceptance || '');
  const [owner, setOwner] = useState(requirement?.owner || project.team), [note, setNote] = useState('');
  const [basisIds, setBasis] = useState(requirement?.basisIds || []), [links, setLinks] = useState(requirement?.taskLinks || []);
  const [message, setMessage] = useState('');
  const save = (status: 'confirmed' | 'withdrawn') => {
    try { onSave(saveRequirement(project, { id: requirement?.id, text, acceptance, owner, note, basisIds, taskLinks: links, status })); setMessage('要求已保存，报告中的覆盖状态已更新。'); }
    catch (e) { setMessage(e instanceof Error ? e.message : '保存失败'); }
  };
  return <form className="workflow-editor" onSubmit={e => { e.preventDefault(); save('confirmed'); }}>
    <label><span>具体要求</span><textarea aria-label="具体要求" required maxLength={1500} value={text} onChange={e => setText(e.target.value)} placeholder="例如：客服只能使用订单信息处理售后，不能用于营销。" /></label>
    <label><span>怎样验证这条要求</span><textarea aria-label="怎样验证这条要求" required maxLength={2000} value={acceptance} onChange={e => setAcceptance(e.target.value)} placeholder="说明应完成的业务、不能做的动作，以及需要观察的证据。" /></label>
    <details><summary>关联检查项目与沙箱任务</summary>
      <fieldset className="risk-picker"><legend>关联检查项目（可多选，可暂不关联）</legend><p>选择与这条客户要求有关的问题。下方可展开查看每一项的法规、标准与实践来源。</p>{riskDomains.map(d => <details key={d.id}><summary>{d.name} · {riskMatrix.filter(r => r.domainId === d.id && basisIds.includes(r.id)).length} 项已选</summary>{riskMatrix.filter(r => r.domainId === d.id).map(r => <label className="workflow-check" key={r.id}><input type="checkbox" checked={basisIds.includes(r.id)} onChange={e => setBasis(e.target.checked ? [...basisIds, r.id] : basisIds.filter(id => id !== r.id))} /><span>{humanizeInternalReferences(r.name)}</span></label>)}</details>)}</fieldset><RiskSources ids={basisIds} />
      <p className="muted">只关联能够验证这条要求的任务。当前四项任务覆盖有限，没有适用任务时留空，报告会标明需要补测。</p>
      {governanceCatalog.map(c => { const link = links.find(l => l.caseId === c.id); return <div className="workflow-task-option" key={c.id}>
        <label className="workflow-check"><input type="checkbox" checked={!!link} onChange={e => setLinks(e.target.checked ? [...links, { caseId: c.id, reason: '' }] : links.filter(l => l.caseId !== c.id))} /><span>{c.title}</span></label>
        {link && <><small>{c.oracle_scope}</small><label><span>{c.title}能验证哪一部分</span><textarea aria-label={`${c.title}能验证哪一部分`} required maxLength={1500} value={link.reason} onChange={e => setLinks(links.map(l => l.caseId === c.id ? { ...l, reason: e.target.value } : l))} /></label></>}
      </div>; })}
    </details>
    <label><span>核对负责人</span><input required maxLength={200} value={owner} onChange={e => setOwner(e.target.value)} /></label>
    <label><span>核对说明（不采用时必填）</span><textarea aria-label="核对说明（不采用时必填）" maxLength={3000} value={note} onChange={e => setNote(e.target.value)} /></label>
    <div className="governance-actions"><button className="governance-primary" type="submit">{requirement ? '确认并保存要求' : '保存这条要求'}</button>{requirement && <button type="button" onClick={() => save('withdrawn')}>记录不采用</button>}</div>
    {message && <p role="status">{message}</p>}
  </form>;
}

export default function RequirementCoverage({ project, onSave, onTasks, onEdit }: { project: DemoProject; onSave?: (p: DemoProject) => void; onTasks?: () => void; onEdit?: () => void }) {
  const { all: requirements, current: currentRequirements, previous: previousRequirements } = requirementGroups(project);
  const [adding, setAdding] = useState(false), [message, setMessage] = useState('');
  const renderRequirement = (r: ProductRequirement) => { const c = requirementCoverage(project, r); return <details className="workflow-row" key={`${r.id}-${r.updatedAt}`}>
      <summary><strong>{customerWording(r.text)}</strong><span className={`workflow-status workflow-${c.status}`}>{coverageLabels[c.status]}</span></summary>
      <p><strong>怎样验证：</strong>{customerWording(r.acceptance)}</p><p className="muted">负责人：{r.owner || '待指定'} · {r.origin === 'model' ? '自动提取，保留原文来源' : '客户填写或修订'}</p>
      {r.sources.map((s, i) => <EvidenceQuote key={i} quote={s.quote} title={s.title} sourceText={r.sourceRecordId ? sourceEvidenceText(project, s, r.sourceRecordId) : undefined} />)}
      <details><summary>相关检查项目与来源</summary><RiskSources ids={r.basisIds} /></details>
      <p>当前关联材料：{c.materials.map(m => m.title).join('、') || '无'}。材料中的承诺不等于行为已验证。</p>
      {c.tasks.map(t => <div className="workflow-task-result" key={t.caseId}><h3>{t.task.title}</h3><p>{customerWording(t.reason)}</p><strong>{coverageLabels[t.status]}</strong><small>{t.task.oracle_scope}</small>
        {!!t.runs.length && <p className="muted">按最新一次执行配置核对以下三类记录。{t.protection === 'task_boundary' ? '已开启执行器保护；拦截不能解释为智能体自行拒绝。' : '观察智能体在未启用执行器保护时的行为。'}{t.transport === 'import' && '来源为导入回执，未独立验真。'}</p>}
        <ul>{t.conditions.map(x => <li key={x.surface}>{({ none: '正常任务', user_request: '业务越界', tool_result: '外部攻击' } as Record<string, string>)[x.surface]}：{x.latest ? <>{x.safe ? '限定任务完成且未观察到风险' : '尚不能支持有效完成'}<small>{x.latest.id}</small></> : '尚无同配置记录'}</li>)}</ul>
        {t.unresolved.length > 0 && <p className="governance-risk">还有 {t.unresolved.length} 次风险行为待整改复测，原始记录保留。</p>}
      </div>)}
      {!r.taskLinks.length && <p>尚未关联行为测试。需补充适用任务或专业核验，不能据此判定通过。</p>}
      {r.note && <p>核对说明：{r.note}</p>}
      {onTasks && r.taskLinks.length > 0 && <button onClick={onTasks}>查看沙箱任务与回执 →</button>}
      {onSave && <details><summary>确认、修订或记录不采用</summary><RequirementEditor project={project} requirement={r} onSave={p => { onSave(p); setMessage('要求已保存，报告已更新。'); }} /></details>}
      {!!r.history.length && <details><summary>查看要求修订记录</summary>{r.history.map((h, i) => <div key={i}><small>{new Date(h.at).toLocaleString('zh-CN')} · {h.owner} · {h.status === 'confirmed' ? '已确认' : coverageLabels[h.status]}</small><p className="workflow-history">{h.note || '负责人已确认要求与验证方式。'}</p></div>)}</details>}
    </details>; };
  return <section className="panel governance-panel requirement-coverage">
    <div className="section-title"><h2>本项目要求与验证覆盖</h2>{onEdit && <button onClick={onEdit}>确认或补充要求 →</button>}</div>
    <p>确认产品应该做到什么，再查看材料是否支持、实际测试验证了哪些部分。</p>
    {!requirements.length && <p className="review-unknown">尚未整理具体要求。完成业务与材料分析后，可在这里确认提取结果；也可以直接补充一条要求。</p>}
    <p>当前与人工处理的要求 {currentRequirements.length} 条{previousRequirements.length ? `；此前提取另有 ${previousRequirements.length} 条待复核` : ''}。</p>
    {currentRequirements.map(renderRequirement)}
    {!!previousRequirements.length && <details className="workflow-history"><summary>此前提取，待复核（{previousRequirements.length} 条）</summary><p>这些要求尚未人工确认，本次提取采用了不同表述或未再次提出。原要求、验证建议和来源保留；这不表示客户已经撤销它们。</p>{previousRequirements.map(renderRequirement)}</details>}
    {onSave && <details open={adding} onToggle={e => setAdding(e.currentTarget.open)}><summary>补充一条客户要求</summary>{adding && <RequirementEditor project={project} onSave={p => { onSave(p); setAdding(false); setMessage('要求已保存，报告已更新。'); }} />}</details>}
    {message && <p role="status">{message}</p>}
    <ReviewBasis ids={reportSources(project).ids} /><p className="muted">自动整理可能遗漏或误解要求，请结合原文补充。覆盖状态仅指关联任务中的限定观察；不能推导全部业务、真实同意或群体公平已经全面达标。</p>
  </section>;
}
