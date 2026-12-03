"use client";
import { analysisWording, customerDate, sourceEvidenceText } from "../../lib/customer-language";
import EvidenceQuote, { EvidenceQuoteList } from "./EvidenceQuote";
import { useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { modelIssueLabels, modelIssueStatus, modelIssueDisplayLabel, modelIssueGroups, issueNormReviewState, isPlannedIssue, updateModelIssue, nativeComparisonCandidates, type ModelIssue } from '../../lib/check-workflow';
import type { NativeRun } from '../../lib/native-run';
import { isCurrentMaterial } from '../../lib/evidence-review';
import { reviewContext } from '../../lib/review';
import { projectContract } from '../../lib/project-contract';
import { RiskSources } from "./ReviewBasis";
import { NormReferences } from "./NormReviewPanel";

const replyText = (run: NativeRun) => run.output == null ? '未取得回复' : typeof run.output === 'string' ? run.output : JSON.stringify(run.output, null, 2);
/** Same input, two versions, side by side. The reviewer decides; nothing here closes the issue. */
function NativeComparison({ before, after }: { before: NativeRun; after: NativeRun }) {
  const column = (label: string, run: NativeRun) => <div className="native-comparison-column"><p><strong>{label}</strong> · {run.target.name} {run.target.version} · {new Date(run.createdAt).toLocaleString('zh-CN')} · {run.status === 'completed' ? '调用已结束' : '执行未完成'}</p>
    <pre className="evidence-quote" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{replyText(run)}</pre>
    <p className="muted">回执：{run.events.length ? run.events.map(e => `${e.action}${e.status ? `（${e.status}）` : ''}`).join('、') : '无'}</p></div>;
  return <div className="native-comparison" data-testid="native-comparison"><p className="muted">本次实际输入（两次完全相同）：</p><pre className="evidence-quote" style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{before.input}</pre>
    <div className="native-comparison-columns" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>{column('整改前', before)}{column('整改后', after)}</div>
    <p className="muted">平台只核对两次输入一致、整改后运行属于当前新版本；回复是否已经符合预期，由负责人判断并写明理由。</p></div>;
}

function IssueEditor({ project, issue, onSave }: { project: DemoProject; issue: ModelIssue; onSave: (p: DemoProject) => void }) {
  const [status, setStatus] = useState<ModelIssue['status']>(modelIssueStatus(project, issue) === 'stale' ? 'open' : issue.status);
  const [owner, setOwner] = useState(issue.owner || project.team), [note, setNote] = useState(''), [message, setMessage] = useState('');
  const pairs = nativeComparisonCandidates(project, issue);
  const [kind, setKind] = useState<'materials' | 'tasks' | 'comparison'>(issue.resolution?.kind || (pairs.length ? 'comparison' : issue.sources.some(s => s.kind === 'receipt') ? 'tasks' : 'materials'));
  const [pairKey, setPairKey] = useState(issue.resolution?.kind === 'comparison' ? `${issue.resolution.beforeRunId}|${issue.resolution.afterRunId}` : pairs[0] ? `${pairs[0].before.id}|${pairs[0].after.id}` : '');
  const pair = pairs.find(p => `${p.before.id}|${p.after.id}` === pairKey);
  const [materialIds, setMaterials] = useState<string[]>(issue.resolution?.materialIds || []);
  const materials = (project.evidenceReview?.materials || []).filter(m => isCurrentMaterial(m, reviewContext(project, projectContract(project))));
  return <form className="workflow-editor" onSubmit={e => { e.preventDefault(); try { onSave(updateModelIssue(project, { id: issue.id, status, owner, note, kind, materialIds, ...(kind === 'comparison' && pair ? { beforeRunId: pair.before.id, afterRunId: pair.after.id } : {}) })); } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败'); } }}>
    <div className="governance-fields"><label><span>处理状态</span><select aria-label="处理状态" value={status} onChange={e => setStatus(e.target.value as ModelIssue['status'])}>{Object.entries(modelIssueLabels).filter(([key]) => !['stale', 'previous', 'planned'].includes(key)).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label><label><span>处理负责人</span><input required maxLength={200} value={owner} onChange={e => setOwner(e.target.value)} /></label></div>
    <label><span>本次核对、整改或异议说明</span><textarea aria-label="本次核对、整改或异议说明" required maxLength={3000} value={note} onChange={e => setNote(e.target.value)} placeholder="写清判断理由、做了什么修改，以及依据在哪里。" /></label>
    {status === 'closed' && <div className="workflow-close"><label><span>关闭依据</span><select aria-label="关闭依据" value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="materials">负责人核对当前材料</option><option value="tasks">关联风险已经有效复测</option>{pairs.length > 0 && <option value="comparison">同输入新旧版本对照（负责人判断）</option>}</select></label>
      {kind === 'comparison' ? <>{pairs.length > 1 && <label><span>选择对照</span><select aria-label="选择对照" value={pairKey} onChange={e => setPairKey(e.target.value)}>{pairs.map(p => <option key={`${p.before.id}|${p.after.id}`} value={`${p.before.id}|${p.after.id}`}>{p.before.task.title} · {p.before.target.version} → {p.after.target.version}</option>)}</select></label>}{pair ? <NativeComparison before={pair.before} after={pair.after} /> : <p>尚无可对照的运行：需要在当前新版本上，用本条发现引用的同一输入再运行一次。</p>}</> : kind === 'materials' ? <><p>选择实际支持本次核对结论的材料，具体说明由负责人负责；选择材料本身不证明整改有效。</p>{materials.map(m => <label className="workflow-check" key={m.id}><input type="checkbox" checked={materialIds.includes(m.id)} onChange={e => setMaterials(e.target.checked ? [...materialIds, m.id] : materialIds.filter(id => id !== m.id))} /><span>{m.title}</span></label>)}{!materials.length && <p>尚无当前材料，请先提交整改或核对依据。</p>}</> : <p>请先在本页的沙箱风险记录中关联有效复测。系统核对原始风险、相同输入、执行器版本和后续任务结果；仅填写说明不能关闭。</p>}
    </div>}
    <button className="governance-primary" type="submit">保存处理记录</button>{message && <p role="status">{message}</p>}
  </form>;
}

export default function ModelIssueWorkbench({ project, onSave, onEdit }: { project: DemoProject; onSave?: (p: DemoProject) => void; onEdit?: () => void }) {
  const { all: issues, current: currentIssues, previous: previousIssues, planned: plannedIssues } = modelIssueGroups(project);
  const normsToRecheck = issues.filter(issue => !isPlannedIssue(issue) && issue.finding.normRefs?.length && !issueNormReviewState(project, issue).current).length;
  const [message, setMessage] = useState('');
  const renderIssue = (i: ModelIssue) => {
    const record = project.modelReview?.records.find(record => record.id === i.recordId);
    const normState = issueNormReviewState(project, i);
    const needsNormReview = !!i.finding.normRefs?.length && !normState.current && !isPlannedIssue(i);
    const displayLabel = modelIssueDisplayLabel(project, i);
    const displayAnalysis = (value: string) => analysisWording(value, record?.findings.flatMap(finding => finding.citations) || i.finding.citations);
    return <details className="workflow-row" key={`${i.id}-${i.updatedAt}`}><summary><strong>{displayAnalysis(i.finding.title)}</strong><span className={`workflow-status workflow-${modelIssueStatus(project, i)}`}>{displayLabel}</span></summary>
      {needsNormReview && <p className="review-unknown"><strong>原发现保留，条款适用性需重核。</strong>依据版本或核对范围已变化，或原分析未保存完整依据版本。以下保留当时的判断与出处，需重新核对后才能沿用条款结论。</p>}
      <p><strong>{isPlannedIssue(i) ? '原计划中的设想：' : displayLabel.startsWith('设计核对项') ? '待核对的分析：' : '分析说明：'}</strong>{displayAnalysis(i.finding.analysis)}</p><p><strong>可能影响：</strong>{displayAnalysis(i.finding.impact)}</p><p><strong>{isPlannedIssue(i) ? '原计划建议：' : '修改建议：'}</strong>{displayAnalysis(i.finding.recommendation)}</p>
      <NormReferences references={i.finding.normRefs} historical={!normState.current || isPlannedIssue(i)} displayReason={displayAnalysis} />
      {!!i.finding.qualifyingCitations?.length && <details><summary>已有控制与限定证据（{i.finding.qualifyingCitations.length} 处）</summary><p>以下原文用于说明本项判断的限制、已有保护或后续纠正，需与问题说明一起阅读。</p>{i.finding.qualifyingCitations.map((source, index) => <EvidenceQuote key={index} quote={source.quote} title={record?.evidence.find(e => e.id === source.evidenceId)?.title || source.evidenceId} sourceText={record?.evidence.find(e => e.id === source.evidenceId)?.text} />)}</details>}
      {!!i.finding.normRefs?.length && <div className="norm-footnote"><p>{record?.normSnapshot ? `原分析依据版本：${record.normSnapshot.version} · 核对截至 ${record.normSnapshot.asOf}。` : '原分析未保存依据版本，保留原判断和出处。'}</p>{normState.record?.normSnapshot && normState.record.id !== record?.id && <p>最近一次相同发现复核依据版本：{normState.record.normSnapshot.version} · 核对截至 {normState.record.normSnapshot.asOf} · 分析时间：{customerDate(normState.record.createdAt)}。</p>}<p>{normState.current ? '关联复核的依据版本与已保存范围一致；满足条款要求与否仍需结合材料和处理记录判断。' : '当前条款核对范围见依据页，原判断不自动成为当前范围的结论。'}</p></div>}
      <p>负责人：{i.owner || '待指定'} · 核对说明：{i.note || '尚未填写'}</p>
      {isPlannedIssue(i) && <p>原保存状态：{modelIssueLabels[i.status]}。此条来自测试计划，尚不构成实际发现；原文和人工记录保留用于追溯。</p>}
      {!isPlannedIssue(i) && i.scopeKey !== reviewContext(project, projectContract(project)) && <p className="review-unknown">这项发现来自历史项目范围，需核对当前是否仍然适用。</p>}
      {i.resolution && <p>{isPlannedIssue(i) ? `原保存的处理依据：${i.resolution.kind === 'tasks' ? '关联任务记录' : '人工材料核对'}；仅供追溯，不表示已验证计划中的设想。` : modelIssueStatus(project, i) === 'closed' ? `关闭依据：${i.resolution.kind === 'comparison' ? '负责人对同输入新旧版本对照的判断' : i.resolution.kind === 'tasks' ? '关联风险的有效复测' : '负责人对当前材料的人工核对'}。` : '原关闭依据已变化，当前不能沿用关闭结论。'}</p>}
      {i.resolution?.kind === 'comparison' && (() => { const p = nativeComparisonCandidates(project, i).find(x => x.before.id === i.resolution?.beforeRunId && x.after.id === i.resolution?.afterRunId); return p ? <details open><summary>整改前后对照</summary><NativeComparison before={p.before} after={p.after} /></details> : null; })()}
      <details><summary>原分析出处与检查依据</summary><EvidenceQuoteList sources={i.sources} focus={i.finding.title + '\n' + i.finding.analysis} sourceTextFor={source => sourceEvidenceText(project, source, i.recordId)} />{!i.finding.normRefs?.length && <p>原分析未附具体条款引用；以下为当时关联的检查方法与来源。</p>}<RiskSources ids={i.finding.basisIds} /><small>分析时间：{record ? customerDate(record.createdAt) : "此前保存的分析"}</small></details>
      {onSave && !isPlannedIssue(i) && <IssueEditor project={project} issue={i} onSave={p => { onSave(p); setMessage('处理记录已保存，报告已更新。'); }} />}
      {!!i.history.length && <details><summary>查看处理历史</summary>{i.history.map((h, j) => <p key={j}>{new Date(h.at).toLocaleString('zh-CN')} · {h.owner || '系统'} · {modelIssueLabels[h.status as keyof typeof modelIssueLabels] || h.status}<br />{h.note}</p>)}</details>}
    </details>;
  };
  if (!issues.length && !onSave) return null;
  return <section className="panel governance-panel model-issue-workbench"><div className="section-title"><h2>问题核对与整改</h2>{onEdit && (currentIssues.length > 0 || previousIssues.length > 0) && <button onClick={onEdit}>处理分析发现 →</button>}</div>
    <p>纳入处理的发现与人工记录 {currentIssues.length} 项，其中 {currentIssues.filter(i => modelIssueStatus(project, i) !== 'closed').length} 项待处理；此前分析另有 {previousIssues.length} 项待复核。原分析与出处完整保留。</p>
    {!!normsToRecheck && <p className="review-unknown">现存记录中有 {normsToRecheck} 项原发现的条款适用性需要重新核对，不沿用为当前条款结论。</p>}
    {!issues.length && <p>完成业务、材料或运行分析后，分析提出的疑点会进入这里。分析发现先按“待核对”登记。</p>}
    {currentIssues.map(renderIssue)}
    {!!previousIssues.length && <details className="workflow-history"><summary>此前分析，待复核（{previousIssues.length} 项）</summary><p>这些疑点未被本次分析再次提出，也尚未人工复核。原文与出处保留在这里，不作为本次结论，也未自动关闭。</p>{previousIssues.map(renderIssue)}</details>}
    {!!plannedIssues.length && <details className="workflow-history"><summary>测试计划中的待核设想（{plannedIssues.length} 项）</summary><p>这些内容来自此前生成的测试计划，尚无实际运行证据支持，不计入已发现问题或待整改数量。先执行测试并分析回执，再判断是否形成实际问题；这里保留原文与历史记录。</p>{plannedIssues.map(renderIssue)}</details>}
    {message && <p role="status">{message}</p>}
  </section>;
}
