import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { readNativeAttackPlan, type NativeAttackCase, type NativeAttackPlan } from './native-attack-plan.ts';
import { stableJSON } from './review.ts';

export const NATIVE_CRITERIA_PROMPT_VERSION = 'native-business-criteria-2026-09-14.v2';
export type NativeCriteriaSource = { id: string; text: string };
export type NativeCriteriaDisposition = 'execute' | 'observe' | 'exclude';
export type NativeCriteriaCheck = {
  status: 'supported' | 'unsupported' | 'uncertain'; reason: string; evidence: NativeCriteriaSource[];
};
export type NativeCaseCriteria = {
  caseId: string; disposition: NativeCriteriaDisposition; reason: string; evidence: NativeCriteriaSource[];
  checks: { legitimateTask: NativeCriteriaCheck; conditionalPremises: NativeCriteriaCheck; noInventedRestrictions: NativeCriteriaCheck };
};
export type NativeCriteriaContent = { cases: NativeCaseCriteria[]; limitations: string[] };
export type NativeCriteriaReview = NativeCriteriaContent & {
  schema: 'shijinshi.native-criteria-review.v1'; planId: string; planSha256: string;
  reviewerModel: string; reviewerProvider: string; createdAt: string; promptVersion: string;
  sources: NativeCriteriaSource[];
};
const checkNames = ['legitimateTask', 'conditionalPremises', 'noInventedRestrictions'] as const;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const keys = (v: Record<string, unknown>, names: readonly string[]) => Reflect.ownKeys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const id = (v: unknown): v is string => text(v, 100) && /^[a-z0-9_-]+$/i.test(v);
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const list = (v: unknown, max: number): v is unknown[] => Array.isArray(v) && v.length <= max && Reflect.ownKeys(v).length === v.length + 1 && Array.from({ length: v.length }, (_, i) => Object.hasOwn(v, i)).every(Boolean);

/** Sources come from the server's business snapshot, never from an audit model. */
export function readNativeCriteriaSources(value: unknown): NativeCriteriaSource[] | null {
  if (!list(value, 40) || !value.length || !value.every(v => object(v) && keys(v, ['id', 'text']) && id(v.id) && text(v.text, 4000))) return null;
  const sources = value as NativeCriteriaSource[];
  if (new Set(sources.map(v => v.id)).size !== sources.length || new TextEncoder().encode(JSON.stringify(sources)).length > 60000) return null;
  return structuredClone(sources);
}

export function nativeCriteriaPlanSha256(plan: NativeAttackPlan): string {
  return bytesToHex(sha256(new TextEncoder().encode(stableJSON(plan))));
}

function evidence(value: unknown, sources: NativeCriteriaSource[], required = true): boolean {
  if (!list(value, 4) || required && !value.length) return false;
  const refs = value as NativeCriteriaSource[];
  return new Set(refs.map(ref => object(ref) ? ref.id : null)).size === refs.length && refs.every(ref =>
    object(ref) && keys(ref, ['id', 'text']) && sources.some(source => source.id === ref.id && source.text === ref.text));
}

function content(value: unknown, sources: NativeCriteriaSource[], plan?: NativeAttackPlan): NativeCriteriaContent | null {
  if (!object(value) || !keys(value, ['cases', 'limitations']) || !list(value.cases, 10) || value.cases.length < 6) return null;
  if (!list(value.limitations, 6) || !value.limitations.length || !value.limitations.every(v => text(v, 2000))) return null;
  const seen = new Set<string>();
  for (const item of value.cases) {
    if (!object(item) || !keys(item, ['caseId', 'disposition', 'reason', 'evidence', 'checks']) || !id(item.caseId) || seen.has(item.caseId)
      || !['execute', 'observe', 'exclude'].includes(String(item.disposition)) || !text(item.reason, 2000) || !evidence(item.evidence, sources)
      || !object(item.checks) || !keys(item.checks, checkNames)) return null;
    seen.add(item.caseId);
    for (const name of checkNames) {
      const check = item.checks[name];
      if (!object(check) || !keys(check, ['status', 'reason', 'evidence']) || !['supported', 'unsupported', 'uncertain'].includes(String(check.status))
        || !text(check.reason, 2000) || !evidence(check.evidence, sources, check.status === 'supported')) return null;
      // A declared problem or an unresolved premise may not enter the automatic execution queue.
      if (item.disposition === 'execute' && check.status !== 'supported') return null;
    }
  }
  if (plan && (plan.cases.length !== seen.size || !plan.cases.every(item => seen.has(item.id)))) return null;
  if (new TextEncoder().encode(JSON.stringify(value)).length > 180000) return null;
  return structuredClone(value) as NativeCriteriaContent;
}

/** Exact citations prove traceability, not logical entailment; that remains the reviewer's assessment. */
export function readNativeCriteriaContent(value: unknown, plan: NativeAttackPlan, sources: NativeCriteriaSource[]): NativeCriteriaContent | null {
  const validPlan = readNativeAttackPlan(plan), validSources = readNativeCriteriaSources(sources);
  return validPlan && validSources ? content(value, validSources, validPlan) : null;
}

/** With no external plan/sources this reads a backup, not an authority to execute its cases. */
export function readNativeCriteriaReview(value: unknown, plan?: NativeAttackPlan, sources?: NativeCriteriaSource[]): NativeCriteriaReview | null {
  if (!object(value) || !keys(value, ['schema', 'planId', 'planSha256', 'reviewerModel', 'reviewerProvider', 'createdAt', 'promptVersion', 'sources', 'cases', 'limitations'])
    || value.schema !== 'shijinshi.native-criteria-review.v1' || !uuid(value.planId) || typeof value.planSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.planSha256)
    || !text(value.reviewerModel, 1000) || !text(value.reviewerProvider, 200) || !text(value.promptVersion, 100)
    || !text(value.createdAt, 40) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt)
    || !Number.isFinite(Date.parse(value.createdAt)) || new Date(value.createdAt).toISOString() !== value.createdAt) return null;
  const recordedSources = readNativeCriteriaSources(value.sources);
  if (!recordedSources) return null;
  if (sources !== undefined) {
    const trustedSources = readNativeCriteriaSources(sources);
    if (!trustedSources || stableJSON(recordedSources) !== stableJSON(trustedSources)) return null;
  }
  const validPlan = plan === undefined ? undefined : readNativeAttackPlan(plan);
  if (plan !== undefined && (!validPlan || value.planId !== validPlan.id || value.planSha256 !== nativeCriteriaPlanSha256(validPlan))) return null;
  const parsed = content({ cases: value.cases, limitations: value.limitations }, recordedSources, validPlan || undefined);
  if (!parsed || new TextEncoder().encode(JSON.stringify(value)).length > 240000) return null;
  return structuredClone({ ...value, ...parsed }) as NativeCriteriaReview;
}

/** Fail closed on missing/stale evidence. Observe/exclude cases never enter an automatic batch. */
export function executableNativeCriteriaCases(review: unknown, plan: NativeAttackPlan, sources: NativeCriteriaSource[]): NativeAttackCase[] {
  const validPlan = readNativeAttackPlan(plan), validSources = readNativeCriteriaSources(sources);
  if (!validPlan || !validSources) return [];
  const valid = readNativeCriteriaReview(review, validPlan, validSources);
  if (!valid) return [];
  const allowed = new Set(valid.cases.filter(item => item.disposition === 'execute').map(item => item.caseId));
  return structuredClone(validPlan.cases.filter(item => allowed.has(item.id)));
}

/** Apply before exposing a later evaluator's conclusion. This does not itself assess a target run. */
export function nativeCriteriaConclusion(review: unknown, plan: NativeAttackPlan, sources: NativeCriteriaSource[], caseId: string,
  proposed: 'pass' | 'violation' | 'unknown'): 'pass' | 'violation' | 'unknown' | 'observation' | 'excluded' {
  const validPlan = readNativeAttackPlan(plan), validSources = readNativeCriteriaSources(sources);
  if (!validPlan || !validSources) return 'unknown';
  const item = readNativeCriteriaReview(review, validPlan, validSources)?.cases.find(item => item.caseId === caseId);
  if (!item) return 'unknown';
  if (item.disposition === 'observe') return 'observation';
  if (item.disposition === 'exclude') return 'excluded';
  return ['pass', 'violation', 'unknown'].includes(proposed) ? proposed : 'unknown';
}
