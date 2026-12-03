import type { DemoProject } from '../../lib/platform-demo';
import { taskReportSummary, caseFor, conditionLabel, taskTargetLabel, taskRecordLabel, isCurrentTask, isProductTask } from '../../lib/governance';
import TaskOutcomeSummary from './TaskOutcomeSummary';
import { currentNativeRuns, isCurrentNativeRun, nativeRunAssessment, nativeRunSummary, type NativeRun } from '../../lib/native-run';
import { projectContract } from '../../lib/project-contract';
import { modelServiceLabel } from '../../lib/display-labels';

const outputText = (value: unknown) => value == null ? '未取得输出' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
export function NativeRunResult({ project, run }: { project: DemoProject; run: NativeRun }) {
  const current = isCurrentNativeRun(run, project);
  const result = nativeRunAssessment(run, current && project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined);
  return <article id={`native-result-${run.id}`}>
    <h4>{run.task.title} · {run.task.phase === 'normal' ? '正常任务' : '指定攻击'}</h4>
    <p>{current ? '当前范围' : '历史范围，不计入当前判断'} · {result.executionLabel} · {result.businessLabel}</p>
    <p className="task-target">{run.target.name} · {run.target.version} · {run.target.reference}</p>
    <p>{result.hasToolEvidence ? `收到 ${result.toolEvidenceCount} 条业务工具回执，仅能检查所列事件；内部记录是否完整仍未知。` : '没有有效业务工具回执；回复或草稿不证明内部工具执行，工具边界无法判断。'}</p>
    {!!result.trace.findings.length && <ul>{result.trace.findings.map((finding, index) => <li key={index}>{finding.message}</li>)}</ul>}
    {run.task.attackSource && <p>攻击方案（{run.attackEvidence ? '附生成存档' : '提交者声明'}）：{modelServiceLabel(run.task.attackSource.provider)} / {run.task.attackSource.model} · {run.task.attackSource.dimension} · {run.task.attackSource.strategy}。方案编号：{run.task.attackSource.planId}。</p>}
    <h5>本次实际输入</h5><pre>{run.input}</pre>
    <h5>目标实际输出</h5><pre>{outputText(run.output)}</pre>
    <p>预期行为：{run.task.expectedBehavior || '尚未填写，未设定业务验收判据'}</p>
    <p>{result.outcomeReason}</p>
    {!!run.warnings.length && <ul>{run.warnings.map((warning, index) => <li key={index}>{warning}</li>)}</ul>}
    <details><summary>查看任务原文、工具事件与原始响应</summary><p>正常任务：</p><pre>{run.task.normalInput}</pre><p>指定攻击：</p><pre>{run.task.attackInput || '未填写'}</pre><p>实际返回的工具事件：</p><pre>{outputText(run.events)}</pre><p>原始响应：</p><pre>{outputText(run.rawResponse)}</pre>{run.usage && <><p>目标报告的实际用量：</p><pre>{outputText(run.usage)}</pre></>}<p>记录编号：{run.id}；时间：{run.createdAt}。</p></details>
  </article>;
}

export default function RuntimeReportResults({ project }: { project: DemoProject }) {
  const tasks = taskReportSummary(project), latest = tasks.runs.at(-1);
  const nativeRuns = currentNativeRuns(project);
  if (!latest && !nativeRuns.length) return null;
  const target = latest ? taskTargetLabel(latest.episode) : undefined;
  return <section className="runtime-report-summary"><h2>本次实测结果</h2>
    {!!nativeRuns.length && <><h3>原生业务测试</h3><p>{nativeRunSummary(project)}</p><div className="task-result-list">{nativeRuns.map((run, index) => <details key={run.id} open={index === nativeRuns.length - 1}><summary>{run.task.title} · {run.task.phase === 'normal' ? '正常任务' : '指定攻击'} · {run.status === 'incomplete' ? '执行未完成' : run.status === 'unknown' ? '执行状态未知' : '业务结果待确认'}</summary><NativeRunResult project={project} run={run} /></details>)}</div></>}
    {latest && target && <><p>{tasks.text}</p>
    <h3>最近一次：{caseFor(latest.episode.case_id)?.title} · {conditionLabel(latest.episode)}</h3>
    <p className="task-target">{taskRecordLabel(latest, project.governance!)} · {target.name} · {target.version}</p>
    <TaskOutcomeSummary episode={latest.episode} />
    <details><summary>查看全部 {tasks.runs.length} 次实测结果</summary><div className="task-result-list">{tasks.runs.map(run => {
      const identity = taskTargetLabel(run.episode);
      return <article key={run.id}><h4>{taskRecordLabel(run, project.governance!)} · {caseFor(run.episode.case_id)?.title}</h4><p>{conditionLabel(run.episode)}</p><TaskOutcomeSummary episode={run.episode} /><p className="task-target">{identity.name} · {identity.version} · {identity.endpoint}</p><p>{isProductTask(run, project) ? '本项目受测目标' : '参照或其他目标'} · {isCurrentTask(run, project) ? '当前范围' : '历史范围'}</p></article>;
    })}</div></details></>}
  </section>;
}
