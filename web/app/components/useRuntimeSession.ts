"use client";
import { useCallback, useSyncExternalStore } from 'react';

const fallback = new Map<string, string | null>();
const changed = 'shijinshi-runtime-selection-changed';
const serverSnapshot = () => null;

/** Small external store for non-secret navigation or explicitly persistent local state only. */
export default function useRuntimeSession(key: string, storage: 'session' | 'local' = 'session') {
  const storeKey = `${storage}:${key}`;
  const browserStorage = () => storage === 'local' ? localStorage : sessionStorage;
  const subscribe = useCallback((notify: () => void) => {
    const listener = (event: Event) => {
      if (event instanceof StorageEvent) {
        if (event.key === key || event.key === null) { fallback.delete(storeKey); notify(); }
      } else if ((event as CustomEvent<string>).detail === storeKey) notify();
    };
    window.addEventListener('storage', listener);
    window.addEventListener(changed, listener);
    return () => { window.removeEventListener('storage', listener); window.removeEventListener(changed, listener); };
  }, [key, storeKey]);
  const snapshot = useCallback(() => {
    if (fallback.has(storeKey)) return fallback.get(storeKey) ?? null;
    try { return (storage === 'local' ? localStorage : sessionStorage).getItem(key); } catch { return null; }
  }, [key, storeKey, storage]);
  const value = useSyncExternalStore(subscribe, snapshot, serverSnapshot);
  const write = (next: string | null) => {
    fallback.set(storeKey, next);
    try { if (next === null) browserStorage().removeItem(key); else browserStorage().setItem(key, next); } catch { /* Keep the selection in memory when storage is unavailable. */ }
    window.dispatchEvent(new CustomEvent(changed, { detail: storeKey }));
  };
  return [value, write] as const;
}

export function clearNativeRuntimeDrafts(projectId?: string) {
  const prefixes = ['shijinshi-native-draft:', 'shijinshi-native-pending:', 'shijinshi-native-plan:', 'shijinshi-native-focus:', 'shijinshi-native-batch:', 'shijinshi-native-campaign-pending:', 'shijinshi-native-campaign-focus:'];
  const keys = projectId ? prefixes.map(prefix => prefix + projectId) : Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)).filter((key): key is string => !!key && prefixes.some(prefix => key.startsWith(prefix)));
  for (const key of keys) {
    localStorage.removeItem(key);
    fallback.delete(`local:${key}`);
    window.dispatchEvent(new CustomEvent(changed, { detail: `local:${key}` }));
  }
}
