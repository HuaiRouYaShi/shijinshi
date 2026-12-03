"use client";

import SkipToContent from "./SkipToContent";
import { useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import type { DemoProject } from '../../lib/platform-demo';
import type { IntakeFields, SubmissionMode } from '../screens/model';
import { blankDocumentFields, buildDocumentProject, DOCUMENT_INTAKE_KEY, hasIntakeContent, readDocumentDraft, withDocumentAnswers } from '../../lib/document-intake';
import { currentModelReview, modelContext } from '../../lib/model-review';
import { getModelStatus, requestModelReview, type ModelStatus, type ReviewProgress } from '../../lib/model-client';
import { readMaterialBatch, type SelectedMaterial } from '../../lib/material-upload';
import MaterialFilePicker from './MaterialFilePicker';
import { MaterialPreparationGuide, MaterialPreparationResult } from './MaterialPreparation';
import './document-intake.css';

type Props = { onExit: () => void; onModeChange: (mode: SubmissionMode) => void; onCreate: (project: DemoProject) => void };
const correctionQuestion = '对材料理解的补充或纠正';
const failureMessage = (failure: unknown, fallback: string) => (failure instanceof Error ? failure.message : fallback).trim().replace(/[。.!！?？]+$/u, '');

export default function DocumentIntake({ onExit, onModeChange, onCreate }: Props) {
  const [fields, setFields] = useState<IntakeFields>(blankDocumentFields);
  const [files, setFiles] = useState<SelectedMaterial[]>([]);
  const [unreadFiles, setUnreadFiles] = useState<string[]>([]);
  const [project, setProject] = useState<DemoProject>();
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [step, setStep] = useState<'materials' | 'clarify'>('materials');
  const [status, setStatus] = useState<ModelStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [error, setError] = useState('');
  const [nameError, setNameError] = useState(false);
  const [restored, setRestored] = useState('');
  const [storageError, setStorageError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const controller = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const record = project && currentModelReview(project);
  const materialCount = project?.evidenceReview?.materials.filter(item => !item.supersededBy).length || 0;

  /* eslint-disable react-hooks/set-state-in-effect -- Restore only this local unfinished material intake. */
  useEffect(() => {
    try {
      const raw = localStorage.getItem(DOCUMENT_INTAKE_KEY);
      if (raw) {
        const saved = readDocumentDraft(JSON.parse(raw));
        if (!saved) throw new Error('草稿格式不完整');
        setFields(saved.fields); setProject(saved.project); setAnswers(saved.answers); setStep(saved.step); setUnreadFiles(saved.pendingFiles);
        const count = saved.project?.evidenceReview?.materials.filter(item => !item.supersededBy).length || 0;
        if (count || hasIntakeContent(saved.fields)) setRestored(count ? `已恢复项目说明及 ${count} 份完整文字材料，可继续核查。` : '已恢复上次填写的项目说明；文件尚未读取，请重新选择。');
      }
    } catch { setError('上次材料草稿未能恢复，请重新选择文件。'); }
    setLoaded(true);
    const abort = new AbortController();
    getModelStatus(abort.signal).then(setStatus).catch(() => { if (!abort.signal.aborted) setStatus({ configured: false, message: '分析服务暂不可用' }); });
    return () => { abort.abort(); controller.current?.abort(); };
  }, []);
  useEffect(() => {
    if (!loaded) return;
    try { localStorage.setItem(DOCUMENT_INTAKE_KEY, JSON.stringify({ fields, project, answers, step, pendingFiles: files.length ? files.map(item => item.file.name) : unreadFiles })); setStorageError(''); }
    catch { setStorageError('浏览器空间不足，当前页面仍保留材料。请勿刷新；可先保存到工作台并下载项目备份。'); }
  }, [loaded, fields, project, answers, step, files, unreadFiles]);
  /* eslint-enable react-hooks/set-state-in-effect */
  useEffect(() => { if (loaded) heading.current?.focus(); }, [step, loaded]);

  const finish = (result: DemoProject) => {
    try { localStorage.removeItem(DOCUMENT_INTAKE_KEY); } catch { /* Workspace reports its own persistence errors. */ }
    onCreate(result);
  };
  const onStage = (stage: ReviewProgress) => setProgress(stage.message);
  const prepare = async () => {
    if (busy) return;
    if (!fields.name.trim()) { setNameError(true); setError('请填写项目名称，方便识别本次报告。'); document.querySelector<HTMLInputElement>('[name="documentProjectName"]')?.focus(); return; }
    if (!files.length && !materialCount) { setError('请至少选择一份材料。'); return; }
    if (!status) return;
    controller.current = new AbortController(); setBusy(true); setError(''); setRestored('');
    try {
      let input = withDocumentAnswers(buildDocumentProject(fields, project), answers);
      if (files.length) {
        const evidenceReview = await readMaterialBatch(files, input, { signal: controller.current.signal, onFile: (name, index, total) => setProgress(`正在读取第 ${index} / ${total} 份材料：${name}`) });
        input = { ...input, evidenceReview }; setFiles([]); setUnreadFiles([]);
      }
      // Preserve full materials before analysis starts, including if analysis is cancelled.
      setProject(input);
      try { localStorage.setItem(DOCUMENT_INTAKE_KEY, JSON.stringify({ fields, project: input, answers, step: 'materials', pendingFiles: [] })); }
      catch { setStorageError('材料已在当前页面保留，但浏览器未能保存。请勿刷新；可先保存到工作台。'); }
      if (!status.configured) { setProgress('材料已读取，分析服务暂不可用。可以先保存项目，稍后在工作台继续。'); return; }
      setProgress('材料已读取，正在提交分析…');
      const updated = await requestModelReview(input, 'review', controller.current.signal, onStage);
      setProject(updated); setStep('clarify'); setProgress('材料已读完。请核对下面的理解，只补充仍不清楚的地方。');
    } catch (failure) {
      setProgress('');
      setError(controller.current?.signal.aborted ? '本次处理已取消。已保存的材料保留，尚未读完的文件仍在选择列表中。' : `${failureMessage(failure, '材料分析未完成，请重试')}。`);
    } finally { setBusy(false); controller.current = null; }
  };
  const saveForLater = async () => {
    if (!project || busy) return;
    controller.current = new AbortController(); setBusy(true); setError('');
    try {
      let current = buildDocumentProject(fields, project);
      if (files.length) current = { ...current, evidenceReview: await readMaterialBatch(files, current, { signal: controller.current.signal, onFile: (name, index, total) => setProgress(`正在读取第 ${index} / ${total} 份材料：${name}`) }) };
      finish(withDocumentAnswers(current, answers));
    } catch (failure) { setProgress(''); setError(`${failureMessage(failure, '保存未完成')}。`); }
    finally { setBusy(false); controller.current = null; }
  };
  const complete = async () => {
    if (!project || !record || busy) return;
    const input = withDocumentAnswers(project, answers);
    if (modelContext(input) === modelContext(project)) { finish(project); return; }
    if (!status?.configured) { setError('补充内容需要重新分析，分析服务暂不可用。回答已保留，请稍后重试。'); return; }
    controller.current = new AbortController(); setBusy(true); setError(''); setProgress('正在结合补充内容更新分析…');
    // Keep the last usable record and the pending answers separately if this request fails.
    try { const updated = await requestModelReview(input, 'review', controller.current.signal, onStage); finish(updated); }
    catch (failure) { setProgress(''); setError(controller.current?.signal.aborted ? '已取消更新。补充回答与此前分析均保留，可稍后重试。' : `${failureMessage(failure, '更新未完成，请重试')}。`); }
    finally { setBusy(false); controller.current = null; }
  };
  const hasNewAnswers = !!project && modelContext(withDocumentAnswers(project, answers)) !== modelContext(project);

  return <main className="intake-page document-intake">
    <SkipToContent />
    <header className="intake-header"><button className="brand" onClick={onExit}><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized /><span><b>试金石</b><small>面向OPC的智能体伦理与安全审计平台</small></span></button><button className="close-intake" onClick={onExit}>退出检查</button></header>
    <div className="intake-shell"><aside className="intake-aside"><h1><span>从已有材料</span><span>生成核查报告</span></h1><p>按国家规定的材料框架核查已有内容。材料不齐也能开始，平台会说明还需补充什么，以及为什么需要。</p><div className="selected-entry-mode"><span>开始方式</span><strong>我有相关材料</strong></div><ol><li className={step === 'materials' ? 'active' : 'done'}><b>1</b><span>提交材料</span></li><li className={step === 'clarify' ? 'active' : ''}><b>2</b><span>补充不清楚的信息</span></li><li><b>3</b><span>获取报告</span></li></ol><div className="intake-data-note"><strong>材料文字保存在本机</strong><span>本次回答及材料用于生成检查报告，由平台分析服务处理。请移除密钥和不必要的个人信息。</span></div></aside>
      <section className="intake-stage" id="primary-content" aria-busy={busy}><div className="intake-stage-head"><div><small>{step === 'materials' ? '先提交已有材料' : '材料已读完'}</small><h2 ref={heading} tabIndex={-1}>{step === 'materials' ? '项目与材料' : '核对理解，补充信息'}</h2></div></div>
        <div className="intake-body">
          {step === 'materials' ? <><p className="form-lead">填写项目名称并选择文件即可开始。材料已经写清楚的内容，无需再次抄写。</p><div className="form-grid" inert={busy}><label className="wide"><span>项目名称 *</span><input name="documentProjectName" required maxLength={200} value={fields.name} aria-invalid={nameError} aria-describedby={nameError ? 'document-name-error' : undefined} onChange={event => { setFields({ ...fields, name: event.target.value }); setNameError(false); }} placeholder="例如：网页检索助手" />{nameError && <small className="field-error" id="document-name-error">请填写项目名称</small>}</label><label><span>项目负责人（可选）</span><input value={fields.owner} maxLength={200} onChange={event => setFields({ ...fields, owner: event.target.value })} placeholder="暂不填写会标为待指定" /></label><label className="wide"><span>需要补充的用途或背景（可选）</span><textarea rows={3} maxLength={6000} value={fields.summary} onChange={event => setFields({ ...fields, summary: event.target.value })} placeholder="材料未写明时再补充。例如：准备采用哪个示例、哪些是实际部署配置、希望重点核对什么。" /></label></div>
            <MaterialPreparationGuide />
            <MaterialFilePicker files={files} onChange={next => { setFiles(next); setUnreadFiles([]); }} disabled={busy} onError={setError} />
            {!!unreadFiles.length && <p className="document-feedback" role="status">上次还有 {unreadFiles.length} 份文件尚未读取：{unreadFiles.join('、')}。只恢复了文件名，请重新选择文件；它们尚未计入材料或报告。<button type="button" className="text-button" disabled={busy} onClick={() => setUnreadFiles([])}>不再提交这些文件</button></p>}
            {!!materialCount && <details className="document-saved-materials"><summary>已读取 {materialCount} 份材料，重试时无需重新上传</summary>{project!.evidenceReview!.materials.filter(item => !item.supersededBy).map(item => <div key={item.id}><span>{item.title}<small>{new TextEncoder().encode(item.content).length.toLocaleString()} 字节 · 完整文字已保留</small></span><button type="button" className="text-button" disabled={busy} onClick={() => setProject({ ...project!, evidenceReview: { ...project!.evidenceReview!, materials: project!.evidenceReview!.materials.filter(material => material.id !== item.id) } })}>移除</button></div>)}</details>}
            <details className="document-extraction-note"><summary>哪些文件可以提交？</summary><p>科技活动方案、伦理风险评估与应急预案、承诺书及其他相关附件都可以，草稿也可先交。公开资料请保留来源和版本，说明是否用于本项目。PDF、Word 提取文字后核查，行号用于定位提取文本，不等于原文件页码。材料不会被执行，测试文档不会自动计作沙箱实测。</p></details>
          </> : record && <><section className="document-understanding"><h3>从材料中读到的工作方式</h3><p>{record.understanding}</p><p className="muted">这是对本次材料的理解。框架支持的能力、示例配置与实际部署分别判断，不会自动视为已确认的产品权限。</p></section>
            <MaterialPreparationResult record={record} />
            <div className="document-questions" inert={busy}><h3>{record.questions.length ? '只补充这些不清楚的地方' : '可以补充或纠正理解'}</h3><p>不确定的内容可以留空；报告会明确保留待确认事项，不会据此认定问题已经发生。</p>{record.questions.map((question, index) => <label key={`${index}-${question.question}`}><span>{question.question}</span><small>{question.reason}</small><textarea rows={3} maxLength={4000} value={answers[question.question] ?? project?.modelReview?.answers.find(answer => answer.question === question.question)?.answer ?? ''} onChange={event => setAnswers({ ...answers, [question.question]: event.target.value })} /></label>)}<label><span>补充或纠正上面的理解（可选）</span><textarea rows={3} maxLength={4000} value={answers[correctionQuestion] || ''} onChange={event => setAnswers({ ...answers, [correctionQuestion]: event.target.value })} placeholder="例如：这是上游示例，还没有实际部署；某个工具只用于演示。" /></label></div></>}
          {restored && <p className="intake-save-message" role="status">{restored}</p>}
          {storageError && <p className="document-feedback" role="alert">{storageError}</p>}
          <p className="muted">{!status ? '正在确认分析服务…' : status.configured ? '分析会保留原文出处与待核事项。生成报告后，还可以继续补充材料。' : '分析服务暂不可用。可以先读取材料并保存项目，稍后继续。'}</p>
          {progress && !error && <p className="document-feedback" role="status" aria-live="polite">{progress}</p>}
          {error && <p className="document-feedback error-text" role="alert">{error}</p>}
          {busy && <button className="text-button" onClick={() => controller.current?.abort()}>取消本次分析</button>}
        </div>
        <div className="intake-footer">{step === 'materials' ? <button disabled={busy} onClick={() => onModeChange('guided')}>还没有材料？从想法开始</button> : <button disabled={busy} onClick={() => { setStep('materials'); setError(''); setProgress(''); }}>返回材料</button>}{step === 'materials' ? <button className="continue" disabled={busy || !status || (!files.length && !materialCount)} onClick={prepare}>{busy ? '正在处理…' : status?.configured ? '读取材料，开始核查 →' : '读取并保留材料 →'}</button> : <button className="continue" disabled={busy || !record} onClick={complete}>{busy ? '正在更新…' : hasNewAnswers ? '结合补充内容生成报告 →' : '查看本次核查报告 →'}</button>}</div>
        {project && step === 'materials' && !busy && <div className="document-save-later"><button className="text-button" onClick={saveForLater}>先保存项目，稍后继续</button></div>}
      </section></div>
  </main>;
}
