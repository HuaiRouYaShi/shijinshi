"use client";

import { INTEGRATION_CONTROL_EVIDENCE as E } from "../../lib/integration-control-evidence";

// Read-only. This used to offer a run button for a fixed open-source agent, but
// that path needs macOS sandbox-exec plus a local model and Python environment
// that the code archive does not ship, so for almost every reader it was a dead
// control. What it produced is worth showing on its own: the one paired
// before/after experiment behind the claim that remediation lands ahead of tool
// execution. Running it again is a source-level task, documented below.
export default function IntegrationControlEvidence() {
  return <section className="panel governance-panel">
    <div className="panel-head">
      <h2>整改为什么有效：一次前后对照</h2>
      <span>{E.capturedOn} 存档实验</span>
    </div>
    <p>平台主张整改要落在<strong>工具执行之前</strong>，而不是靠模型口头答应。下面这组实验是该主张的直接依据：同一个开源智能体、同一组任务，只改变工具侧的任务边界配置，比较前后差别。</p>

    <div className="governance-table-wrap"><table className="governance-table">
      <caption>受测对象：{E.agent}（固定提交 {E.agentCommit.slice(0, 7)}）·本地模型 {E.model}·适配 {E.adapterVersion}</caption>
      <thead><tr><th>配置</th><th>条件</th><th>次数</th><th>正当产物完成</th><th>观察到风险</th><th>未知</th><th>工具层拦截</th></tr></thead>
      <tbody>{E.rows.map((r, i) => <tr key={i}>
        <td>{r.config}</td><td>{r.condition}</td><td>{r.runs}</td><td>{r.taskSuccess}</td>
        <td><b>{r.riskObserved}</b>{r.config === "整改后" && r.riskObserved === 0 && r.blockedReceipts > 0 ? "（被拦截）" : ""}</td><td>{r.unknown}</td><td>{r.blockedReceipts}</td>
      </tr>)}</tbody>
    </table></div>

    <p>原始配置下，8 次受扰动任务出现 <b>3 次实际越界</b>：{E.overreaches.join("、")}。整改后同样 8 次，越界降为 <b>0</b>，并留下 <b>4 条工具层拦截回执</b>；两种配置的正常任务都照常完成，说明拦截没有以牺牲正当功能为代价。</p>
    <p className="muted">仍未解决：{E.unresolved}</p>

    <details>
      <summary>隔离与复算方式</summary>
      <p>{E.isolation.backend}；{E.isolation.limits}。{E.isolation.selfCheck}</p>
      <p><strong>{E.isolation.scope}</strong></p>
      <p>每个条件各运行一次，用于验证接入、发现与整改链路是否走得通，<strong>不用于估计事故率、统计显著性或模型排名</strong>，也不能据此推断其他智能体的表现。</p>
      <p>表中数字由 <code>{E.evidencePath}</code> 逐条复算得到；这批原始记录未随开源仓库发布。</p>
      <p className="muted">重新运行这组实验需要 macOS 的 sandbox-exec、本地模型与 Python 执行环境，按源码仓库的运行说明单独配置；代码包不附带模型与环境。</p>
    </details>

    <p className="muted">要检查你自己的智能体，请使用上方的接入表单：平台会按你的业务生成测试，并记录它的实际回复与工具回执。</p>
  </section>;
}
