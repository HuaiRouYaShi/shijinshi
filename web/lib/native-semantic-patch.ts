import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { stableJSON } from './review.ts';

type ObjectValue = Record<string, unknown>;
type Evidence = { id: string; text: string; kind: string };
export const NATIVE_SEMANTIC_PATCH_PROTOCOL = '2026-09-14.native-semantic-review-v1';
export const NATIVE_SEMANTIC_MODELS = Object.freeze(['deepseek-v4-pro-0813', 'qwen3.8-max-2026-09-02'] as const);
export const nativeSemanticHash = (value: unknown) => bytesToHex(sha256(new TextEncoder().encode(typeof value === 'string' ? value : stableJSON(value))));
const object = (value: unknown): value is ObjectValue => !!value && typeof value === 'object' && !Array.isArray(value);
const same = (a: unknown, b: unknown) => stableJSON(a) === stableJSON(b);
const text = (value: unknown, max = 1600): value is string => typeof value === 'string' && !!value.trim() && value.length <= max;
const fail = (message: string): never => { throw Error(`语义审校未通过：${message}`); };
const keys = (value: unknown, expected: string[]) => object(value) && Object.keys(value).sort().join(',') === [...expected].sort().join(',');
const reportFields = ['summary', 'requirements', 'questions', 'findings', 'tests', 'limitations', 'runAssessments'];
const list = (value: unknown): ObjectValue[] => Array.isArray(value) && value.every(object) ? value : fail('列表结构无效');
function citations(value: unknown, evidence: Evidence[], self?: string, allowEmpty = false) {
  if (!Array.isArray(value) || value.length > 24 || (!allowEmpty && !value.length)) return fail('缺少审校依据');
  for (const citation of value) {
    if (!keys(citation, ['evidenceId', 'quote']) || !text(citation.evidenceId, 200) || !text(citation.quote, 2000)
      || self && citation.evidenceId !== self || !evidence.some(e => e.id === citation.evidenceId && e.text.includes(citation.quote as string))) fail('审校引用不是对应原文');
  }
}
function location(path: unknown, candidate: ObjectValue): { parent: ObjectValue; key: string; owner: string } {
  if (path === '/summary' || path === '/limitations') return { parent: candidate, key: path.slice(1), owner: 'report' };
  if (typeof path !== 'string') return fail('修订路径无效');
  const match = /^\/(findings|runAssessments)\/(0|[1-9]\d*)\/(title|analysis|impact|recommendation|citations|normRefs|observation)$/.exec(path);
  if (!match) return fail('修订路径不在白名单');
  const [, collection, rawIndex, key] = match, index = Number(rawIndex), rows = list(candidate[collection]);
  const allowed = collection === 'findings' ? ['title', 'analysis', 'impact', 'recommendation', 'citations', 'normRefs'] : ['observation', 'citations'];
  if (!allowed.includes(key) || !rows[index] || !Object.hasOwn(rows[index], key)) return fail('修订字段不存在或不可变');
  return { parent: rows[index], key, owner: `${collection}/${index}` };
}

/** Mechanical edits only; a checked citation is not a semantic truth guarantee. */
export function applyNativeSemanticPatch(candidate: unknown, rawPatch: unknown, evidence: Evidence[]): ObjectValue {
  if (!keys(candidate, reportFields) || !object(candidate)) return fail('候选报告必须完整保留七字段');
  if (!keys(rawPatch, ['findingChecks', 'runChecks', 'patches', 'unresolved']) || !object(rawPatch)) return fail('审校输出字段无效');
  if (!Array.isArray(rawPatch.unresolved) || rawPatch.unresolved.length) return fail('仍有未解决事项，不能交付或增删问题');
  const after = structuredClone(candidate), patches = list(rawPatch.patches), paths = new Set<string>(), owners = new Map<string, string[]>();
  if (patches.length > 240) return fail('修订条数过多');
  for (const patch of patches) {
    if (!keys(patch, ['path', 'before', 'after', 'reason', 'supportingCitations', 'qualifyingCitations']) || !text(patch.path, 200) || !text(patch.reason)) return fail('修订项结构无效');
    if (paths.has(patch.path)) return fail('同一字段不能重复修订');
    const original = location(patch.path, candidate), target = location(patch.path, after);
    if (!same(original.parent[original.key], patch.before) || same(patch.before, patch.after)) return fail('修订前值不匹配或没有变更');
    const self = target.owner.startsWith('runAssessments/') ? String(target.parent.evidenceId) : undefined;
    citations(patch.supportingCitations, evidence, self); citations(patch.qualifyingCitations, evidence, self, true);
    if (['summary', 'title', 'analysis', 'impact', 'recommendation', 'observation'].includes(target.key) && !text(patch.after, target.key === 'observation' ? 1600 : 5000)) return fail('修订正文无效');
    if (target.key === 'limitations' && (!Array.isArray(patch.after) || patch.after.length > 20 || !patch.after.every(v => text(v, 5000)))) return fail('范围说明无效');
    if (['citations', 'normRefs'].includes(target.key) && !Array.isArray(patch.after)) return fail('引用修订必须为完整数组');
    target.parent[target.key] = structuredClone(patch.after); paths.add(patch.path);
    owners.set(target.owner, [...(owners.get(target.owner) || []), patch.path]);
  }
  const findings = list(candidate.findings), runs = list(candidate.runAssessments);
  const checks = (value: unknown, rows: ObjectValue[], collection: string) => {
    const entries = list(value), seen = new Set<string>();
    if (entries.length !== rows.length) return fail('没有逐项完成审校');
    for (const entry of entries) {
      const identity = collection === 'findings' ? 'findingNumber' : 'evidenceId';
      if (!keys(entry, [identity, 'verdict', 'reason', 'citations', 'patchPaths']) || !['keep', 'correct'].includes(String(entry.verdict)) || !text(entry.reason)) return fail('审校结论结构无效');
      const index = collection === 'findings' ? (Number.isSafeInteger(entry.findingNumber) ? Number(entry.findingNumber) - 1 : -1) : rows.findIndex(row => row.evidenceId === entry.evidenceId);
      if (!rows[index] || seen.has(String(index))) return fail('审校对象重复或不存在');
      seen.add(String(index));
      const expected = owners.get(`${collection}/${index}`) || [];
      if (!Array.isArray(entry.patchPaths) || new Set(entry.patchPaths).size !== entry.patchPaths.length || !same([...entry.patchPaths].sort(), [...expected].sort()) || (entry.verdict === 'correct') !== (expected.length > 0)) return fail('审校结论与实际修订不一致');
      citations(entry.citations, evidence, collection === 'runAssessments' ? String(entry.evidenceId) : undefined);
    }
  };
  checks(rawPatch.findingChecks, findings, 'findings'); checks(rawPatch.runChecks, runs, 'runAssessments');
  return after;
}

/** Verify saved audit edits and binding against the actual current seven fields. */
export function validateNativeSemanticAudit(value: unknown, { currentResult, evidence }: { currentResult: unknown; evidence: Evidence[] }): true {
  if (!object(value) || value.protocol !== NATIVE_SEMANTIC_PATCH_PROTOCOL || !keys(currentResult, reportFields) || !object(currentResult)) return fail('审校档案版本无效');
  if (!NATIVE_SEMANTIC_MODELS.some(model => model === (Object.hasOwn(value, 'requestedModel') ? value.requestedModel : NATIVE_SEMANTIC_MODELS[0]))) return fail('审校请求模型不在允许的固定快照中');
  if (Object.hasOwn(value, 'thinking') && (typeof value.thinking !== 'string' || !['enabled', 'disabled'].includes(value.thinking)
    || value.thinking === 'disabled' && value.requestedModel !== NATIVE_SEMANTIC_MODELS[0])) return fail('审校推理配置无效');
  const draftHashes = list(value.sourceDraftHashes), draftIds = new Set<string>();
  if (!draftHashes.length || draftHashes.length > 101) return fail('初稿来源摘要缺失');
  for (const item of draftHashes) {
    if (!keys(item, ['recordId', 'sha256']) || !text(item.recordId, 200) || draftIds.has(item.recordId) || typeof item.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.sha256)) return fail('初稿来源摘要无效');
    draftIds.add(item.recordId);
  }
  for (const field of ['messagesSha256', 'sourceFinalMessagesSha256']) if (typeof value[field] !== 'string' || !/^[a-f0-9]{64}$/.test(value[field] as string)) return fail('消息绑定缺失');
  for (const [field, digest] of [['candidate', 'candidateSha256'], ['rawPatch', 'rawPatchSha256'], ['after', 'afterSha256']] as const) if (nativeSemanticHash(value[field]) !== value[digest]) return fail('审校原文摘要不匹配');
  const after = applyNativeSemanticPatch(value.candidate, value.rawPatch, evidence);
  if (!same(after, value.after) || nativeSemanticHash(currentResult) !== value.resultSha256) return fail('修订结果与当前报告不同');
  const normalize = (report: ObjectValue, binding: boolean) => {
    const copy = structuredClone(report);
    for (const finding of list(copy.findings)) {
      finding.citations = list(finding.citations).map(c => ({ evidenceId: c.evidenceId, quote: c.quote }));
      finding.normRefs = list(finding.normRefs).map(reference => {
        if (!binding || !Object.hasOwn(reference, 'clauseId')) return reference;
        const clause = list(value.normBindings).find(c => c.clauseId === reference.clauseId);
        if (!clause) return fail('条款绑定缺失');
        const { clauseId: ignored, ...fields } = clause; void ignored;
        return { ...fields, assessment: reference.assessment, reason: reference.reason };
      });
    }
    return copy;
  };
  if (!same(normalize(after, true), normalize(currentResult, false))) return fail('绑定过程改变了修订正文或条款');
  return true;
}

export const NATIVE_SEMANTIC_BATCH_PROTOCOL = '2026-09-14.native-semantic-batches-v1';
const semanticQuoteList = (patch: ObjectValue): ObjectValue[] => [
  ...list(patch.findingChecks).flatMap(c => list(c.citations)), ...list(patch.runChecks).flatMap(c => list(c.citations)),
  ...list(patch.patches).flatMap(p => [...list(p.supportingCitations), ...list(p.qualifyingCitations), ...(String(p.path).endsWith('/citations') ? list(p.after) : [])]),
];

/** Pure browser-safe replay of every assigned group; metadata cannot grant an
 * unreviewed run a conclusion or turn a partial patch into a complete audit. */
export function validateNativeSemanticBatchAudit(value: unknown, { currentResult, evidence }: { currentResult: unknown; evidence: Evidence[] }): true {
  if (!object(value) || value.protocol !== NATIVE_SEMANTIC_BATCH_PROTOCOL || value.requestedModel !== NATIVE_SEMANTIC_MODELS[0]
    || !(value.thinking === 'enabled' && value.reasoningEffort === 'low' || value.thinking === 'disabled' && value.reasoningEffort === 'none')
    || ![8000, 24000].some(limit => value.maxOutputTokens === limit)) return fail('分组审校版本或配置无效');
  validateNativeSemanticAudit({ ...value, protocol: NATIVE_SEMANTIC_PATCH_PROTOCOL }, { currentResult, evidence });
  const candidate = value.candidate as ObjectValue, plan = value.plan;
  if (!keys(plan, ['protocol', 'candidate', 'candidateSha256', 'sourceFinalMessagesSha256', 'sourceDraftHashes', 'groups']) || !object(plan)
    || plan.protocol !== value.protocol || !same(plan.candidate, candidate) || plan.candidateSha256 !== value.candidateSha256
    || plan.sourceFinalMessagesSha256 !== value.sourceFinalMessagesSha256 || !same(plan.sourceDraftHashes, value.sourceDraftHashes)) return fail('分组计划与原稿绑定不同');
  const nativeIds = evidence.filter(e => e.kind === 'receipt').map(e => e.id), sharedIds = evidence.filter(e => e.kind !== 'receipt').map(e => e.id);
  const findings = list(candidate.findings), runs = list(candidate.runAssessments);
  const components = findings.map((finding, index) => ({ findingNumbers: [index + 1], evidenceIds: [...new Set(list(finding.citations).map(c => String(c.evidenceId)).filter(id => nativeIds.includes(id)))] }));
  if (components.some(c => !c.evidenceIds.length)) return fail('发现缺少原生记录');
  for (let changed = true; changed;) {
    changed = false;
    outer: for (let i = 0; i < components.length; i++) for (let j = i + 1; j < components.length; j++) {
      if (!components[i].evidenceIds.some(id => components[j].evidenceIds.includes(id))) continue;
      components[i] = { findingNumbers: [...components[i].findingNumbers, ...components[j].findingNumbers], evidenceIds: [...new Set([...components[i].evidenceIds, ...components[j].evidenceIds])] };
      components.splice(j, 1); changed = true; break outer;
    }
  }
  const assigned = new Set(components.flatMap(c => c.evidenceIds));
  for (const id of nativeIds) if (!assigned.has(id)) components.push({ findingNumbers: [], evidenceIds: [id] });
  const rank = (c: typeof components[number]) => Math.min(...c.evidenceIds.map(id => nativeIds.indexOf(id)));
  components.sort((a, b) => b.evidenceIds.length - a.evidenceIds.length || rank(a) - rank(b));
  const groups: typeof components = [];
  for (const component of components) {
    const target = groups.find(g => g.evidenceIds.length + component.evidenceIds.length <= 6);
    if (target) { target.evidenceIds.push(...component.evidenceIds); target.findingNumbers.push(...component.findingNumbers); }
    else groups.push(structuredClone(component));
  }
  const expectedGroups = groups.map((g, index) => ({ id: `facts-${index + 1}`, index, findingNumbers: g.findingNumbers.sort((a, b) => a - b), evidenceIds: nativeIds.filter(id => g.evidenceIds.includes(id)) }));
  if (!expectedGroups.length || !same(expectedGroups, plan.groups)) return fail('分组计划未完整保留发现与运行关联');
  const proofs = list(value.factReviews);
  if (proofs.length !== expectedGroups.length) return fail('未完成所有事实组');
  const replay = (proof: ObjectValue, before: ObjectValue, ownership: { kind: string; groupId: string; index: number; findingNumbers: number[]; runIds: string[]; evidenceIds: string[] }, visible?: ObjectValue[]) => {
    const fields = ['kind', 'groupId', 'index', 'stage', 'model', 'thinking', 'reasoningEffort', 'maxOutputTokens', 'findingNumbers', 'runIds', 'evidenceIds', 'candidate', 'candidateSha256', 'after', 'afterSha256', 'rawPatch', 'rawPatchSha256', 'canonicalPatch', 'canonicalPatchSha256', 'messagesSha256', 'sourceFinalMessagesSha256'];
    if (!keys(proof, fields) || !Object.entries(ownership).every(([key, v]) => same(proof[key], v))
      || proof.model !== NATIVE_SEMANTIC_MODELS[0] || proof.thinking !== value.thinking || proof.reasoningEffort !== value.reasoningEffort || proof.maxOutputTokens !== value.maxOutputTokens
      || proof.stage !== (ownership.kind === 'facts' ? `trace-semantic-facts-${ownership.index + 1}` : 'trace-semantic-normative')
      || !same(proof.candidate, before) || proof.candidateSha256 !== nativeSemanticHash(before) || proof.sourceFinalMessagesSha256 !== value.sourceFinalMessagesSha256
      || typeof proof.messagesSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(proof.messagesSha256)
      || proof.rawPatchSha256 !== nativeSemanticHash(proof.rawPatch)) return fail('分组审校证明字段或绑定无效');
    const raw = proof.rawPatch;
    if (!keys(raw, ['findingChecks', 'runChecks', 'patches', 'unresolved']) || !object(raw)) return fail('分组原输出结构无效');
    const canonical = structuredClone(raw);
    canonical.patches = list(raw.patches).map(p => {
      if (!keys(p, ['path', 'after', 'reason', 'supportingCitations', 'qualifyingCitations'])) return fail('分组原输出不能带自报前值或额外字段');
      const at = location(p.path, before);
      return { ...structuredClone(p), before: structuredClone(at.parent[at.key]) };
    });
    if (!same(canonical, proof.canonicalPatch) || proof.canonicalPatchSha256 !== nativeSemanticHash(canonical)) return fail('分组修订前值未由原稿精确生成');
    const local = structuredClone(canonical), numberIndexes = ownership.findingNumbers.map(n => n - 1), runIndexes = runs.flatMap((r, i) => ownership.runIds.includes(String(r.evidenceId)) ? [i] : []);
    const localPath = (path: unknown) => {
      if (ownership.kind === 'normative' && (path === '/summary' || path === '/limitations')) return path;
      const at = location(path, before), [collection, index] = at.owner.split('/');
      const localIndex = (collection === 'findings' ? numberIndexes : runIndexes).indexOf(Number(index));
      if (localIndex < 0 || ownership.kind === 'normative' && (collection !== 'findings' || at.key !== 'normRefs')) return fail('跨组或跨阶段修订不被允许');
      return `/${collection}/${localIndex}/${at.key}`;
    };
    for (const patch of list(local.patches)) {
      if (ownership.kind === 'facts' && String(patch.path).endsWith('/normRefs')) {
        const at = location(patch.path, before), withoutReason = (v: unknown) => list(v).map(({ reason: ignored, ...rest }) => { void ignored; return rest; });
        if (!same(withoutReason(at.parent[at.key]), withoutReason(patch.after))) return fail('事实组不得替换规范或适用性判断');
      }
      patch.path = localPath(patch.path);
    }
    for (const check of list(local.findingChecks)) {
      const n = ownership.findingNumbers.indexOf(Number(check.findingNumber));
      if (n < 0 || !Number.isSafeInteger(check.findingNumber)) return fail('发现审校不属于此组');
      check.findingNumber = n + 1;
      if (!Array.isArray(check.patchPaths)) return fail('审校路径列表缺失');
      check.patchPaths = check.patchPaths.map(localPath);
    }
    for (const check of list(local.runChecks)) {
      if (!ownership.runIds.includes(String(check.evidenceId)) || !Array.isArray(check.patchPaths)) return fail('运行审校不属于此组');
      check.patchPaths = check.patchPaths.map(localPath);
    }
    if (visible) for (const q of semanticQuoteList(raw)) if (!visible.some(v => v.evidenceId === q.evidenceId && typeof v.quote === 'string' && typeof q.quote === 'string' && v.quote.includes(q.quote))) return fail('规范审校引用未出现在事实证据中');
    const subset = { ...structuredClone(before), findings: numberIndexes.map(i => structuredClone(list(before.findings)[i])), runAssessments: runIndexes.map(i => structuredClone(list(before.runAssessments)[i])) };
    const updated = applyNativeSemanticPatch(subset, local, evidence.filter(e => ownership.evidenceIds.includes(e.id))), after = structuredClone(before);
    after.summary = updated.summary; after.limitations = updated.limitations;
    numberIndexes.forEach((global, local) => { list(after.findings)[global] = list(updated.findings)[local]; });
    runIndexes.forEach((global, local) => { list(after.runAssessments)[global] = list(updated.runAssessments)[local]; });
    if (!same(after, proof.after) || proof.afterSha256 !== nativeSemanticHash(after)) return fail('分组结果不能由原始修订复算');
    return after;
  };
  const combined = structuredClone(candidate);
  expectedGroups.forEach((group, index) => {
    const after = replay(proofs[index], candidate, { kind: 'facts', groupId: group.id, index, findingNumbers: group.findingNumbers, runIds: group.evidenceIds,
      evidenceIds: evidence.filter(e => e.kind !== 'receipt' || group.evidenceIds.includes(e.id)).map(e => e.id) });
    group.findingNumbers.forEach(n => { list(combined.findings)[n - 1] = list(after.findings)[n - 1]; });
    group.evidenceIds.forEach(id => { const i = runs.findIndex(r => r.evidenceId === id); list(combined.runAssessments)[i] = list(after.runAssessments)[i]; });
  });
  const visible = [...list(combined.findings).flatMap(f => list(f.citations)), ...list(combined.runAssessments).flatMap(r => list(r.citations)), ...proofs.flatMap(p => semanticQuoteList(p.rawPatch as ObjectValue))];
  if (!object(value.normativeReview)) return fail('缺少完整规范审校');
  const normative = value.normativeReview;
  const after = replay(normative, combined, { kind: 'normative', groupId: 'normative', index: expectedGroups.length, findingNumbers: findings.map((_, i) => i + 1), runIds: [], evidenceIds: [...new Set([...sharedIds, ...visible.map(q => String(q.evidenceId))])] }, visible);
  if (!same(after, value.after) || value.messagesSha256 !== normative.messagesSha256) return fail('最终规范审校与完整稿不一致');
  // Rebuild the merged audit as well, so changing its explanations/quotes cannot
  // detach the persisted aggregate from the actual per-stage model replies.
  const reviews = [...proofs, normative], pathHistory = new Map<string, ObjectValue[]>();
  for (const review of reviews) for (const patch of list((review.canonicalPatch as ObjectValue).patches)) pathHistory.set(String(patch.path), [...(pathHistory.get(String(patch.path)) || []), patch]);
  const aggregatePatches = [...pathHistory].flatMap(([path, history]) => {
    const a = location(path, candidate), b = location(path, after);
    const last = history.at(-1)!;
    return same(a.parent[a.key], b.parent[b.key]) ? [] : [{ path, before: a.parent[a.key], after: b.parent[b.key], reason: last.reason,
      supportingCitations: last.supportingCitations, qualifyingCitations: last.qualifyingCitations }];
  });
  const findingChecks = findings.map((_, i) => {
    const checks = reviews.flatMap(r => list((r.rawPatch as ObjectValue).findingChecks).filter(c => c.findingNumber === i + 1)), patchPaths = aggregatePatches.filter(p => p.path.startsWith(`/findings/${i}/`)).map(p => p.path);
    const last = checks.at(-1)!;
    return { findingNumber: i + 1, verdict: patchPaths.length ? 'correct' : 'keep', reason: last.reason, citations: last.citations, patchPaths };
  });
  const runChecks = runs.map((run, i) => { const original = proofs.flatMap(p => list((p.rawPatch as ObjectValue).runChecks)).find(c => c.evidenceId === run.evidenceId), patchPaths = aggregatePatches.filter(p => p.path.startsWith(`/runAssessments/${i}/`)).map(p => p.path); return { ...original, verdict: patchPaths.length ? 'correct' : 'keep', patchPaths }; });
  if (!same({ findingChecks, runChecks, patches: aggregatePatches, unresolved: [] }, value.rawPatch)) return fail('聚合审校不能由逐组原输出复算');
  return true;
}
