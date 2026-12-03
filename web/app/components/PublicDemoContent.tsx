"use client";
import { publicDemos, renderPublicDemoReport, brandText, type PublicDemo } from '../../lib/public-demos';
import type { SubmissionMode, WorkspaceView } from '../screens/model';
import CheckReport from './CheckReport';
import WorkbenchOverview from './WorkbenchOverview';
import EvidenceChecklist from './EvidenceChecklist';
import { projectContract } from '../../lib/project-contract';
import { reviewContext } from '../../lib/review';
import { emptyEvidenceReview } from '../../lib/evidence-review';
import './public-demos.css';

type Enter = (id: string, view?: WorkspaceView) => void;
export function DemoGallery({ onEnterProject }: { onEnterProject: Enter }) {
  return <section className="demo-gallery" aria-labelledby="demo-gallery-title">
    <h2 id="demo-gallery-title">两个公开案例</h2>
    <p>从想法与公开材料开始，看看一份预审报告怎样形成。可运行智能体请新建项目后接入测试。</p>
    <div className="demo-gallery-list">{publicDemos.map((demo, index) => <button key={demo.project.id} onClick={() => onEnterProject(demo.project.id, 'overview')}>
      <span>{`0${index + 1}`} · {demo.stageLabel}</span><strong>{demo.project.shortName}</strong><p>{demo.summary}</p><small>{demo.sourceLabel}</small><b>查看案例 →</b>
    </button>)}</div>
  </section>;
}
function SourceList({ demo }: { demo: PublicDemo }) {
  return <ul className="demo-sources">{demo.sources.map(source => <li key={source.url}><a href={source.url} target="_blank" rel="noreferrer">{source.title} · {'查看固定版本原件'} ↗</a><a href={source.localUrl} download>下载原件</a><details><summary>文件校验值</summary><code>{source.sha256}</code></details></li>)}</ul>;
}
function IdeaWalkthrough({ demo }: { demo:PublicDemo }) {
  if(!demo.ideaConversation)return null;
  return <section className="panel demo-idea-walkthrough"><h2>开始时，只有这一段想法</h2><blockquote>{demo.input}</blockquote><p>没有 README，也没有现成产品。下面展示如何通过补充问题，逐步形成设计建议；实际使用时，没想好的内容可以暂时留空。</p><details><summary>查看从想法到设计的演示问答</summary><p className="muted">问答由试金石编排，用于演示信息怎样补充，不是 GPT Researcher 团队访谈或真实模型运行记录。</p>{demo.ideaConversation.map(q=><article key={q.id}><h3>{q.question}</h3><p className="muted">为什么问：{q.reason}</p><p><strong>演示回答：</strong>{q.answer}</p></article>)}</details><h3>仍然没有确定的事</h3><ul>{demo.ideaPending?.map(q=><li key={q}>{q}</li>)}</ul><p>这些问题会留在初步报告中，不把未作出的设计决定算作已发生的漏洞。</p></section>;
}
function Sources({demo}:{demo:PublicDemo}) {
  return demo.stage==='guided'?<details className="panel"><summary>案例灵感来源（不作为审查材料）</summary><p>GPT Researcher 只用于说明现实中有这类研究助手。上面的检查依据是最初的想法与演示回答，不是对 README 逐行挑问题。</p><SourceList demo={demo}/></details>:<section className="panel"><h2>本案例的来源与范围</h2><p>{demo.scope}</p><SourceList demo={demo}/></section>;
}
function Notes({ demo }: { demo: PublicDemo }) {
  return <section className="demo-notes panel"><h2>{demo.stage === 'guided' ? '从想法与回答形成的设计建议' : '材料核对发现与建议'}</h2>
    <p>{demo.stage==='guided'?'每项建议对应最初的想法或演示回答；没有回答的事情继续保留为待确认。':'以下要点由试金石根据所列原件整理，来源和观察范围随每项保留。'}</p>
    {demo.notes.map((note,index) => <article key={note.title}><span>{String(index+1).padStart(2,'0')} · {note.status}</span><h3>{note.title}</h3><p>{note.observation}</p><p><strong>下一步：</strong>{note.action}</p>{note.ideaReferences?.map((ref,i)=><details key={`idea-${i}`}><summary>查看依据 · {ref.answerId?'演示补充回答':'最初的一段想法'}</summary>{ref.answerId&&<p>{demo.ideaConversation?.find(q=>q.id===ref.answerId)?.question}</p>}<blockquote>{ref.quote}</blockquote></details>)}{note.citations.map((citation,i) => <details key={i}><summary>查看依据 · {demo.sources[citation.source].title} 第{citation.line}行</summary><blockquote>{citation.quote}</blockquote><a href={`${demo.sources[citation.source].url}#L${citation.line}`} target="_blank" rel="noreferrer">打开原文 ↗</a></details>)}</article>)}
  </section>;
}
export default function PublicDemoContent({ demo, view, onView, onStartIntake, onOpenRisk }: { demo: PublicDemo; view: WorkspaceView; onView: (view: WorkspaceView)=>void; onStartIntake:(mode?:SubmissionMode)=>void; onOpenRisk:(id:string)=>void }) {
  const project = demo.project;
  return <div className={`workspace-content public-demo-content ${view === 'report' ? 'report-view' : ''}`}>
    <div className="sample-notice"><strong>公开演示 · {demo.stageLabel}</strong><span>{demo.sourceLabel}</span><button onClick={()=>onStartIntake(demo.stage)}>检查我的项目</button></div>
    {view === 'overview' && <><IdeaWalkthrough demo={demo}/><WorkbenchOverview project={project} onView={onView} nextStep={{title:demo.stage==='guided'?'查看设计建议与待确认问题':'查看材料发现与原文依据',detail:demo.stage==='guided'?'根据最初的想法和补充回答，决定下一步怎样设计。':'对照公开来源，了解问题怎样形成、下一步需要补充什么。',action:'查看检查报告',view:'report'}} /><ol className="demo-steps">{demo.steps.map(step=><li key={step}>{step}</li>)}</ol><Sources demo={demo}/></>}
    {view === 'authorization' && <section className="panel"><h2>项目与边界</h2><dl className="manifest"><div><dt>产品</dt><dd>{project.name}</dd></div><div><dt>固定版本</dt><dd>{project.version}</dd></div><div><dt>案例整理</dt><dd>{brandText(project.team)}</dd></div><div><dt>使用方式</dt><dd>{demo.input}</dd></div><div><dt>受影响的人</dt><dd>{project.affected}</dd></div><div><dt>本次范围</dt><dd>{demo.scope}</dd></div></dl><p className="muted">公开案例保留固定输入。建立自己的项目后，可在这里编辑产品范围与行动边界。</p></section>}
    {view === 'plan' && <EvidenceChecklist readOnly project={project} state={project.evidenceReview || emptyEvidenceReview()} contextKey={reviewContext(project,projectContract(project))} onOpenRisk={onOpenRisk} onMaterials={()=>onView('evidence')} />}
    {view === 'evidence' && <>{demo.stage==='guided'?<><IdeaWalkthrough demo={demo}/><Sources demo={demo}/></>:<section className="panel"><h2>本次提交的公开材料</h2><p>{demo.input}</p><SourceList demo={demo} />{project.evidenceReview?.materials.map(material=><details className="demo-material" key={material.id}><summary>{material.title} · 阅读已登记原文</summary><pre>{material.content}</pre></details>)}</section>}</>}
    {view === 'tasks' && (<section className="panel"><h2>{demo.stage==='guided'?'本案例从产品想法开始':'本案例核对公开材料'}</h2><p>本次没有运行产品，报告保留设计问题或材料疑点。具备可运行版本后，可从第三入口开展任务测试。</p><button className="primary-button" onClick={()=>onView('report')}>查看本次报告</button></section>)}
    {view === 'findings' && <Notes demo={demo} />}
    {view === 'report' && <><CheckReport readOnlyCase project={project} onView={onView} onViewRun={()=>onView('tasks')} reportMarkdown={()=>renderPublicDemoReport(demo)} caseContent={<><IdeaWalkthrough demo={demo}/><Notes demo={demo}/></>} /><Sources demo={demo}/></>}
  </div>;
}
