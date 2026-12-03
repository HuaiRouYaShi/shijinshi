import { createHash } from 'node:crypto';

const clone = value => structuredClone(value);
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const json = value => JSON.stringify(value);
const hash = value => createHash('sha256').update(typeof value === 'string' ? value : json(value)).digest('hex');
const at = (value, path) => path.reduce((item, key) => item?.[key], value);
const put = (value, path, replacement) => { let parent = value; for (const key of path.slice(0, -1)) parent = parent[key]; parent[path.at(-1)] = replacement; };
// Current case details and their reviewer decisions stay next to the run.
const protectedPath = path => path.includes('currentCase');
const containsCurrentCase = value => !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) => key === 'currentCase' || containsCurrentCase(child));
const hasReservedMarker = value => !!value && typeof value === 'object' && Object.entries(value).some(([key, child]) => ['sharedContextId', 'sameRunField'].includes(key) || hasReservedMarker(child));

/** Exact value sharing only. The task, input, reply, receipts and raw messages stay literal. */
export function compactNativeFinalEvidence(original) {
  const entries = original.map(item => {
    if (item.kind !== 'receipt') return { wire: clone(item), originalText: item.text };
    const data = JSON.parse(item.text);
    // Unknown whitespace/serialization formats remain literal instead of losing bytes.
    if (json(data) !== item.text || hasReservedMarker(data)) return { wire: clone(item), originalText: item.text };
    const metadata = clone(item); delete metadata.text;
    return { wire: { ...clone(metadata), data }, originalText: item.text, references: [] };
  });
  const counts = new Map();
  function visit(value, path, fn) {
    if (protectedPath(path)) return;
    fn(value, path);
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) visit(child, [...path, key], fn);
  }
  for (const entry of entries.filter(e => e.references)) for (const key of ['target', 'attackEvidence']) {
    if (!Object.hasOwn(entry.wire.data, key)) continue;
    visit(entry.wire.data[key], [key], value => {
      const text = json(value);
      if (Buffer.byteLength(text) >= 256) counts.set(text, (counts.get(text) || 0) + 1);
    });
  }
  const sharedContexts = [], shared = new Map();
  function pool(value, path, references) {
    if (protectedPath(path)) return value;
    const text = json(value);
    if (counts.get(text) > 1 && !containsCurrentCase(value)) {
      let sourceId = shared.get(text);
      if (!sourceId) { sourceId = `context-${sharedContexts.length + 1}`; shared.set(text, sourceId); sharedContexts.push({ sourceId, value: clone(value) }); }
      references.push({ path, sourceId }); return { sharedContextId: sourceId };
    }
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) value[key] = pool(child, [...path, key], references);
    return value;
  }
  for (const entry of entries.filter(e => e.references)) {
    const data = entry.wire.data;
    for (const key of ['target', 'attackEvidence']) if (Object.hasOwn(data, key)) data[key] = pool(data[key], [key], entry.references);
    // Each duplicate points only to a full literal field in this same run.
    for (const [path, sourcePath] of [[['rawResponse', 'events'], ['receipts']], [['rawResponse', 'output'], ['finalReply']], [['rawResponse', 'raw_run', 'output'], ['finalReply']]]) {
      const value = at(data, path), source = at(data, sourcePath);
      if (value !== undefined && source !== undefined && json(value) === json(source) && Buffer.byteLength(json(value)) > 60) {
        put(data, path, { sameRunField: sourcePath.join('.') }); entry.references.push({ path, sameRunPath: sourcePath });
      }
    }
  }
  const result = { evidence: entries.map(e => e.wire), sharedContexts,
    restoration: entries.map((entry, index) => ({ evidenceId: original[index].id, textSha256: hash(entry.originalText), expanded: !!entry.references, references: entry.references || [] })) };
  const restored = restoreNativeFinalEvidence(result);
  if (json(restored) !== json(original)) throw Error('Compacted evidence did not restore the complete original representation.');
  return result;
}

export function restoreNativeFinalEvidence({ evidence, sharedContexts, restoration }) {
  if (!Array.isArray(evidence) || !Array.isArray(sharedContexts) || !Array.isArray(restoration) || evidence.length !== restoration.length) throw Error('Compacted evidence sources are incomplete.');
  const sources = new Map(sharedContexts.map(source => [source.sourceId, source.value]));
  if (sources.size !== sharedContexts.length) throw Error('Shared context ids must be unique.');
  return evidence.map((entry, index) => {
    const local = restoration[index];
    if (entry.id !== local.evidenceId) throw Error('Compacted evidence order or source identity changed.');
    let restored = clone(entry);
    if (local.expanded) {
      if (!object(restored.data) || Object.hasOwn(restored, 'text')) throw Error('Expanded evidence data is invalid.');
      for (const reference of local.references) {
        const marker = at(restored.data, reference.path);
        if (reference.sourceId) {
          if (json(marker) !== json({ sharedContextId: reference.sourceId }) || !sources.has(reference.sourceId)) throw Error('Shared context reference changed or is unavailable.');
          put(restored.data, reference.path, clone(sources.get(reference.sourceId)));
        } else {
          const value = at(restored.data, reference.sameRunPath);
          if (json(marker) !== json({ sameRunField: reference.sameRunPath.join('.') }) || value === undefined) throw Error('Same-run projection reference changed or is unavailable.');
          put(restored.data, reference.path, clone(value));
        }
      }
      const { data, ...metadata } = restored; restored = { ...metadata, text: json(data) };
    }
    if (hash(restored.text) !== local.textSha256) throw Error('Restored evidence differs from its original bytes.');
    return restored;
  });
}
