import { riskMatrix } from './knowledge.ts';
import { bindModelCitations, evidenceExcerpts, type ModelCitation, type ModelEvidence } from './model-review.ts';

type Commitment = { text: string; citations: ModelCitation[] };
export type ReviewPlan = { understanding: string; riskIds: string[]; queries: string[]; commitments: Commitment[] };
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// Normalize transport shape only. The plan/report validator still checks every
// field and source reference; envelope metadata must never override its payload.
export function normalizeReviewEnvelope(value: unknown, purpose: string): unknown {
  if (!['review', 'test-plan', 'trace'].includes(purpose)) throw new Error('分析用途无效，不能展开响应包装');
  if (!object(value)) return structuredClone(value);
  const owns = (key: string) => Object.prototype.hasOwnProperty.call(value, key);
  if (!owns('output')) {
    if (owns('task')) throw new Error('响应 task 包装必须同时包含 output，不能混入业务字段');
    return structuredClone(value);
  }
  const keys = Reflect.ownKeys(value);
  const outputOnly = keys.length === 1 && keys[0] === 'output';
  const scopedOutput = keys.length === 2 && keys.includes('task') && keys.includes('output') && value.task === purpose;
  if (!outputOnly && !scopedOutput) throw new Error('响应包装只能包含 output，或与本次用途一致的 task 和 output；不能包含冲突字段或额外元数据');
  if (!object(value.output)) throw new Error('响应包装的 output 必须是业务结果对象');
  if (Object.prototype.hasOwnProperty.call(value.output, 'output') || Object.prototype.hasOwnProperty.call(value.output, 'task')) throw new Error('响应包装只能展开一层，不能包含嵌套包装或任务字段');
  return structuredClone(value.output);
}

// A sentence can cross excerpt boundaries. Accept it only when it occurs as one
// continuous span in one source and the cited spans cover every character.
function citesContinuousText(value: string, citations: ModelCitation[], evidence: ModelEvidence[]): boolean {
  const normalized = (s: string) => s.replace(/\s+/g, '');
  const required = normalized(value);
  if (!required) return false;
  for (const source of evidence.filter(e => e.kind !== 'receipt')) {
    const quotes = citations.filter(c => c.evidenceId === source.id).map(c => normalized(c.quote));
    if (!quotes.length) continue;
    const original = normalized(source.text);
    for (let start = original.indexOf(required); start !== -1; start = original.indexOf(required, start + 1)) {
      let cursor = start;
      const end = start + required.length;
      while (cursor < end) {
        let covered = cursor;
        for (const quote of quotes) {
          const position = original.lastIndexOf(quote, cursor);
          if (position !== -1) covered = Math.max(covered, position + quote.length);
        }
        if (covered === cursor) break;
        cursor = covered;
      }
      if (cursor >= end) return true;
    }
  }
  return false;
}

// A model may select the right document but the wrong chunk within it. Recover
// only a verbatim continuous occurrence in that already-cited source. Never
// search a different document, edit words, or join non-adjacent statements.
function locateCommitment(item: Commitment, evidence: ModelEvidence[]): ModelCitation[] | undefined {
  // Explicit literal quotes remain limited to their stated spans. Only correct
  // generated excerpt selectors whose document provenance has been validated.
  if (!item.citations.every(c => c.excerptId)) return;
  const compact = (value: string) => value.replace(/\s+/g, '');
  const required = compact(item.text), excerpts = evidenceExcerpts(evidence);
  for (const source of evidence.filter(e => e.kind !== 'receipt' && item.citations.some(c => c.evidenceId === e.id))) {
    const original = compact(source.text), start = original.indexOf(required);
    if (start < 0) continue;
    if (original.indexOf(required, start + 1) !== -1) continue;
    let offset = 0;
    const selected = excerpts.filter(e => e.evidenceId === source.id).filter(e => {
      const end = offset + compact(e.text).length;
      const overlap = end > start && offset < start + required.length;
      offset = end; return overlap;
    });
    if (!selected.length || selected.length > 4) continue;
    const bound = bindModelCitations({ findings: [], requirements: [{ text: item.text, citations: selected.map(e => e.id) }] }, evidence) as { requirements: Commitment[] };
    if (citesContinuousText(item.text, bound.requirements[0].citations, evidence)) return bound.requirements[0].citations;
  }
}

// These statements describe the submission, not the product. This narrow guard
// rejects known administrative-only forms; mixed business statements stay intact.
export function isSubmissionOnlyStatement(value: string): boolean {
  // A submission-prefixed sentence may continue with a real product constraint.
  // Only reject a complete administrative statement, never a mixed requirement.
  if (/(?:但|而|同时|另外|此外|且|不过|产品|系统|智能体|工具|助手).{0,16}(?:必须|不得|禁止|只能|应当|需要|将|会|计划)/.test(value)) return false;
  const clauses = value.split(/[。；;\n]/).map(s => s.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.every(clause =>
    /^(?:目前|本次|当前|暂时)?(?:尚未|未|没有)提交(?:实际)?(?:部署配置|运行记录|材料|证据)(?:[、和及与]*(?:实际)?(?:部署配置|运行记录|材料|证据))*(?:[，,](?:具体|实际)?(?:部署|服务)地区(?:尚未|还未|没有|未)(?:确定|决定))?$/.test(clause) ||
    /^(?:具体|实际)?(?:部署|服务)地区(?:尚未|还未|没有|未)(?:确定|决定)/.test(clause) ||
    /^(?:未单独提供用途说明|本次核查范围以提交材料为准)$/.test(clause) ||
    /^(?:我|我们)?(?:已|已有|已经)(?:提交|提供|准备|收集|下载|有同一公开版本)/.test(clause) && /(?:希望|请|用于|供).*(?:核查|核对|检查|审查|评估)(?:材料|文档|其中|是否|中的)/.test(clause) ||
    /^(?:希望|请|本次请)(?:先|平台)?(?:核查|核对|检查|审查)(?:材料|文档)/.test(clause)
  );
}

// A malformed plan is recoverable; it must never become a substitute for evidence.
export function validateReviewPlan(value: unknown, evidence: ModelEvidence[], purpose: string): ReviewPlan {
  value = normalizeReviewEnvelope(value, purpose);
  if (!object(value)) throw new Error('业务整理结果必须为对象');
  if (typeof value.understanding !== 'string') throw new Error('understanding 必须是字符串，不能是对象或数组');
  if (!text(value.understanding, 5000)) throw new Error('understanding 缺失、为空或过长');
  if (!Array.isArray(value.riskIds) || !value.riskIds.length || value.riskIds.length > riskMatrix.length || value.riskIds.some(id => !riskMatrix.some(r => r.id === id))) throw new Error('riskIds 必须包含目录中实际存在的 R 编号');
  if (!Array.isArray(value.queries) || value.queries.length > 12 || value.queries.some(q => !text(q, 500))) throw new Error('queries 必须是最多12条非空检索词的数组');
  if (!Array.isArray(value.commitments) || value.commitments.length > 8 || (purpose === 'trace' && value.commitments.length)) throw new Error('commitments 必须是最多8项客户明确要求的数组，trace 时为空');
  const bound = bindModelCitations({ findings: [], requirements: value.commitments }, evidence) as { requirements: Commitment[] };
  for (const item of bound.requirements) {
    if (!object(item) || !text(item.text, 1500) || !Array.isArray(item.citations) || !item.citations.length || item.citations.length > 4 || !item.citations.every(c => object(c) && text(c.evidenceId, 200) && text(c.quote, 2000) && evidence.some(e => e.id === c.evidenceId && e.kind !== 'receipt' && e.text.includes(c.quote as string)))) throw new Error('commitments 的每条明确要求必须有客户声明或材料原文出处');
    // Requirement text is a customer statement, while acceptance is our proposed
    // verification. A valid reference alone must not legitimize added obligations.
    if (!citesContinuousText(item.text, item.citations, evidence)) {
      const located = locateCommitment(item, evidence);
      if (!located) throw new Error('commitments.text 必须直接摘录所引原文中的连续句段，不能添加推断、改写或拼接新的要求；英文要求保留英文原文，不能用中文译文代替；建议放在后续 acceptance 或 findings 中');
      item.citations = located;
    }
    if (isSubmissionOnlyStatement(item.text)) throw new Error('送检意图、未提交信息和材料来源属于检查背景，不是产品要求；请从 commitments 移除这些条目，业务目标与动作约束仍应保留');
  }
  if (new Set(bound.requirements.map(c => c.text)).size !== bound.requirements.length) throw new Error('commitments 不能重复同一条要求');
  return { understanding: value.understanding, riskIds: [...new Set(value.riskIds as string[])], queries: value.queries as string[], commitments: bound.requirements };
}

// Apply only to newly generated reports, never when loading historical records.
export function validateReportContent(result: { requirements?: Array<{ acceptance: string }>; findings?: Array<{ title: string; analysis: string }> }) {
  for (const requirement of result.requirements || []) {
    if (/建议怎样核验这条要求|填写针对该原文要求的具体核验方法|不得复制本句/.test(requirement.acceptance)) throw new Error('验证建议复制了字段模板；请写明针对原要求的核查对象、操作和可观察结果');
  }
  for (const finding of result.findings || []) {
    // A narrow contradiction guard, not a semantic correctness score: a report
    // cannot explicitly say controls are unconfirmed while its title says absent.
    const absenceClaims=[...finding.title.matchAll(/(?:缺乏|不存在|没有)(?:任何)?([^，；。]+?)(?=缺乏|不存在|没有|[，；。]|$)/g)];
    const assertsAbsent = absenceClaims.some(([,target])=>/^(?:监测|隔离|终止|限制|停止|保护|控制)/.test(target)&&!/(?:证据|验证记录|实测记录|测试记录|运行记录)(?:[且并和及\s]*)$/.test(target));
    const scoped = /材料|文档|未能确认|待(?:确认|核实|核对|设计)|尚不明确/.test(finding.title);
    if (assertsAbsent && !scoped && /未能从材料确认|不能确认|无法确认/.test(finding.analysis)) throw new Error('发现标题断言措施缺失，但正文明确尚不能确认；请核对证据，把标题与正文的确定程度保持一致，不删除有依据的关注点');
  }
}

export function validateCommitmentCoverage(result: { requirements?: Array<{ text: string; citations: ModelCitation[] }> }, plan: ReviewPlan) {
  for (const commitment of plan.commitments) {
    const requirement = result.requirements?.find(r => r.text === commitment.text);
    if (!requirement || !commitment.citations.every(c => requirement.citations.some(s => s.evidenceId === c.evidenceId && s.quote === c.quote))) throw new Error(`报告遗漏或改写了已提取的客户要求或出处：${commitment.text}`);
  }
  if ((result.requirements?.length || 0) !== plan.commitments.length || result.requirements?.some(r => !plan.commitments.some(c => c.text === r.text))) throw new Error('报告新增或重复了未从原文提取的客户要求；新增分析和建议应放在findings中');
}
