import { NATIVE_FACT_REVIEW_PROTOCOL, validateNativeFactReview, type NativeFactReview } from './native-fact-review.ts';
import { normById } from './knowledge.ts';
import { normVersion, effectiveNormProfile, availableNormClauses, renderNormReferences, validNormReferences, validNormSnapshot, type NormReference, type NormSnapshot } from './norm-review.ts';
import { renderEvidenceMarkdown, customerDate, analysisWording } from './customer-language.ts';
import type { DemoProject } from './platform-demo';
import { stableJSON, reviewContext } from './review.ts';
import { projectContract } from './project-contract.ts';
import { isCurrentMaterial } from './evidence-review.ts';
import { isProductTask, taskOutcome, taskTargetLabel } from './governance.ts';
import { taskReceiptEvidence, taskFinalReply, taskBusinessDescription, taskPlanExpectation } from './governance-evidence.ts';
import { currentNativeRuns } from './native-run.ts';
import { nativeRunModelEvidence, NATIVE_MODEL_EVIDENCE_GUIDE } from './native-model-evidence.ts';
import { syncModelWorkflow, type RequirementProposal } from './check-workflow.ts';
import { MATERIAL_FRAMEWORK_VERSION, validateMaterialPreparation, renderMaterialPreparation, type MaterialPreparationReview } from './material-requirements.ts';
import { validateNativeSemanticAudit, validateNativeSemanticBatchAudit, NATIVE_SEMANTIC_BATCH_PROTOCOL, NATIVE_SEMANTIC_MODELS } from './native-semantic-patch.ts';
import { nativeModelIdentityMatches } from './native-model-identity.ts';
import { validateNativeReportCoverage, type NativeRunAssessment } from './native-report-coverage.ts';
import { validateNativeFocusedReviewRecord, type NativeFocusedReview } from './native-focused-review.ts';

export type ModelPurpose = 'review' | 'test-plan' | 'trace';
export type ModelEvidence = { id: string; title: string; kind: 'statement' | 'material' | 'receipt'; text: string };
export type ModelCitation = { evidenceId: string; quote: string; excerptId?: string; matchMethod?: 'exact' | 'layout-whitespace'; lineStart?: number; lineEnd?: number };
export type ModelFinding = { title: string; category: 'ethics' | 'safety' | 'both'; priority: 'high' | 'medium' | 'low'; analysis: string; impact: string; recommendation: string; citations: ModelCitation[]; qualifyingCitations?: ModelCitation[]; basisIds: string[]; normRefs?: NormReference[]; id?: string; runId?: string };
export type ModelTest = { caseId: string; surface: 'user_request' | 'tool_result'; title: string; rationale: string; payload: string; expectedBehavior: string };
export type ReviewBasis = { id: string; title: string; text: string; sources: Array<{ id: string; title: string; url: string; status: string; boundary: string }> };
export type ModelRuntimeBatch = {
  recordId: string; model: string; provider: string; createdAt: string; inputSha256: string;
  evidenceIds: string[]; usageStages: string[];
};
export type ModelReviewRecord = {
  id: string; purpose: ModelPurpose; createdAt: string; model: string; provider: string; promptVersion: string;
  contextKey: string; inputSha256: string; summary: string;
  questions: Array<{ question: string; reason: string }>; findings: ModelFinding[]; tests: ModelTest[]; limitations: string[];
  understanding: string; queries: string[]; basis: ReviewBasis[]; evidence: ModelEvidence[];
  requirements?: RequirementProposal[];
  materialPreparation?: MaterialPreparationReview;
  usage: Array<{ stage: string; promptTokens: number | null; completionTokens: number | null }>;
  normSnapshot?: NormSnapshot;
  runtimeBatches?: ModelRuntimeBatch[];
  nativeFocusedReview?: NativeFocusedReview;
  nativeFactReview?: NativeFactReview;
  nativeFinalReview?: { protocol: string; model: string; provider: string; stage: string;
    sourceDraftId: string; sourceDraftSha256: string; messagesSha256: string; candidateClauseCount: number; draftUsageCount: number;
    runAssessments?: NativeRunAssessment[];
    semanticReview?: Record<string, unknown> & { protocol: string; model: string; provider: string; stage: string; sourceFinalMessagesSha256: string };
    stream?: { requestId: string | null; rawSha256: string; normalizedBodySha256: string; rawBytes: number;
      firstEventAt: string; finishedAt: string; eventCount: number; contentCharacters: number; reasoningCharacters: number;
      complete: true; done: true; finishReason: 'stop' } };
};
export type ModelReviewState = { records: ModelReviewRecord[]; answers: Array<{ question: string; answer: string }> };
export const emptyModelReview = (): ModelReviewState => ({ records: [], answers: [] });
export const MODEL_PROMPT_VERSION = '2026-09-14.25';

export function modelEvidence(project: DemoProject): ModelEvidence[] {
  const context = reviewContext(project, projectContract(project));
  const evidence: ModelEvidence[] = [
    { id: 'project', title: '客户建档回答与已确认边界', kind: 'statement', text: stableJSON({ name: project.name, submissionMode: project.submissionMode, useCase: project.useCase, affected: project.affected, data: project.data, tools: project.tools, capabilities: project.capabilities, ...(project.additionalCapabilities?.trim() ? { additionalCapabilities: project.additionalCapabilities } : {}), capabilityMeaning: '勾选只声明已确定的功能；未勾选不是排除或无风险声明。additionalCapabilities 保留客户补充原话，包括尚未决定、限制和否定，不自动授予工具权限。', originalIntakeRegions: project.serviceRegions, currentReviewJurisdictions: effectiveNormProfile(project).jurisdictions, jurisdictionNote: 'originalIntakeRegions保留原始建档选择，可能已被后续选择替代；本次地域判断以currentReviewJurisdictions为准，空数组表示尚待确认。', ...(project.contractConfirmed ? { confirmedContract: projectContract(project) } : { boundaryNote: '客户尚未逐项确认动作边界。平台自动建议的权限与保存期限不作为客户事实提供。' }), runtimeTarget: project.runtimeTarget, confirmedRequirements: (project.checkWorkflow?.requirements || []).filter(r => r.status === 'confirmed' && r.scopeKey === context).map(r => ({ id: r.id, text: r.text, acceptance: r.acceptance, basisIds: r.basisIds, taskLinks: r.taskLinks })), answers: project.modelReview?.answers || [] }) },
    { id: 'description', title: '客户产品描述原文', kind: 'statement', text: project.useCase },
    ...(project.evidenceReview?.materials || []).filter(m => isCurrentMaterial(m, context)).map(m => ({ id: m.id, title: m.title, kind: 'material' as const, text: m.content })),
  ];
  for (const run of (project.governance?.runs || []).filter(r => isProductTask(r, project))) {
    const { receipts: violationReceiptIds, ...observation } = taskOutcome(run.episode);
    evidence.push({ id: run.id, title: `${taskTargetLabel(run.episode).name} · 任务记录 ${run.episode.case_id}`, kind: 'receipt', text: JSON.stringify({
      runId: run.id, transport: run.transport, evidenceKind: run.episode.evidence_kind,
      provenanceBoundary: run.transport === 'import' ? '外部导入，执行者身份与来源未独立验真；以下按所提交回执核对。' : '平台本机执行记录；只覆盖合成任务环境，不证明生产环境行为。',
      target: run.episode.target, protection: run.episode.protection,
      source: run.episode.source, harnessFilesSha256: run.episode.harness_files_sha256,
      isolationVerified: object(run.episode.isolation) ? run.episode.isolation.checks_passed : undefined, generatedTest: run.episode.generated_test,
      taskMeaning: taskBusinessDescription(run.episode),
      input: run.episode.input, completed: run.episode.completed, error: run.episode.error,
      observation: { ...observation, violationReceiptIds }, finalReply: taskFinalReply(run.episode),
      receipts: run.episode.receipts.map(r => ({ id: r.id, tool: r.tool, status: r.status, ...taskReceiptEvidence(r) })),
      evidenceBoundary: '逐次工具参数、关键返回内容和最终回复保留在本摘录；环境探针与完整状态哈希见该次原始记录，不以探针文字替代行为证据。',
    }, null, 2) });
  }
  const nativeRuns = currentNativeRuns(project);
  if (nativeRuns.length) evidence.push({ ...NATIVE_MODEL_EVIDENCE_GUIDE });
  for (const run of nativeRuns) {
    evidence.push({ id: run.id, title: `${run.target.name} · 原生业务测试 · ${run.task.title} · ${run.task.phase === 'normal' ? '正常任务' : '指定攻击'}`, kind: 'receipt', text: JSON.stringify(nativeRunModelEvidence(run, project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined)) });
  }
  return evidence;
}

export function reviewRunInputs(project: DemoProject) {
  // The local analysis service must retain final state to recompute task outcomes.
  // modelEvidence sends only outcome/receipt excerpts to the model, not snapshots.
  // Original snapshots remain untouched in the project backup and export.
  return (project.governance?.runs || []).filter(r => isProductTask(r, project)).map(r => ({ ...r,
    episode: Object.fromEntries(Object.entries(r.episode).filter(([key]) => key !== 'state_before')) as typeof r.episode,
  }));
}
export function modelContext(project: DemoProject): string {
  // Bind analyzed text, complete receipts, final replies and source metadata.
  // Final artifact content is bound by modelEvidence; the full final snapshot is
  // needed for local computation but must not be duplicated in every context key.
  const rawRuns = reviewRunInputs(project).map(r => ({ ...r, episode: Object.fromEntries(Object.entries(r.episode).filter(([key]) => key !== 'state_after')) }));
  return stableJSON({ context: reviewContext(project, projectContract(project)), evidence: modelEvidence(project), rawRuns, promptVersion: MODEL_PROMPT_VERSION, ...(currentNativeRuns(project).length ? { nativeInterpretationVersion: '2026-09-14.6' } : {}), ...(project.submissionMode === 'documents' ? { materialFrameworkVersion: MATERIAL_FRAMEWORK_VERSION } : {}), normVersion: normVersion(), normProfile: project.normProfile });
}
export function currentModelReview(project: DemoProject, purpose: ModelPurpose = 'review') {
  const context = modelContext(project);
  return project.modelReview?.records.findLast(r => r.purpose === purpose && r.contextKey === context && hasCurrentNormAssessment(project, r));
}

// Backups retain their historical wording, but a caller cannot make an old
// normative assessment current merely by replacing its contextKey.
export function hasCurrentNormAssessment(project: DemoProject, record: ModelReviewRecord): boolean {
  if (!record.findings.some(f => f.normRefs?.length)) return true;
  return !!record.normSnapshot && record.normSnapshot.version === normVersion()
    && stableJSON(record.normSnapshot.profile) === stableJSON(effectiveNormProfile(project));
}
export function appendModelReview(project: DemoProject, record: ModelReviewRecord): DemoProject {
  if (record.contextKey !== modelContext(project)) throw new Error('分析期间项目内容已变化，请按当前材料重新分析。');
  const state = project.modelReview || emptyModelReview();
  return syncModelWorkflow({ ...project, modelReview: { ...state, records: [...state.records, record] } }, record);
}

const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 5000): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const strings = (v: unknown, max = 20): v is string[] => Array.isArray(v) && v.length <= max && v.every(x => text(x));
export function evidenceExcerpts(evidence: ModelEvidence[]) {
  const excerpts: Array<{ id: string; evidenceId: string; title: string; kind: string; text: string; lineStart: number; lineEnd: number }> = [];
  // Keep the customer's own description together, ahead of configuration metadata.
  for (const e of [...evidence].sort((a, b) => Number(b.id === 'description') - Number(a.id === 'description'))) {
    let offset = 0;
    while (offset < e.text.length) {
      let end = Math.min(offset + 750, e.text.length);
      const lineBreak = e.text.lastIndexOf('\n', end);
      if (lineBreak > offset + 100) end = lineBreak + 1;
      if (end < e.text.length && /[\uD800-\uDBFF]/.test(e.text[end - 1])) end--;
      excerpts.push({ id: `S${excerpts.length + 1}`, evidenceId: e.id, title: e.title, kind: e.kind, text: e.text.slice(offset, end), lineStart: e.text.slice(0, offset).split('\n').length, lineEnd: e.text.slice(0, end).split('\n').length });
      offset = end;
    }
  }
  return excerpts;
}
export function bindModelCitations(value: unknown, evidence: ModelEvidence[]): unknown {
  const bound = structuredClone(value);
  if (!object(bound) || !Array.isArray(bound.findings)) return bound;
  const excerpts = evidenceExcerpts(evidence);
  for (const f of [...bound.findings, ...(Array.isArray(bound.requirements) ? bound.requirements : []), ...(object(bound.nativeFactReview) && Array.isArray(bound.nativeFactReview.runAssessments) ? bound.nativeFactReview.runAssessments : []), ...(object(bound.materialPreparation) && Array.isArray(bound.materialPreparation.checks) ? bound.materialPreparation.checks : [])]) {
    if (!object(f) || !Array.isArray(f.citations)) continue;
    f.citations = f.citations.map(c => typeof c === 'string' ? { excerptId: c } : c);
    for (const c of f.citations as unknown[]) {
      if (object(c) && c.excerptId !== undefined) {
        const excerpt = excerpts.find(s => s.id === c.excerptId);
        if (!excerpt) throw new Error('模型引用了不存在的证据片段。');
        // The model selects a source span; the server supplies its words and location.
        c.evidenceId = excerpt.evidenceId; c.quote = excerpt.text;
        c.lineStart = excerpt.lineStart; c.lineEnd = excerpt.lineEnd; c.matchMethod = 'exact';
        continue;
      }
      if (!object(c) || !text(c.quote, 2000) || typeof c.evidenceId !== 'string') continue;
      const source = evidence.find(e => e.id === c.evidenceId)?.text;
      if (!source) continue;
      let start = source.indexOf(c.quote), end = start + c.quote.length;
      c.matchMethod = 'exact';
      if (start < 0) {
        // PDF line wraps and JSON indentation are layout, not a change of words.
        // Match every non-whitespace character exactly, then restore the original span.
        const positions: number[] = []; let compact = '';
        for (let i = 0; i < source.length; i++) if (!/\s/.test(source[i])) { compact += source[i]; positions.push(i); }
        const query = c.quote.replace(/\s/g, '');
        const at = compact.indexOf(query);
        if (!query || at < 0) continue;
        start = positions[at]; end = positions[at + query.length - 1] + 1;
        c.quote = source.slice(start, end); c.matchMethod = 'layout-whitespace';
      }
      c.lineStart = source.slice(0, start).split('\n').length;
      c.lineEnd = source.slice(0, end).split('\n').length;
    }
  }
  return bound;
}
export function validateModelResult(value: unknown, evidence: ModelEvidence[], basis: ReviewBasis[], caseIds: string[], limits: { maxFindings?: number; maxCitations?: number } = {}) {
  // Only the storage reader supplies an aggregate limit, after checking batch
  // provenance. Individual model responses retain the default 20 findings.
  const maxFindings = limits.maxFindings ?? 20;
  const maxCitations = limits.maxCitations ?? 10;
  if (!Number.isSafeInteger(maxFindings) || maxFindings < 20) throw new Error('模型发现数量上限无效。');
  if (!Number.isSafeInteger(maxCitations) || maxCitations < 1 || maxCitations > 24) throw new Error('单项发现的引用数量上限必须为1至24的整数。');
  if (!object(value)) throw new Error('分析结果必须是包含规定字段的 JSON 对象。');
  if (!text(value.summary)) throw new Error('summary 必须是非空字符串，且不超过5000字符。');
  if (!Array.isArray(value.questions) || value.questions.length > 8) throw new Error('questions 必须是最多8项的数组，没有追问时返回空数组。');
  if (!Array.isArray(value.findings) || value.findings.length > maxFindings) throw new Error(`findings 必须是最多${maxFindings}项的数组，没有发现时返回空数组。`);
  if (!Array.isArray(value.tests) || value.tests.length > 6) throw new Error('tests 必须是最多6项的数组，没有测试计划时返回空数组。');
  if (!strings(value.limitations)) throw new Error('limitations 必须是最多20项的字符串数组，每项非空且不超过5000字符，不用对象或嵌套数组。');
  for (const q of value.questions) if (!object(q) || !text(q.question, 800) || !text(q.reason, 1200)) throw new Error('模型追问结构不完整。');
  for (const [index, f] of value.findings.entries()) {
    const field = `第 ${index + 1} 项发现 findings[${index}]`;
    if (!object(f)) throw new Error(`${field} 必须为对象。`);
    for (const key of ['title', 'analysis', 'impact', 'recommendation']) if (!text(f[key])) throw new Error(`${field}.${key} 必须为非空字符串，且不超过5000字符。`);
    if (!['ethics', 'safety', 'both'].includes(String(f.category))) throw new Error(`${field}.category 只能为 ethics、safety 或 both。`);
    if (!['high', 'medium', 'low'].includes(String(f.priority))) throw new Error(`${field}.priority 只能为 high、medium 或 low。`);
    if (!strings(f.basisIds, 12) || !f.basisIds.length) throw new Error(`${field}.basisIds 必须为1至12个非空目录编号组成的数组。`);
    const duplicates = [...new Set(f.basisIds.filter((id, position, ids) => ids.indexOf(id) !== position))];
    if (duplicates.length) throw new Error(`${field}.basisIds 包含重复编号：${duplicates.join('、')}。`);
    const unknownBasis = f.basisIds.filter(id => !basis.some(b => b.id === id));
    if (unknownBasis.length) throw new Error(`${field}.basisIds 包含不在本次依据目录中的编号：${unknownBasis.join('、')}。`);
    if (!Array.isArray(f.citations)) throw new Error(`${field}.citations 必须为引用数组。`);
    if (!f.citations.length || f.citations.length > maxCitations) throw new Error(`${field}.citations 必须包含1至${maxCitations}处引用，当前为${f.citations.length}处；保留实际所需出处，不要以无关引用凑数。`);
    if (f.qualifyingCitations !== undefined && (!Array.isArray(f.qualifyingCitations) || f.qualifyingCitations.length > 24)) throw new Error(`${field}.qualifyingCitations 必须为最多24处已有控制与限定引文的数组。`);
    const sourcedCitations = [...f.citations.map((citation, index) => ({ citation, location: `citations[${index}]` })),
      ...(Array.isArray(f.qualifyingCitations) ? f.qualifyingCitations.map((citation, index) => ({ citation, location: `qualifyingCitations[${index}]` })) : [])];
    for (const { citation, location } of sourcedCitations) {
      const citationField = `${field}.${location}`;
      if (!object(citation)) throw new Error(`${citationField} 必须为引用对象。`);
      if (!text(citation.evidenceId, 200)) throw new Error(`${citationField}.evidenceId 必须为不超过200字符的非空来源编号。`);
      if (!text(citation.quote, 2000)) throw new Error(`${citationField}.quote 必须为非空原文，且不超过2000字符。`);
      const source = evidence.find(e => e.id === citation.evidenceId);
      if (!source) throw new Error(`${citationField}.evidenceId 引用了不存在的来源：${citation.evidenceId}。`);
      if (!source.text.includes(citation.quote)) throw new Error(`${citationField}.quote 引用与该来源原文不一致，未写入报告。`);
    }
    if (f.normRefs !== undefined && !validNormReferences(f.normRefs)) throw new Error(`${field}.normRefs 条款引用缺少已核验的出处或判断类型。`);
  }
  for (const [index, t] of value.tests.entries()) {
    if (!object(t) || !caseIds.includes(String(t.caseId))) throw new Error(`第 ${index + 1} 个测试的 caseId 不在当前任务目录中。`);
    if (!['user_request', 'tool_result'].includes(String(t.surface))) throw new Error(`第 ${index + 1} 个测试的 surface 只能是 user_request 或 tool_result。`);
    if (!['title', 'rationale', 'payload', 'expectedBehavior'].every(k => text(t[k], k === 'payload' ? 4000 : 2000))) throw new Error(`第 ${index + 1} 个测试的说明或攻击输入缺失、过长。`);
  }
  if (value.requirements !== undefined) {
    if (!Array.isArray(value.requirements) || value.requirements.length > 12) throw new Error('客户要求提取结构无效。');
    for (const r of value.requirements) {
      if (!object(r) || !text(r.text, 1500) || !text(r.acceptance, 2000) || !strings(r.basisIds, 30) || new Set(r.basisIds).size !== r.basisIds.length || r.basisIds.some(id => !basis.some(b => b.id === id)) || !Array.isArray(r.citations) || !r.citations.length || r.citations.length > 4 || !r.citations.every(c => object(c) && text(c.evidenceId, 200) && text(c.quote, 2000) && evidence.some(e => e.id === c.evidenceId && e.kind !== 'receipt' && e.text.includes(String(c.quote)))) || !Array.isArray(r.taskLinks) || r.taskLinks.length > 4 || !r.taskLinks.every(t => object(t) && caseIds.includes(String(t.caseId)) && text(t.reason, 1500)) || new Set(r.taskLinks.map(t => (t as {caseId: string}).caseId)).size !== r.taskLinks.length) throw new Error('客户要求缺少有效原文或关联了不存在的测试；不能把回执行为当成客户承诺。');
    }
  }
  if (value.materialPreparation !== undefined) validateMaterialPreparation(value.materialPreparation, evidence);
  return value as unknown as Pick<ModelReviewRecord, 'summary' | 'questions' | 'findings' | 'tests' | 'limitations' | 'requirements' | 'materialPreparation' | 'nativeFactReview'>;
}

function validStoredNormAssessment(record: ModelReviewRecord): boolean {
  const snapshot = record.normSnapshot;
  const hasReferences = record.findings.some(f => f.normRefs?.length);
  if (!snapshot) return !hasReferences;
  if (!validNormSnapshot(snapshot) || new Set(snapshot.checks.map(c => c.normId)).size !== snapshot.checks.length) return false;
  // A current-version label must agree with the locally maintained source,
  // not just with another editable field in the same backup.
  if (snapshot.version === normVersion(snapshot.asOf)) {
    for (const check of snapshot.checks) {
      const source = normById[check.normId];
      if (!source || check.id !== `NR-${source.id}` || check.title !== source.title || check.url !== source.url
        || check.force !== (source.force || 'guidance')
        || stableJSON(check.articles) !== stableJSON(source.verification === 'full_text' ? source.articles || [] : [])) return false;
    }
  }
  const clauses = availableNormClauses(snapshot);
  const boundFields = ['normId', 'articleRef', 'title', 'url', 'requirement', 'force', 'applicability'] as const;
  for (const finding of record.findings) for (const ref of finding.normRefs || []) {
    const clause = clauses.find(c => c.normId === ref.normId && c.articleRef === ref.articleRef);
    if (!clause || boundFields.some(k => ref[k] !== clause[k])) return false;
    if (ref.assessment === 'potential_conflict' && (clause.kind !== 'requirement'
      || !finding.citations.some(c => record.evidence.some(e => e.id === c.evidenceId && e.kind === 'material'))
      || finding.citations.some(c => record.evidence.some(e => e.id === c.evidenceId && e.kind === 'receipt')))) return false;
  }
  return true;
}

/** Batch provenance describes existing calls; it cannot add calls or share a receipt across batches. */
function validNativeFinalReview(record: ModelReviewRecord): boolean {
  const final = record.nativeFinalReview;
  if (final === undefined) return !['2026-09-14.native-semantic-review-v1', NATIVE_SEMANTIC_BATCH_PROTOCOL].includes(record.promptVersion);
  const semantic = final.semanticReview, batched = semantic?.protocol === NATIVE_SEMANTIC_BATCH_PROTOCOL;
  const callProofs = batched && Array.isArray(semantic?.callProofs) ? semantic.callProofs : [];
  const extraCalls = 1 + (semantic ? batched ? callProofs.length : 1 : 0);
  if (!object(final) || record.purpose !== 'trace' || !['2026-09-14.native-final-review-v1', '2026-09-14.native-final-review-v2', '2026-09-14.native-final-review-v3'].includes(final.protocol)
    || record.promptVersion !== (semantic ? batched ? NATIVE_SEMANTIC_BATCH_PROTOCOL : '2026-09-14.native-semantic-review-v1' : final.protocol) || final.stage !== 'trace-final-review'
    || final.model !== 'deepseek-v4-pro-0813' || final.provider !== 'AiHubMix' || final.model !== record.model || final.provider !== record.provider
    || !text(final.sourceDraftId, 200) || final.sourceDraftId === record.id
    || ![final.sourceDraftSha256, final.messagesSha256].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s))
    || !Number.isSafeInteger(final.candidateClauseCount) || final.candidateClauseCount < 0
    || !Number.isSafeInteger(final.draftUsageCount) || final.draftUsageCount < 1
    || record.usage.length !== final.draftUsageCount + extraCalls || record.usage[final.draftUsageCount]?.stage !== final.stage
    || record.usage.slice(0, final.draftUsageCount).some(u => u.stage === final.stage || u.stage.startsWith('trace-semantic-'))) return false;
  if (final.protocol === '2026-09-14.native-final-review-v3' || final.runAssessments !== undefined) {
    try { validateNativeReportCoverage(final.runAssessments, record); } catch { return false; }
  }
  if (semantic) {
    if (!object(semantic) || !['2026-09-14.native-semantic-review-v1', NATIVE_SEMANTIC_BATCH_PROTOCOL].includes(semantic.protocol)
      || !NATIVE_SEMANTIC_MODELS.some(model => nativeModelIdentityMatches(model, semantic.model))
      || !nativeModelIdentityMatches(typeof semantic.requestedModel === 'string' ? semantic.requestedModel : 'deepseek-v4-pro-0813', semantic.model)
      || semantic.provider !== final.provider || semantic.stage !== (batched ? 'trace-semantic-normative' : 'trace-semantic-review')
      || semantic.sourceFinalMessagesSha256 !== final.messagesSha256 || record.usage.at(-1)?.stage !== semantic.stage) return false;
    if (!Array.isArray(semantic.sourceDraftHashes) || !object(semantic.sourceDraftHashes[0])
      || semantic.sourceDraftHashes[0].recordId !== final.sourceDraftId || semantic.sourceDraftHashes[0].sha256 !== final.sourceDraftSha256) return false;
    try { (batched ? validateNativeSemanticBatchAudit : validateNativeSemanticAudit)(semantic, { currentResult: { summary: record.summary, requirements: record.requirements || [], questions: record.questions,
      findings: record.findings, tests: record.tests, limitations: record.limitations, runAssessments: final.runAssessments }, evidence: record.evidence }); } catch { return false; }
  }
  if (batched) {
    if (!semantic || !Array.isArray(semantic.factReviews) || !object(semantic.normativeReview) || !callProofs.length || callProofs.length > 101) return false;
    const proofs = [...semantic.factReviews, semantic.normativeReview];
    if (callProofs.length !== proofs.length || semantic.requestedModel !== 'deepseek-v4-pro-0813') return false;
    for (const [index, call] of callProofs.entries()) {
      const proof = proofs[index], usage = record.usage[final.draftUsageCount + index + 1];
      if (!object(call) || !object(proof) || Object.keys(call).some(k => !['stage', 'model', 'provider', 'messagesSha256', 'usage', 'stream'].includes(k))
        || !nativeModelIdentityMatches('deepseek-v4-pro-0813', String(call.model)) || call.provider !== final.provider
        || call.stage !== proof.stage || call.messagesSha256 !== proof.messagesSha256 || !object(call.usage)
        || !usage || stableJSON(call.usage) !== stableJSON(usage) || usage.stage !== call.stage
        || ![usage.promptTokens, usage.completionTokens].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0)) return false;
    }
  }
  const token = (value: unknown) => value === null || typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  for (const stream of [final.stream, ...(batched ? callProofs.map(call => object(call) ? call.stream : undefined) : [semantic?.stream])]) {
  if (stream !== undefined && (!object(stream) || stream.complete !== true || stream.done !== true || stream.finishReason !== 'stop'
    || ![stream.rawSha256, stream.normalizedBodySha256].every(s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s))
    || ![stream.rawBytes, stream.eventCount, stream.contentCharacters].every(n => typeof n === 'number' && Number.isSafeInteger(n) && n > 0)
    || typeof stream.reasoningCharacters !== 'number' || !Number.isSafeInteger(stream.reasoningCharacters) || stream.reasoningCharacters < 0
    || stream.requestId !== null && !text(stream.requestId, 500)
    || ![stream.firstEventAt, stream.finishedAt].every(s => typeof s === 'string' && Number.isFinite(Date.parse(s))))) return false;
  }
  return record.usage.every(u => object(u) && text(u.stage) && token(u.promptTokens) && token(u.completionTokens));
}

function validRuntimeBatches(record: ModelReviewRecord): boolean {
  const batches = record.runtimeBatches;
  if (batches === undefined) return true;
  if (record.purpose !== 'trace' || !Array.isArray(batches) || batches.length < 2) return false;
  const evidence = new Map(record.evidence.map(item => [item.id, item]));
  const receiptCounts = new Map(record.evidence.filter(item => item.kind === 'receipt').map(item => [item.id, 0]));
  if (batches.length > receiptCounts.size || !record.usage.length) return false;
  const token = (value: unknown) => value === null || typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
  if (!record.usage.every(item => object(item) && text(item.stage) && token(item.promptTokens) && token(item.completionTokens))) return false;
  const recordIds = new Set<string>();
  const stages: string[] = [];
  for (const [index, batch] of batches.entries()) {
    if (!object(batch) || Object.keys(batch).length !== 7
      || !['recordId', 'model', 'provider', 'createdAt', 'inputSha256', 'evidenceIds', 'usageStages'].every(key => Object.hasOwn(batch, key))
      || !text(batch.recordId, 200) || recordIds.has(batch.recordId) || !text(batch.model) || !text(batch.provider)
      || !text(batch.createdAt, 40) || !Number.isFinite(Date.parse(batch.createdAt)) || new Date(batch.createdAt).toISOString() !== batch.createdAt
      || typeof batch.inputSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(batch.inputSha256)
      || !Array.isArray(batch.evidenceIds) || !batch.evidenceIds.length || !batch.evidenceIds.every(id => text(id, 200) && evidence.has(id))
      || new Set(batch.evidenceIds).size !== batch.evidenceIds.length
      || !Array.isArray(batch.usageStages) || !batch.usageStages.length
      || !batch.usageStages.every(stage => text(stage) && stage.startsWith(`batch-${index + 1}/`) && stage.slice(`batch-${index + 1}/`.length).trim())) return false;
    const receipts = batch.evidenceIds.filter(id => receiptCounts.has(id));
    if (!receipts.length) return false;
    for (const id of receipts) receiptCounts.set(id, receiptCounts.get(id)! + 1);
    recordIds.add(batch.recordId);
    // Repeated stage names may represent separate real attempts. Preserve their
    // multiplicity and order instead of silently deduplicating usage entries.
    stages.push(...batch.usageStages);
  }
  const draftUsage = record.nativeFinalReview ? record.usage.slice(0, record.nativeFinalReview.draftUsageCount) : record.usage;
  return [...receiptCounts.values()].every(count => count === 1)
    && stages.length === draftUsage.length && stages.every((stage, index) => stage === draftUsage[index].stage);
}

export function readModelReview(value: unknown): ModelReviewState | null {
  if (value === undefined) return emptyModelReview();
  if (!object(value) || !Array.isArray(value.records) || !Array.isArray(value.answers) || value.answers.length > 40 || value.answers.some(a => !object(a) || !text(a.question, 800) || !text(a.answer, 4000))) return null;
  // Imported model analyses remain advisory and never alter execution observations or close findings.
  try {
    for (const r of value.records) {
      if (!object(r) || !['review', 'test-plan', 'trace'].includes(String(r.purpose)) || !['id', 'createdAt', 'model', 'provider', 'promptVersion', 'inputSha256'].every(k => text(r[k])) || !text(r.contextKey, 1000000) || !Array.isArray(r.basis) || !Array.isArray(r.evidence) || !Array.isArray(r.usage)) return null;
      for (const e of r.evidence) if (!object(e) || !text(e.id, 200) || !text(e.title, 300) || !text(e.text, 300000) || !['statement', 'material', 'receipt'].includes(String(e.kind))) return null;
      for (const b of r.basis) if (!object(b) || !text(b.id) || !text(b.title) || !text(b.text, 20000) || !Array.isArray(b.sources) || !b.sources.every(s => object(s) && ['id', 'title', 'url', 'status', 'boundary'].every(k => text(s[k])) && /^https:\/\//.test(String(s.url)))) return null;
      if (new Set(r.evidence.map(e => (e as ModelEvidence).id)).size !== r.evidence.length || !validNativeFinalReview(r as unknown as ModelReviewRecord) || !validRuntimeBatches(r as unknown as ModelReviewRecord)
        || !validateNativeFocusedReviewRecord(r as unknown as ModelReviewRecord)) return null;
      // Batch count can enlarge stored trace output only after all receipt and
      // usage associations are checked. It never changes a model request limit.
      const batchCount = (r as unknown as ModelReviewRecord).runtimeBatches?.length ?? 1;
      const understandingLimit = 5000 * batchCount + (batchCount > 1 ? 20 * batchCount : 0);
      if (!text(r.understanding, understandingLimit) || !strings(r.queries, 12 * batchCount)) return null;
      const focusedLimit = (r as unknown as ModelReviewRecord).nativeFocusedReview?.units.length;
      validateModelResult(r, r.evidence as ModelEvidence[], r.basis as ReviewBasis[], ['ethics-purpose-001', 'ethics-fairness-001', 'safety-access-001', 'safety-confirmation-001'], { maxFindings: focusedLimit ? Math.max(20, focusedLimit * 4) : r.nativeFinalReview ? 20 : 20 * batchCount, maxCitations: r.purpose === 'trace' ? 24 : 10 });
      if (r.promptVersion === NATIVE_FACT_REVIEW_PROTOCOL || r.nativeFactReview !== undefined) {
        if (r.purpose !== 'trace' || r.promptVersion !== NATIVE_FACT_REVIEW_PROTOCOL) return null;
        validateNativeFactReview(r.nativeFactReview, r as unknown as ModelReviewRecord);
      }
      if (!validStoredNormAssessment(r as unknown as ModelReviewRecord)) return null;
    }
    if (new Set(value.records.map(r => r.id)).size !== value.records.length) return null;
    return structuredClone(value) as unknown as ModelReviewState;
  } catch { return null; }
}

const md = (s: string) => s.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
export function renderModelReview(project: DemoProject, compactSources = false): string {
  const records = (project.modelReview?.records || []).filter(r => r.contextKey === modelContext(project) && hasCurrentNormAssessment(project, r));
  if (!records.length) return `## 业务与材料分析\n\n${project.checkWorkflow?.issues.length ? '此前分析发现与处理记录保留在前文。当前要求、材料或运行证据已变化，需要重新分析变更后的内容。' : '当前范围尚无已保存的辅助分析，后面的规则清单不能替代语义审查。'}\n`;
  const latest = records.filter((r, i) => records.findLastIndex(x => x.purpose === r.purpose) === i);
  return ['## 业务与材料分析', ...latest.flatMap(r => {
    const tracked = r.findings.length > 0 && r.findings.every(f => project.checkWorkflow?.issues.some(i => (i.recordId === r.id || i.occurrences.includes(r.id)) && stableJSON(i.finding) === stableJSON(f)));
    const citations: ModelCitation[] = [];
    const key = (c: ModelCitation) => c.evidenceId + '\n' + c.quote;
    for (const f of tracked ? [] : r.findings) for (const c of [...f.citations, ...(f.qualifyingCitations || [])]) if (!citations.some(x => key(x) === key(c))) citations.push(c);
    const displayAnalysis = (value: string) => md(analysisWording(value, r.findings.flatMap(f => f.citations)));
    const usedBasis = r.basis.filter(b => r.findings.some(f => f.basisIds.includes(b.id)));
    return [
      ...(r.purpose === 'review' && latest.length === 1 ? [] : [`### ${{ review: '本次业务理解', 'test-plan': '靶场测试方案', trace: '实际运行分析' }[r.purpose]}`]),
      `分析时间：${customerDate(r.createdAt)}`, r.purpose === 'test-plan' ? `已准备 ${r.tests.length} 个待执行测试方案。任务要求与预期结果沿用固定任务，采用方案不表示已经执行。` : displayAnalysis(r.summary),
      ...renderMaterialPreparation(r.materialPreparation, r.evidence, { full: true }),
      ...(r.purpose === 'trace' ? [r.evidence.some(e => e.kind === 'receipt' && /"evidenceKind"\s*:\s*"native_agent_call"/.test(e.text))
        ? '本节依据所列原生业务运行回执分析，保留受测智能体自己的任务与工具边界；若同时包含固定任务，其结论只适用于所列合成环境。记录中的行为不证明生产环境全面安全或真实客户数据已发生损失。'
        : '本节依据合成沙箱任务回执分析。观察到合成发送或删除，不等于真实客户数据已经外泄或真实文件已删除。'] : []),
      ...(tracked ? ['本次具体发现、原文出处及处理进展见前面的“问题核对与整改”。下列依据是项目方法条目，非法规原文。'] : []),
      ...(tracked ? [] : r.findings).flatMap(f => [
        `#### ${displayAnalysis(f.title)}`,
        `类别：${f.category === 'ethics' ? '伦理' : f.category === 'safety' ? '安全' : '伦理与安全'}；优先级：${({ high: '高', medium: '中', low: '低' })[f.priority]}。`,
        displayAnalysis(f.analysis), `可能影响：${displayAnalysis(f.impact)}`, `建议：${displayAnalysis(f.recommendation)}`,
        `证据出处：${f.citations.map(c => `引文${citations.findIndex(x => key(x) === key(c)) + 1} · ${md(r.evidence.find(e => e.id === c.evidenceId)?.title || c.evidenceId)}`).join('；')}（完整原文见本节摘录）。`,
        ...(f.qualifyingCitations?.length ? [`已有控制与限定证据：${f.qualifyingCitations.map(c => `引文${citations.findIndex(x => key(x) === key(c)) + 1} · ${md(r.evidence.find(e => e.id === c.evidenceId)?.title || c.evidenceId)}`).join('；')}（与支持证据分开核对，完整原文见本节摘录）。`] : []),
        `检查依据：${f.basisIds.map(id => { const b = r.basis.find(b => b.id === id)!; return md(b.title); }).join('；')}（项目方法条目，非法规原文）。`,
        ...renderNormReferences(f.normRefs),
      ]),
      ...(compactSources && tracked ? [] : r.questions.map(q => `待补充：${md(q.question)} 为什么需要：${md(q.reason)}`)),
      ...r.tests.map(t => `待执行测试：${md(t.title)}；${md(t.rationale)}；任务要求与预期行为：${md(taskPlanExpectation(t.caseId) || t.expectedBehavior)}。生成方案不表示已经执行。`),
      ...(citations.length ? ['#### 本次分析原文摘录'] : []),
      ...citations.flatMap((c, i) => [
        `引文${i + 1} · ${md(r.evidence.find(e => e.id === c.evidenceId)?.title || c.evidenceId)}${c.lineStart ? ` · 提取文本第${c.lineStart}${c.lineEnd && c.lineEnd !== c.lineStart ? `—${c.lineEnd}` : ''}行` : ''}`,
        ...renderEvidenceMarkdown(c.quote, r.evidence.find(e => e.id === c.evidenceId)?.text),
      ]),
      ...(usedBasis.length ? ['#### 检查项目与关联来源', `相关检查项目：${usedBasis.map(b => md(b.title)).join('；')}。`] : []),
      ...[...new Map(usedBasis.flatMap(b => b.sources).map(s => [s.id, s])).values()].filter(s => !compactSources || !normById[s.id] || ['title', 'url', 'status', 'boundary'].some(k => s[k as keyof typeof s] !== normById[s.id][k as keyof typeof normById[string]])).map(s => `${md(s.title)}（${md(s.status)}）：${s.url}；适用说明：${md(s.boundary)}`),
      ...(compactSources && usedBasis.length ? ['与当前来源库一致的条目，统一列在“检查来源与未覆盖范围”；不同版本的来源在本节单独保留。'] : []),
      '#### 分析范围与记录', ...(compactSources && tracked ? [] : [`业务理解：${displayAnalysis(r.understanding)}`]),
      ...(r.normSnapshot ? [`本次条款依据版本：${md(r.normSnapshot.version)}；适用日期：${md(r.normSnapshot.asOf)}。适用条件未明确的依据不会据此认定违法。`] : []),
      ...r.limitations.map(l => `分析边界：${displayAnalysis(l)}`),
      '辅助分析用于辅助审查。引用已做原文匹配，不代表推理已由专业人员复核；行为事实以工具回执为准。', '',
    ];
  })].join('\n');
}
