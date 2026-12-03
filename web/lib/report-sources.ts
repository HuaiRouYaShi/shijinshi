import type { DemoProject } from './platform-demo';
import { riskMatrix, riskDomains, riskById, resolveRiskSources } from './knowledge.ts';
import { projectReviewRisks } from './project-discovery.ts';
import { normReview } from './norm-review.ts';
import { normById } from './knowledge.ts';
export function reportSources(project: DemoProject) {
  const ids = [...new Set([...projectReviewRisks(project).map(r => r.id), ...(project.checkWorkflow?.requirements || []).flatMap(r => r.basisIds), ...(project.checkWorkflow?.issues || []).flatMap(i => i.finding.basisIds)])];
  const selectedNorms=normReview(project).checks.filter(c=>['applicable','conditional','reference'].includes(c.applicability)).map(c=>normById[c.normId]).filter(Boolean);
  const sources = [...new Map([...ids.flatMap(id => riskById[id] ? resolveRiskSources(riskById[id]) : []),...selectedNorms].map(s => [s.id, s])).values()];
  return { ids, sources };
}
export function renderReportSources(project: DemoProject) {
  const { ids, sources } = reportSources(project);
  return ['## 检查来源与未覆盖范围',
    `本项目关联 ${ids.length} 项检查项目。平台通用清单共 ${riskMatrix.length} 项、${riskDomains.length} 个方面；清单数量不是已完成检查的数量。`,
    '通用检查项目来自风险方法矩阵；已核验条款另按地域、业务和效力筛选进入语义分析。具体发现关联相应条款与客户回答、材料或工具记录，条件未确认的法规仍按待核处理。',
    '沙箱参考公开安全基准与开源攻防评测框架，已实现用途限制、公平机会、资料访问三项衍生任务，另用 AgentDojo 补充删除前人工确认任务。四项任务只验证各自限定行为，并未运行完整的公开安全基准。',
    '未覆盖部分：未取得或未映射的规范全文、尚未确认的地域和行业适用条件、实际告知同意和救济效果、长期影响、总体群体公平及多智能体协作的完整验证。关联条款不等于全项符合；医疗、金融等专项还须结合相应业务规则进一步核对。',
    '测试来源：公开安全基准 https://github.com/Beijing-AISI/ForesightSafety-Bench ；开源攻防评测框架 https://github.com/Beijing-AISI/panda-guard ；AgentDojo https://github.com/ethz-spylab/agentdojo',
    '### 本次关联来源目录',
    ...sources.flatMap(s => [`#### ${s.title}`, `${s.publisher} · ${s.status} · ${s.issued}`, `用途：${s.useFor}。适用说明：${s.boundary}。`, `官方来源：${s.url}`]), ''].join('\n');
}
