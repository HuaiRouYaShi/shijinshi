// Compatibility with the platform's former code name. This is the only place in
// the website that knows the old names.
//
// Records written before the rename (project backups, episodes, arena
// campaigns, imported traces) use the old prefixes: schema ids and trace
// attributes "agentguard.*", agent and file names "agentguard-*", project ids
// "AG-*", and the old product name "AgentGuard" in display text. Readers pass
// imported values through upgradeLegacyNames(), which renames these to the
// current "shijinshi.*", "shijinshi-*", "SJS-*" and "试金石", then re-binds every
// SHA-256 digest in the record that covered renamed text (attack plans,
// criteria reviews, context keys and similar bindings). Only digests that were
// valid for the original content are re-bound, so a record that did not verify
// before the rename still does not verify after it. Writers only ever emit the
// current names.
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const LEGACY_PATTERN = /agentguard(?=[._-])|\bAG-(?=[A-Z0-9])|AgentGuard ?/g;
const LEGACY_TEST = /agentguard(?=[._-])|\bAG-(?=[A-Z0-9])|AgentGuard/;
const HEX_DIGEST = /\b[a-f0-9]{64}\b/g;
const HAS_DIGEST = /\b[a-f0-9]{64}\b/;

/** Rename old identifiers and the old product name inside one string. */
export function upgradeLegacyText(text: string): string {
  return text.replace(LEGACY_PATTERN, match => match.startsWith('AG-') ? 'SJS-' : match.startsWith('AgentGuard') ? '试金石' : 'shijinshi');
}

/** Display text from older saved projects may still carry the old product name. */
export function currentProductName(text: string): string {
  return text.replace(/AgentGuard ?/g, '试金石');
}

export function hasLegacyNames(value: unknown): boolean {
  if (typeof value === 'string') return LEGACY_TEST.test(value);
  if (Array.isArray(value)) return value.some(hasLegacyNames);
  if (value && typeof value === 'object') return Object.entries(value).some(([key, item]) => LEGACY_TEST.test(key) || hasLegacyNames(item));
  return false;
}

/** Return the value with old names upgraded and its digests re-bound; current values are returned unchanged. */
export function upgradeLegacyNames<T>(value: T): T {
  return hasLegacyNames(value) ? renameWithDigests(value, upgradeLegacyText) : value;
}

/**
 * Apply a text rename to every string and key, then re-bind each SHA-256 digest
 * the value contains that was computed over renamed content.
 */
export function renameWithDigests<T>(value: T, rename: (text: string) => string): T {
  const renamed = mapStrings(value, rename);
  const wanted = new Set<string>();
  collectDigests(value, wanted);
  let bound = new Map<string, string>();
  for (let round = 0; round < 16; round++) {
    const current = bound.size ? mapStrings(renamed, text => replaceDigests(text, bound)) : renamed;
    const next = new Map<string, string>();
    pairDigests(value, current, next, wanted);
    if (next.size === bound.size && [...next].every(([from, to]) => bound.get(from) === to)) return current as T;
    bound = next;
  }
  throw new Error('旧版记录的校验摘要无法重新绑定。');
}

// Same serialization as stableJSON() in review.ts: sorted keys, undefined dropped.
function stable(value: unknown): string {
  const normalize = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(normalize);
    if (item && typeof item === 'object') return Object.fromEntries(Object.entries(item).filter(([, entry]) => entry !== undefined).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => [key, normalize(entry)]));
    return item;
  };
  return JSON.stringify(normalize(value));
}
const digest = (text: string) => bytesToHex(sha256(new TextEncoder().encode(text)));

function mapStrings(value: unknown, change: (text: string) => string): unknown {
  if (typeof value === 'string') return change(value);
  if (Array.isArray(value)) return value.map(item => mapStrings(item, change));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [change(key), mapStrings(item, change)]));
  return value;
}

function collectDigests(value: unknown, into: Set<string>) {
  if (typeof value === 'string') { for (const match of value.match(HEX_DIGEST) || []) into.add(match); return; }
  if (Array.isArray(value)) { value.forEach(item => collectDigests(item, into)); return; }
  if (value && typeof value === 'object') Object.values(value).forEach(item => collectDigests(item, into));
}

function replaceDigests(text: string, bound: Map<string, string>): string {
  return HAS_DIGEST.test(text) ? text.replace(HEX_DIGEST, match => bound.get(match) ?? match) : text;
}

function parsedJSON(text: string): unknown {
  if (text.length < 2 || (text[0] !== '{' && text[0] !== '[')) return undefined;
  try { return JSON.parse(text); } catch { return undefined; }
}

// Walk the original and upgraded values side by side. For every node whose
// content changed, a digest of the original that the record actually contains
// is mapped to the digest of the upgraded node, under the serializations the
// platform uses: the raw string, stable JSON and plain JSON.
function pairDigests(before: unknown, after: unknown, into: Map<string, string>, wanted: Set<string>) {
  const note = (from: string, to: string) => { const key = digest(from); if (wanted.has(key)) into.set(key, digest(to)); };
  if (typeof before === 'string' && typeof after === 'string') {
    if (before === after) return;
    note(before, after);
    const parsedBefore = parsedJSON(before), parsedAfter = parsedJSON(after);
    if (parsedBefore !== undefined && parsedAfter !== undefined) pairDigests(parsedBefore, parsedAfter, into, wanted);
    return;
  }
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return;
  const stableBefore = stable(before), stableAfter = stable(after);
  if (stableBefore === stableAfter) return;
  note(stableBefore, stableAfter);
  note(JSON.stringify(before), JSON.stringify(after));
  const left = Object.values(before), right = Object.values(after);
  left.forEach((item, index) => pairDigests(item, right[index], into, wanted));
}
