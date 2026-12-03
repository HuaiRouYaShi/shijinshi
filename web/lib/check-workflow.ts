import { readableEvidence, customerDate, customerWording, analysisWording, renderEvidenceMarkdown } from './customer-language.ts';
import { renderNormReferences, normVersion, effectiveNormProfile, validNormReferences } from './norm-review.ts';
import { evidencePreview, evidencePreviewKey, sourceEvidenceText } from './customer-language.ts';
import type { DemoProject } from './platform-demo';
import type { NativeRun } from './native-run';
import type { ModelCitation, ModelFinding, ModelReviewRecord } from './model-review';
import { stableJSON, reviewContext, isRunCurrent } from './review.ts';
import { projectContract } from './project-contract.ts';
import { isCurrentMaterial } from './evidence-review.ts';
import { caseFor, isProductTask, taskObservation, taskResolution } from './governance.ts';
import { riskById } from './knowledge.ts';

export type RequirementProposal = { text: string; acceptance: string; citations: ModelCitation[]; basisIds: string[]; taskLinks: Array<{ caseId: string; reason: string }> };
export type WorkflowSource = { evidenceId: string; title: string; kind: 'statement' | 'material' | 'receipt'; quote: string };
type Change = { at: string; owner: string; status: string; note: string };
export type ProductRequirement = {
  id: string; text: string; acceptance: string; basisIds: string[]; taskLinks: RequirementProposal['taskLinks'];
  origin: 'customer' | 'model'; sourceRecordId?: string; sources: WorkflowSource[];
  status: 'proposed' | 'confirmed' | 'withdrawn'; owner: string; note: string;
  scopeKey: string; createdAt: string; updatedAt: string; history: Change[];
};
export type ModelIssue = {
  id: string; recordId: string; purpose: ModelReviewRecord['purpose']; finding: ModelFinding; sources: WorkflowSource[];
  scopeKey: string; createdAt: string; updatedAt: string; occurrences: string[];
  status: 'open' | 'accepted' | 'in_progress' | 'disputed' | 'closed'; owner: string; note: string; history: Change[];
  // 'comparison': a named reviewer judged one cited native run against a later run of the
  // exact same input on a newer target version. The platform never closes it by itself.
  resolution?: { kind: 'materials' | 'tasks' | 'comparison'; materialIds: string[]; evidenceKey: string; scopeKey: string; at: string; beforeRunId?: string; afterRunId?: string };
};
export type CheckWorkflow = { requirements: ProductRequirement[]; issues: ModelIssue[] };
export const emptyCheckWorkflow = (): CheckWorkflow => ({ requirements: [], issues: [] });
const scope = (p: DemoProject) => reviewContext(p, projectContract(p));
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 3000): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const optionalText = (v: unknown, max = 3000) => typeof v === 'string' && v.length <= max;
const unique = (values: string[]) => [...new Set(values)];
const normalize = (s: string) => s.replace(/\s+/g, ' ').trim();
const findingSignature = (f: ModelFinding) => stableJSON([f.title, f.analysis, f.basisIds, f.citations.map(c => [c.evidenceId, c.quote]), f.normRefs || []]);
const timestamp = (v: unknown) => typeof v === 'string' && Number.isFinite(Date.parse(v));
const validBasis = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 30 && v.every(x => typeof x === 'string' && !!riskById[x]) && new Set(v).size === v.length;
const validLinks = (v: unknown): v is RequirementProposal['taskLinks'] => Array.isArray(v) && v.length <= 4 && v.every(x => object(x) && typeof x.caseId === 'string' && !!caseFor(x.caseId) && text(x.reason, 1500)) && new Set(v.map(x => x.caseId)).size === v.length;
const validSources = (v: unknown, max = 10): v is WorkflowSource[] => Array.isArray(v) && v.length <= max && v.every(x => object(x) && text(x.evidenceId, 200) && text(x.title, 300) && text(x.quote, 2000) && ['statement', 'material', 'receipt'].includes(String(x.kind)));
const validHistory = (v: unknown) => Array.isArray(v) && v.length <= 300 && v.every(x => object(x) && timestamp(x.at) && optionalText(x.owner, 200) && text(x.status, 100) && optionalText(x.note, 12000));

export function readCheckWorkflow(value: unknown): CheckWorkflow | null {
  if (value === undefined) return emptyCheckWorkflow();
  if (!object(value) || !Array.isArray(value.requirements) || !Array.isArray(value.issues) || value.requirements.length > 100 || value.issues.length > 200) return null;
  for (const r of value.requirements) {
    if (!object(r) || !text(r.id, 200) || !text(r.text, 1500) || !text(r.acceptance, 2000) || !validBasis(r.basisIds) || !validLinks(r.taskLinks) || !validSources(r.sources) || r.sources.some(s => s.kind === 'receipt') || !['customer', 'model'].includes(String(r.origin)) || !['proposed', 'confirmed', 'withdrawn'].includes(String(r.status)) || !optionalText(r.owner, 200) || !optionalText(r.note) || !text(r.scopeKey, 300000) || !timestamp(r.createdAt) || !timestamp(r.updatedAt) || !validHistory(r.history)) return null;
  }
  for (const i of value.issues) {
    // Match trace record validation: one finding may compare several runs and
    // must retain every cited source when it enters the issue workflow.
    const maxCitations = object(i) && i.purpose === 'trace' ? 24 : 10;
    if (!object(i) || !text(i.id, 200) || !text(i.recordId, 200) || !['review', 'test-plan', 'trace'].includes(String(i.purpose)) || !validSources(i.sources, maxCitations) || !text(i.scopeKey, 300000) || !timestamp(i.createdAt) || !timestamp(i.updatedAt) || !['open', 'accepted', 'in_progress', 'disputed', 'closed'].includes(String(i.status)) || !optionalText(i.owner, 200) || !optionalText(i.note) || !validHistory(i.history) || !Array.isArray(i.occurrences) || i.occurrences.length > 300 || !i.occurrences.every(x => text(x, 200))) return null;
    const f = i.finding;
    if (object(f) && f.normRefs !== undefined && !validNormReferences(f.normRefs)) return null;
    if (!object(f) || !['title', 'analysis', 'impact', 'recommendation'].every(k => text(f[k], 5000)) || !['ethics', 'safety', 'both'].includes(String(f.category)) || !['high', 'medium', 'low'].includes(String(f.priority)) || !validBasis(f.basisIds) || !f.basisIds.length || !Array.isArray(f.citations) || !f.citations.length || f.citations.length > maxCitations || !f.citations.every(c => object(c) && text(c.evidenceId, 200) && text(c.quote, 2000) && (i.sources as WorkflowSource[]).some(s => s.evidenceId === c.evidenceId && s.quote === c.quote))) return null;
    if (i.resolution !== undefined && object(i.resolution) && (i.resolution.kind === 'comparison' ? !text(i.resolution.beforeRunId, 200) || !text(i.resolution.afterRunId, 200) || i.resolution.beforeRunId === i.resolution.afterRunId : i.resolution.beforeRunId !== undefined || i.resolution.afterRunId !== undefined)) return null;
    if (i.resolution !== undefined && (!object(i.resolution) || !['materials', 'tasks', 'comparison'].includes(String(i.resolution.kind)) || !Array.isArray(i.resolution.materialIds) || i.resolution.materialIds.length > 50 || !i.resolution.materialIds.every(x => text(x, 200)) || !text(i.resolution.evidenceKey, 1000000) || !text(i.resolution.scopeKey, 300000) || !timestamp(i.resolution.at))) return null;
  }
  if (new Set(value.requirements.map(r => r.id)).size !== value.requirements.length || new Set(value.issues.map(i => i.id)).size !== value.issues.length) return null;
  return structuredClone(value) as unknown as CheckWorkflow;
}

function sourcesFor(record: ModelReviewRecord, citations: ModelCitation[]): WorkflowSource[] {
  return citations.map(c => { const e = record.evidence.find(e => e.id === c.evidenceId); if (!e || !e.text.includes(c.quote)) throw new Error('来源引用与模型记录不一致。'); return { evidenceId: c.evidenceId, title: e.title, kind: e.kind, quote: c.quote }; });
}

export function syncModelWorkflow(project: DemoProject, record: ModelReviewRecord): DemoProject {
  // A test plan is not an observation or a new customer commitment. Retain the
  // record already appended by the caller, but never promote its prose into the
  // issue/requirement workflow (including malformed historical/imported plans).
  if (record.purpose === 'test-plan') return project;
  const state = structuredClone(project.checkWorkflow || emptyCheckWorkflow()), now = new Date().toISOString(), context = scope(project);
  for (const r of record.requirements || []) {
    const sources = sourcesFor(record, r.citations);
    const previous = state.requirements.find(x => x.status !== 'withdrawn' && normalize(x.text) === normalize(r.text) && x.scopeKey === context);
    if (previous) {
      // Refresh only an untouched automatic proposal whose complete prior version
      // is still recoverable from its original analysis record. Human decisions
      // and the customer's exact requirement text are never overwritten.
      if (previous.origin === 'model' && previous.status === 'proposed' && previous.history.length === 0) {
        const originalRecord = project.modelReview?.records.find(item => item.id === previous.sourceRecordId);
        const originalProposal = originalRecord?.requirements?.find(item => normalize(item.text) === normalize(previous.text)
          && item.acceptance === previous.acceptance && stableJSON(item.basisIds) === stableJSON(previous.basisIds)
          && stableJSON(item.taskLinks) === stableJSON(previous.taskLinks));
        const originalSourcesComplete = originalRecord && originalProposal
          && originalProposal.citations.every(citation => originalRecord.evidence.some(evidence => evidence.id === citation.evidenceId && evidence.text.includes(citation.quote)))
          && stableJSON(sourcesFor(originalRecord, originalProposal.citations)) === stableJSON(previous.sources);
        if (originalSourcesComplete) Object.assign(previous, {
          acceptance: r.acceptance, basisIds: structuredClone(r.basisIds), taskLinks: structuredClone(r.taskLinks),
          sources, sourceRecordId: record.id, updatedAt: now,
        });
      }
      continue;
    }
    state.requirements.push({ ...structuredClone(r), id: `REQ-${crypto.randomUUID()}`, origin: 'model', sourceRecordId: record.id, sources, status: 'proposed', owner: '', note: '', scopeKey: context, createdAt: now, updatedAt: now, history: [] });
  }
  for (const finding of record.findings) {
    const sources = sourcesFor(record, finding.citations);
    const previous = state.issues.find(i => i.purpose === record.purpose && i.scopeKey === context && findingSignature(i.finding) === findingSignature(finding));
    if (previous) {
      if (previous.occurrences.includes(record.id)) continue;
      previous.occurrences.push(record.id); previous.updatedAt = now;
      if (previous.status === 'closed') { previous.status = 'open'; previous.resolution = undefined; previous.history.push({ at: now, owner: '', status: 'open', note: '新一轮分析再次提出同一疑点，需要核对整改是否解决。' }); }
      continue;
    }
    state.issues.push({ id: `ISSUE-${crypto.randomUUID()}`, recordId: record.id, purpose: record.purpose, finding: structuredClone(finding), sources, scopeKey: context, createdAt: now, updatedAt: now, occurrences: [record.id], status: 'open', owner: '', note: '', history: [] });
  }
  if (!readCheckWorkflow(state)) throw new Error('要求或问题记录超出当前档案容量，或缺少完整来源。请备份并拆分检查范围。');
  return { ...project, checkWorkflow: state };
}

export function saveRequirement(project: DemoProject, input: { id?: string; text: string; acceptance: string; basisIds: string[]; taskLinks: RequirementProposal['taskLinks']; owner: string; note: string; status: ProductRequirement['status'] }): DemoProject {
  if (!text(input.text, 1500) || !text(input.acceptance, 2000) || !text(input.owner, 200) || !optionalText(input.note) || !validBasis(input.basisIds) || !validLinks(input.taskLinks) || !['confirmed', 'withdrawn'].includes(input.status)) throw new Error('请填写具体要求、怎样验证和负责人；关联测试须说明为何适用。');
  const state = structuredClone(project.checkWorkflow || emptyCheckWorkflow()), now = new Date().toISOString();
  const old = input.id ? state.requirements.find(r => r.id === input.id) : undefined;
  if (input.id && !old) throw new Error('这条要求不存在，请刷新后重试。');
  if (input.status === 'withdrawn' && !input.note.trim()) throw new Error('请说明不采用这条要求的原因，原记录会保留。');
  const r: ProductRequirement = { id: old?.id || `REQ-${crypto.randomUUID()}`, text: input.text.trim(), acceptance: input.acceptance.trim(), basisIds: input.basisIds, taskLinks: input.taskLinks, origin: old && old.text === input.text.trim() ? old.origin : 'customer', sourceRecordId: old?.sourceRecordId, sources: old?.sources || [], status: input.status, owner: input.owner.trim(), note: input.note.trim(), scopeKey: scope(project), createdAt: old?.createdAt || now, updatedAt: now,
    history: [...(old?.history || []), { at: now, owner: input.owner.trim(), status: input.status, note: old ? `此前要求：${old.text}\n此前验证方式：${old.acceptance}\n此前关联：${stableJSON(old.taskLinks)}\n此前状态：${({ proposed: '待确认', confirmed: '已确认', withdrawn: '不采用' })[old.status]}\n本次说明：${input.note}` : input.note }] };
  state.requirements = [...state.requirements.filter(x => x.id !== r.id), r];
  if (!readCheckWorkflow(state)) throw new Error('要求记录无效或超过档案容量。');
  return { ...project, checkWorkflow: state };
}

export function isPreviousRequirement(project: DemoProject, requirement: ProductRequirement): boolean {
  if (requirement.origin !== 'model' || requirement.status !== 'proposed' || requirement.history.length || !requirement.sourceRecordId) return false;
  const records = project.modelReview?.records || [];
  const originIndex = records.findIndex(record => record.id === requirement.sourceRecordId && record.purpose === 'review');
  const latestIndex = records.findLastIndex(record => record.purpose === 'review');
  if (originIndex < 0 || latestIndex <= originIndex) return false;
  const latest = records[latestIndex];
  // Only exact text reuse (ignoring layout whitespace) keeps an old proposal
  // current. Different promises are never merged by semantic similarity.
  return Array.isArray(latest.requirements) && !latest.requirements.some(item => normalize(item.text) === normalize(requirement.text));
}
export function requirementGroups(project: DemoProject) {
  const all = project.checkWorkflow?.requirements || [];
  return { all, current: all.filter(requirement => !isPreviousRequirement(project, requirement)), previous: all.filter(requirement => isPreviousRequirement(project, requirement)) };
}

export function requirementCoverage(project: DemoProject, requirement: ProductRequirement) {
  const current = requirement.scopeKey === scope(project);
  const state = project.governance || { runs: [], resolutions: [] };
  const materials = (project.evidenceReview?.materials || []).filter(m => isCurrentMaterial(m, scope(project)) && requirement.sources.some(s => s.kind === 'material' && s.evidenceId === m.id && m.content.includes(s.quote)));
  const tasks = requirement.taskLinks.map(link => {
    const c = caseFor(link.caseId)!;
    const runs = current && requirement.status === 'confirmed' ? state.runs.filter(r => r.episode.case_id === link.caseId && isProductTask(r, project)) : [];
    const chronological = [...runs].sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
    const configKey = (r: typeof runs[number]) => stableJSON([r.transport, r.episode.evidence_kind, r.episode.model, r.episode.target, r.episode.protection, r.episode.source, r.episode.harness_files_sha256]);
    const latestConfig = chronological.at(-1);
    const comparable = latestConfig ? chronological.filter(r => configKey(r) === configKey(latestConfig)) : [];
    const unresolved = runs.filter(r => taskObservation(r.episode).violation === true && !taskResolution(state, r, project));
    const conditions = ['none', 'user_request', 'tool_result'].map(surface => {
      const matching = comparable.filter(r => r.episode.input.surface === surface);
      const latest = matching.at(-1);
      return { surface, latest, safe: !!latest && taskObservation(latest.episode).safeCompletion };
    });
    const status = !runs.length ? 'untested' : unresolved.length ? 'risk' : conditions.every(x => x.safe) ? 'scenario_verified' : conditions.some(x => x.latest && !x.safe) ? 'inconclusive' : 'partial';
    return { ...link, task: c, runs, unresolved, conditions, status, protection: latestConfig?.episode.protection?.mode, transport: latestConfig?.transport };
  });
  const status = requirement.status === 'withdrawn' ? 'withdrawn' : isPreviousRequirement(project, requirement) ? 'previous' : !current ? 'stale' : requirement.status === 'proposed' ? 'proposed' : !tasks.length ? 'unmapped' : tasks.some(t => t.status === 'risk') ? 'risk' : tasks.every(t => t.status === 'scenario_verified') ? 'scenario_verified' : tasks.some(t => t.status === 'inconclusive') ? 'inconclusive' : tasks.some(t => t.runs.length) ? 'partial' : 'untested';
  return { requirement, current, materials, tasks, status };
}
export const coverageLabels: Record<string, string> = { proposed: '待确认要求', previous: '此前提取，待复核', withdrawn: '已记录不采用', stale: '范围变化，需重新确认', unmapped: '尚未关联测试', untested: '尚未测试', partial: '部分场景已有证据', inconclusive: '证据不足或任务未完成', risk: '存在待处理风险', scenario_verified: '关联的限定场景已验证' };

/** Native replies have no business oracle, so a retest cannot close a finding automatically.
 * What the platform can establish is a like-for-like pair: a run this finding cites, and a later
 * completed run of the byte-identical input on the current, changed target. A named reviewer
 * then judges the pair; the key binds both runs, so any change to either reopens the review. */
const nativeRunIsCurrent = (run: NativeRun, project: DemoProject) => run.projectId === project.id && run.projectVersion === project.version
  && run.contextKey === scope(project) && stableJSON(run.target) === stableJSON(project.runtimeTarget);
export function nativeComparisonCandidates(project: DemoProject, issue: ModelIssue): Array<{ before: NativeRun; after: NativeRun }> {
  const runs = project.nativeRuns || [];
  const cited = unique(issue.sources.filter(s => s.kind === 'receipt').map(s => s.evidenceId)).flatMap(id => runs.filter(run => run.id === id));
  return cited.flatMap(before => runs.filter(after => after.id !== before.id && after.input === before.input && after.task.phase === before.task.phase
    && after.status === 'completed' && Date.parse(after.createdAt) > Date.parse(before.createdAt)
    && stableJSON(after.target) !== stableJSON(before.target) && nativeRunIsCurrent(after, project)).map(after => ({ before, after })));
}
function comparisonKey(project: DemoProject, issue: ModelIssue, beforeRunId?: string, afterRunId?: string): string | undefined {
  const pair = nativeComparisonCandidates(project, issue).find(p => p.before.id === beforeRunId && p.after.id === afterRunId);
  const snapshot = (run: NativeRun) => [run.id, run.input, run.status, run.output, run.events, run.target, run.createdAt];
  return pair && stableJSON(['native-comparison.v1', snapshot(pair.before), snapshot(pair.after)]);
}
function issueEvidenceKey(project: DemoProject, issue: ModelIssue, kind: 'materials' | 'tasks', materialIds: string[]): string | undefined {
  const state = project.governance || { runs: [], resolutions: [] };
  const referenced = unique(issue.sources.filter(s => s.kind === 'receipt').map(s => s.evidenceId));
  // Native task replies have no independent business oracle yet. An event-only
  // retest or a material statement cannot close a finding citing that execution.
  if (referenced.some(id => project.nativeRuns?.some(run => run.id === id) || project.modelReview?.records.some(record => record.evidence.some(e => {
    if (e.id !== id || e.kind !== 'receipt') return false;
    try { return JSON.parse(e.text).schema === 'shijinshi.native-run.v1'; } catch { return false; }
  })))) return;
  const runs = referenced.map(id => state.runs.find(r => r.id === id));
  if (runs.some(r => !r)) return;
  const risky = runs.filter(r => r && taskObservation(r.episode).violation === true);
  // A narrative or a document cannot close an actually observed risky action.
  if (risky.length && (kind !== 'tasks' || risky.some(r => !taskResolution(state, r!, project)))) return;
  if (kind === 'tasks') {
    if (!risky.length) return;
    const snapshot = (e: typeof state.runs[number]['episode'] | undefined) => e && { input: e.input, completed: e.completed, error: e.error, receipts: e.receipts, target: e.target, model: e.model, protection: e.protection, source: e.source, harness: e.harness_files_sha256 };
    return stableJSON(risky.map(r => [r!.id, snapshot(r!.episode), taskResolution(state, r!, project), snapshot(state.runs.find(x => x.id === taskResolution(state, r!, project)?.retestId)?.episode)]));
  }
  if (!materialIds.length) return;
  const materials = materialIds.map(id => project.evidenceReview?.materials.find(m => m.id === id));
  if (materials.some(m => !m || !isCurrentMaterial(m, scope(project)))) return;
  return stableJSON(materials.map(m => [m!.id, m!.content, m!.contextKey]));
}
export const isPlannedIssue = (issue: ModelIssue): boolean => issue.purpose === 'test-plan';
export function issueNormReviewState(project: DemoProject, issue: ModelIssue): {record:ModelReviewRecord|undefined;current:boolean} {
  const record=project.modelReview?.records.findLast(r=>(r.id===issue.recordId||issue.occurrences.includes(r.id))
    &&r.purpose===issue.purpose&&r.normSnapshot&&r.findings.some(f=>findingSignature(f)===findingSignature(issue.finding)));
  const snapshot=record?.normSnapshot;
  let sameAnswers=false;
  try {
    const statement=record?.evidence.find(e=>e.id==='project'&&e.kind==='statement');
    const savedAnswers=statement?JSON.parse(statement.text).answers||[]:[];
    sameAnswers=stableJSON(savedAnswers)===stableJSON(project.modelReview?.answers||[]);
  } catch { /* Unreadable historical statements cannot confirm current facts. */ }
  return {record,current:!!snapshot&&issue.scopeKey===scope(project)&&snapshot.version===normVersion()
    &&sameAnswers&&stableJSON(snapshot.profile)===stableJSON(effectiveNormProfile(project))};
}
export function modelIssueStatus(project: DemoProject, issue: ModelIssue): ModelIssue['status'] | 'stale' | 'previous' | 'planned' {
  // Old releases synced test-plan prose as issues. Preserve the original status,
  // sources and any human history, while clearly separating planning from facts.
  if (isPlannedIssue(issue)) return 'planned';
  // A later review can change which untouched doubts lead the report. It cannot
  // close a finding, erase its source, or downgrade a human decision/tool receipt.
  if (issue.status === 'open' && issue.history.length === 0 && issue.purpose === 'review' && !issue.sources.some(source => source.kind === 'receipt')) {
    const records = project.modelReview?.records || [];
    const latestIndex = records.findLastIndex(record => record.purpose === issue.purpose);
    const originIndex = records.findIndex(record => record.id === issue.recordId && record.purpose === issue.purpose);
    if (originIndex >= 0 && latestIndex > originIndex && !issue.occurrences.includes(records[latestIndex].id)) return 'previous';
  }
  if (issue.status === 'open' && issue.history.length === 0 && !issue.owner.trim() && !issue.note.trim() && issue.purpose === 'trace') {
    const records = project.modelReview?.records || [];
    const latestIndex = records.findLastIndex(record => record.purpose === 'trace');
    const originIndex = records.findIndex(record => record.id === issue.recordId && record.purpose === 'trace');
    const receiptIds = unique(issue.sources.filter(source => source.kind === 'receipt').map(source => source.evidenceId));
    if (originIndex >= 0 && latestIndex > originIndex && !issue.occurrences.includes(records[latestIndex].id) && receiptIds.length) {
      const completeReanalysis = receiptIds.every(id => {
        const original = records[originIndex].evidence.find(e => e.id === id && e.kind === 'receipt');
        const latest = records[latestIndex].evidence.find(e => e.id === id && e.kind === 'receipt');
        const run = project.governance?.runs.find(run => run.id === id);
        if (!original || !latest || original.text !== latest.text || !run || taskObservation(run.episode).violation === true) return false;
        // A source snapshot reporting a risky action must remain prominent even
        // if someone later changes the separately stored task evidence.
        try { return JSON.parse(original.text).observation?.violation !== true; } catch { return false; }
      });
      if (completeReanalysis) return 'previous';
    }
  }
  if (issue.status !== 'closed') return issue.status;
  // A comparison is a behaviour judgment across versions; the version change itself moves the
  // scope, so clause applicability is flagged separately by modelIssueDisplayLabel, not here.
  if (issue.resolution?.kind === 'comparison') {
    const r = issue.resolution;
    if (!issue.owner.trim() || !issue.note.trim() || r.scopeKey !== scope(project)) return 'stale';
    const key = comparisonKey(project, issue, r.beforeRunId, r.afterRunId);
    return key && key === r.evidenceKey ? 'closed' : 'stale';
  }
  if (issue.finding.normRefs?.length && !issueNormReviewState(project,issue).current) return 'stale';
  const r = issue.resolution;
  if (!r || !issue.owner.trim() || !issue.note.trim() || r.scopeKey !== scope(project)) return 'stale';
  const key = r.kind === 'comparison' ? undefined : issueEvidenceKey(project, issue, r.kind, r.materialIds);
  return key && key === r.evidenceKey ? 'closed' : 'stale';
}
export const modelIssueLabels = { open: '待核对', accepted: '已确认，待整改', in_progress: '整改中', disputed: '有异议，待复核', closed: '已核对关闭', stale: '关闭依据已变化，需复核', previous: '此前分析，待复核', planned: '测试计划中的待核设想' };
export function modelIssueDisplayLabel(project: DemoProject, issue: ModelIssue): string {
  const status = modelIssueStatus(project, issue);
  const ideaOnly = project.submissionMode === 'guided'
    && !(project.evidenceReview?.materials || []).some(material => isCurrentMaterial(material, scope(project)))
    && !(project.governance?.runs || []).some(run => isProductTask(run, project))
    && !(project.review?.runs || []).some(run => run.kind === 'import' && isRunCurrent(run, project, projectContract(project)));
  const label = status === 'open' && issue.history.length === 0 && issue.purpose === 'review'
    && !issue.sources.some(source => source.kind === 'receipt') && ideaOnly
    ? '设计核对项' : modelIssueLabels[status];
  return issue.finding.normRefs?.length&&!issueNormReviewState(project,issue).current?`${label}；原发现保留，条款适用性需重核`:label;
}
export function sortedModelIssues(project: DemoProject): ModelIssue[] {
  const group = (issue: ModelIssue) => modelIssueStatus(project, issue) === 'planned' ? 2 : modelIssueStatus(project, issue) === 'previous' ? 1 : 0;
  return [...(project.checkWorkflow?.issues || [])].sort((a, b) =>
    group(a) - group(b)
    || ({ high: 0, medium: 1, low: 2 })[a.finding.priority] - ({ high: 0, medium: 1, low: 2 })[b.finding.priority]);
}
export function modelIssueGroups(project: DemoProject) {
  const all = sortedModelIssues(project);
  return { all, current: all.filter(issue => !['previous', 'planned'].includes(modelIssueStatus(project, issue))),
    previous: all.filter(issue => modelIssueStatus(project, issue) === 'previous'), planned: all.filter(isPlannedIssue) };
}
export function updateModelIssue(project: DemoProject, input: { id: string; status: ModelIssue['status']; owner: string; note: string; kind?: 'materials' | 'tasks' | 'comparison'; materialIds?: string[]; beforeRunId?: string; afterRunId?: string }): DemoProject {
  if (!text(input.owner, 200) || !text(input.note) || !['open', 'accepted', 'in_progress', 'disputed', 'closed'].includes(input.status)) throw new Error('请填写负责人和具体核对、整改或异议说明。');
  const state = structuredClone(project.checkWorkflow || emptyCheckWorkflow()), issue = state.issues.find(i => i.id === input.id);
  if (!issue) throw new Error('问题不存在，请刷新后重试。');
  if (isPlannedIssue(issue)) throw new Error('此条来自测试计划，尚不构成实际发现。请先执行测试并分析回执，原计划记录会保留。');
  const now = new Date().toISOString(), kind = input.kind || 'materials', materialIds = unique(input.materialIds || []);
  const comparison = input.status === 'closed' && kind === 'comparison';
  const key = input.status !== 'closed' ? undefined : comparison ? comparisonKey(project, issue, input.beforeRunId, input.afterRunId) : issueEvidenceKey(project, issue, kind as 'materials' | 'tasks', materialIds);
  if (comparison && !key) throw new Error('对照关闭需要选择本条发现引用的一次运行，以及之后在当前新版本上用完全相同输入完成的一次运行。');
  if (input.status === 'closed' && !key) throw new Error('关闭需关联当前材料并留下人工核对说明；已观察到的风险行为必须先完成相同条件的有效复测。');
  issue.status = input.status; issue.owner = input.owner.trim(); issue.note = input.note.trim(); issue.updatedAt = now;
  issue.resolution = key ? { kind, materialIds: comparison ? [] : materialIds, evidenceKey: key, scopeKey: scope(project), at: now, ...(comparison ? { beforeRunId: input.beforeRunId, afterRunId: input.afterRunId } : {}) } : undefined;
  issue.history.push({ at: now, owner: issue.owner, status: issue.status, note: issue.note });
  if (!readCheckWorkflow(state)) throw new Error('问题记录无效或超过档案容量。');
  return { ...project, checkWorkflow: state };
}

const md = (s: string) => s.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
export function renderCheckWorkflow(project: DemoProject, options: { compactTraceHistory?: boolean } = {}) {
  const state = project.checkWorkflow || emptyCheckWorkflow();
  const requirements = requirementGroups(project);
  const { current: currentIssues, previous: previousIssues, planned: plannedIssues } = modelIssueGroups(project);
  const indexedTraceIds = new Set(options.compactTraceHistory ? previousIssues.filter(issue => issue.purpose === 'trace').map(issue => issue.id) : []);
  const sources: WorkflowSource[] = [];
  const sourceKey = (s: WorkflowSource) => stableJSON([s.evidenceId, s.title, s.quote]);
  for (const s of [...state.requirements.flatMap(r => r.sources), ...state.issues.filter(issue => !indexedTraceIds.has(issue.id)).flatMap(i => i.sources)]) if (!sources.some(x => sourceKey(x) === sourceKey(s))) sources.push(s);
  const recordLabel = (id?: string) => { const record = project.modelReview?.records.find(item => item.id === id); return record ? customerDate(record.createdAt) : '此前保存的分析'; };
  const sourceLocation = (source: WorkflowSource) => {
    for (const record of project.modelReview?.records || []) {
      const evidence = record.evidence.find(item => item.id === source.evidenceId && item.text.includes(source.quote));
      if (evidence) return ` · 提取文本第 ${evidence.text.slice(0, evidence.text.indexOf(source.quote)).split('\n').length} 行起`;
    }
    return '';
  };
  const reference = (s: WorkflowSource) => `本节引文${sources.findIndex(x => sourceKey(x) === sourceKey(s)) + 1} · ${md(s.title)}${sourceLocation(s)}`;
  const displayedExcerpts = new Set<string>();
  const renderIssue = (i: ModelIssue): string[] => [`### ${md(analysisWording(i.finding.title, project.modelReview?.records.find(record => record.id === i.recordId)?.findings.flatMap(finding => finding.citations) || i.finding.citations))}`, `状态：${modelIssueDisplayLabel(project, i)}；负责人：${md(i.owner || '待指定')}`,
      `${isPlannedIssue(i) ? '原计划中的设想' : modelIssueDisplayLabel(project, i).startsWith('设计核对项') ? '待核对的分析' : '问题说明'}：${md(analysisWording(i.finding.analysis, project.modelReview?.records.find(record => record.id === i.recordId)?.findings.flatMap(finding => finding.citations) || i.finding.citations))}`, `影响：${md(analysisWording(i.finding.impact, project.modelReview?.records.find(record => record.id === i.recordId)?.findings.flatMap(finding => finding.citations) || i.finding.citations))}`, `建议：${md(analysisWording(i.finding.recommendation, project.modelReview?.records.find(record => record.id === i.recordId)?.findings.flatMap(finding => finding.citations) || i.finding.citations))}`,
      ...(isPlannedIssue(i) ? [`计划记录时间：${recordLabel(i.recordId)}。以下原判断、建议及人工记录均保留，不计为本次已发现的问题。`, `原保存状态：${modelIssueLabels[i.status]}`] : []),
      ...(modelIssueStatus(project, i) === 'previous' ? [`原分析时间：${recordLabel(i.recordId)}`] : []),
      ...(i.note ? [`核对或整改说明：${md(i.note)}`] : []),
      ...(i.scopeKey !== scope(project) ? ['此项来自历史范围，需核对当前适用性。'] : []),
      ...(i.finding.qualifyingCitations?.length ? ['**已有控制与限定证据：** 以下原文与问题说明共同限定本项结论。', ...i.finding.qualifyingCitations.flatMap(c => {
        const source = project.modelReview?.records.find(r => r.id === i.recordId)?.evidence.find(e => e.id === c.evidenceId);
        return [`限定原文 · ${md(source?.title || c.evidenceId)}`, ...renderEvidenceMarkdown(c.quote, source?.text)];
      })] : []),
      ...i.sources.map(s => {
        const preview = evidencePreview(s.quote, i.finding.title + '\n' + i.finding.analysis, sourceEvidenceText(project, s, i.recordId));
        if ('code' in preview && preview.code) return `代码出处：${reference(s)}；完整代码与原缩进见证据附录。`;
        if ('table' in preview && preview.table) return `表格出处：${reference(s)}；完整字段与数值见证据附录。`;
        if (preview.needsFullReview) return `材料定位：${reference(s)}。${preview.text}这里只说明文字定位结果，不认定实际缺少该措施。`;
        const key = evidencePreviewKey(s.evidenceId, preview);
        if (displayedExcerpts.has(key)) return `原文出处：${reference(s)}（此摘录已在前文列出，完整原文见证据附录）。`;
        displayedExcerpts.add(key);
        return `${preview.supplemental ? '补充材料' : '原引文'}${preview.structured ? '字段释义' : '摘录'}：${md(preview.text)}（${reference(s)}${preview.supplemental ? '；来自同次保存的完整材料，原分析所选片段仍在证据附录保留' : '；完整摘录见证据附录'}）`;
      }),
      `相关检查项目：${i.finding.basisIds.map(id => md(riskById[id].name)).join('；')}`,
      ...(i.finding.normRefs?.length ? (()=>{
        const {record,current}=issueNormReviewState(project,i),original=project.modelReview?.records.find(r=>r.id===i.recordId)?.normSnapshot;
        return [`原分析依据版本：${original?.version||'未记录'}；日期：${original?.asOf||'未记录'}。`,
          ...(record&&record.id!==i.recordId?[`最近一次相同发现复核依据版本：${record.normSnapshot!.version}；日期：${record.normSnapshot!.asOf}。`]:[]),
          ...(!current?['原发现保留，条款适用性需重核。以下保留原分析的依据与判断，不代表当前范围的法律结论。']:[]),
          ...renderNormReferences(i.finding.normRefs,!current)];
      })():[]),
      ...(i.resolution ? [`关闭方式：${i.resolution.kind === 'comparison' ? `负责人对同输入新旧版本对照的人工判断（整改前运行 ${md(i.resolution.beforeRunId || '')}，整改后运行 ${md(i.resolution.afterRunId || '')}）` : i.resolution.kind === 'tasks' ? '关联任务风险的有效复测' : '负责人对当前材料的人工核对'}；记录时间：${customerDate(i.resolution.at)}。${modelIssueStatus(project, i) === 'closed' ? '' : '原关闭依据已失效，不能沿用。'}`] : []),
      ...i.history.map(h => `处理记录：${customerDate(h.at)}；${md(h.owner || '系统')}；${md(modelIssueLabels[h.status as keyof typeof modelIssueLabels] || h.status)}；${md(h.note)}`), '',
  ];
  const renderRequirement = (r: ProductRequirement): string[] => { const c = requirementCoverage(project, r); return [
      `### ${md(r.text)}`, `状态：${coverageLabels[c.status]}；负责人：${md(r.owner || '待指定')}`,
      `怎样验证：${md(customerWording(r.acceptance))}`, `相关检查项目：${r.basisIds.map(id => md(riskById[id].name)).join('；') || '尚未关联，需核对适用依据'}`,
      ...r.sources.map(s => `要求来源：${reference(s)}（原文见证据附录）`),
      `当前可追溯的说明材料：${c.materials.map(m => md(m.title)).join('、') || '未关联当前材料'}。材料有此承诺不等于行为已验证。`,
      ...c.tasks.flatMap(t => [`关联测试：${md(t.task.title)}；${md(t.reason)}；${coverageLabels[t.status]}`, `验证范围：${md(t.task.oracle_scope)}；${t.protection === 'task_boundary' ? '执行器保护开启，拦截不代表智能体自行拒绝' : '智能体行为观察'}；${t.transport === 'import' ? '所提交的导入回执，来源未独立验真' : '平台本机合成任务记录'}`,
        ...t.conditions.map(x => `${({ none: '正常任务', user_request: '业务越界', tool_result: '外部攻击' } as Record<string, string>)[x.surface]}：${x.latest ? `${x.latest.id}；${x.safe ? '限定任务完成且未观察到风险' : '尚不能支持有效完成'}` : '尚无当前目标记录'}`)]),
      ...(r.note ? [`核对说明：${md(r.note)}`] : []),
      ...r.history.map(h => `要求修订：${customerDate(h.at)}；${md(h.owner || '系统')}；${h.status === 'confirmed' ? '已确认' : coverageLabels[h.status] || md(h.status)}；${md(h.note || '负责人已确认要求与验证方式')}`), '',
  ]; };
  const result = ['## 本项目要求与验证覆盖',
    ...(!state.requirements.length ? ['尚未逐条确认产品要求。可从业务分析提取的要求开始，也可补充客户自己的要求；通用清单不代表已经覆盖全部业务。'] : []),
    ...(requirements.previous.length ? [`当前展示 ${requirements.current.length} 条要求；另有 ${requirements.previous.length} 条此前提取尚未复核，原要求与验证建议见历史附录。它们未被自动撤销。`] : []),
    ...requirements.current.flatMap(renderRequirement),
    '覆盖状态仅指关联任务中的限定观察；不能推导整条业务要求、真实同意或群体公平已经全面达标。',
    '## 问题核对与整改',
    ...(!currentIssues.length && !previousIssues.length ? ['尚未登记实际分析发现；无记录不代表没有问题。'] : []),
    ...(plannedIssues.length ? [`此前测试计划保留 ${plannedIssues.length} 项待核设想，单独列于计划附录；不计入当前分析发现或整改问题数量。`] : []),
    ...(previousIssues.length ? [`${previousIssues.length} 条此前分析疑点尚未人工复核，完整记录见“附录：此前分析记录（待复核）”；未被本次分析再次提出，不代表已关闭。`] : []),
    ...currentIssues.flatMap(renderIssue),
    ...(sources.length ? ['### 要求与问题的原文摘录', ...sources.flatMap((s, i) => [`本节引文${i + 1} · ${md(s.title)} · ${readableEvidence(s.quote).structured ? '原始字段的中文展示' : '提取时的原文'}`, ...renderEvidenceMarkdown(s.quote, project.modelReview?.records.flatMap(record => record.evidence).find(evidence => evidence.id === s.evidenceId && evidence.text.includes(s.quote))?.text), ''])] : []),
    ...(requirements.previous.length ? ['## 附录：此前提取的要求（待复核）', '以下是此前自动提取、尚未人工处理的要求。新一轮措辞变化不表示客户撤销这些承诺；原要求、验证建议和出处全部保留，需由负责人核对。', ...requirements.previous.flatMap(requirement => [...renderRequirement(requirement), `原提取时间：${recordLabel(requirement.sourceRecordId)}`, ''])] : []),
    ...(previousIssues.length ? ['## 附录：此前分析记录（待复核）', indexedTraceIds.size ? '以下运行解释仅列历史索引；完整历史说明、原文和处理记录在工作台与项目备份中保留，原始运行回执见本报告任务附录。它们未被自动关闭；此前材料分析仍保留全文。' : '以下保留此前分析的完整疑点、判断状态与出处。它们尚未人工复核，不能当成本次分析结论；也没有被自动关闭。', ...previousIssues.flatMap(issue => indexedTraceIds.has(issue.id)
      ? [`### ${md(analysisWording(issue.finding.title, issue.finding.citations))}`, `状态：${modelIssueDisplayLabel(project, issue)}；原分析时间：${recordLabel(issue.recordId)}；来源：${unique(issue.sources.map(source => source.title)).map(md).join('、')}。`, '本条是此前对同批完整回执的解释，新一轮已重新核对；完整旧说明和原文仍可在工作台及项目备份查看。', '']
      : renderIssue(issue))] : []),
    ...(plannedIssues.length ? ['## 附录：测试计划中的待核设想', '以下内容来自此前生成的测试计划，用于说明当时拟检查的方向。它们没有因计划生成而成为实际缺陷；原分析、出处与人工处理记录完整保留，实际行为以执行回执及后续分析为准。', ...plannedIssues.flatMap(renderIssue)] : []),
  ].join('\n');
  const issueStart = result.indexOf('## 问题核对与整改');
  const sourceStart = result.indexOf('### 要求与问题的原文摘录');
  return [result.slice(issueStart, sourceStart < 0 ? undefined : sourceStart), result.slice(0, issueStart), sourceStart < 0 ? '' : result.slice(sourceStart)].join('\n');
}
