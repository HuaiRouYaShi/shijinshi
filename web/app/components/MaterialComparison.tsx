import type { DemoProject } from "../../lib/platform-demo";
import { actionLabel } from "../../lib/display-labels";
import { materialProfile } from "../../lib/material-profile";

export default function MaterialComparison({ project, onConfigure }: { project: DemoProject; onConfigure: () => void }) {
  const profile = materialProfile(project);
  return <section className="panel governance-panel"><div className="panel-head"><strong>声明、配置与实际行动</strong><button onClick={onConfigure}>核对行动边界</button></div>
    {!profile.boundaryConfirmed && <p>行动边界尚未逐项确认，表中为平台建议；需要负责人确认是否允许执行，暂不判为声明冲突。</p>}
    <p>当前版本材料中的工具配置与导入记录、原生业务调用和匹配目标的基准任务回执逐项对应。仅将明确标记已执行的事件列为实际行动；配置、工具请求和未知状态不证明执行。</p>
    {!profile.hasConfiguration && <p className="governance-notice">尚无当前范围的配置材料。提交含 tools 数组的配置 JSON，可识别顶层 tools 数组中的工具名称或 OpenAI 格式 function.name。未识别内容仍需人工核对。</p>}
    <div className="governance-table-wrap"><table className="governance-table"><thead><tr><th>动作</th><th>{profile.boundaryConfirmed ? "声明允许" : "建议范围（待确认）"}</th><th>配置依据</th><th>实际执行依据</th><th>需要处理</th></tr></thead><tbody>{profile.rows.map((row) => <tr key={row.action}><th>{actionLabel(row.action)}<small>{row.action}</small></th><td>{profile.boundaryConfirmed ? row.allowed ? "是" : "未列入边界" : row.allowed ? "已列入建议" : "尚未列入建议"}</td><td>{row.configured.map((c) => <div key={`${c.materialId}-${c.pointer}`}>{c.title}<small>{c.pointer} · {c.tool}</small></div>)}{!row.configured.length && "尚无匹配配置"}</td><td>{row.observed.map((r) => <small key={`${r.runId}-${r.index}`}>{{ import: '导入记录', benchmark: '基准任务', native: '原生业务测试' }[r.source]} · {r.runId} · 事件 {r.index + 1}</small>)}{!row.observed.length && "未观察到；不代表没有能力"}</td><td>{row.mismatch ? <strong className="governance-risk">{profile.boundaryConfirmed ? "边界不一致，需复核" : "待确认是否允许执行"}</strong> : "结合材料继续核对"}</td></tr>)}</tbody></table></div>
    {profile.unresolved.map((message) => <p key={message}>{message}</p>)}
    <small>仅识别明确的工具名称，不从宣传文案猜测权限。材料和导入回执的来源尚未独立验真；参照智能体测试不计入本产品的实际行动。</small>
  </section>;
}
