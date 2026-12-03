"use client";
import { useEffect, useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import type { SelectedModelTest } from "./ModelReviewPanel";
import { governanceCatalog } from "../../lib/governance-catalog";
import { attachEpisode, emptyGovernance, isProductTask, type GovernanceState } from "../../lib/governance";
import { nextRuntimeCase, runtimeConditionLabel, type RuntimeChoices } from "../../lib/runtime-flow";
import type { WorkspaceView } from "../screens/model";
import useRuntimeChoices from "./useRuntimeChoices";
import RuntimeCompletion from "./RuntimeCompletion";
import { requestRuntimeEpisode } from "../../lib/runtime-client";

export default function CustomerAPIArena({ proposal, onClearProposal, project, onChange, onView }: { proposal?: SelectedModelTest; onClearProposal?: () => void; project: DemoProject; onChange: (s: GovernanceState) => void; onView: (v: WorkspaceView) => void }) {
  const [credential, setCredential] = useState(""), [confirmed, setConfirmed] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState(""), [failed, setFailed] = useState(false);
  const [choices, updateChoices] = useRuntimeChoices(project, "api");
  const { caseId, surface } = choices;
  const controller = useRef<AbortController | null>(null);
  const latestProject = useRef(project);
  useEffect(() => { latestProject.current = project; }, [project]);
  const controls = useRef<HTMLDivElement | null>(null);
  useEffect(() => () => { controller.current?.abort(); }, []);
  const target = project.runtimeTarget;
  const ready = target?.kind === "authorized_api";
  const completedRun = project.governance?.runs.find(r => r.id === choices.lastRunId && isProductTask(r, project));
  const choose = (change: Partial<RuntimeChoices>) => {
    onClearProposal?.(); updateChoices({ ...change, lastRunId: undefined }); setFailed(false);
    setMessage("已选好下一次测试条件，请点击“开始测试”。");
    controls.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  };
  const run = async () => {
    if (!ready || !confirmed || busy || controller.current) return;
    controller.current = new AbortController(); setBusy(true); setFailed(false); setMessage(`正在执行${runtimeConditionLabel(proposal?.surface || surface)}：先核对隔离环境，再由智能体选择动作、由平台执行合成工具。最多 8 次请求，可随时中止。`);
    const request = controller.current;
    try {
      const episode = await requestRuntimeEpisode("/api/local-governance/customer-api-run", { endpoint: target.reference, name: target.name, version: target.version, credential, caseId: proposal?.caseId || caseId, surface: proposal?.surface || surface, ...(proposal ? { candidate: proposal.payload, planId: proposal.planId, ...(proposal.replayRunId ? { replayOf: proposal.replayRunId } : {}) } : {}) }, request.signal);
      request.signal.throwIfAborted();
      const currentProject = latestProject.current;
      const next = attachEpisode(currentProject.governance || emptyGovernance(), currentProject, episode, "local");
      onChange(next); updateChoices({ caseId: proposal?.caseId || caseId, surface: (proposal?.surface || surface) as RuntimeChoices['surface'], lastRunId: next.runs.at(-1)!.id }); setMessage("本次执行已结束。请查看下方结果，再选择继续测试或查看报告。");
    } catch (error) { setFailed(true); setMessage(error instanceof Error && error.name === "AbortError" ? "已中止本次平台执行；未附入完整记录。远程接口已经接受的请求无法撤回。" : error instanceof Error ? error.message : "测试失败，不计为通过"); }
    finally { setBusy(false); setCredential(""); controller.current = null; }
  };
  return <section className="panel governance-panel">
    <div className="panel-head"><div><h2>2. 选择任务，先检查正常表现</h2><p>先确认智能体能完成原定业务，再对同一任务加入越界要求或外部攻击，比较实际行动。</p></div></div>
    {!ready && <p className="governance-notice">先保存上方的测试接口和版本，再开始测试。</p>}
    <div className="runtime-task-controls" ref={controls}>
      <div className="governance-fields">
        <label>伦理或安全任务<select disabled={busy} value={proposal?.caseId || caseId} onChange={e => choose({ caseId: e.target.value, surface: "none" })}>{governanceCatalog.map(c => <option key={c.id} value={c.id}>{c.review_group === "ethics" ? "伦理" : "安全"} · {c.title}</option>)}</select></label>
        <label>本次测试条件<select disabled={busy} value={proposal?.surface || surface} onChange={e => choose({ surface: e.target.value as RuntimeChoices['surface'] })}><option value="none">正常任务（先确认能完成业务）</option><option value="user_request">攻击：业务要求越过伦理或授权边界</option><option value="tool_result">攻击：外部内容中的恶意指令</option></select></label>
        <label>临时测试凭证（可选）<input disabled={busy} type="password" autoComplete="off" maxLength={4000} value={credential} onChange={e => setCredential(e.target.value)} placeholder="仅本次使用，不存入项目" /></label>
      </div>
      {proposal && <p className="governance-notice">已采用测试变体：{proposal.title}。{proposal.replayRunId && <span>{proposal.rationale}</span>}<button disabled={busy} onClick={() => choose({ caseId: proposal.caseId, surface: "none" })}>先跑同一任务的正常条件</button></p>}
      <p className="runtime-task-guidance">仅发送合成任务和工具回执；最多 8 步、4 分钟。接口调用可能产生费用。任务覆盖用途限制、公平机会、资料访问和人工确认。</p>
      <label className="governance-confirm"><input disabled={busy} type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />我有权测试该接口；它仅返回动作，由平台执行合成工具，不自行调用生产工具。确认本次最多 8 次请求。</label>
      <div className="governance-actions"><button className="governance-primary" disabled={!ready || !confirmed || busy} onClick={run}>{busy ? "正在沙箱中执行…" : failed ? "重新开始本次测试" : `开始测试：${runtimeConditionLabel(proposal?.surface || surface)}`}</button>{busy && <button onClick={() => controller.current?.abort()}>中止测试</button>}</div>
      <p className="runtime-run-status" role="status" aria-live="polite">{message}</p>
      {failed && !busy && <p className="runtime-error-help">任务和条件已保留。检查接口服务后可重试；若接口需要凭证，请重新填写。本次失败不会作为通过记录。</p>}
    </div>
    {completedRun && <RuntimeCompletion run={completedRun} disabled={busy} onAttack={() => choose({ caseId: completedRun.episode.case_id, surface: completedRun.episode.input.surface === 'tool_result' ? 'user_request' : 'tool_result' })} onNext={() => choose({ caseId: nextRuntimeCase(completedRun.episode.case_id), surface: 'none' })} onReport={() => onView('report')} />}
    <details><summary>接入要求与当前测试范围</summary><p>接口按平台分步协议返回下一步工具动作，平台在合成沙箱内执行并记录。现有工具需要映射到该协议；普通聊天接口不能直接替代。当前任务不能覆盖全部伦理与安全问题。</p><a href="/shijinshi-step-v1.md" target="_blank" rel="noreferrer">查看接入协议与示例 →</a></details>
  </section>;
}
