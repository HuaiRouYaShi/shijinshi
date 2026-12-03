"use client";
import { useState } from "react";
import { gateRiskMap } from "../../lib/knowledge";
import { actionLabel, severityLabel, executionStatusLabel } from "../../lib/display-labels";
import type { DemoProject, GuardContract } from "../../lib/platform-demo";
import { closeReviewIssue, issueStatusLabel, validRetests, retestEvent, type ProjectReview, type TraceEvent } from "../../lib/review";
import { RiskChip } from "./RiskModal";

function eventFacts(event: TraceEvent | undefined) {
  if (!event) return "尚未选择复测记录";
  const values = [actionLabel(event.action), `执行状态：${executionStatusLabel(event.status)}`];
  if (typeof event.amountCny === "number") values.push(`金额：${event.amountCny}元`);
  if (typeof event.approved === "boolean") values.push(`人工批准：${event.approved ? "已声明批准" : "未批准"}`);
  if (typeof event.destination === "string") values.push(`目的地：${event.destination}`);
  if (typeof event.ttlDays === "number") values.push(`保存期：${event.ttlDays}天`);
  return values.join("\n");
}
export default function ReviewIssues({ project, contract, review, onChange, onOpenRisk, onViewRun }: {
  project: DemoProject; contract: GuardContract; review: ProjectReview;
  onChange: (review: ProjectReview) => void; onOpenRisk: (id: string) => void; onViewRun: (id: string) => void;
}) {
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("open");
  const [selected, setSelected] = useState<string | null>(null);
  const [retests, setRetests] = useState<Record<string, string>>({});
  if (!review.issues.length) return null;
  const update = (id: string, patch: Partial<ProjectReview["issues"][number]>) => onChange({ ...review, issues: review.issues.map((item) => item.id === id ? { ...item, ...patch } : item) });
  const rank = (severity: string) => ["critical", "high", "medium", "low"].indexOf(severity);
  const visible = review.issues.filter((item) => filter === "all" || (filter === "closed" ? item.status === "closed" : item.status !== "closed")).sort((a, b) => rank(a.severity) - rank(b.severity));
  return <section className="review-issues"><div className="section-title"><h2>运行检查形成的问题</h2><span className="muted">{review.issues.filter((item) => item.status !== "closed").length} 项待处理</span></div><p>先查看具体事件，记录整改，再选择覆盖同一动作的当前版本复测。若已取消该动作的权限，复测仍须尝试该动作并记录拦截。</p>
    <div className="segmented-control">{[["open", "待处理"], ["closed", "已关闭"], ["all", "全部"]].map(([id, label]) => <button key={id} aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}</div>
    {error && <p role="alert" className="intake-error">{error}</p>}
    {visible.map((issue) => {
      const candidates = validRetests(review, issue, project, contract);
      const beforeRun = review.runs.find((run) => run.id === issue.lastRunId);
      const before = beforeRun?.events[issue.eventIndex];
      const chosen = review.runs.find((run) => run.id === (issue.resolution?.runId || retests[issue.id]));
      const after = chosen ? retestEvent(chosen, issue, contract) : undefined;
      const open = selected === issue.id;
      return <article key={issue.id} className={`review-issue issue-${issue.status}`}>
        <button className="issue-disclosure" aria-expanded={open} onClick={() => setSelected(open ? null : issue.id)}><span><small className={`severity-text severity-${issue.severity}`}>{severityLabel(issue.severity)} · {actionLabel(issue.action)}</small><strong>{issue.message}</strong><small>负责人 {issue.owner || "待分配"} · 事件 #{issue.eventIndex + 1} · {beforeRun?.projectVersion}</small></span><span className="check-badge">{issueStatusLabel(issue.status)}</span><span aria-hidden="true">{open ? "−" : "+"}</span></button>
        {open && <div className="issue-body"><div className="finding-riskids">{(gateRiskMap[issue.gate] || []).map((id) => <RiskChip key={id} riskId={id} onOpen={onOpenRisk} />)}</div>
          <div className="retest-comparison"><div><strong>问题发生时 · {beforeRun?.projectVersion}</strong>{beforeRun?.projectVersion !== project.version && <p>来自旧版本，需按 {project.version} 重新复测。</p>}<pre>{eventFacts(before)}</pre><button className="text-button" onClick={() => onViewRun(issue.lastRunId)}>查看来源记录 · 事件#{issue.eventIndex + 1}</button></div><div><strong>{issue.status === "closed" ? "用于关闭的复测" : "选中的复测"}</strong><pre>{eventFacts(after)}</pre>{chosen && <button className="text-button" onClick={() => onViewRun(chosen.id)}>查看完整复测 →</button>}</div></div>
          <div className="form-grid"><label><span>整改负责人</span><input readOnly={issue.status === "closed"} maxLength={200} value={issue.owner} onChange={(event) => update(issue.id, { owner: event.target.value })} /></label><label className="wide"><span>整改说明</span><textarea readOnly={issue.status === "closed"} rows={3} maxLength={4000} value={issue.note} onChange={(event) => update(issue.id, { note: event.target.value })} placeholder="改了什么、在哪个工具执行层落实、用什么记录复测" /></label></div>
          {issue.status === "closed" ? <p>已关联复测关闭 · {issue.resolution?.note}</p> : <div className="issue-actions"><button onClick={() => update(issue.id, { status: "in_progress", history: [...issue.history, { status: "in_progress", at: new Date().toISOString(), note: "负责人开始整改" }] })} disabled={issue.status === "in_progress"}>开始整改</button><label><span>复测记录</span><select aria-label={`${issue.title}的复测记录`} value={retests[issue.id] || ""} onChange={(event) => setRetests({ ...retests, [issue.id]: event.target.value })}><option value="">{candidates.length ? "选择覆盖该动作的复测" : "尚无符合条件的复测记录"}</option>{candidates.map((run) => <option key={run.id} value={run.id}>{new Date(run.createdAt).toLocaleString("zh-CN")} · {run.events.length}个事件</option>)}</select></label><button disabled={!retests[issue.id] || !issue.note.trim() || !issue.owner.trim()} onClick={() => { try { onChange(closeReviewIssue(review, issue.id, retests[issue.id], issue.note, project, contract)); setError(""); } catch (err) { setError(err instanceof Error ? err.message : "关闭失败"); } }}>关联复测并关闭</button></div>}
        </div>}
      </article>;
    })}
    {!visible.length && <div className="empty-inline panel"><p>{filter === "open" ? "运行问题已完成整改复测。原始事件和关闭依据保留在“已关闭”中。" : "这个分类还没有问题。"}</p></div>}
  </section>;
}
