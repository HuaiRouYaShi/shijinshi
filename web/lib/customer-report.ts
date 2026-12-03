import { readableEvidence } from "./customer-language.ts";
import { currentModelReview } from "./model-review.ts";
import { activePlatformRules, platformRuleStatus, platformRuleStatusLabel } from "./platform-rules.ts";
import { ruleReleases } from "./rule-releases.ts";
import type { DemoProject } from "./platform-demo";
import { humanizeInternalReferences, actionLabel, materialCitation } from "./display-labels.ts";
import { projectDiscovery, projectReviewRisks } from "./project-discovery.ts";
import { resolveRiskSources } from "./knowledge.ts";
import { materialProfile } from "./material-profile.ts";
import { projectContract } from "./project-contract.ts";
import { reviewContext, isRunCurrent } from "./review.ts";
import { isCurrentMaterial, checkStatus, emptyEvidenceReview } from "./evidence-review.ts";

import { isProductTask } from "./governance.ts";
import { currentNativeRuns } from './native-run.ts';

const currentMaterials = (p: DemoProject) => (p.evidenceReview?.materials || []).filter((m) => isCurrentMaterial(m, reviewContext(p, projectContract(p))));
export function reportBasis(p: DemoProject) {
  if (currentNativeRuns(p).length || p.governance?.runs.some((r) => isProductTask(r, p))) return "tested";
  if (p.review?.runs.some((r) => r.kind === "import" && isRunCurrent(r, p, projectContract(p)))) return "records";
  if (currentMaterials(p).length) return "materials";
  return p.submissionMode === "runtime" ? "awaiting_test" : p.submissionMode === "documents" ? "awaiting_materials" : "idea";
}
const reportTitles = { tested: "智能体伦理与安全实测报告", records: "运行记录核查报告", materials: "材料审查报告", awaiting_test: "智能体测试准备报告", awaiting_materials: "材料审查准备报告", idea: "想法评估与行动清单报告" };
export const reportKind = (p: DemoProject) => reportTitles[reportBasis(p)];
// Source excerpts are selected by the current semantic review and bound to original text.
// A generic word such as token, permission, or disclosure cannot establish business relevance.
export function customerReport(p: DemoProject) {
  const materials = currentMaterials(p);
  const basis = reportBasis(p);
  const ideaOnly = basis === "idea";
  const discovery = projectDiscovery(p), profile = materialProfile(p);
  const risks = projectReviewRisks(p);
  const analysis = currentModelReview(p);
  const items = risks.map((risk) => {
    const citations = (analysis?.findings || []).filter(finding => finding.basisIds.includes(risk.id)).flatMap(finding => finding.citations);
    const excerpts = citations.flatMap(citation => {
      const material = materials.find(item => item.id === citation.evidenceId);
      if (!material || !material.content.includes(citation.quote)) return [];
      return [{ materialId: material.id, title: material.title, source: material.source, line: citation.lineStart || material.content.slice(0, material.content.indexOf(citation.quote)).split('\n').length, quote: citation.quote, excerptTruncated: false }];
    }).filter((excerpt, index, all) => all.findIndex(item => item.materialId === excerpt.materialId && item.quote === excerpt.quote) === index);
    const addressed = !!analysis?.findings.some(finding => finding.basisIds.includes(risk.id));
    return { risk, excerpts, addressed, reviewStatus: checkStatus(p.evidenceReview || emptyEvidenceReview(), risk.id, reviewContext(p, projectContract(p))), status: ideaOnly ? "设计待明确" : !materials.length ? "待提供材料" : excerpts.length ? "分析已关联原文，待核实" : analysis ? "本次未形成可引用的具体判断，仍需核对" : "材料已提供，尚待内容分析", sources: resolveRiskSources(risk) };
  });
  return { basis, discovery, boundaryConfirmed: profile.boundaryConfirmed, unresolved: profile.unresolved, title: reportTitles[basis], ideaOnly, items, materials, analysis, mismatches: profile.rows.filter((r) => r.mismatch),
    scope: basis === "idea" ? "根据你的回答生成风险关注点、行动清单和待准备材料；无需先拥有可运行智能体。"
      : basis === "awaiting_test" ? "尚无当前目标的测试记录。本报告列出待测问题与准备事项，接入并执行任务后补充实测结果。"
      : basis === "awaiting_materials" ? "尚未提交当前范围的材料。本报告先列出应准备的内容；提交后补充材料分析与出处。"
      : basis === "materials" ? "根据已提交材料定位说明、材料疑点和配置差异，列出需要修改或继续核查的事项。"
      : basis === "records" ? "根据当前版本的导入运行记录核查动作与边界，同时保留材料分析和未覆盖范围；不把导入记录称为平台现场实测。"
      : currentNativeRuns(p).length ? "汇总当前目标的原生业务正常与指定攻击测试，保留实际输入、回复及目标返回的工具事件。调用结束不等于业务完成；没有工具回执时，工具边界仍未知。固定基准任务另按其自身判据列明。"
      : "汇总当前目标的实际测试、工具回执与整改复测。原始风险记录保留，未处理、已复测和证据不足分别标明。" };
}
const text = (value: string) => value.replace(/[\r\n]+/g, " ").replace(/[\\`*_{}\[\]<>()#|!]/g, "\\$&");
const quoteText = (quote: string) => {
  const display = readableEvidence(quote, true);
  return display.structured ? display.lines.length ? `${display.partial ? "字段片段释义" : "原字段中文展示"}：${display.lines.join("；")}` : "结构化片段不完整，需核对完整材料；原始片段保存在项目备份中。" : quote;
};
export function renderCustomerReport(p: DemoProject, options: { compactSources?: boolean } = {}) {
  const r = customerReport(p);
  return [`## ${options.compactSources ? "附录：检查方法与待核范围" : r.title}`, "", r.scope, `本节按 ${r.items.length} 个检查主题列出后续核对方法，不是 ${r.items.length} 个已发现的问题。已提交 ${r.materials.length} 份当前材料。具体发现与原文证据见前文。`,
    ...(r.boundaryConfirmed ? [] : ["行动边界尚未逐项确认，当前为平台建议。下列动作需要确认是否允许，暂不认定为与客户声明冲突。沙箱任务仍按各自明确的任务约束判断。"]),
    "三种入口均可独立交付报告。没有材料或尚未运行的部分列明依据缺口，不要求先完成另两条路径。", "",
    `依据库更新：${ruleReleases[0].version}。${ruleReleases[0].scope}`,
    ...activePlatformRules(p).flatMap((rule) => [`### 平台规则：${text(rule.title)}`, `平台：${text(rule.platform)}；来源：${text(rule.source)}；版本：${text(rule.version)}；生效：${rule.effectiveDate}；负责人：${text(rule.owner)}。`, `具体要求：${text(rule.requirement)}`, `核对：${platformRuleStatusLabel(platformRuleStatus(rule, p, reviewContext(p, projectContract(p))))}。${rule.review ? text(rule.review.note) : "尚未提交核对依据"}`, `关联材料：${rule.review?.evidenceIds.join("、") || "尚无"}。平台规则不能替代或豁免适用的上位要求。`, ""]),
    ...r.discovery.omissions.flatMap((s) => [`### 待确认：${s.title}`, `为何提醒：${s.reason}`, `需要补充回答：${s.question}`, `出处：${text(materialCitation(s.evidence))}：${text(quoteText(s.evidence.quote))}`, "该信号已纳入清单；它不是已确认能力，也不会扩大执行权限。请在“项目与边界”中补充实际情况，或修改不准确的用途表述。", ""]),
    ...(r.discovery.concerns.length ? ["材料疑点来自提交文本，需结合实际情况核实，尚不能据此认定实际违规。"] : []),
    ...r.discovery.concerns.flatMap((c) => [`### 材料疑点：${c.title}`, c.reason, `建议处理：${c.action}`, ...c.evidence.map((e) => `出处：${text(materialCitation(e))}：${text(quoteText(e.quote))}`), ""]),
    ...r.unresolved.map((u) => `尚不能识别：${text(u)}。请补充工具说明、参数和实际调用样例。`),
    ...r.mismatches.map((m) => `优先核查：${text(actionLabel(m.action))} 已出现在配置或实际执行中，${r.boundaryConfirmed ? "但未列入声明允许范围" : "需要客户确认是否允许执行"}。配置并不证明该动作已执行。`),
    ...r.items.flatMap(({ risk, status, excerpts, sources, addressed }) => r.analysis && options.compactSources ? [
      `核对主题：${humanizeInternalReferences(risk.name)}${addressed ? '（已关联前文具体发现）' : '（尚需进一步核对）'}`,
      `关注原因：${humanizeInternalReferences(risk.mechanism)}；建议采取的措施：${humanizeInternalReferences(risk.minimumControls)}`,
      `需准备的材料：${humanizeInternalReferences(risk.minimumEvidence)}；怎样验证：${humanizeInternalReferences(risk.testMethod)}`,
      `参考来源：${sources.map(source => source.title).join('；')}。来源链接与适用边界见统一目录。`, '',
    ] : [`### ${humanizeInternalReferences(risk.name)}`, `为何需要关注：${humanizeInternalReferences(risk.mechanism)}`, `建议采取的措施：${humanizeInternalReferences(risk.minimumControls)}`, `需准备或补充的依据：${humanizeInternalReferences(risk.minimumEvidence)}`, `怎样验证：${humanizeInternalReferences(risk.testMethod)}`,
      ...(r.ideaOnly ? [] : [`材料核对：${status}。`, ...excerpts.map((e) => `出处：${text(materialCitation(e))}。原文${e.excerptTruncated ? "节选" : ""}：${text(quoteText(e.quote))}`)]),
      `参考来源：${sources.map((s) => options.compactSources ? s.title : `${s.title}（${s.url}）`).join("；") || risk.sourceIds.join("、")}${options.compactSources ? "。来源效力与链接见后文目录。" : ""}`, ""]),
    "本节是检查方法清单，不单独认定产品存在缺陷。引用只取自当前分析已经关联的材料原文；没有具体判断的项目仍需结合业务核对。", ""].join("\n");
}
