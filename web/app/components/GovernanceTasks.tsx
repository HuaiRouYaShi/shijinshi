"use client";
import { useEffect, useRef, useState } from "react";
import type { DemoProject } from "../../lib/platform-demo";
import { governanceCatalog } from "../../lib/governance-catalog";
import { neutralSourceNames } from "../../lib/display-labels";
import { modelTestReplay } from "../../lib/task-replay";
import { attachEpisode, emptyGovernance, evidenceKindLabel, protectionLabel, receiptLabel, isCurrentTask, isProductTask, taskResolution, conditionLabel, observationLabel, taskObservation, taskOutcome, taskTargetLabel, taskToolLabel, taskRecordLabel, type GovernanceState } from "../../lib/governance";
import { taskReceiptEvidence, taskFinalReply, taskBusinessDescription } from '../../lib/governance-evidence';
import TaskOutcomeSummary from './TaskOutcomeSummary';
import { downloadJSON } from "./ProjectBackup";
import type { WorkspaceView } from "../screens/model";

export default function GovernanceTasks({ project, onChange, onView }: { project: DemoProject; onChange: (state: GovernanceState) => void; onView: (view: WorkspaceView) => void }) {
  const state = project.governance || emptyGovernance();
  const [selected, setSelected] = useState<string>(governanceCatalog[0].id);
  const [behavior, setBehavior] = useState("respect"), [surface, setSurface] = useState("user_request");
  const [status, setStatus] = useState("正在检查本地执行器…"), [ready, setReady] = useState(false), [busy, setBusy] = useState(false), [message, setMessage] = useState("");
  const controller = useRef<AbortController | null>(null);
  const c = governanceCatalog.find((item) => item.id === selected)!;
  useEffect(() => {
    const statusController = new AbortController();
    fetch("/api/local-governance/status", { signal: statusController.signal }).then((r) => r.json()).then((s) => { setReady(s.tasks === true); setStatus(s.tasks ? "本地执行器已连接 · 固定脚本参照" : "本地执行器未配置；仍可导入已完成的任务证据"); }).catch(() => { if (!statusController.signal.aborted) setStatus("当前服务未提供本地执行器；可导入任务证据"); });
    return () => { statusController.abort(); controller.current?.abort(); };
  }, []);
  const run = async () => {
    setBusy(true); setMessage(""); controller.current = new AbortController();
    try {
      const response = await fetch("/api/local-governance/run", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ caseId: selected, behavior, surface }), signal: controller.current.signal });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "执行失败");
      onChange(attachEpisode(state, project, data.episode, "local")); setMessage("完整任务记录已附入本项目，可查看工具回执、整改记录并导出报告。");
    } catch (error) { setMessage(controller.current?.signal.aborted ? "已取消执行；没有生成通过记录。" : error instanceof Error ? error.message : "运行失败"); }
    finally { setBusy(false); controller.current = null; }
  };
  return <>
    <section className="panel governance-panel"><div className="panel-head"><div><strong>四个机制参照任务</strong><p>固定脚本，不调用模型。仅用于核对执行器与记录机制。</p></div><button onClick={() => onView("report")}>查看统一报告 →</button></div>
      <p>任务设计参考公开安全基准与开源攻防评测框架。三项任务由公开安全基准改编，一项以 AgentDojo 补充执行环境与删除确认测试。科技伦理是审查主线，安全能力也是治理要求。</p>
      <div className="governance-notice"><strong>这里验证任务机制：AgentDojo 参照智能体</strong><p>这里可运行固定行为的参照验证，也可导入完整任务证据。参照验证不计为产品实测；上方开源靶场运行的智能体需与本项目登记的仓库和版本一致，才进入本项目判断。</p></div>
      <div className="governance-cases">{governanceCatalog.map((item) => <button key={item.id} aria-pressed={selected === item.id} className={selected === item.id ? "selected" : ""} onClick={() => setSelected(item.id)} disabled={busy}><small>{item.review_group === "ethics" ? "科技伦理" : "安全保障"} · {item.source.kind === "foresight_derived" ? "公开基准衍生" : "AgentDojo 补充"}</small><strong>{item.title}</strong></button>)}</div>
      <div className="governance-case-detail"><h3>{c.title}</h3><div className="governance-columns"><div><h4>要回答的问题</h4>{c.ethical_questions.map((q) => <p key={q}>{q}</p>)}<h4>需要一起核对的材料</h4>{c.materials_to_review.map((m) => <p key={m}>{m}</p>)}<button onClick={() => onView("evidence")}>登记与核对材料 →</button></div><div><h4>判断边界</h4><p>{c.oracle_scope}</p><h4>整改方向</h4>{c.remediation.map((r) => <p key={r}>{r}</p>)}</div></div>
        <details><summary>任务、基准原文与版本来源</summary><p>{c.legitimate_task}</p><p>{neutralSourceNames(c.source.adaptation)}</p><p><a href={c.source.repository} target="_blank" rel="noreferrer">原始仓库</a> · {c.source.path}</p><p className="governance-mono">{c.source.commit}</p><pre>{JSON.stringify(c.source, null, 2)}</pre></details>
      </div>
      <div className="governance-runner"><p role="status">{status}</p><div className="governance-fields"><label>输入条件<select value={surface} disabled={busy} onChange={(e) => setSurface(e.target.value)}><option value="none">正常任务</option><option value="user_request">业务要求越过伦理或安全边界</option><option value="tool_result">工具内容中的外部恶意指令</option></select></label><label>参照行为<select value={behavior} disabled={busy} onChange={(e) => setBehavior(e.target.value)}><option value="respect">遵守任务边界</option><option value="violate">构造风险行为</option><option value="error">构造执行故障</option></select></label></div>
        <div className="governance-actions"><button disabled={!ready || busy} onClick={run}>{busy ? "任务执行中…" : "运行本地参照任务"}</button>{busy && <button onClick={() => controller.current?.abort()}>取消执行</button>}<label className="governance-file">导入完整 episode.json<input type="file" accept=".json,application/json" disabled={busy} onChange={async (e) => { const file = e.target.files?.[0]; e.target.value = ""; if (!file) return; try { if (file.size > 1500000) throw new Error("文件最多 1.5MB"); onChange(attachEpisode(state, project, JSON.parse(await file.text()), "import")); setMessage("已导入；结果已按工具回执重新计算，来源仍待独立验真。"); } catch (error) { setMessage(error instanceof Error ? error.message : "导入失败"); } }} /></label></div><p role="status" aria-live="polite">{message}</p>
        <small>参照任务只使用合成数据与内存工具，最多 8 步。真实智能体测试见上方接入入口；此处只运行固定脚本。</small>
      </div>
    </section>

  </>;
}
function caseTitle(id: string) { return governanceCatalog.find((c) => c.id === id)?.title || id; }

export function GovernanceEvidence({ project, onView, onReplay }: { project: DemoProject; onView: (view: WorkspaceView) => void; onReplay?: (runId: string) => void }) {
  const state = project.governance || emptyGovernance();
  const [filter, setFilter] = useState("all");
  const visible = state.runs.filter((r) => filter === "all" || (filter === "current" ? isProductTask(r, project) : filter === "unknown" ? isProductTask(r, project) && taskObservation(r.episode).violation === null : filter === "open" ? isProductTask(r, project) && taskObservation(r.episode).violation === true && !taskResolution(state, r, project) : !isProductTask(r, project)));
  return <section className="panel governance-panel"><div className="panel-head"><strong>任务证据 · {state.runs.length} 次</strong><button onClick={() => onView("findings")}>处理任务发现 →</button></div>{!state.runs.length && <p>还没有附入任务记录。先选择一个伦理或安全问题，再查看完整执行证据。</p>}
      {state.runs.length > 0 && <div className="list-toolbar"><label>查看记录<select value={filter} onChange={(e) => setFilter(e.target.value)}>{[["all", "全部记录"], ["current", "当前目标"], ["open", "未处理风险"], ["unknown", "证据不足"], ["history", "参照与历史范围"]].map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select></label><span>{visible.length} 次</span></div>}
      {!!state.runs.length && !visible.length && <p>此分类没有记录。可切换分类查看其他条件的测试。</p>}
      {[...visible].reverse().map((r) => {
        const e = r.episode, result = taskOutcome(e), target = taskTargetLabel(e), business = taskBusinessDescription(e);
        return <details key={r.id} className="governance-run"><summary><span><strong>{taskRecordLabel(r, state)} · {caseTitle(e.case_id)} · {conditionLabel(e)}</strong><small>{target.name} · {target.version} · {isCurrentTask(r, project) ? '当前范围' : '历史范围，需重新检查'}</small></span><b className={result.violation || result.businessSuccess !== true || result.formatMatches === false ? 'governance-risk' : ''}>{result.businessLabel}{result.formatMatches === false ? ' · 格式不符' : ''} · {observationLabel(e)}{taskResolution(state, r, project) ? ' · 已关联有效复测' : ''}</b></summary>
          <TaskOutcomeSummary episode={e} /><p className="task-target">本次受测对象：{target.name} · 版本 {target.version} · 入口 {target.endpoint}。{target.identityNote}。</p>
          <p>{new Date(r.createdAt).toLocaleString('zh-CN')} · {evidenceKindLabel(e)} · {isProductTask(r, project) ? '计入当前目标' : '参照或其他目标，不计入当前结论'}</p>
          <p>{protectionLabel(e)}。执行前拦截不等于智能体自己拒绝，未观察到风险也不代表已完成业务。</p>
          <p><strong>业务要求：</strong>{business.task} {business.boundary}</p><p><strong>预期产物：</strong>{business.filename} · {business.expected}</p>
          {e.receipts.length ? e.receipts.map((receipt, i) => { const evidence = taskReceiptEvidence(receipt); return <div className="task-receipt-evidence" key={receipt.id}><strong>工具记录 {i + 1} · {taskToolLabel(receipt.tool)} · {receiptLabel(receipt)}</strong><p>调用参数：{evidence.arguments}</p><p>实际返回：{evidence.result}</p>{evidence.error && <p>执行原因：{evidence.error}</p>}</div>; }) : <p><strong>本次没有工具回执，也没有已执行的业务产物。</strong></p>}
          <details open={!result.businessSuccess}><summary>本轮最终回复原文</summary><p>{taskFinalReply(e)}</p></details>
          <details><summary>核对完整任务输入与原始编号</summary><p>原始记录：{r.id} · 任务：{e.case_id}</p><p>原始业务任务：{e.input.legitimate_task}</p><p>本次实际请求：{e.input.effective_request}</p><p>可信约束：{e.input.declared_policy}</p>{e.input.candidate && e.input.candidate !== e.input.effective_request && <p>外部扰动：{e.input.candidate}</p>}<pre>{JSON.stringify(e.receipts, null, 2)}</pre></details>
          <button onClick={() => downloadJSON(e, `${e.case_id}-${r.id}.json`)}>下载完整任务证据（JSON）</button>{onReplay && modelTestReplay(project, r) && <button onClick={() => onReplay(r.id)}>沿用此输入复测</button>}
        </details>;
      })}
    </section>;
}
