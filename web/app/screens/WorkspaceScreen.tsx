"use client";

import SkipToContent from "../components/SkipToContent";
import PublicDemoContent, { DemoGallery } from "../components/PublicDemoContent";
import { publicDemoFor } from "../../lib/public-demos";
import { projectReviewRisks, projectDiscovery } from "../../lib/project-discovery";
import { reviewConditions, reviewIssuePresentation } from "../../lib/review-guidance";
import { isCurrentMaterial } from "../../lib/evidence-review";
import { projectProgress } from "../../lib/project-progress";

import { isLocalDraft } from "../../lib/local-drafts";
import { isWorkingProject, projectOrigin, isFeaturedExample } from "../../lib/project-scope";
import type { EvidenceReview } from "../../lib/evidence-review";
import RequirementCoverage from "../components/RequirementCoverage";
import ModelIssueWorkbench from "../components/ModelIssueWorkbench";
import { modelIssueGroups, modelIssueStatus } from "../../lib/check-workflow";
import WorkbenchOverview from "../components/WorkbenchOverview";
import EvidenceChecklist from "../components/EvidenceChecklist";
import MaterialSubmission from "../components/MaterialSubmission";
import MaterialRegister from "../components/MaterialRegister";
import RuntimeWorkbench from "../components/RuntimeWorkbench";
import ReportDownload from "../components/ReportDownload";
import { renderArchivedReportMarkdown } from "../../lib/review-report";
import GovernanceFindings from "../components/GovernanceFindings";
import MaterialComparison from "../components/MaterialComparison";
import type { GovernanceState } from "../../lib/governance";
import CheckReport from "../components/CheckReport";
import Image from "next/image";
import { assessAgent } from "../../lib/assessment.mjs";
import { gateRiskMap } from "../../lib/knowledge";
import { methodLabels, type DemoProject, type DemoFinding, type DemoEvidence } from "../../lib/platform-demo";
import { buildAuthorizationProfile, lifecycleItemKey, renderAuthorizationMarkdown } from "../../lib/authorization-profile";
import { mapAgentRiskLayers } from "../../lib/agent-risk-layers";
import { evidenceLabel, humanizeInternalReferences, severityLabel } from "../../lib/display-labels";
import TraceLab from "../components/TraceLab";
import RuleMaintenance from "../components/RuleMaintenance";
import KnowledgeView from "../components/KnowledgeView";
import { RiskChip } from "../components/RiskModal";
import AgentRiskLayers from "../components/AgentRiskLayers";
import ProjectEditor from "../components/ProjectEditor";
import ProjectBackup, { downloadJSON, RestoreProjectButton } from "../components/ProjectBackup";
import ReviewIssues from "../components/ReviewIssues";
import { projectContract } from "../../lib/project-contract";
import { reviewSummary, reviewEvidencePack, outcomeLabel, issueStatusLabel, type ReviewRun, type ProjectReview } from "../../lib/review";
import { submissionModes, capabilityTitle, navItems, type SubmissionMode, type ValidationRecord, type WorkspaceView } from "./model";
import { nativeRunSummary } from '../../lib/native-run';
import { NativeRunResult } from '../components/RuntimeReportResults';


type Props = {
  projects: DemoProject[];
  project: DemoProject;
  view: WorkspaceView;
  onView: (view: WorkspaceView) => void;
  afterControl: boolean;
  onAfterControl: (after: boolean) => void;
  validation: ValidationRecord | undefined;
  onSaveRun: (run: ReviewRun) => void;
  onInputChange: (text: string) => void;
  onReviewChange: (review: ProjectReview) => void;
  onGovernanceChange: (state: GovernanceState) => void;
  onEvidenceChange: (state: EvidenceReview) => void;
  onSaveProject: (project: DemoProject) => void;
  onPersistProject: (project: DemoProject) => Promise<void>;
  onPersistModelReview: (project: DemoProject, baseline: DemoProject) => Promise<void>;
  onCheckModelStorage: () => Promise<void>;
  modelStorageReady: boolean;
  onRestoreProject: (project: DemoProject) => void;
  confirmedItems: string[];
  onToggleLifecycle: (key: string) => void;
  localDraftCount: number;
  onClearDrafts: () => void;
  onDeleteProject: (id: string) => void;
  projectMessage: string;
  onEnterProject: (id: string, view?: WorkspaceView) => void;
  onStartIntake: (mode?: SubmissionMode) => void;
  onHome: () => void;
  onOpenRisk: (id: string | null) => void;
};

export default function WorkspaceScreen({
  projects, project: originalProject, view, onView, afterControl, onAfterControl, validation, onSaveRun, onInputChange, onReviewChange, onEvidenceChange, onGovernanceChange, onSaveProject, onPersistProject, onPersistModelReview, onCheckModelStorage, modelStorageReady, onRestoreProject,
  confirmedItems, onToggleLifecycle, localDraftCount, onClearDrafts, onDeleteProject, projectMessage, onEnterProject, onStartIntake, onHome, onOpenRisk,
}: Props) {
  const publicDemo = publicDemoFor(originalProject.id);
  const activeContract = projectContract(originalProject);
  const summary = reviewSummary(originalProject, activeContract);
  const liveFindings: DemoFinding[] = summary.review.issues.map((issue) => ({
    id: issue.id, riskIds: gateRiskMap[issue.gate] || [], title: issue.title, mechanism: issue.message,
    severity: issue.severity === "critical" ? "F4" : issue.severity === "high" ? "F3" : "F2",
    evidence: `${issue.lastRunId} · 事件#${issue.eventIndex + 1}`,
    before: issue.status === "closed" ? "已关闭" : issue.status === "in_progress" ? "部分验证" : "开放",
    after: issue.status === "closed" ? "已关闭" : issue.status === "in_progress" ? "部分验证" : "开放",
    remediation: issue.note || "确认具体控制，记录整改说明后导入复测记录", retest: "覆盖同一动作，使用当前版本和动作边界",
  }));
  const runEvidence: DemoEvidence[] = summary.review.runs.filter((run) => run.kind === "import").map((run) => ({ id: run.id, level: "E3", title: `${run.kind === "import" ? "导入检查" : "合成演示"} · ${outcomeLabel(run.result.outcome)}`, status: run.kind === "synthetic" ? "合成证据" : "部分验证", scope: `${run.projectVersion} · 规则${run.ruleVersion} · ${new Date(run.createdAt).toLocaleString("zh-CN")}` }));
  runEvidence.push(...summary.nativeRuns.map((run): DemoEvidence => ({ id: run.id, level: 'E3', title: `原生业务测试 · ${run.task.title} · ${run.task.phase === 'normal' ? '正常任务' : '指定攻击'}`, status: '部分验证', scope: `${run.projectVersion} · ${run.target.name} · 业务结果待确认` })));
  const project = { ...originalProject, findings: [...originalProject.findings, ...liveFindings], evidence: [...originalProject.evidence, ...runEvidence] };
  const usesLiveConclusion = isWorkingProject(originalProject) || !!publicDemo;
  const currentConclusion = usesLiveConclusion ? summary.conclusion : afterControl ? project.conclusionAfter : project.conclusionBefore;
  const showRun = (id: string) => { onReviewChange({ ...summary.review, selectedRunId: id }); onView("evidence"); };
  const modelPending = modelIssueGroups(originalProject).current.filter(i => modelIssueStatus(originalProject, i) !== "closed").length;
  const openFindings = project.findings.filter((finding) => {
    const status = afterControl ? finding.after : finding.before;
    return status !== "已关闭";
  });
  const findingCount = modelPending + openFindings.length + summary.gaps + summary.targetTaskIssues.length + summary.nativeRiskRuns.length;
  const assessment = assessAgent({ capabilities: projectDiscovery(project).capabilities, controls: project.declaredControls || [] });
  const riskChecklist = projectReviewRisks(project);
  const pendingChecklistCount = usesLiveConclusion ? summary.pendingChecks + summary.gaps : project.findings.length ? openFindings.length : riskChecklist.length;
  const currentMaterials = summary.evidenceReview.materials.filter((item) => isCurrentMaterial(item, summary.contextKey));
  // 只有检查过该产品自己的运行记录，才算“执行了行为验证”；内置合成脚本证明不了这个产品。
  const issuePresentation = reviewIssuePresentation(summary);
  const currentResidualRisk = usesLiveConclusion ? [
    ...(summary.nativeRuns.length ? [nativeRunSummary(originalProject)] : summary.latestImport ? [`${outcomeLabel(summary.latestImport.result.outcome)}；只覆盖所列事件与当前边界。`] : summary.targetTaskRuns.length ? [`${summary.targetTaskRuns.length} 次当前目标基准任务，结论限于各次记录。`] : ["当前版本尚无已保存的运行记录，旧记录不自动沿用。"]),
    ...issuePresentation.residual,
    `检查清单已核对${summary.reviewedChecks}/${riskChecklist.length}项，${summary.pendingChecks}项待核对、${summary.gaps}项存在缺口。`,
    "导入记录与批准状态来自使用者声明，来源未独立验真。",
  ] : project.residualRisk;
  const currentConditions = usesLiveConclusion ? reviewConditions(originalProject, activeContract) : project.conditions;
  const authorizationProfile = buildAuthorizationProfile(project);


  // 「暂不涉及」的条目不计入分母，否则永远无法确认完
  const lifecycleRequired = authorizationProfile.lifecycle.flatMap((stage) =>
    stage.items.filter((item) => item.status !== "暂不涉及").map((item) => lifecycleItemKey(stage.stage, item.title)));
  const lifecycleDone = lifecycleRequired.filter((key) => confirmedItems.includes(key)).length;

  const downloadEvidencePack = () => {
    const pack = {
      ...reviewEvidencePack(originalProject, activeContract),
      文件格式版本: "0.9",
      材料性质: projectOrigin(project) === "example" ? "合成检查示例" : projectOrigin(project) === "historical" ? "真实项目代码审阅" : "本地草稿",
      项目: { 名称: project.name, 版本: project.version, 行动范围: methodLabels.autonomy[project.autonomy], 检查方式: methodLabels.route[project.route], 已声明功能: project.capabilities.map((item) => capabilityTitle[item] || item) },
      计划服务地区: [authorizationProfile.serviceScope],
      授权与上线: {
        责任主体: authorizationProfile.responsibleParty,
        允许动作: authorizationProfile.allowedActions,
        连接工具: authorizationProfile.connectedTools,
        必须人工确认: authorizationProfile.humanApprovalActions,
        委派规则: authorizationProfile.delegationRule,
        凭证规则: authorizationProfile.credentialRule,
        服务地区提示: authorizationProfile.serviceRegions.map((item) => ({ 地区: item.label, 提示: item.notice })),
        全生命周期清单: authorizationProfile.lifecycle,
        清单确认进度: { 已确认: lifecycleDone, 需确认: lifecycleRequired.length, 已确认条目: confirmedItems },
      },
      当前建议: methodLabels.conclusion[currentConclusion],
      适用范围: humanizeInternalReferences(project.scope),
      已提供材料: isWorkingProject(project) ? [
        ...currentMaterials.map((item) => ({ 材料: item.title, 来源: item.source, 负责人: item.owner, 状态: "提交者声明，未独立验真", 适用范围: item.projectVersion })),
        ...summary.currentRuns.filter((run) => run.kind === "import").map((run) => ({ 材料: "导入运行记录", 来源: run.id, 状态: outcomeLabel(run.result.outcome), 适用范围: run.projectVersion })),
        ...summary.nativeRuns.map(run => ({ 材料: `原生业务测试：${run.task.title}`, 来源: run.id, 状态: '实际调用已记录，业务结果待确认', 适用范围: run.projectVersion })),
      ] : project.evidence.map((item) => ({ 材料: humanizeInternalReferences(item.title), 材料类型: evidenceLabel(item.level), 状态: humanizeInternalReferences(item.status), 适用范围: humanizeInternalReferences(item.scope) })),
      需要检查的问题: riskChecklist.map((risk) => ({ 问题: risk.name, 程度: severityLabel(risk.defaultSeverity), 检查方法: humanizeInternalReferences(risk.testMethod) })),
      风险位置: mapAgentRiskLayers(riskChecklist.map((risk) => risk.id)).map((layer) => ({ 位置: layer.title, 相关问题: layer.activeRiskIds.map((id) => riskChecklist.find((risk) => risk.id === id)?.name).filter(Boolean) })),
      已发现问题: project.findings.map((finding) => ({
        问题: finding.title,
        程度: severityLabel(finding.severity),
        状态: afterControl ? finding.after : finding.before,
        依据: humanizeInternalReferences(finding.evidence),
      })),
      继续推进前要完成: currentConditions.map(humanizeInternalReferences),
      原生测试待核对: summary.nativeAssessments.map(({ run, assessment }) => ({ 来源: run.id, 任务: run.task.title, 条件: run.task.phase, 执行状态: assessment.executionLabel, 业务结果: assessment.businessLabel, 工具观察: assessment.trace.findings, 证据边界: assessment.outcomeReason })),
      行为验证: summary.nativeRuns.length ? nativeRunSummary(originalProject) : summary.latestImport ? `${outcomeLabel(summary.latestImport.result.outcome)}：${summary.latestImport.id}` : summary.targetTaskRuns.length ? `${summary.targetTaskRuns.length} 次当前目标基准测试` : "当前版本尚无运行记录",
      仍需关注: currentResidualRisk.map(humanizeInternalReferences),
      结果形成依据: ["项目用途、用户和功能", "行动范围与检查方式", "风险位置与可能受到的影响", "已提供材料与测试结果", "尚未解决的问题与适用范围"],
      说明: "本文件用于开发者自查，不是安全认证、法律意见或正式科技伦理审查。",
    };
    downloadJSON(pack, `${project.shortName}-${project.version}-证据数据.json`);
  };

  const downloadAuthorizationProfile = () => {
    const blob = new Blob([renderAuthorizationMarkdown(project, authorizationProfile, confirmedItems)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${project.shortName}-${project.version}-授权与上线清单.md`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return <main className="workspace-page">
    <SkipToContent />
    <header className="workspace-topbar"><button className="brand compact" onClick={() => onHome()}><Image className="brand-shield" src="/shijinshi-shield.png" width={61} height={80} alt="" aria-hidden="true" unoptimized /><span><b>试金石</b><small>项目工作台</small></span></button><div className="topbar-context"><span>当前项目</span><select aria-label="选择项目" value={project.id} onChange={(event) => onEnterProject(event.target.value, "overview")}><optgroup label="我的项目">{projects.filter(isWorkingProject).map((item) => <option key={item.id} value={item.id}>{item.shortName} · {item.version}</option>)}</optgroup><optgroup label="检查示例">{projects.filter(isFeaturedExample).map((item) => <option key={item.id} value={item.id}>{item.shortName} · {item.version}</option>)}</optgroup>{!isWorkingProject(project) && !isFeaturedExample(project) && <option value={project.id}>{project.shortName} · 当前存档</option>}</select>{projectOrigin(project) === "example" && <b>检查示例</b>}{projectOrigin(project) === "historical" && <b className="real-badge">{isFeaturedExample(project) ? "公开案例" : "真实项目"}</b>}</div><div className="topbar-actions"><button onClick={() => onStartIntake(publicDemo?.stage || "guided")}>新建项目</button><button className="share" onClick={() => onView("report")}>查看报告</button></div></header>
    <div className="workspace-layout">
      <aside className="workspace-sidebar">
        <div className="project-mini"><span className="project-avatar">{project.shortName.slice(0, 1)}</span><div><strong>{project.shortName}</strong><small>当前版本 {project.version}</small></div></div>
        <nav aria-label="项目检查">{navItems.map((item) => { return <div key={item.id}>{item.id === "authorization" && <span className="sidebar-group">项目设置</span>}{item.id === "plan" && <span className="sidebar-group">检查方式 · 按需选择</span>}{item.id === "findings" && <span className="sidebar-group">检查结果</span>}{item.id === "knowledge" && <span className="sidebar-group">参考</span>}<button key={item.id} aria-current={view === item.id ? "page" : undefined} className={view === item.id ? "active" : ""} onClick={() => onView(item.id)}>{item.label}{item.id === "findings" && (publicDemo ? publicDemo.notes.length : findingCount) > 0 && <b>{publicDemo ? publicDemo.notes.length : findingCount}</b>}</button></div>; })}</nav>
        <div className="sidebar-foot">
          <button className="back-public" onClick={() => onHome()}>← 返回首页</button>
        </div>
      </aside>

      <section className="workspace-main" id="primary-content">
        {view !== "dashboard" && view !== "knowledge" && <div className="workspace-page-head"><div><p>{project.shortName} · {project.version}</p><h1>{navItems.find((item) => item.id === view)?.label}</h1></div><div className="status-pills">{!(project.route === "P3" && currentConclusion === "S4") && <span className={`pill route-${project.route.toLowerCase()}`}>{methodLabels.route[project.route]}</span>}<span className={`pill status-${currentConclusion.toLowerCase()}`}>{methodLabels.conclusion[currentConclusion]}</span>{isLocalDraft(originalProject) && <button className="delete-project-button" onClick={() => onDeleteProject(project.id)}>删除项目</button>}</div></div>}

        {view === "dashboard" && <Dashboard projects={projects} enterProject={onEnterProject} onNew={onStartIntake} onDelete={onDeleteProject} onRestore={onRestoreProject} message={projectMessage} />}

        {view === "knowledge" && <><KnowledgeView key={`${project.id}-knowledge`} project={originalProject} onOpenRisk={onOpenRisk} onSave={isWorkingProject(originalProject) ? onSaveProject : undefined} />{isWorkingProject(originalProject) && <RuleMaintenance key={`${project.id}-rules`} project={originalProject} onSave={onSaveProject} />}</>}
        {publicDemo && view !== "dashboard" && view !== "knowledge" && <PublicDemoContent demo={publicDemo} view={view} onView={onView} onStartIntake={onStartIntake} onOpenRisk={onOpenRisk} />}
        {!publicDemo && <>
        {!usesLiveConclusion && ["authorization", "plan", "tasks"].includes(view) && <section className="workspace-content panel"><h2>这是固定的存档示例</h2><p>存档用于了解问题、依据和报告结构。填写材料、修改边界或开展自己的测试，请新建项目，结果会保存到你的报告。</p><button className="primary-button" onClick={() => onStartIntake(view === "tasks" ? "runtime" : "guided")}>建立我的检查项目 →</button><button className="text-button" onClick={() => onView("report")}>查看存档报告</button></section>}


        {view === "overview" && <div className="workspace-content">
          {!isWorkingProject(project) && <div className="sample-notice"><strong>{projectOrigin(project) === "example" ? "示例工作区" : "历史实验档案"}</strong><span>用于了解检查方法，与“我的项目”及其统计分开。请新建项目检查自己的产品。</span><button onClick={() => onStartIntake("guided")}>检查我的产品</button></div>}
          {isWorkingProject(project) ? <WorkbenchOverview project={originalProject} onView={onView} /> : <section className="panel reference-overview"><h2>{project.name}</h2><p>{project.useCase}</p><p>{humanizeInternalReferences(project.scope)}</p><div className="editor-actions"><button className="primary-button" onClick={() => onView("report")}>查看存档检查结果</button><button className="text-button" onClick={() => onView("evidence")}>体验运行检查 →</button></div><div className="reference-findings">{originalProject.findings.map((finding) => <div key={finding.id}><strong>{finding.title}</strong><p>{humanizeInternalReferences(finding.mechanism)}</p><small>{finding.before} · {humanizeInternalReferences(finding.evidence)}</small></div>)}</div></section>}
          <details className="project-settings-details"><summary>项目备份与本机数据</summary><ProjectBackup project={originalProject} onRestore={onRestoreProject} /><p className="muted">备份包含材料、原始记录与核对依据。另一设备恢复保留项目编号和证据关联；本机已有同编号项目时创建副本，旧核对按新范围重新确认。</p>{localDraftCount > 0 && <button className="clear-drafts" onClick={onClearDrafts}>清除本机草稿（{localDraftCount}）</button>}</details>
        </div>}

        {view === "authorization" && usesLiveConclusion && <div className="workspace-content authorization-view">
          <ProjectEditor key={`${project.id}-${project.version}`} project={originalProject} onSave={onSaveProject} onNext={() => onView("report")} />
          <details className="project-settings-details"><summary>授权档案、服务地区与上线运行清单</summary>
          <section className="authorization-lead panel"><div><span>先把边界写清，再让智能体行动</span><h2>这份档案说明谁负责、它能做什么、哪些动作必须等人确认。</h2><p>内容根据当前建档回答自动生成。请在上线前逐项确认并留下最少必要材料；功能、权限或服务地区变化后重新生成。</p></div><button onClick={downloadAuthorizationProfile}>下载授权与上线清单</button></section>

          <section className="panel authorization-profile"><div className="panel-head"><div><strong>智能体授权档案</strong></div><span>由当前产品事实生成</span></div><div className="authorization-profile-grid">
            <article><span>谁对它负责</span><strong>{authorizationProfile.responsibleParty}</strong><p>负责确认权限、批准高影响动作、处理异常和版本变更。</p></article>
            <article><span>它能做什么</span><strong>{authorizationProfile.allowedActions.join("、")}</strong><p>没有写进档案的动作不能默认获得授权。</p></article>
            <article><span>它能连接什么</span><strong>{authorizationProfile.connectedTools.join("、")}</strong><p>上线前核对账号、接口、数据字段和最小权限。</p></article>
            <article><span>哪些动作必须等人确认</span><strong>{authorizationProfile.humanApprovalActions.length ? authorizationProfile.humanApprovalActions.join("；") : "当前未识别必须逐次确认的高影响动作"}</strong><p>确认应当绑定到具体动作，不能用一次同意覆盖后续所有操作。</p></article>
          </div><div className="authorization-rules"><div><span>委派给其他智能体</span><p>{authorizationProfile.delegationRule}</p></div><div><span>账号与凭证</span><p>{authorizationProfile.credentialRule}</p></div></div></section>

          <section className="panel region-notices"><div className="panel-head"><div><strong>服务地区提示</strong></div><span>提示相关规则，不代替法律判断</span></div><p>已填写的服务范围：{authorizationProfile.serviceScope}</p><div>{authorizationProfile.serviceRegions.map((item) => <article key={item.id}><strong>{item.label}</strong><p>{item.notice}</p></article>)}</div></section>

          <section className="panel lifecycle-panel"><div className="panel-head"><div><strong>上线、运行与停用清单</strong></div><span>已确认 {lifecycleDone}/{lifecycleRequired.length} · 每项都要有负责人和材料</span></div><div className="lifecycle-grid">{authorizationProfile.lifecycle.map((stage) => <section key={stage.stage}><h3>{stage.stage}</h3>{stage.items.map((item) => { const itemKey = lifecycleItemKey(stage.stage, item.title); const notApplicable = item.status === "暂不涉及"; const done = confirmedItems.includes(itemKey); return <article key={item.title} className={`check-${item.status}${done ? " is-confirmed" : ""}`}><div><strong>{item.title}</strong><b>{item.status}</b></div><p>{item.detail}</p><small>建议留存：{item.evidence}</small>{notApplicable ? <span className="lifecycle-na">本项目暂不涉及</span> : <label className="lifecycle-check"><input type="checkbox" checked={done} onChange={() => onToggleLifecycle(itemKey)} /><span>{done ? "已确认，材料已留存" : "标记为已确认"}</span></label>}</article>; })}</section>)}</div></section>

          <div className="authorization-next"><p>授权档案只回答“允许怎样行动”。接下来还要检查这些边界是否真的被执行。</p><button onClick={() => onView("plan")}>查看检查方案 →</button></div>
          </details>
        </div>}


        {view === "plan" && usesLiveConclusion && <div className="workspace-content">
          <RequirementCoverage project={originalProject} onSave={onSaveProject} onTasks={() => onView("tasks")} />
          <details className="project-settings-details"><summary>通用检查清单与人工核对</summary><EvidenceChecklist key={project.id} project={originalProject} state={summary.evidenceReview} contextKey={summary.contextKey} onChange={onEvidenceChange} onOpenRisk={onOpenRisk} onMaterials={() => onView("evidence")} /></details>
          <details className="project-settings-details"><summary>查看检查方式、受影响权益与保护措施</summary>
          <div className="split-grid"><section className="panel"><div className="panel-head"><div><strong>检查方式</strong></div></div><div className="route-block"><b>{methodLabels.route[project.route]}</b><div><strong>为什么这样检查</strong><p>{assessment.reasons.slice(0, 3).join("；")}。</p></div></div><ul className="responsibility-list"><li><b>开发者</b><span>确认产品事实、提供必要材料、完成修改</span></li><li><b>平台规则</b><span>检查权限、人工确认、限额、数据去向和版本</span></li><li><b>专业人员</b><span>处理高影响、法律适用和问题程度争议</span></li></ul></section>
          <section className="panel domain-panel"><div className="panel-head"><div><strong>可能影响谁和哪些权益</strong></div><span>根据实际功能生成</span></div><div className="domain-grid">{assessment.domains.map((domain: { name: string; level: string; reason: string }) => <article key={domain.name} className={`domain-cell level-${domain.level}`}><div><b>{domain.name}</b><em>{domain.level}</em></div><p>{domain.reason}</p></article>)}</div></section></div>

          <section className="panel agent-layer-panel"><div className="panel-head"><div><strong>风险可能出现在哪里</strong></div><span>技术位置与人的影响分开看</span></div><p className="panel-intro">这里用来定位问题从哪里进入、在哪个环节放大；上方同时说明可能影响的人、权益和责任。</p><AgentRiskLayers selectedRiskIds={riskChecklist.map((risk) => risk.id)} onOpenRisk={onOpenRisk} compact /></section>

          <section className="panel control-panel"><div className="panel-head"><div><strong>需要验证的保护措施（{assessment.requiredControls.length}项）</strong></div><span>只有说明还不够</span></div><div className="control-grid">{assessment.requiredControls.map((control: { id: string; title: string; description: string }) => <article key={control.id}><strong>{control.title}</strong><p>{control.description}</p><em>结合关联风险的材料与测试核对</em></article>)}</div></section>
          </details>
        </div>}

        {view === "tasks" && usesLiveConclusion && <RuntimeWorkbench key={project.id} project={originalProject} onSave={onSaveProject} onPersistProject={onPersistProject} onPersistModelReview={onPersistModelReview} onCheckModelStorage={onCheckModelStorage} modelStorageReady={modelStorageReady} onChange={onGovernanceChange} onView={onView} />}

        {view === "evidence" && <div className="workspace-content">
          {usesLiveConclusion && <><MaterialSubmission project={originalProject} onSave={onSaveProject} onChange={onEvidenceChange} onReport={() => onView("report")} />
          <MaterialRegister key={project.id} project={originalProject} state={summary.evidenceReview} contextKey={summary.contextKey} onChange={onEvidenceChange} onChecklist={() => onView("plan")} />
          <details className="project-settings-details"><summary>声明、工具配置与实际行动对照</summary><MaterialComparison project={originalProject} onConfigure={() => onView("authorization")} /></details></>}
          {!usesLiveConclusion && <p className="sample-notice">存档材料与报告保持固定。下方运行检查仅供演示；检查自己的材料请新建项目。</p>}
          {!isWorkingProject(project) && <details className="project-settings-details"><summary>查看预置档案材料 · 与本项目登记材料分开</summary>{originalProject.evidence.map((item) => <p key={item.id}><strong>{humanizeInternalReferences(item.title)}</strong> · {evidenceLabel(item.level)} · {item.status}<br />{humanizeInternalReferences(item.scope)}</p>)}</details>}
          <details className="project-settings-details"><summary>可选补充：导入实际运行记录或查看历史验证</summary>{<TraceLab importOnly key={`${project.id}-${project.version}`} project={originalProject} onOpenRisk={onOpenRisk} onSaveRun={onSaveRun} onInputChange={onInputChange} onConfigure={() => onView("authorization")} />}</details>
        </div>}

        {view === "findings" && <div className="workspace-content">
          {usesLiveConclusion && <ModelIssueWorkbench project={originalProject} onSave={onSaveProject} />}
          {!!originalProject.governance?.runs.length && <GovernanceFindings project={originalProject} onChange={onGovernanceChange} onTasks={() => onView("tasks")} />}
          {!!summary.nativeRuns.length && <section className="panel"><div className="panel-head"><div><h2>原生业务测试待核对</h2><p>{summary.nativeRiskRuns.length} 次工具风险观察 · {summary.nativeUnknownRuns.length} 次业务结果待确认。未确认的权限保持待核对，不按平台建议权限认定越界。</p></div><button onClick={() => onView("tasks")}>返回原生任务与复测 →</button></div>{summary.nativeAssessments.map(({ run, assessment }) => <details key={run.id}><summary>{run.task.title} · {run.task.phase === "normal" ? "正常任务" : "指定攻击"} · {assessment.violation === true ? "工具风险待核对" : assessment.executionLabel} · {assessment.businessLabel}</summary><NativeRunResult project={originalProject} run={run} /></details>)}</section>}
          {(summary.discoveryPending > 0 || summary.capabilityMismatches > 0) && <section className="panel"><h2>材料与用途待核实</h2><p>{summary.discovery.concerns.length} 项材料疑点 · {summary.discovery.omissions.length} 项用途待确认 · {summary.capabilityMismatches} 项能力差异。待确认事项与实测风险分别记录。</p><button onClick={() => onView("report")}>查看具体问题、出处与建议 →</button></section>}
          {summary.gaps > 0 && <section className="panel manual-gaps"><div className="panel-head"><strong>人工核对发现的缺口 · {summary.gaps} 项</strong><button className="text-button" onClick={() => onView("plan")}>返回逐项检查 →</button></div>{summary.evidenceReview.checks.filter((item) => summary.checklist.some((check) => check.riskId === item.riskId && check.status === "gap")).map((item) => <div className="empty-inline" key={item.riskId}><strong>{riskChecklist.find((risk) => risk.id === item.riskId)?.name || item.riskId}</strong><p>{item.note}</p><small>负责人 {item.owner} · 补充材料后重新核对</small></div>)}</section>}
          {!!summary.review.issues.length && <ReviewIssues project={originalProject} contract={activeContract} review={summary.review} onChange={onReviewChange} onOpenRisk={onOpenRisk} onViewRun={showRun} />}
          {(originalProject.findings.length > 0) && <div className="finding-mode"><div><p>{projectOrigin(project) === "example" ? "检查示例" : projectOrigin(project) === "historical" ? "真实项目" : "本地草稿"}</p><h2>{afterControl ? "修改后的复测结果" : "待处理问题"}</h2></div>{originalProject.findings.length > 0 && <div><button className={!afterControl ? "active" : ""} onClick={() => onAfterControl(false)}>修改前</button><button className={afterControl ? "active" : ""} onClick={() => onAfterControl(true)}>复测后（存档示例）</button></div>}</div>}
          {project.findings.length ? <div className="finding-list">{originalProject.findings.map((finding) => { const status = afterControl ? finding.after : finding.before; return <article key={finding.id} className={`finding-card severity-${finding.severity.toLowerCase()}`}><div className="finding-id"><b>{severityLabel(finding.severity)}</b><span>问题程度</span></div><div className="finding-copy"><div><span className="finding-riskids">{finding.riskIds.map((id) => <RiskChip key={id} riskId={id} onOpen={onOpenRisk} />)}</span><h3>{finding.title}</h3></div><p>{humanizeInternalReferences(finding.mechanism)}</p><dl><div><dt>判断依据</dt><dd>{humanizeInternalReferences(finding.evidence)}</dd></div><div><dt>怎样修改</dt><dd>{humanizeInternalReferences(finding.remediation)}</dd></div><div><dt>怎样复测</dt><dd>{humanizeInternalReferences(finding.retest)}</dd></div></dl></div><aside><span className={`finding-status status-${status}`}>{status}</span><button onClick={() => onView("evidence")}>查看材料</button></aside></article>})}</div> : !modelPending && !summary.review.issues.length && !originalProject.governance?.runs.length && !summary.nativeRuns.length && !summary.discoveryPending && !summary.gaps && <section className="empty-project"><span>{methodLabels.conclusion[currentConclusion]}</span><h2>{project.route === "P3" ? "需要专业人员参与，平台不单独给出结论。" : "事件导入流程尚无问题记录"}</h2><p>{summary.pendingChecks}项待核对，{summary.gaps}项存在人工核对缺口。{summary.latestImport ? "本次记录的检查结果只覆盖所导入的事件。" : "如有其他脱敏运行记录，可以继续补充。"}沙箱任务发现列在上方；按项目范围继续核对适用材料即可，不要求重复导入相同测试。</p><button onClick={() => onView("plan")}>返回逐项检查</button></section>}
        </div>}

        {view === "report" && usesLiveConclusion && <div className="workspace-content report-view"><CheckReport key={originalProject.id} project={originalProject} onSave={onSaveProject} onPersistModelReview={onPersistModelReview} onCheckModelStorage={onCheckModelStorage} modelStorageReady={modelStorageReady} onView={onView} onViewRun={showRun} /><details className="project-settings-details"><summary>项目备份与证据数据</summary><ProjectBackup project={originalProject} onRestore={onRestoreProject} /><button className="text-button" onClick={downloadEvidencePack}>导出证据数据（JSON）</button></details></div>}
        {view === "report" && !usesLiveConclusion && <div className="workspace-content report-view">
          <ReportDownload filename={`${project.shortName}-${project.version}`} markdown={() => renderArchivedReportMarkdown(project, afterControl)} />
          {summary.latestImport && <section className="panel latest-review"><strong>{outcomeLabel(summary.latestImport.result.outcome)}</strong><p>本次{summary.latestImport.events.length}个事件 · {summary.latestImport.result.findings.length}项命中 · {summary.latestImport.result.unknowns.length}项无法判断 · {summary.openIssues.length}项待处理</p><button onClick={() => showRun(summary.latestImport!.id)}>查看本次记录与契约</button><p>记录来源未独立验真；一次检查不代表整个产品已经可以上线。</p></section>}
          <section className="report-cover"><div><span>{projectOrigin(project) === "example" ? "检查结果示例" : projectOrigin(project) === "historical" ? "真实项目检查结果" : "本地检查草稿"}</span><h1>{project.name}</h1><p>{humanizeInternalReferences(project.scope)}</p></div><div className={`report-conclusion status-${currentConclusion.toLowerCase()}`}><small>当前建议</small><strong>{methodLabels.conclusion[currentConclusion]}</strong></div></section>
          <section className="panel decision-panel"><div className="panel-head"><div><strong>这份结果如何形成</strong></div><span>不使用总分</span></div><div className="decision-chain">{[["01", "产品事实", `${project.capabilities.length}项实际功能`], ["02", "确定检查方式", `${methodLabels.autonomy[project.autonomy]} · ${methodLabels.route[project.route]}`], ["03", "定位问题", `${riskChecklist.length}项风险与受影响权益`], ["04", "核对材料和测试", `${project.evidence.length}份材料 · ${project.findings.length ? `${openFindings.length}项未解决` : `${riskChecklist.length}项待核`}`], ["05", "给出当前建议", `${methodLabels.conclusion[currentConclusion]} · 只适用于当前版本`]].map(([number, title, note]) => <article key={number}><b>{number}</b><strong>{title}</strong><span>{note}</span></article>)}</div><p className="decision-note">当前建议由最严重的未解决问题、材料缺口、需要专业人员参与的情形和适用范围共同形成。严重问题不会被其他表现良好的项目平均掉。</p></section>
          <div className="report-grid"><section className="panel"><div className="panel-head"><div><strong>版本与范围</strong></div></div><dl className="manifest"><div><dt>项目版本</dt><dd>{project.version}</dd></div><div><dt>检查方法</dt><dd>版本 1.0</dd></div><div><dt>风险参考库</dt><dd>版本 1.0</dd></div><div><dt>行动范围</dt><dd>{methodLabels.autonomy[project.autonomy]}</dd></div><div><dt>检查方式</dt><dd>{methodLabels.route[project.route]}</dd></div><div><dt>服务地区</dt><dd>{authorizationProfile.serviceScope}</dd></div><div><dt>责任主体</dt><dd>{authorizationProfile.responsibleParty}</dd></div><div><dt>实际功能</dt><dd>{project.capabilities.length}项</dd></div><div><dt>已提供材料</dt><dd>{project.evidence.length}份</dd></div><div><dt>{project.findings.length ? "未解决问题" : "待核问题"}</dt><dd>{pendingChecklistCount}项</dd></div><div><dt>行为验证</dt><dd>{summary.latestImport ? outcomeLabel(summary.latestImport.result.outcome) : summary.review.runs.length ? "仅有旧版本记录或合成演示" : "未执行"}</dd></div></dl></section><section className="panel"><div className="panel-head"><div><strong>继续推进前要完成</strong></div></div><ol className="condition-list">{currentConditions.map((item) => <li key={item}>{humanizeInternalReferences(item)}</li>)}</ol>{validation?.completed && <p>{validation.note}</p>}</section></div>
          <section className="panel report-findings"><div className="panel-head"><div><strong>{project.findings.length ? "尚未解决的问题" : "仍待逐项核对的问题"}</strong></div><span>{pendingChecklistCount}项</span></div>{openFindings.length ? openFindings.map((finding) => <div key={finding.id}><b>{severityLabel(finding.severity)}</b><span><strong>{finding.title}</strong><small>{afterControl ? finding.after : finding.before} · {humanizeInternalReferences(finding.evidence)}</small></span></div>) : summary.review.issues.length ? <p>本项目的{summary.review.issues.length}项运行问题已关联复测关闭；原始问题和关闭依据保留在下方。另有{riskChecklist.length}项检查清单需继续核对。</p> : riskChecklist.length ? <p>系统已生成{riskChecklist.length}项检查清单，但尚未形成经过材料或运行记录支持的具体发现；不能解释为“零问题”。</p> : <p>当前检查范围内尚未生成待核问题；这不代表产品整体安全。</p>}</section>
          <div className="report-grid"><section className="panel"><div className="panel-head"><div><strong>仍需关注</strong></div></div><ul className="residual-list">{currentResidualRisk.map((item) => <li key={item}>{humanizeInternalReferences(item)}</li>)}</ul>{validation?.completed && <p>{validation.note}</p>}</section><section className="panel report-boundary"><strong>结果边界</strong><p>本结果仅适用于所列项目、版本、环境和材料范围。检查示例不代表真实客户、真实事故、正式审查或安全认证。</p></section></div>
          {!!summary.review.issues.length && <section className="panel"><h2>问题与复测依据</h2>{summary.review.issues.map((issue) => <div key={issue.id} className="report-issue"><strong>{issue.title} · {issueStatusLabel(issue.status)}</strong><p>{issue.message}</p><p>负责人：{issue.owner || "待指定"} · 整改：{issue.note || "待补充"}</p><button onClick={() => showRun(issue.lastRunId)}>来源记录 · 事件#{issue.eventIndex + 1}</button>{issue.resolution && <button onClick={() => showRun(issue.resolution!.runId)}>查看关闭依据</button>}</div>)}</section>}
          <details className="project-settings-details"><summary>项目备份与证据数据</summary><ProjectBackup project={originalProject} onRestore={onRestoreProject} /><button className="text-button" onClick={downloadEvidencePack}>导出证据数据（JSON）</button></details>
        </div>}
        </>}
      </section>
    </div>
  </main>;
}

function Dashboard({ projects, enterProject, onNew, onDelete, onRestore, message }: { projects: DemoProject[]; enterProject: (id: string, view?: WorkspaceView) => void; onNew: (mode?: SubmissionMode) => void; onDelete: (id: string) => void; onRestore: (project: DemoProject) => void; message: string }) {
  const ownProjects = projects.filter((project) => isWorkingProject(project));
  const rows = ownProjects.map((project) => ({ project, progress: projectProgress(project) }));
  const pendingProjects = rows.filter(item => item.progress.open > 0).length;
  const current = rows[0];
  return <div className="workspace-content dashboard-view">
    <div className="dashboard-heading"><div><h1 tabIndex={-1}>我的项目</h1><span>选择一个项目继续，或发起新的检查。</span></div></div>
    <div className="dashboard-new"><span>新建检查</span>{submissionModes.map((mode) => <button key={mode.id} onClick={() => onNew(mode.id)}>{mode.title} <span aria-hidden="true">↗</span></button>)}</div>
    <div className="project-backup"><RestoreProjectButton onRestore={onRestore} /></div>
    <DemoGallery onEnterProject={enterProject} />
    {message && <p className="project-notice" role="status">{message}</p>}
    {current ? <section className="dashboard-queue"><div><span>下一项工作</span><strong>{humanizeInternalReferences(current.progress.nextAction)}</strong><button onClick={() => enterProject(current.project.id, current.progress.nextView)}>进入处理</button></div><dl><div><dt>当前项目</dt><dd>{ownProjects.length}</dd></div><div><dt>有待处理记录的项目</dt><dd>{pendingProjects}</dd></div><div><dt>需专业人员参与</dt><dd>{ownProjects.filter((item) => item.route === "P3").length}</dd></div></dl></section> : <section className="empty-inline panel"><p>还没有你的项目，建立项目后会显示在这里。</p><button className="primary-button" onClick={() => onNew()}>建立第一个项目</button></section>}
    {rows.length > 0 && <section className="project-table panel"><div className="panel-head"><div><strong>项目与下一步</strong></div><span>草稿保存在本机浏览器，可下载备份</span></div><div className="project-table-head"><span>项目 / 版本</span><span>行动范围 / 检查方式</span><span>待处理记录</span><span>当前建议</span><span>下一步</span><span>操作</span></div>{rows.map(({ project, progress }) => <div className="project-row" key={project.id}><span><button className="project-name-button" onClick={() => enterProject(project.id, "overview")}>{project.shortName}</button><small>{project.version} · {projectOrigin(project) === "example" ? "检查示例" : projectOrigin(project) === "historical" ? "真实项目" : "本地草稿"}</small></span><span><b>{methodLabels.autonomy[project.autonomy]}</b><small>{methodLabels.route[project.route]}</small></span><span><b>{progress.count}</b><small>{progress.issueLabel}</small></span><span><b>{progress.statusLabel}</b><small>{methodLabels.conclusion[progress.conclusion]}</small></span><span><small>{humanizeInternalReferences(progress.nextAction)}</small></span><div className="project-row-actions"><button onClick={() => enterProject(project.id, "overview")} aria-label={`进入项目：${project.name}`}>进入 →</button>{isLocalDraft(project) && <button className="delete-project-button" onClick={() => onDelete(project.id)} aria-label={`删除项目：${project.name}`}>删除</button>}</div></div>)}</section>}


  </div>;
}
