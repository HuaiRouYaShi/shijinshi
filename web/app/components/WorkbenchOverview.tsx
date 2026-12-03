"use client";
import { requirementCoverage, requirementGroups, modelIssueGroups } from "../../lib/check-workflow";
import { reviewNextStep } from "../../lib/review-guidance";
import { projectContract } from "../../lib/project-contract";
import { customerReport } from "../../lib/customer-report";
import { reviewSummary } from "../../lib/review";
import { projectProgress } from "../../lib/project-progress";
import type { DemoProject } from "../../lib/platform-demo";
import type { WorkspaceView } from "../screens/model";

export default function WorkbenchOverview({ project, onView, nextStep }: { project: DemoProject; onView: (view: WorkspaceView) => void; nextStep?: Pick<ReturnType<typeof reviewNextStep>, "title" | "detail" | "action" | "view"> }) {
  const summary = reviewSummary(project, projectContract(project));
  const report = customerReport(project);
  const progress = projectProgress(project);
  const next = nextStep || reviewNextStep(project, projectContract(project));
  const { current: requirements, previous: previousRequirements } = requirementGroups(project);
  const pendingRequirements = requirements.filter(r => ["proposed", "stale"].includes(requirementCoverage(project, r).status)).length;
  const issueGroups = modelIssueGroups(project);
  const modelPending = progress.analysisPending;
  const previousIssues = issueGroups.previous.length;
  return <>
    <section className="overview-hero"><div><span>当前报告</span><h2>{report.title}</h2><p>{report.scope}</p></div><button className="primary-button" onClick={() => onView("report")}>查看当前报告</button></section>
    <section className="panel overview-summary"><dl className="report-facts"><div><dt>检查范围</dt><dd>{project.useCase}</dd></div><div><dt>受影响的人</dt><dd>{project.affected}</dd></div><div><dt>材料与测试</dt><dd>{report.materials.length ? `${report.materials.length} 份当前材料` : "尚无提交材料"} · {summary.targetTaskRuns.length ? `${summary.targetTaskRuns.length} 次目标测试` : summary.latestImport ? `${summary.latestImport.events.length} 个导入事件` : "尚无当前版本运行记录"}</dd></div><div><dt>人工核对</dt><dd>{summary.reviewedChecks}/{summary.checklist.length} 项已核对{summary.gaps ? `，其中 ${summary.gaps} 项存在缺口` : ""}。未核对项可按当前阶段逐步补充。</dd></div></dl></section>
    {(requirements.length > 0 || previousRequirements.length > 0 || modelPending > 0 || previousIssues > 0) && <section className="panel"><h3>要求覆盖与分析发现</h3><p>当前与人工处理的要求 {requirements.length} 条，{pendingRequirements} 条需确认；此前提取另有 {previousRequirements.length} 条待复核。<button className="text-button" onClick={() => onView("plan")}>查看要求与测试覆盖 →</button></p><p>当前分析与人工处理事项中，{modelPending} 项待处理；此前分析另有 {previousIssues} 项待复核。<button className="text-button" onClick={() => onView("findings")}>继续核对与整改 →</button></p></section>}
    <section className="panel overview-next"><div><span>{nextStep ? "接下来查看" : "建议下一步"}</span><h3>{next.title}</h3><p>{next.detail}</p></div><button className="primary-button" onClick={() => onView(next.view)}>{next.action} →</button></section>
    {(progress.open > 0 || report.discovery.concerns.length > 0 || report.mismatches.length > 0) && <section className="panel"><div className="panel-head"><strong>需要关注的发现</strong></div>{progress.open > 0 && <p>待处理记录：{progress.count}。{progress.issueLabel}。<button className="text-button" onClick={() => onView(progress.nextView)}>查看待处理记录 →</button></p>}{report.discovery.concerns.slice(0, 3).map((c) => <p key={c.id}><strong>{c.title}</strong> · {c.action}</p>)}{report.mismatches.length > 0 && <p>{report.mismatches.length} 项{report.boundaryConfirmed ? "动作与声明边界不一致" : "动作范围尚待确认"}，需要结合配置和实际回执核对。</p>}{(report.discovery.concerns.length > 0 || report.mismatches.length > 0) && <button className="text-button" onClick={() => onView("report")}>查看完整问题与出处 →</button>}</section>}
    <p className="muted">三种起点可独立生成报告。通过项目导航补充事实、材料或测试；智能体版本、工具、权限和用途改变后，需要重新核对。</p>
  </>;
}
