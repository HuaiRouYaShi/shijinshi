import type { DemoProject } from "./platform-demo";
import { riskById } from "./knowledge.ts";
export type PlatformRule = {
  id: string; title: string; platform: string; source: string; version: string; effectiveDate: string;
  requirement: string; riskIds: string[]; owner: string; createdAt: string; supersededBy?: string;
  review?: { status: "supported" | "gap"; note: string; evidenceIds: string[]; contextKey: string; at: string };
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const nonempty = (v: unknown, max = 2000): v is string => typeof v === "string" && !!v.trim() && v.length <= max;
export const localCalendarDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function readPlatformRules(value: unknown): PlatformRule[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 100) return null;
  for (const r of value) {
    if (!object(r) || !["id", "title", "platform", "source", "version", "owner", "createdAt"].every((k) => nonempty(r[k])) || !nonempty(r.requirement, 10000) || typeof r.effectiveDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.effectiveDate) || (!Number.isFinite(Date.parse(r.effectiveDate)) || new Date(r.effectiveDate).toISOString().slice(0, 10) !== r.effectiveDate) || !Number.isFinite(Date.parse(String(r.createdAt))) || !Array.isArray(r.riskIds) || !r.riskIds.length || !r.riskIds.every((id) => typeof id === "string" && riskById[id]) || (r.supersededBy !== undefined && !nonempty(r.supersededBy))) return null;
    if (r.review !== undefined && (!object(r.review) || !["supported", "gap"].includes(String(r.review.status)) || !nonempty(r.review.note, 4000) || !nonempty(r.review.contextKey, 100000) || !nonempty(r.review.at) || !Array.isArray(r.review.evidenceIds) || !r.review.evidenceIds.every((id) => nonempty(id)) || (r.review.status === "supported" && !r.review.evidenceIds.length))) return null;
  }
  if (new Set(value.map((r) => r.id)).size !== value.length) return null;
  const byId = new Map(value.map((r) => [r.id, r]));
  for (const r of value) {
    const seen = new Set([r.id]); let next = r.supersededBy;
    while (next) { if (seen.has(next) || !byId.has(next)) return null; seen.add(next); next = byId.get(next).supersededBy; }
  }
  return structuredClone(value) as PlatformRule[];
}
export const activePlatformRules = (p: DemoProject, date = localCalendarDate()) => (p.platformRules || []).filter((r) => r.effectiveDate <= date && (!r.supersededBy || (p.platformRules || []).some((next) => next.id === r.supersededBy && next.effectiveDate > date)));
export const platformRuleFacts = (p: DemoProject) => activePlatformRules(p).map(({ id, title, platform, source, version, effectiveDate, requirement, riskIds }) => ({ id, title, platform, source, version, effectiveDate, requirement, riskIds }));
export function platformRuleStatus(rule: PlatformRule, p: DemoProject, contextKey: string) {
  const v = rule.review;
  if (!v) return "pending";
  if (v.contextKey !== contextKey || v.evidenceIds.some((id) => !(p.evidenceReview?.materials || []).some((m) => m.id === id && !m.supersededBy && m.contextKey === contextKey))) return "stale";
  return v.status;
}
export const platformRuleStatusLabel = (status: string) => ({ supported: "人工已核对材料", gap: "存在缺口", pending: "待核对", stale: "依据已变化，需复核" }[status] || status);
