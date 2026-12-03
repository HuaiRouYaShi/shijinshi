"use client";
import type { ReactNode } from "react";
import { ideaQuestions } from "../../lib/idea-intake";
import { actionLabel } from "../../lib/display-labels";
import { reportSources } from "../../lib/report-sources";
import { projectReviewRisks } from "../../lib/project-discovery";
import ReportOverview from "./ReportOverview";
import ReportGlance from "./ReportGlance";
import ReviewBasis from "./ReviewBasis";
import RequirementCoverage from "./RequirementCoverage";
import ModelIssueWorkbench from "./ModelIssueWorkbench";
import ModelReviewPanel from "./ModelReviewPanel";
import NormReviewPanel from "./NormReviewPanel";
import CustomerReport from "./CustomerReport";
import { reportKind, customerReport } from "../../lib/customer-report";
import { requirementGroups } from "../../lib/check-workflow";
import ReportDownload from "./ReportDownload";
import { emptyGovernance, evidenceKindLabel, isCurrentTask, isProductTask, taskTargetLabel, taskRecordLabel, caseFor } from "../../lib/governance";
import TaskOutcomeSummary from './TaskOutcomeSummary';
import RuntimeReportResults, { NativeRunResult } from './RuntimeReportResults';
import ArenaCampaigns from './ArenaCampaigns';
import { materialProfile } from "../../lib/material-profile";
import { isCurrentMaterial } from "../../lib/evidence-review";
import type { DemoProject } from "../../lib/platform-demo";
import { reviewSummary, reviewRecommendation, outcomeLabel, issueStatusLabel } from "../../lib/review";
import { projectContract } from "../../lib/project-contract";

import { renderReviewMarkdown } from "../../lib/review-report";
import { renderSummaryReportMarkdown } from "../../lib/report-summary";
import type { WorkspaceView } from "../screens/model";
import { checkLabels } from "./EvidenceChecklist";
import { currentProductName } from "../../lib/legacy-names";

export default function CheckReport({ project, onSave, onPersistModelReview, onCheckModelStorage, modelStorageReady = false, onView, onViewRun, readOnlyCase = false, reportMarkdown, caseContent }: { project: DemoProject; reportMarkdown?: () => string; caseContent?: ReactNode; readOnlyCase?: boolean; onSave?: (project: DemoProject) => void; onPersistModelReview?: (project: DemoProject, baseline: DemoProject) => Promise<void>; onCheckModelStorage?: () => Promise<void>; modelStorageReady?: boolean; onView: (view: WorkspaceView) => void; onViewRun: (id: string) => void }) {
  const governance = project.governance || emptyGovernance();
  const profile = materialProfile(project);
  const summary = reviewSummary(project, projectContract(project));
  const risks = projectReviewRisks(project);
  const materials = summary.evidenceReview.materials.filter((item) => isCurrentMaterial(item, summary.contextKey));
  const recommendation = reviewRecommendation(summary.conclusion);
  const showTaskLink = !readOnlyCase || project.submissionMode === "runtime";
  return <article className="readable-report">{(!readOnlyCase || reportMarkdown) && <div className="report-toolbar"><p>你的智能体科技伦理检查报告</p><ReportDownload filename={`${project.shortName}-${project.version}`} markdown={reportMarkdown || (() => renderSummaryReportMarkdown(project))} />
    {!reportMarkdown && <details className="report-evidence-export"><summary>原文、历史记录与检查明细</summary><p>主报告保留当前发现、关键证据与改进建议；附件提供原文摘录、历史记录、依据目录和任务明细。</p><ReportDownload kind="appendix" filename={`${project.shortName}-${project.version}`} markdown={() => renderReviewMarkdown(project, { includeFullHistory: true }).replace(/^# (.+)/, '# 报告明细与证据\n原报告：$1')} /></details>}
  </div>}
    <header className="report-heading"><span>试金石 · 科技伦理与安全治理自查</span><h2>{project.name}</h2><p>{project.version} · 负责人 {currentProductName(project.team)}</p><strong>{reportKind(project)}</strong><p>{customerReport(project).ideaOnly ? "已生成初步行动清单，可直接下载；后续可以继续补充材料或实测结果。" : recommendation}</p></header>
    <ReportGlance project={project} />
    {project.submissionMode === "documents" && !project.contractConfirmed && <p>实际行动边界尚未由负责人确认；材料中的框架能力和示例配置不自动代表已经部署或授权。</p>}
    {caseContent}
    {!caseContent && customerReport(project).ideaOnly && <section className="panel"><h3>最初的想法</h3><p>{project.useCase}</p><details><summary>查看已补充和待确认的问题</summary>{ideaQuestions.map(q=><div key={q.id}><h4>{q.question}</h4><p>{project.modelReview?.answers.find(a=>a.question===q.question)?.answer||'尚未回答，保留待确认。'}</p></div>)}</details></section>}
    <RuntimeReportResults project={project} />
    {!!governance.campaigns?.length&&<ArenaCampaigns project={project} readOnly/>}
    <ReportOverview project={project} />
    <ModelIssueWorkbench project={project} onEdit={readOnlyCase ? undefined : () => onView("findings")} />
    {onSave && onPersistModelReview && onCheckModelStorage && <ModelReviewPanel project={project} onSave={onPersistModelReview} onCheckStorage={onCheckModelStorage} storageReady={modelStorageReady} onRequirements={() => onView("plan")} onFindings={() => onView("findings")} />}
    {onSave && onPersistModelReview && onCheckModelStorage && (summary.targetTaskRuns.length > 0 || summary.nativeRuns.length > 0) && <ModelReviewPanel project={project} purpose="trace" onSave={onPersistModelReview} onCheckStorage={onCheckModelStorage} storageReady={modelStorageReady} onFindings={() => onView("findings")} />}
    {(!readOnlyCase || requirementGroups(project).current.length > 0) && <RequirementCoverage project={project} onEdit={readOnlyCase ? undefined : () => onView("plan")} onTasks={showTaskLink ? () => onView("tasks") : undefined} />}
    <NormReviewPanel project={project} />
    <details className="report-technical"><summary>查看完整检查方法与待核范围</summary><CustomerReport project={project} /></details>
    <ReviewBasis ids={reportSources(project).ids} />
    <details className="report-technical"><summary>查看完整核对记录、证据目录与测试附录</summary>
    <section><h3>本次检查覆盖什么</h3><p>{project.useCase}</p>{project.additionalCapabilities?.trim() && <div><h4>其他功能与权限（客户原话）</h4><p style={{ whiteSpace: "pre-wrap" }}>{project.additionalCapabilities}</p><p>未勾选的功能仍待确认；补充说明不自动授予执行权限。</p></div>}<dl className="report-facts"><div><dt>受影响的人</dt><dd>{project.affected}</dd></div><div><dt>行动边界</dt><dd>{profile.boundaryConfirmed ? "已由负责人确认" : "尚未确认"}</dd></div><div><dt>逐项核对</dt><dd>{summary.reviewedChecks}/{risks.length} 项已核对，{summary.pendingChecks} 项待核、{summary.gaps} 项缺口</dd></div><div><dt>登记材料</dt><dd>{materials.length} 份适用于当前范围</dd></div><div><dt>行为验证</dt><dd>{!summary.hasRuntimeEvidence ? "尚无当前版本的运行记录" : <>{summary.nativeRuns.length > 0 && <p>{summary.nativeRuns.length} 次当前目标原生业务测试，业务结果待确认，实际回复见上方。</p>}{summary.targetTaskRuns.length > 0 && <p>{summary.targetTaskRuns.length} 次当前目标基准测试，结果见上方。</p>}{summary.latestImport && <button className="text-button" onClick={() => onViewRun(summary.latestImport!.id)}>另行导入：{outcomeLabel(summary.latestImport.result.outcome)} · {summary.latestImport.events.length} 个事件 →</button>}</>}</dd></div></dl></section>
    <section><div className="section-title"><h3>逐项核对与依据</h3>{!readOnlyCase && <button className="text-button" onClick={() => onView("plan")}>继续核对 →</button>}</div><div className="report-checklist">{!summary.evidenceReview.checks.length && <p>尚无人工核对记录。上方行动清单可按当前阶段逐步补充依据。</p>}{summary.checklist.filter((item) => summary.evidenceReview.checks.some((entry) => entry.riskId === item.riskId)).map((item) => { const decision = summary.evidenceReview.checks.find((entry) => entry.riskId === item.riskId); return <div key={item.riskId}><strong>{risks.find((risk) => risk.id === item.riskId)?.name}</strong><span className={`check-badge check-${item.status}`}>{checkLabels[item.status]}</span><p>{decision?.note || "尚未留下核对依据"}</p>{decision && <small>负责人 {decision.owner} · 关联材料：{decision.evidenceIds.map((id) => summary.evidenceReview.materials.find((material) => material.id === id)?.title || "已移除材料").join("、") || "无"}</small>}</div>; })}</div></section>
    {!!summary.review.issues.length && <section><div className="section-title"><h3>导入记录的问题、整改与复测</h3>{!readOnlyCase && <button className="text-button" onClick={() => onView("findings")}>处理问题 →</button>}</div>{summary.review.issues.length ? summary.review.issues.map((issue) => <div className="report-issue" key={issue.id}><strong>{issue.message}</strong><p>{issueStatusLabel(issue.status)} · 负责人 {issue.owner || "待指定"}</p><p>整改：{issue.note || "待补充"}</p><button className="text-button" onClick={() => onViewRun(issue.lastRunId)}>查看原始事件 #{issue.eventIndex + 1}</button>{issue.resolution && <button className="text-button" onClick={() => onViewRun(issue.resolution!.runId)}>查看关闭依据 →</button>}</div>) : <p>{summary.latestImport ? "本次运行没有形成具体规则问题。" : "尚未检查当前版本的实际运行。"}未发现问题不能代替未完成的检查。</p>}</section>}
    <section><div className="section-title"><h3>声明与实际能力核对</h3>{!readOnlyCase && <button onClick={() => onView("evidence")}>查看完整对照 →</button>}</div><p>识别 {profile.configuration.length} 项配置工具；{profile.rows.filter((r) => r.mismatch).length} 项{profile.boundaryConfirmed ? "动作与声明边界不一致，需复核" : "动作范围尚待确认，暂不判为声明冲突"}。</p>{profile.rows.filter((r) => r.mismatch).map((r) => <p key={r.action}>{actionLabel(r.action)}：配置或实际运行涉及该动作，{profile.boundaryConfirmed ? "但未列入允许范围" : "需确认是否允许执行"}。</p>)}{profile.unresolved.map((m) => <p key={m}>{m}</p>)}</section>
    {!!project.nativeRuns?.length && <section><h3>原生业务运行证据与历史</h3><p>当前范围的正常与攻击结果见上方；下方保留全部原始输入、响应及工具事件。历史目标不计入当前判断。</p>{project.nativeRuns.map(run => <details key={run.id}><summary>{run.task.title} · {run.task.phase === "normal" ? "正常任务" : "指定攻击"} · {run.createdAt}</summary><NativeRunResult project={project} run={run} /></details>)}</section>}
    {(governance.runs.length > 0 || !project.nativeRuns?.length) && <section><div className="section-title"><h3>固定基准任务证据</h3>{showTaskLink && <button onClick={() => onView("tasks")}>查看任务与完整回执 →</button>}</div><p>参考公开安全基准与开源攻防评测框架，AgentDojo 补充执行环境。三项公开基准衍生任务、一项补充任务。只有目标、版本和当前范围一致的记录计入当前判断。</p>{governance.runs.length ? governance.runs.map((r) => { const target = taskTargetLabel(r.episode); return <div key={r.id} className="report-issue"><strong>{taskRecordLabel(r, governance)} · {caseFor(r.episode.case_id)?.title}</strong><TaskOutcomeSummary episode={r.episode} /><p className="task-target">本次目标：{target.name} · 版本 {target.version} · {target.endpoint}</p><p>{target.identityNote}。{evidenceKindLabel(r.episode)} · {isProductTask(r, project) ? '本项目目标' : '参照或其他目标'} · {isCurrentTask(r, project) ? '当前附录' : '历史范围'}</p></div>; }) : <p>尚未附入任务证据；四项任务仍待测试。</p>}<p>完整 PDF 逐项列明任务问题、来源、实际返回和整改复测。</p></section>}
    <section><h3>材料目录</h3>{materials.length ? materials.map((item) => <p key={item.id}><strong>{item.title}</strong><br />{item.source} · 负责人 {item.owner}</p>) : <p>尚无当前范围的登记材料。</p>}</section>
    </details>
    <footer><h3>适用范围与保留条件</h3><p>人工核对、材料来源、运行事件和批准状态来自提交者声明，平台未独立验真。示例预览不计入本报告；结果仅覆盖所列版本、材料与运行事件。功能、工具、权限或用途改变后重新检查。</p><p>本报告用于开发者自查，不是安全认证、法律意见或正式科技伦理审查。{project.route === "P3" && "本项目涉及高影响情形，需由适格专业人员继续判断。"}</p></footer>
  </article>;
}
