import type { NormEntry, NormStatus } from "./knowledge.ts";

export type DirectoryScope = "national" | "local" | "international";
export type DirectoryVerification = NonNullable<NormEntry["verification"]> | "legacy";
export type NormDirectoryFilters = {
  query: string;
  scope: DirectoryScope | "";
  nature: NormStatus | "";
  year: string;
  verification: DirectoryVerification | "";
};

export const emptyDirectoryFilters: NormDirectoryFilters = { query: "", scope: "", nature: "", year: "", verification: "" };
export const directoryScopeLabels: Record<DirectoryScope, string> = { national: "全国", local: "地方", international: "国际与境外" };
export const directoryVerificationLabels: Record<DirectoryVerification, string> = {
  full_text: "已核验相关正文", metadata: "已核验来源信息，条款待核", pending: "来源或效力待核", legacy: "既有目录，条款待核",
};

// This is an editorial collection category, not a decision about legal applicability.
export function directoryScope(entry: NormEntry): DirectoryScope {
  if (entry.id.startsWith("LOCAL-") || entry.jurisdictions?.some(region => region.startsWith("CN-"))) return "local";
  if (entry.id.startsWith("INT-") || entry.id.startsWith("PAI-") || entry.status === "国际文件" || entry.status === "国际标准" || entry.jurisdictions?.some(region => region !== "CN")) return "international";
  return "national";
}

export const directoryVerification = (entry: NormEntry): DirectoryVerification => entry.verification || "legacy";
export const directoryYear = (entry: NormEntry): string => (entry.published || entry.issued).match(/(?:19|20)\d{2}/)?.[0] || "未标注年份";
export const directoryArticles = (entry: NormEntry) => entry.verification === "full_text" ? entry.articles || [] : [];
const normalize = (value: string) => value.normalize("NFKC").toLocaleLowerCase();

export function filterNormDirectory(entries: readonly NormEntry[], filters: NormDirectoryFilters): NormEntry[] {
  const terms = normalize(filters.query).trim().split(/\s+/).filter(Boolean);
  return entries.filter(entry => {
    if (filters.scope && directoryScope(entry) !== filters.scope) return false;
    if (filters.nature && entry.status !== filters.nature) return false;
    if (filters.year && directoryYear(entry) !== filters.year) return false;
    if (filters.verification && directoryVerification(entry) !== filters.verification) return false;
    if (!terms.length) return true;
    const searchable = normalize([entry.id, entry.title, entry.publisher, entry.documentNumber || "", entry.useFor,
      ...directoryArticles(entry).flatMap(article => [article.ref, article.requirement]),
    ].join(" "));
    return terms.every(term => searchable.includes(term));
  });
}
