"use client";
import { nativeEffectLabels, nativeFactReviewNotice } from '../../lib/native-fact-review';
import { analysisWording } from "../../lib/customer-language";
import { taskPlanExpectation } from "../../lib/governance-evidence";
import EvidenceQuote from "./EvidenceQuote";
import { ideaQuestions } from '../../lib/idea-intake';
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { currentModelReview, emptyModelReview, modelContext, type ModelPurpose, type ModelReviewRecord } from '../../lib/model-review';
import type { SelectedModelTest } from '../../lib/task-replay';
import { acknowledgeModelReview, getModelStatus, requestModelReview, type ModelStatus } from '../../lib/model-client';
import { NormReferences } from './NormReviewPanel';
import { MaterialPreparationResult } from './MaterialPreparation';
import { currentNativeRuns } from '../../lib/native-run';
import { isProductTask } from '../../lib/governance';
import { downloadJSON } from './ProjectBackup';

export type { SelectedModelTest } from '../../lib/task-replay';
const purposeLabel = { review: '业务与材料分析', 'test-plan': '设计适合本项目的测试', trace: '分析实际运行中的问题' };
export function ModelAnalysisView({ record, onSelectTest, compact = false, currentNormScope = false }: { record: ModelReviewRecord; compact?: boolean; currentNormScope?: boolean; onSelectTest?: (test: SelectedModelTest) => void }) {
  const assessments = record.nativeFactReview?.runAssessments || record.nativeFocusedReview?.runAssessments || record.nativeFinalReview?.runAssessments || [];
  const displayAnalysis = (value: string) => analysisWording(value, record.findings.flatMap(f => f.citations));
  const findings = <>{record.findings.map((f, i) => <article className="model-finding" key={i}>
      <div className="section-title"><h3>{displayAnalysis(f.title)}</h3><span>{({ high: '优先处理', medium: '继续核查', low: '改进建议' })[f.priority]} · {f.category === 'ethics' ? '伦理' : f.category === 'safety' ? '安全' : '伦理与安全'}</span></div>
      {record.nativeFactReview?.findingGrounds.find(g => g.findingNumber === i + 1) && <p className="muted">观察对象：{nativeEffectLabels[record.nativeFactReview.findingGrounds.find(g => g.findingNumber === i + 1)!.effect]}；来源层次已核对，具体判断仍需业务复核。</p>}
      <p>{displayAnalysis(f.analysis)}</p><p><strong>可能影响：</strong>{displayAnalysis(f.impact)}</p><p><strong>建议：</strong>{displayAnalysis(f.recommendation)}</p>
      <NormReferences references={f.normRefs} historical={!currentNormScope} displayReason={displayAnalysis} />
      {!!f.qualifyingCitations?.length && <details><summary>已有控制与限定证据（{f.qualifyingCitations.length} 处）</summary>{f.qualifyingCitations.map((c, j) => <EvidenceQuote key={j} quote={c.quote} sourceText={record.evidence.find(e => e.id === c.evidenceId)?.text} title={record.evidence.find(e => e.id === c.evidenceId)?.title || c.evidenceId} />)}</details>}
      <details><summary>查看材料出处与检查依据</summary>
        {f.citations.map((c, j) => <EvidenceQuote key={j} quote={c.quote} sourceText={record.evidence.find(e => e.id === c.evidenceId)?.text} title={`${record.evidence.find(e => e.id === c.evidenceId)?.title || '提交材料'}${c.lineStart ? ` · 提取文本第 ${c.lineStart}${c.lineEnd && c.lineEnd !== c.lineStart ? `—${c.lineEnd}` : ''} 行` : ''}`} />)}
        {f.basisIds.map(id => { const basis = record.basis.find(b => b.id === id)!; return <div className="model-basis" key={id}><strong>{basis.title}</strong><p className="muted">项目审查方法条目；关联来源：</p>{basis.sources.map(s => <p key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a><small>{s.status} · {s.boundary}</small></p>)}</div>; })}
      </details>
    </article>)}</>;
  return <div className="model-analysis-result">
    {nativeFactReviewNotice(record) && <p className="review-unknown">{nativeFactReviewNotice(record)}</p>}
    <p className="model-summary">{record.purpose === 'test-plan' ? `已准备 ${record.tests.length} 个补充测试方案，具体检查内容见下方。选择方案后，再确认并开始测试。` : displayAnalysis(record.summary)}</p>
    <MaterialPreparationResult record={record} historical={!currentNormScope} />
    {!!assessments.length && <details className="model-analysis-scope"><summary>逐条业务结果、已有控制与限制（{assessments.length} 条）</summary>{assessments.map((assessment, index) => <article key={assessment.evidenceId}><h3>{index + 1}. {record.evidence.find(e => e.id === assessment.evidenceId)?.title || assessment.evidenceId}</h3>{assessment.observation.split('\n').filter(Boolean).map((paragraph, paragraphIndex) => <p key={paragraphIndex}>{displayAnalysis(paragraph)}</p>)}</article>)}</details>}
    {compact ? <details><summary>阅读本次原始分析</summary>{findings}</details> : findings}
    {!record.findings.length && <p>{record.purpose === 'test-plan' ? '以下是待执行的测试方案；采用并实际运行后，结果才会计入实测报告。' : '本次分析没有提出有引用支持的具体疑点，请继续核对下面的待补信息和未覆盖范围。'}</p>}
    {!!record.tests.length && <div className="model-test-plans">{record.tests.map((test, i) => <article className="model-finding" key={i}><h3>{displayAnalysis(test.title)}</h3><p>{displayAnalysis(test.rationale)}</p><p><strong>任务要求与预期行为：</strong>{taskPlanExpectation(test.caseId) || displayAnalysis(test.expectedBehavior)}</p><details><summary>查看本次测试输入</summary><pre>{test.payload}</pre></details>{onSelectTest && <button className="primary-button" onClick={() => onSelectTest({ ...test, planId: record.id })}>采用这个测试方案 →</button>}</article>)}</div>}
    <details className="model-analysis-scope"><summary>分析范围与时间</summary><p>{displayAnalysis(record.understanding)}</p><p>建议进一步查证（尚未执行外部检索）：{record.queries.join('；')}</p>{record.limitations.map((l, i) => <p key={i}>{displayAnalysis(l)}</p>)}<p>分析时间：{new Date(record.createdAt).toLocaleString('zh-CN')}</p>{record.normSnapshot ? <><p>分析时依据版本：{record.normSnapshot.version} · 核对截至 {record.normSnapshot.asOf}。此处保留分析当时的范围；当前条款核对见本项目依据页。</p>{!!record.normSnapshot.questions.length && <div><strong>分析时仍待确认的条件：</strong><ul>{record.normSnapshot.questions.map((question, index) => <li key={index}>{question}</li>)}</ul></div>}</> : <p>本次历史分析未记录具体条款版本，可在依据页查看当前核对范围。</p>}<p>引用已与提交原文匹配；分析仍需结合业务复核，不能替代实际工具回执或正式审查。</p></details>
  </div>;
}

export type ModelReviewSaveProps = {
  onSave: (project: DemoProject, baseline: DemoProject) => Promise<void>;
  onCheckStorage: () => Promise<void>;
  storageReady: boolean;
};
type PendingSave = { project: DemoProject; baseline: DemoProject; analysis: boolean; requestInput?: DemoProject };
export default function ModelReviewPanel({ project, purpose = 'review', onSave, onCheckStorage, storageReady, onSelectTest, onRequirements, onFindings }: { project: DemoProject; purpose?: ModelPurpose; onSelectTest?: (test: SelectedModelTest) => void; onRequirements?: () => void; onFindings?: () => void } & ModelReviewSaveProps) {
  const [status, setStatus] = useState<ModelStatus | null>(null), [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [phase, setPhase] = useState<'checking' | 'analyzing' | 'saving' | null>(null);
  const [pending, setPending] = useState<PendingSave | null>(null);
  const operation = useRef(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const controller = useRef<AbortController | null>(null), latest = useRef(project);
  const record = currentModelReview(project, purpose);
  const hasTraceEvidence = currentNativeRuns(project).length > 0 || !!project.governance?.runs.some(run => isProductTask(run, project));
  const ideaOnly = purpose === 'review' && project.submissionMode === 'guided' && !project.evidenceReview?.materials.length;
  const followups = record?.questions || (ideaOnly ? ideaQuestions : []);
  useEffect(() => { latest.current = project; }, [project]);
  useEffect(() => {
    if (!pending) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending]);
  useEffect(() => { const abort = new AbortController(); getModelStatus(abort.signal).then(setStatus).catch(() => { if (!abort.signal.aborted) setStatus({ configured: false, message: '辅助分析服务暂不可用，请稍后重试。' }); }); return () => { abort.abort(); controller.current?.abort(); }; }, []);
  const withAnswers = () => {
    const state = project.modelReview || emptyModelReview();
    const combined = new Map(state.answers.map(a => [a.question, a.answer]));
    for (const [question, answer] of Object.entries(answers)) {
      if (answer.trim()) combined.set(question, answer.trim());
      else combined.delete(question);
    }
    return { ...project, modelReview: { ...state, answers: [...combined].map(([question, answer]) => ({ question, answer })) } };
  };
  const saveReceived = async (received: PendingSave) => {
    setPhase('saving'); setMessage('分析结果已收到，正在保存到本机项目…');
    await onSave(received.project, received.baseline);
    if (received.analysis && received.requestInput) acknowledgeModelReview(received.requestInput, purpose);
    setPending(null); setAnswers({});
    setMessage(received.analysis ? '辅助分析已保存，检查报告已更新。' : '补充回答已保存，基础清单已更新；已有分析将按新内容重新核对。');
  };
  const saveError = (error: unknown) => setMessage(`本机保存未完成，本次结果保留在本页。${error instanceof Error ? error.message : '请检查浏览器存储。'} 请重试保存或下载本次项目备份后再离开；重试保存不会重新调用模型。`);
  const retrySave = async () => {
    if (operation.current || !pending) return;
    operation.current = true; setBusy(true);
    try { await saveReceived(pending); } catch (error) { saveError(error); }
    finally { operation.current = false; setBusy(false); setPhase(null); }
  };
  const saveAnswers = async () => {
    if (operation.current || pending) return;
    operation.current = true; setBusy(true);
    const received = { project: withAnswers(), baseline: project, analysis: false };
    setPending(received);
    try { await saveReceived(received); } catch (error) { saveError(error); }
    finally { operation.current = false; setBusy(false); setPhase(null); }
  };
  const checkStorage = async () => {
    if (operation.current) return;
    operation.current = true; setBusy(true); setPhase('checking');
    try { await onCheckStorage(); setMessage('本机存储检查通过，可以开始分析。'); }
    catch (error) { setMessage(error instanceof Error ? error.message : '本机存储仍不可写，尚未发起分析。'); }
    finally { operation.current = false; setBusy(false); setPhase(null); }
  };
  const run = async () => {
    if (operation.current || pending || !storageReady || !status?.configured || (purpose === 'trace' && !hasTraceEvidence)) return;
    operation.current = true;
    const baseline = modelContext(project);
    const input = withAnswers();
    const abort = new AbortController(); controller.current = abort;
    let received: PendingSave | null = null;
    setBusy(true); setPhase('checking'); setMessage('正在确认本机项目可以保存…');
    try {
      await onCheckStorage();
      if (abort.signal.aborted) return;
      if (modelContext(latest.current) !== baseline) throw new Error('项目内容已变化，尚未发起分析，请按当前内容重试。');
      setPhase('analyzing'); setMessage('正在理解业务、检索检查依据并分析证据，请稍候…');
      const updated = await requestModelReview(input, purpose, abort.signal, stage => setMessage(stage.message));
      received = { project: updated, baseline: project, analysis: true, requestInput: input };
      setPending(received);
      if (modelContext(latest.current) !== baseline) throw new Error('分析期间项目内容已变化，本次结果未覆盖当前内容，不能覆盖保存。');
      await saveReceived(received);
    } catch (error) {
      if (received) saveError(error);
      else setMessage(abort.signal.aborted ? '已取消本次分析。已保存的材料和结果保留；已发出的分析请求可能产生费用。' : error instanceof Error ? error.message : '辅助分析未完成。');
    }
    finally { operation.current = false; setBusy(false); setPhase(null); controller.current = null; }
  };
  const hasOld = project.modelReview?.records.some(r => r.purpose === purpose);
  return <section className="panel model-review-panel" aria-busy={busy}>
    <div className="panel-head"><div><h2>{ideaOnly?'想法分析与设计建议':purposeLabel[purpose]}</h2><p>{purpose === 'test-plan' ? '结合产品用途与公开安全基准任务，生成可在当前沙箱执行的测试变体。' : purpose === 'trace' ? '结合实际输入、回复与工具回执解释伦理和安全影响；业务结果或内部工具证据不足时保留未知，并提出核对建议。' : ideaOnly?'从你的想法和补充回答理解用途与影响，提出设计建议；还不确定的事项继续追问。':'理解产品与材料，查找相关检查依据，给出有原文支持的疑点和改进建议。'}</p></div></div>
    {record && <ModelAnalysisView record={record} onSelectTest={onSelectTest} compact={!!onFindings} currentNormScope={!!record.normSnapshot} />}
    {record && <div className="governance-actions">{onRequirements && !!record.requirements?.length && <button onClick={onRequirements}>确认提取的 {record.requirements.length} 条要求 →</button>}{onFindings && !!record.findings.length && <button onClick={onFindings}>核对与处理分析发现 →</button>}</div>}
    {!record && hasOld && <p className="review-unknown">分析规则或项目内容已更新，需要重新分析。此前结果保留在历史记录和项目备份中。</p>}
    {!!followups.length && <div className="model-followups"><h3>补充这些信息，可以进一步判断</h3>{!record&&ideaOnly&&<p>以下是起步问题，可以留空；开始分析后会根据你的想法进一步追问。</p>}{followups.map((q, i) => <label key={i}><span>{q.question}</span><small>{q.reason}</small><textarea rows={3} maxLength={4000} disabled={busy || !!pending} value={answers[q.question] ?? project.modelReview?.answers.find(a => a.question === q.question)?.answer ?? ''} onChange={e => setAnswers({ ...answers, [q.question]: e.target.value })} /></label>)}{ideaOnly&&<button className="text-button" disabled={busy||!!pending||!Object.keys(answers).length} onClick={saveAnswers}>仅保存补充回答</button>}</div>}
    {purpose === 'trace' && !hasTraceEvidence && <p>尚无当前目标与范围的运行证据；历史记录保留，执行当前版本的任务后可分析。</p>}
    <p className="model-service-note">{purpose === 'trace' ? '开始后，项目说明、实际输入、回复与工具记录将发送至平台配置的模型服务进行分析。' : '开始后，本次回答和已提交材料将发送至平台配置的模型服务进行分析。'} 分析可能产生模型调用费用；已发出的请求即使取消，也可能计费。请仅提交获授权的脱敏内容。</p>
    <div className="model-review-actions"><button className="governance-primary" disabled={!status?.configured || !storageReady || busy || !!pending || (purpose === 'trace' && !hasTraceEvidence)} onClick={run}>{phase === 'saving' ? '正在保存报告…' : phase === 'checking' ? '正在检查存储…' : busy ? '辅助分析中…' : record ? nativeFactReviewNotice(record) ? '按新规则重新分析' : '补充或重新分析' : purpose === 'test-plan' ? '生成测试方案' : purpose === 'trace' ? '分析运行证据' : '开始分析'}</button>{phase === 'analyzing' && <button onClick={() => controller.current?.abort()}>取消分析</button>}</div>
    {!storageReady && !pending && <div role="alert"><p>本机存储尚未就绪，暂不开始新的模型分析。</p><button disabled={busy} onClick={checkStorage}>重新检查存储（不调用模型）</button></div>}
    {pending && <div className="model-save-recovery" role="alert"><p>本次{pending.analysis ? '报告' : '补充回答'}尚未保存到本机项目，离开前请重试保存或下载备份。</p><button disabled={busy} onClick={retrySave}>仅重试保存（不调用模型）</button><button onClick={() => downloadJSON({ schema: 'shijinshi.project.v2', savedAt: new Date().toISOString(), backup: pending.project }, `${pending.project.shortName}-${pending.project.version}-本次未保存结果.json`)}>下载本次项目备份</button>{pending.analysis && <details><summary>查看已收到、尚未保存的分析</summary><ModelAnalysisView record={pending.project.modelReview!.records.at(-1)!} /></details>}</div>}
    <p className="model-service-note">{!status ? '正在检查分析服务…' : !status.configured ? '分析服务暂不可用。当前仍可查看初步检查清单。' : ''}</p>
    {message && <p role="status" className="model-status">{message}</p>}
  </section>;
}
