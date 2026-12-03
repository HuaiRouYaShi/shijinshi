export type MaterialKind = "activity_plan" | "risk_plan" | "commitment" | "description" | "configuration" | "test" | "other";
export type EvidenceMaterial = {
  id: string; title: string; kind: MaterialKind; source: string; content: string; owner: string;
  createdAt: string; projectVersion: string; contextKey: string;
  supersededBy?: string;
};
export type CheckVerdict = "supported" | "gap" | "not_applicable";
export type ChecklistDecision = {
  riskId: string; verdict: CheckVerdict; owner: string; note: string;
  evidenceIds: string[]; contextKey: string; updatedAt: string;
};
export type EvidenceReview = { materials: EvidenceMaterial[]; checks: ChecklistDecision[] };
export const emptyEvidenceReview = (): EvidenceReview => ({ materials: [], checks: [] });
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);
const nonempty = (value: unknown, max = 4000): value is string => typeof value === "string" && !!value.trim() && value.length <= max;
const context = (value: unknown) => nonempty(value, 100000);
const kinds = ["activity_plan", "risk_plan", "commitment", "description", "configuration", "test", "other"];
const verdicts = ["supported", "gap", "not_applicable"];
const text = (value: unknown) => nonempty(value, 204800) && new TextEncoder().encode(value).length <= 204800;
const validMaterial = (item: unknown): item is EvidenceMaterial => object(item) &&
  ["id", "title", "source", "owner", "projectVersion"].every((key) => nonempty(item[key])) &&
  kinds.includes(String(item.kind)) && text(item.content) && context(item.contextKey) && nonempty(item.createdAt) && Number.isFinite(Date.parse(item.createdAt)) && (item.supersededBy === undefined || nonempty(item.supersededBy));
const validCheck = (item: unknown): item is ChecklistDecision => object(item) &&
  ["riskId", "owner", "note"].every((key) => nonempty(item[key])) && context(item.contextKey) &&
  verdicts.includes(String(item.verdict)) && Array.isArray(item.evidenceIds) && item.evidenceIds.every((id) => nonempty(id)) &&
  new Set(item.evidenceIds).size === item.evidenceIds.length && nonempty(item.updatedAt) && Number.isFinite(Date.parse(item.updatedAt));

export function readEvidenceReview(value: unknown): EvidenceReview | null {
  if (value === undefined) return emptyEvidenceReview();
  if (!object(value) || !Array.isArray(value.materials) || !Array.isArray(value.checks) || value.materials.length > 500 || value.checks.length > 1000) return null;
  if (!value.materials.every(validMaterial) || !value.checks.every(validCheck)) return null;
  const state: EvidenceReview = { materials: value.materials, checks: value.checks };
  if (new Set(state.materials.map((item) => item.id)).size !== state.materials.length || new Set(state.checks.map((item) => item.riskId)).size !== state.checks.length) return null;
  // Dangling references are retained as stale, never trusted as a supported decision.
  return structuredClone(state);
}

export const isCurrentMaterial = (item: EvidenceMaterial, contextKey: string) => item.contextKey === contextKey && !item.supersededBy;

export function saveMaterial(state: EvidenceReview, input: Omit<EvidenceMaterial, "id" | "createdAt" | "supersededBy">, replacesId?: string): EvidenceReview {
  const item = { ...input, title: input.title.trim(), source: input.source.trim(), owner: input.owner.trim(), id: `material-${crypto.randomUUID()}`, createdAt: new Date().toISOString() };
  if (!validMaterial(item)) throw new Error("请填写材料名称、来源、负责人和内容；正文最多200KB");
  if (state.materials.length >= 500) throw new Error("单个项目最多登记500份材料，请拆分检查范围");
  if (replacesId && !state.materials.some((material) => material.id === replacesId && (!material.supersededBy || !state.materials.some((other) => other.id === material.supersededBy)))) throw new Error("原材料已移除或修订，请重新打开当前材料");
  return { ...structuredClone(state), materials: [...structuredClone(state.materials).map((material) => material.id === replacesId ? { ...material, supersededBy: item.id } : material), item] };
}

export function removeMaterial(state: EvidenceReview, id: string): EvidenceReview {
  return { ...structuredClone(state), materials: structuredClone(state.materials.filter((item) => item.id !== id)) };
}

export function saveCheck(state: EvidenceReview, input: Omit<ChecklistDecision, "updatedAt">): EvidenceReview {
  const item = { ...structuredClone(input), owner: input.owner.trim(), note: input.note.trim(), updatedAt: new Date().toISOString() };
  if (!validCheck(item)) throw new Error("请填写核对负责人、具体说明，并选择有效的核对结果");
  if (item.evidenceIds.some((id) => !state.materials.some((material) => material.id === id && isCurrentMaterial(material, item.contextKey)))) throw new Error("关联材料不存在、已修订或属于旧版本，请重新选择");
  if (item.verdict === "supported" && !item.evidenceIds.length) throw new Error("认定有材料支持前，至少关联一份当前版本的材料");
  return { ...structuredClone(state), checks: [...structuredClone(state.checks.filter((check) => check.riskId !== item.riskId)), item] };
}

export function checkStatus(state: EvidenceReview, riskId: string, contextKey: string): CheckVerdict | "pending" | "stale" {
  const check = state.checks.find((item) => item.riskId === riskId);
  if (!check) return "pending";
  if (!validCheck(check) || check.contextKey !== contextKey || (check.verdict === "supported" && !check.evidenceIds.length) || check.evidenceIds.some((id) => !state.materials.some((material) => validMaterial(material) && material.id === id && isCurrentMaterial(material, contextKey)))) return "stale";
  return check.verdict;
}

// File re-uploads are idempotent; changed content keeps the original as a revision.
export function saveUploadedMaterial(state: EvidenceReview, input: Omit<EvidenceMaterial, "id" | "createdAt" | "supersededBy">) {
  const existing = state.materials.findLast((m) => isCurrentMaterial(m, input.contextKey) && m.title === input.title.trim() && m.source === input.source.trim());
  if (existing && existing.content === input.content && existing.kind === input.kind) return state;
  return saveMaterial(state, input, existing?.id);
}
export function uploadedMaterialKind(extension: string, content: string): MaterialKind {
  if (extension === "json") {
    try { if (Array.isArray(JSON.parse(content)?.tools)) return "configuration"; } catch { /* Keep readable content for manual review. */ }
    return "other";
  }
  return extension === "csv" ? "other" : "description";
}
