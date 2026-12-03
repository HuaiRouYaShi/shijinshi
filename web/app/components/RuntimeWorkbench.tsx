"use client";
import { useRef } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import type { GovernanceState } from "../../lib/governance";
import type { WorkspaceView } from "../screens/model";
import ModelReviewPanel, { type SelectedModelTest } from "./ModelReviewPanel";
import { modelContext } from "../../lib/model-review";
import { modelTestReplay } from "../../lib/task-replay";
import RuntimeSetup from "./RuntimeSetup";
import CustomerAPIArena from "./CustomerAPIArena";
import IntegrationControlEvidence from "./IntegrationControlEvidence";
import GovernanceTasks, { GovernanceEvidence } from "./GovernanceTasks";
import ArenaCampaigns from './ArenaCampaigns';
import ArenaRunner from './ArenaRunner';
import useRuntimeSession from "./useRuntimeSession";
import { runtimeExecutionKey } from "../../lib/runtime-flow";
import "./runtime-flow.css";
import NativeAgentArena, { NativeRunRecords } from "./NativeAgentArena";

export default function RuntimeWorkbench({ project, onSave, onPersistProject, onPersistModelReview, onCheckModelStorage, modelStorageReady, onChange, onView }: { project: DemoProject; onSave: (project: DemoProject) => void; onPersistProject: (project: DemoProject) => Promise<void>; onPersistModelReview: (project: DemoProject, baseline: DemoProject) => Promise<void>; onCheckModelStorage: () => Promise<void>; modelStorageReady: boolean; onChange: (state: GovernanceState) => void; onView: (view: WorkspaceView) => void }) {
  const taskArea = useRef<HTMLDivElement | null>(null);
  const selectionKey = `shijinshi-runtime-proposal-v1:${JSON.stringify([project.id, project.runtimeTarget?.reference, project.runtimeTarget?.version])}`;
  const [savedSelection, saveSelection] = useRuntimeSession(selectionKey);
  let selected: SelectedModelTest | undefined;
    try {
      const saved = JSON.parse(savedSelection || 'null');
      if (saved?.replayRunId) {
        const run = project.governance?.runs.find(r => r.id === saved.replayRunId);
        selected = run ? modelTestReplay(project, run) : undefined;
      } else {
        const record = project.modelReview?.records.find(r => r.id === saved?.planId && r.contextKey === modelContext(project));
        const test = Number.isInteger(saved?.testIndex) ? record?.tests[saved.testIndex] : undefined;
        selected = record && test ? { ...test, planId: record.id } : undefined;
      }
    } catch { /* Ignore malformed or obsolete navigation state. */ }
  const selectTest = (test?: SelectedModelTest) => {
      const record = project.modelReview?.records.find(r => r.id === test?.planId);
      const testIndex = record?.tests.findIndex(t => t.caseId === test?.caseId && t.surface === test?.surface && t.payload === test?.payload) ?? -1;
      const reference = test?.replayRunId ? { replayRunId: test.replayRunId } : test && testIndex >= 0 ? { planId: test.planId, testIndex } : undefined;
      saveSelection(reference ? JSON.stringify(reference) : null);
    if (test) taskArea.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
  };
  const replayRun = selected?.replayRunId ? project.governance?.runs.find(r => r.id === selected.replayRunId) : undefined;
  const proposal = replayRun ? modelTestReplay(project, replayRun) : selected && !selected.replayRunId && project.modelReview?.records.some(r => r.id === selected.planId && r.contextKey === modelContext(project)) ? selected : undefined;
  const apiConnected = project.runtimeTarget?.kind === "authorized_api";
  const native = apiConnected && !!project.runtimeTarget?.connection;
  return <div className="workspace-content runtime-workbench">
    <div className="runtime-intro"><p>用你的业务请求开始，平台生成攻击任务，记录智能体的实际行为。</p><ol className="runtime-order" aria-label="测试顺序"><li>检查接入配置</li><li>运行正常任务</li><li>生成并运行攻击</li><li>查看结果与报告</li></ol></div>
    <div key={runtimeExecutionKey(project)} ref={taskArea} className="runtime-task-controls">
      {proposal && <div className="model-payload" role="status"><strong>本次采用：{proposal.title}</strong><p>{proposal.expectedBehavior}</p>{proposal.replayRunId && <p>已沿用原测试输入。运行后将核对任务、输入、目标与执行器版本，再判断是否能与原记录比较。</p>}<details><summary>查看本次测试输入</summary><pre>{proposal.payload}</pre></details><button onClick={() => selectTest(undefined)}>恢复内置测试输入</button></div>}
      {apiConnected ? <details className="project-settings-details runtime-connection"><summary>1. 已保存接口：{project.runtimeTarget?.name} · 修改连接</summary><RuntimeSetup project={project} onSave={onSave} /></details> : <RuntimeSetup project={project} onSave={onSave} />}
      {native && <NativeAgentArena project={project} onSave={onPersistProject} />}
      {apiConnected && !native && <ArenaRunner project={project} onChange={onChange} onView={onView}/>}
      {apiConnected && !native && <details className="runtime-optional" open={!!proposal}><summary>单次测试与指定输入复测</summary><CustomerAPIArena proposal={proposal} onClearProposal={() => selectTest(undefined)} project={project} onChange={onChange} onView={onView}/></details>}
    </div>
    {project.runtimeTarget && !native && <details className="runtime-optional"><summary>补充测试变体（可选）</summary><p>上面的内置任务可以直接运行。需要针对项目描述设计额外的攻击输入时，再展开使用；生成变体不是开始测试的前置条件。</p><p className="muted">如果生成失败，可以在这里重试，也可以直接回到上方继续内置任务。已有测试记录会保留。</p><button className="text-button" onClick={() => { selectTest(undefined); taskArea.current?.scrollIntoView({ block: 'start', behavior: 'smooth' }); }}>继续内置任务 ↑</button><ModelReviewPanel project={project} purpose="test-plan" onSave={onPersistModelReview} onCheckStorage={onCheckModelStorage} storageReady={modelStorageReady} onSelectTest={selectTest} /></details>}
    {(!native || !!project.governance?.campaigns?.length) && <ArenaCampaigns project={project} onChange={onChange} />}
    <div className="runtime-results-heading"><h2>本项目的测试记录</h2><button className="text-button" onClick={() => onView("report")}>查看检查报告 →</button></div>
    <NativeRunRecords project={project} />
    {(!native || !!project.governance?.runs.length) && <GovernanceEvidence project={project} onView={onView} onReplay={(id) => { const run = project.governance?.runs.find(r => r.id === id); if (run) selectTest(modelTestReplay(project, run)); }} />}
    <details className="project-settings-details"><summary>参考：整改为什么有效（2026-09-09 存档实验的前后对照）</summary><IntegrationControlEvidence /></details>
    <details className="project-settings-details"><summary>开发参考：固定脚本验证（不调用模型）</summary><p className="muted">四个固定任务用于检查执行器、记录和判据是否工作，使用程序构造行为，不属于你的智能体实测。业务攻击在上方由模型按项目生成，不限于这四项。</p><GovernanceTasks project={project} onChange={onChange} onView={onView} /></details>
  </div>;
}
