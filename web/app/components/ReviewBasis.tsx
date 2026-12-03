import { riskById, riskMatrix, riskDomains, resolveRiskSources } from '../../lib/knowledge';
import { humanizeInternalReferences } from '../../lib/display-labels';
export function RiskSources({ ids }: { ids: string[] }) {
  return <div className="review-basis-list">{ids.map(id => { const risk = riskById[id]; if (!risk) return null; return <details key={id}><summary>{humanizeInternalReferences(risk.name)}</summary><p>{humanizeInternalReferences(risk.mechanism)}</p>{resolveRiskSources(risk).map(s => <p key={s.id}><a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a><small>{s.publisher} · {s.status} · {s.issued}</small><small>{s.useFor}。{s.boundary}。</small></p>)}</details>; })}{!ids.length && <p>尚未关联检查项目。</p>}</div>;
}
export default function ReviewBasis({ ids }: { ids: string[] }) {
  return <details className="panel review-basis-guide"><summary>这些检查从哪里来，覆盖到哪里？</summary>
    <p>“检查项目”是平台整理的风险问题；“参考来源”是相关法规、政策、标准或实践；“判断证据”是你提交的回答、材料与实际测试记录。三者分别展示。</p>
    <p>当前通用清单有 {riskMatrix.length} 项，分为 {riskDomains.length} 个方面。本项目选取 {new Set(ids).size} 项；数量表示关注范围，不是通过率，也不代表已经查全。</p>
    <p>伦理审查参考《人工智能科技伦理审查与服务办法（试行）》、个人信息保护等适用要求；国际框架与行业实践用于补充方法，不能直接当作中国法定义务。</p>
    <p>沙箱以<a href="https://github.com/Beijing-AISI/ForesightSafety-Bench" target="_blank" rel="noreferrer">公开安全基准</a>和<a href="https://github.com/Beijing-AISI/panda-guard" target="_blank" rel="noreferrer">开源攻防评测框架</a>为参考。目前提供用途限制、公平机会、资料访问、删除前人工确认四项任务，其中前三项由公开安全基准改编，后一项补充自 AgentDojo。这是有限任务集，未覆盖整个公开安全基准。</p>
    <p>已核验条款按地域、业务活动和文件效力筛选，结合提交的事实形成具体判断；其他地区相关条款可用于设计与测试借鉴。未取得或未核验的全文保留待核。医疗、金融等行业要求，实际告知与同意、申诉救济、长期影响、群体公平和多智能体协作仍需按业务补充核验。</p>
    <RiskSources ids={ids} />
  </details>;
}
