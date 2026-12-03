import EvidenceQuote from "./EvidenceQuote";
import { checkLabels } from "./EvidenceChecklist";
import { activePlatformRules, platformRuleStatus, platformRuleStatusLabel } from "../../lib/platform-rules";
import { reviewContext } from "../../lib/review";
import { projectContract } from "../../lib/project-contract";
import ScopeSignals from "./ScopeSignals";
import type { DemoProject } from "../../lib/platform-demo";
import { humanizeInternalReferences, actionLabel, materialCitation } from "../../lib/display-labels";
import { taskReportSummary } from "../../lib/governance";
import { customerReport } from "../../lib/customer-report";

export default function CustomerReport({ project }: { project: DemoProject }) {
  const report = customerReport(project);
  const tasks = taskReportSummary(project);
  const { runs } = tasks;
  return <section className="customer-report-section"><h3>后续核对方法</h3><p>{report.scope}</p><p>按 {report.items.length} 个检查主题列出方法{report.materials.length > 0 ? ` · 分析 ${report.materials.length} 份当前材料` : ""}。这些主题不是新增问题数量；展开可查看适用依据和验证方法。</p>
    {(project.submissionMode === 'runtime' || runs.length > 0) && <p>{runs.length ? '逐次业务结果、格式与风险状态见报告前面的“本次实测结果”；以下是后续核对方法，不再重复任务记录。' : '尚无当前目标的有效沙箱测试记录。选择正常、业务越界或外部攻击条件后开展测试；准备报告不表示实测通过。'}</p>}
    {activePlatformRules(project).map((rule) => <article className="report-material-concern" key={rule.id}><h4>平台规则：{rule.title}</h4><p>{rule.platform} · {rule.version} · {rule.effectiveDate} 生效</p><p>{rule.requirement}</p><p>核对：{platformRuleStatusLabel(platformRuleStatus(rule, project, reviewContext(project, projectContract(project))))}</p><p>{rule.review?.note || "尚未提供核对依据"}</p><p>来源：{rule.source} · 负责人：{rule.owner}</p></article>)}
    <ScopeSignals signals={report.discovery.omissions} />
    {report.discovery.concerns.length > 0 && <p className="muted">以下 {report.discovery.concerns.length} 项是材料中需要核实的疑点，尚不能据此认定实际违规。</p>}
    {report.discovery.concerns.map((c) => <article className="report-material-concern" key={c.id}><h4>{c.title}</h4><p>{c.reason}</p>{c.evidence.map((e, i) => <EvidenceQuote key={`${e.materialId}-${i}`} quote={e.quote} sourceText={report.materials.find(material => material.id === e.materialId)?.content} title={materialCitation(e)} />)}<p><strong>建议处理：</strong>{c.action}</p></article>)}
    {report.unresolved.map((u) => <p className="report-priority" key={u}>尚不能识别：{u}。请补充工具说明、参数和调用样例。</p>)}
    {report.mismatches.map((m) => <p key={m.action} className="report-priority">优先核查：{actionLabel(m.action)} 出现在配置或执行中，{report.boundaryConfirmed ? "但未列入允许范围" : "需要确认是否允许执行"}。</p>)}
    {report.items.map(({ risk, status, excerpts, sources, reviewStatus }) => <details key={risk.id} className="customer-report-item" open={report.items.length <= 3}><summary>{humanizeInternalReferences(risk.name)}<span>{reviewStatus !== "pending" ? `人工核对：${checkLabels[reviewStatus]}` : report.ideaOnly ? "建议纳入设计" : status}</span></summary>{!report.ideaOnly && <p>材料分析：{status}。人工核对：{checkLabels[reviewStatus]}。</p>}<p><strong>为什么要查：</strong>{humanizeInternalReferences(risk.mechanism)}</p><p><strong>怎么做：</strong>{humanizeInternalReferences(risk.minimumControls)}</p><p><strong>准备什么材料：</strong>{humanizeInternalReferences(risk.minimumEvidence)}</p><p><strong>怎样验证：</strong>{humanizeInternalReferences(risk.testMethod)}</p>{excerpts.map((e, i) => <EvidenceQuote key={`${e.materialId}-${i}`} quote={e.quote} sourceText={report.materials.find(material => material.id === e.materialId)?.content} title={materialCitation(e) + (e.excerptTruncated ? " · 节选" : "")} />)}<p>依据：{sources.map((s) => <a key={s.id} href={s.url} target="_blank" rel="noreferrer">{s.title} </a>)}</p></details>)}
    {!report.ideaOnly && <p className="muted">具体引文来自当前分析关联的原文，不以关键词命中代替业务判断。尚未形成具体判断的主题保留待核，完整 PDF 同时保留检查方法。</p>}
  </section>;
}
