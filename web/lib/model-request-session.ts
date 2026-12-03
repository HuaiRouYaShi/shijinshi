import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { stableJSON } from './review.ts';

type Storage = Pick<globalThis.Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Identity = { requestId: string; fingerprint: string };
const memory = new Map<string, Identity>();
const validId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
const browserStorage = () => { try { return globalThis.sessionStorage; } catch { return undefined; } };
const inputIdentity = (input: { project: { id: string }; purpose: string }) => ({
  key: `shijinshi-analysis:${input.project.id}:${input.purpose}`,
  fingerprint: bytesToHex(sha256(new TextEncoder().encode(stableJSON(input)))),
});

/** Keep one opaque request identity per project/purpose until its result arrives. */
export function modelRequestSession(input: { project: { id: string }; purpose: string }, storage: Storage | undefined = browserStorage()) {
  const { key, fingerprint } = inputIdentity(input);
  let previous = memory.get(key);
  try {
    const saved = JSON.parse(storage?.getItem(key) || 'null');
    if (saved && validId(saved.requestId) && typeof saved.fingerprint === 'string') previous = saved;
  } catch { /* A blocked or damaged storage entry must not prevent analysis. */ }
  const identity = previous?.fingerprint === fingerprint ? previous : { requestId: crypto.randomUUID(), fingerprint };
  memory.set(key, identity);
  try { storage?.setItem(key, JSON.stringify(identity)); } catch { /* The current page retains the identity in memory. */ }
  return { requestId: identity.requestId, resume: previous?.fingerprint === fingerprint, complete() {
    if (memory.get(key)?.requestId === identity.requestId) memory.delete(key);
    try { if (JSON.parse(storage?.getItem(key) || 'null')?.requestId === identity.requestId) storage?.removeItem(key); } catch { /* Best effort after the complete result has arrived. */ }
  } };
}

/** Acknowledge only the input whose complete result has actually been saved. */
export function completeModelRequestSession(input: { project: { id: string }; purpose: string }, storage: Storage | undefined = browserStorage()) {
  const { key, fingerprint } = inputIdentity(input);
  if (memory.get(key)?.fingerprint === fingerprint) memory.delete(key);
  try { if (JSON.parse(storage?.getItem(key) || 'null')?.fingerprint === fingerprint) storage?.removeItem(key); } catch { /* The received result is already persisted. */ }
}
