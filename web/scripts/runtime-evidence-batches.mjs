// Pure planning/merging only: no model, target, network, clock or filesystem calls.
import { createHash } from 'node:crypto';
import { readModelReview } from '../lib/model-review.ts';
import { validNormSnapshot } from '../lib/norm-review.ts';
import { stableJSON } from '../lib/review.ts';

export const RUNTIME_EVIDENCE_HARD_LIMIT = 180000;
const digest = value => createHash('sha256').update(typeof value === 'string' ? value : stableJSON(value)).digest('hex');
const equal = (a, b) => stableJSON(a) === stableJSON(b);
const clone = value => structuredClone(value);
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, max = 5000) => typeof value === 'string' && !!value.trim() && value.length <= max;
const uniqueStrings = values => [...new Set(values)];
function fail(code, message, details) {
  const error = new Error(message); error.code = code; error.details = details; throw error;
}

/** Compute every batch before any upstream call. Character counting matches evidence.text.length in the service. */
export function planRuntimeEvidenceBatches(evidence, { maxCharacters = 90000, maxReceipts = 6 } = {}) {
  if (!Number.isInteger(maxCharacters) || maxCharacters < 1 || maxCharacters > RUNTIME_EVIDENCE_HARD_LIMIT
    || !Number.isInteger(maxReceipts) || maxReceipts < 1) fail('invalid_batch_limits', '运行证据分批上限无效。');
  if (!Array.isArray(evidence) || !evidence.length || evidence.some(e => !object(e) || !text(e.id, 200) || !text(e.title, 300)
    || typeof e.text !== 'string' || !e.text.trim() || !['statement', 'material', 'receipt'].includes(e.kind))) fail('invalid_batch_evidence', '运行证据结构无效，不能分批。');
  if (new Set(evidence.map(e => e.id)).size !== evidence.length) fail('duplicate_evidence_id', '证据编号重复，不能确定每条完整记录的归属。');
  const shared = evidence.filter(e => e.kind !== 'receipt'), receipts = evidence.filter(e => e.kind === 'receipt');
  const sharedCharacters = shared.reduce((total, e) => total + e.text.length, 0);
  if (sharedCharacters > maxCharacters) fail('shared_evidence_too_large', '所有批次必需的共同材料超过字符上限；未截断材料，也未开始模型调用。', { sharedCharacters, maxCharacters });
  // Validate even the last receipt before returning the first admissible batch.
  for (const receipt of receipts) if (sharedCharacters + receipt.text.length > maxCharacters) fail('receipt_evidence_too_large',
    `运行记录 ${receipt.id} 与共同材料合计超过单批字符上限；完整记录不可拆开，未开始模型调用。`,
    { evidenceId: receipt.id, receiptCharacters: receipt.text.length, sharedCharacters, maxCharacters });
  const groups = []; let current = [], characters = sharedCharacters;
  for (const receipt of receipts) {
    if (current.length && (current.length >= maxReceipts || characters + receipt.text.length > maxCharacters)) {
      groups.push(current); current = []; characters = sharedCharacters;
    }
    current.push(receipt.id); characters += receipt.text.length;
  }
  if (current.length || !groups.length) groups.push(current);
  const inputSha256 = digest(evidence);
  return { schema: 'shijinshi.runtime-evidence-batch-plan.v1', inputSha256, maxCharacters, maxReceipts,
    sharedCharacters, sharedEvidenceIds: shared.map(e => e.id), receiptIds: receipts.map(e => e.id), evidence: clone(evidence),
    batches: groups.map((receiptIds, index) => {
      const selected = new Set(receiptIds), batchEvidence = evidence.filter(e => e.kind !== 'receipt' || selected.has(e.id));
      return { index: index + 1, total: groups.length, evidenceSha256: digest(batchEvidence), receiptIds,
        characters: batchEvidence.reduce((total, e) => total + e.text.length, 0), evidence: clone(batchEvidence) };
    }) };
}

function unionById(values, label) {
  const result = new Map();
  for (const value of values) {
    if (result.has(value.id) && !equal(result.get(value.id), value)) fail('conflicting_batch_sources', `${label} ${value.id} 在批次间内容不一致，不能覆盖其中任一版本。`);
    if (!result.has(value.id)) result.set(value.id, clone(value));
  }
  return [...result.values()];
}
function removeLocalExcerptIds(item) {
  const copy = clone(item);
  for (const citation of copy.citations || []) delete citation.excerptId;
  return copy;
}
function completeText(records, field) {
  const values = uniqueStrings(records.map(record => record[field]));
  return values.length === 1 ? values[0] : records.map((record, index) => `第 ${index + 1} 批：${record[field]}`).join('\n\n');
}
function mergedNormSnapshot(records, supplied) {
  const originals = records.flatMap(record => record.normSnapshot ? [record.normSnapshot] : []);
  if (!originals.length && supplied === undefined) return undefined;
  const candidate = supplied ?? originals[0];
  if (!validNormSnapshot(candidate)) fail('invalid_merged_norm_snapshot', '整体条款快照无效。');
  if (supplied === undefined && originals.some(snapshot => !equal(snapshot, candidate))) fail('whole_project_norm_snapshot_required',
    '各批条款范围不同，请以完整项目及全部依据编号重新生成整体条款快照。');
  for (const original of originals) {
    if (original.version !== candidate.version || original.asOf !== candidate.asOf || !equal(original.profile, candidate.profile)
      || original.questions.some(question => !candidate.questions.includes(question))) fail('conflicting_norm_snapshot', '整体条款快照改变了批次适用版本、日期、范围或待确认问题。');
    for (const check of original.checks) {
      const next = candidate.checks.find(item => item.normId === check.normId);
      const { riskIds, ...fields } = check, { riskIds: nextRisks, ...nextFields } = next || {};
      if (!next || !equal(fields, nextFields) || riskIds.some(id => !nextRisks.includes(id))) fail('conflicting_norm_snapshot',
        `整体条款快照未保留 ${check.normId} 的原有要求及风险关联。`);
    }
  }
  return clone(candidate);
}

/** Merge already validated records without another model call or title-based deduplication.
 * options.contextKey belongs to the full project. options.normSnapshot must be
 * recomputed by the caller from the full project and union of all basis IDs.
 * Caller-provided summary/limitations describe the whole scope, not a new judgment.
 */
export function mergeRuntimeEvidenceReviews(records, options = {}) {
  const { plan, contextKey } = options;
  if (!plan || !equal(plan, planRuntimeEvidenceBatches(plan.evidence, { maxCharacters: plan.maxCharacters, maxReceipts: plan.maxReceipts }))) fail('invalid_batch_plan', '分批计划已改变或无效。');
  if (!Array.isArray(records) || records.length !== plan.batches.length || records.length < 2) fail('incomplete_batch_reviews', '分批合并至少需要两个批次，且必须取得计划中的全部批次分析；不能把部分结果写成完整分析。');
  if (!text(contextKey, 1000000)) fail('invalid_merged_context', '须提供完整项目的分析上下文。');
  const inputSha256 = digest(contextKey);
  if (options.inputSha256 !== undefined && options.inputSha256 !== inputSha256) fail('invalid_merged_context', '整体上下文与其哈希不一致。');
  const checked = readModelReview({ records, answers: [] });
  if (!checked) fail('invalid_batch_review', '某批分析记录未通过当前存储格式或证据引用校验。');
  records = checked.records;
  for (const [index, record] of records.entries()) {
    if (record.purpose !== 'trace' || record.promptVersion !== records[0].promptVersion) fail('mixed_review_scope', '仅同一提示版本的运行回执分析可进行分批合并。');
    if (record.runtimeBatches?.length) fail('nested_batch_merge', '请提供各批原始分析，不能再次合并已合并记录。');
    if (!Number.isFinite(Date.parse(record.createdAt)) || record.inputSha256 !== digest(record.contextKey)) fail('invalid_batch_binding', '批次原始时间或上下文哈希无效。');
    if (!equal(record.evidence, plan.batches[index].evidence)) fail('batch_evidence_mismatch', `第 ${index + 1} 批的分析未覆盖该批完整证据，或顺序/内容已改变。`);
    if (record.usage.some(usage => !object(usage) || !text(usage.stage) || ['promptTokens', 'completionTokens']
      .some(key => usage[key] !== null && (!Number.isSafeInteger(usage[key]) || usage[key] < 0)))) fail('invalid_batch_usage', '批次用量须保留有效的真实调用记录；未知用量为 null。');
  }
  const basis = unionById(records.flatMap(record => record.basis), '检查依据');
  const unionEvidence = unionById(records.flatMap(record => record.evidence), '原文证据');
  if (unionEvidence.length !== plan.evidence.length || plan.evidence.some(e => !unionEvidence.some(item => equal(item, e)))) fail('batch_evidence_mismatch', '合并后证据与完整分批计划不一致。');
  const preparation = records.flatMap(record => record.materialPreparation ? [record.materialPreparation] : []);
  if (preparation.some(value => !equal(value, preparation[0]))) fail('conflicting_material_preparation', '各批材料准备判断不同，不能自动覆盖或择取其中一个。');
  const normSnapshot = mergedNormSnapshot(records, options.normSnapshot);
  const usageStages = records.map((record, index) => record.usage.map(usage => `batch-${index + 1}/${usage.stage}`));
  const result = { id: options.id ?? `MODEL-BATCH-${digest([inputSha256, records.map(record => record.id)]).slice(0, 32)}`,
    purpose: records[0].purpose, createdAt: options.createdAt ?? records.reduce((last, record) => Date.parse(record.createdAt) > Date.parse(last) ? record.createdAt : last, records[0].createdAt),
    model: uniqueStrings(records.map(record => record.model)).join(' + '), provider: uniqueStrings(records.map(record => record.provider)).join(' + '),
    promptVersion: records[0].promptVersion, contextKey, inputSha256,
    summary: options.summary ?? completeText(records, 'summary'), understanding: completeText(records, 'understanding'),
    questions: clone(records.flatMap(record => record.questions)), findings: records.flatMap(record => record.findings.map(removeLocalExcerptIds)),
    tests: clone(records.flatMap(record => record.tests)), queries: uniqueStrings(records.flatMap(record => record.queries)),
    limitations: clone(options.limitations ?? uniqueStrings(records.flatMap(record => record.limitations))), basis, evidence: clone(plan.evidence),
    ...(records.some(record => record.requirements !== undefined) ? { requirements: records.flatMap(record => (record.requirements || []).map(removeLocalExcerptIds)) } : {}),
    ...(preparation.length ? { materialPreparation: { ...clone(preparation[0]), checks: preparation[0].checks.map(removeLocalExcerptIds) } } : {}),
    ...(normSnapshot ? { normSnapshot } : {}),
    usage: records.flatMap((record, index) => record.usage.map((usage, usageIndex) => ({ ...clone(usage), stage: usageStages[index][usageIndex] }))),
    ...(records.some(r => r.nativeFactReview) ? { nativeFactReview: { protocol: records[0].nativeFactReview?.protocol,
      runAssessments: records.flatMap((record, index) => (record.nativeFactReview?.runAssessments || []).map(a => ({ ...removeLocalExcerptIds(a), findingNumbers: a.findingNumbers.map(n => n + records.slice(0, index).reduce((sum, r) => sum + r.findings.length, 0)) }))),
      findingGrounds: records.flatMap((record, index) => (record.nativeFactReview?.findingGrounds || []).map(g => ({ ...g, findingNumber: g.findingNumber + records.slice(0, index).reduce((sum, r) => sum + r.findings.length, 0) }))) } } : {}),
    runtimeBatches: records.map((record, index) => ({ recordId: record.id, model: record.model, provider: record.provider,
      createdAt: record.createdAt, inputSha256: record.inputSha256, evidenceIds: record.evidence.map(e => e.id), usageStages: usageStages[index] })) };
  // Never slice arrays or text to pass the existing schema's aggregate limits.
  const merged = readModelReview({ records: [result], answers: [] });
  if (!merged) fail('merged_review_schema_limit', '全部批次结果合并后超过当前存储格式上限或不满足条款校验；原始结果须完整保留，不能截断发现、引用、追问或测试。',
    { findings: result.findings.length, questions: result.questions.length, tests: result.tests.length, limitations: result.limitations.length,
      queries: result.queries.length, requirements: result.requirements?.length ?? 0, summaryCharacters: result.summary.length, understandingCharacters: result.understanding.length });
  return merged.records[0];
}
