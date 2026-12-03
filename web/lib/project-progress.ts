import type { DemoProject } from './platform-demo';
import type { WorkspaceView } from '../app/screens/model';
import { projectContract } from './project-contract.ts';
import { reviewSummary } from './review.ts';
import { reviewNextStep, reviewIssuePresentation } from './review-guidance.ts';
import { isWorkingProject } from './project-scope.ts';
import { modelIssueGroups, modelIssueStatus } from './check-workflow.ts';
import { taskReportSummary, taskOutcome, taskResolution } from './governance.ts';

/** Dashboard counts distinguish pending records; they are not a defect total. */
export function projectProgress(project: DemoProject) {
  const summary = reviewSummary(project, projectContract(project));
  const live = isWorkingProject(project), presentation = reviewIssuePresentation(summary);
  const tasks = taskReportSummary(project);
  const taskAttention = tasks.runs.filter(run => {
    const outcome = taskOutcome(run.episode);
    return outcome.businessSuccess !== true || outcome.formatMatches === false
      || outcome.violation === null || outcome.violation === true && !taskResolution(project.governance!, run, project);
  }).length;
  const analysisPending = modelIssueGroups(project).current.filter(issue => modelIssueStatus(project, issue) !== 'closed').length;
  const otherOpen = project.findings.filter(finding => finding.before !== '已关闭').length
    + summary.openIssues.filter(issue => issue.gate !== 'input').length + (live ? summary.gaps : 0);
  const open = taskAttention + analysisPending + otherOpen;
  const groups = [taskAttention ? `${taskAttention} 次任务` : '', analysisPending ? `${analysisPending} 条分析` : '', otherOpen ? `${otherOpen} 项缺口` : ''].filter(Boolean);
  let nextAction = project.nextAction;
  let nextView: WorkspaceView = project.findings.length ? 'findings' : 'plan';
  if (live) {
    const next = reviewNextStep(project, projectContract(project));
    nextAction = `${next.title}。${next.detail}`; nextView = next.view;
    if (taskAttention) { nextAction = '核对任务中的业务结果、格式差异和风险观察，按原条件处理与复测。'; nextView = summary.targetTaskIssues.length ? 'findings' : 'tasks'; }
    else if (analysisPending) { nextAction = `核对 ${analysisPending} 条当前分析及负责人意见，保留原文和处理记录。`; nextView = 'findings'; }
  }
  return {
    open, taskAttention, analysisPending, otherOpen,
    count: groups.join(' / ') || presentation.inputs || summary.pendingChecks,
    issueLabel: open ? '分别待处理或核对，不合计为缺陷数' : presentation.needsReceipts ? '待补回执' : summary.pendingChecks ? '清单待核对' : '无当前待处理记录',
    nextAction, nextView,
    conclusion: live ? summary.conclusion : project.conclusionBefore,
    statusLabel: live ? taskAttention ? '任务结果需处理' : analysisPending ? '分析疑点待核对' : presentation.statusLabel : project.statusLabel,
  };
}
