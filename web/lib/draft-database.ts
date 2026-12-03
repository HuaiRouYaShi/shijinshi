import { DRAFT_STORAGE_KEY, writeDraftState, type DraftState } from "./local-drafts.ts";

const DATABASE = "shijinshi.local.v1";
const STORE = "drafts";
const emptyState = (): DraftState => ({ projects: [], validation: {}, lifecycle: {} });

export class DraftConflictError extends Error {
  readonly projectIds: string[];
  constructor(projectIds: string[]) {
    super("另一页面已修改或删除了同一个项目，已暂停保存以免覆盖。当前页面内容仍保留，请先下载项目备份，再重新打开项目核对。");
    this.name = "DraftConflictError";
    this.projectIds = projectIds;
  }
}

function parseState(raw: unknown): DraftState {
  if (raw === undefined || raw === null) return emptyState();
  if (typeof raw !== "string") throw new Error("本机草稿格式无法读取，已保留原始数据。");
  const value = JSON.parse(raw) as DraftState;
  if (!value || !Array.isArray(value.projects) || value.projects.some((project) => !project || typeof project.id !== "string")
    || new Set(value.projects.map((project) => project.id)).size !== value.projects.length
    || (value.validation !== undefined && (!value.validation || typeof value.validation !== "object" || Array.isArray(value.validation)))
    || (value.lifecycle !== undefined && (!value.lifecycle || typeof value.lifecycle !== "object" || Array.isArray(value.lifecycle)))) {
    throw new Error("本机草稿格式无法读取，已保留原始数据。");
  }
  return { projects: value.projects, validation: value.validation ?? {}, lifecycle: value.lifecycle ?? {} };
}

function snapshot(state: DraftState): DraftState {
  let payload = JSON.stringify(emptyState());
  writeDraftState({ setItem: (_key, value) => { payload = value; }, removeItem: () => {} }, state);
  return parseState(payload);
}

function equal(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (!left || !right || typeof left !== "object" || typeof right !== "object" || Array.isArray(left) !== Array.isArray(right)) return false;
  const a = left as Record<string, unknown>, b = right as Record<string, unknown>;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && equal(a[key], b[key]));
}

// A project and its validation/lifecycle records are one indivisible evidence bundle.
// Never combine concurrent changes within that bundle, even if their fields differ.
export function mergeDraftStates(baseline: DraftState, local: DraftState, remote: DraftState): DraftState {
  const states = [baseline, local, remote];
  const maps = states.map((state) => new Map(state.projects.map((project) => [project.id, project])));
  const ids = new Set([local, remote, baseline].flatMap((state) => [
    ...state.projects.map((project) => project.id), ...Object.keys(state.validation), ...Object.keys(state.lifecycle),
  ]));
  const merged = emptyState(), validation: [string, DraftState["validation"][string]][] = [], lifecycle: [string, string[]][] = [];
  const conflicts: string[] = [];
  for (const id of ids) {
    const bundles = states.map((state, index) => ({ project: maps[index].get(id), validation: state.validation[id], lifecycle: state.lifecycle[id] }));
    const [base, ours, theirs] = bundles;
    const selected = equal(ours, base) ? theirs : equal(theirs, base) || equal(ours, theirs) ? ours : null;
    if (!selected) { conflicts.push(id); continue; }
    if (selected.project) merged.projects.push(selected.project);
    if (selected.validation !== undefined) validation.push([id, selected.validation]);
    if (selected.lifecycle !== undefined) lifecycle.push([id, selected.lifecycle]);
  }
  if (conflicts.length) throw new DraftConflictError(conflicts);
  merged.validation = Object.fromEntries(validation);
  merged.lifecycle = Object.fromEntries(lifecycle);
  return merged;
}

// Each browser tab has its own client. The factory also allows isolated clients
// to exercise the actual IndexedDB transaction protocol without sharing baselines.
export function createDraftDatabase(databaseName = DATABASE) {
  let pending: Promise<void> = Promise.resolve();
  let baseline: DraftState | undefined;
  let migrationSource: DraftState | undefined;
  let blockedConflict: DraftConflictError | undefined;
  function enqueue<T>(work: () => Promise<T>): Promise<T> {
    const operation = pending.then(work);
    pending = operation.then(() => {}, () => {});
    return operation;
  }
  function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(STORE);
      request.onsuccess = () => { request.result.onversionchange = () => request.result.close(); resolve(request.result); };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error("本机数据库正在被另一页面升级，请关闭重复页面后重试"));
    });
  }
  function readDraftDatabase(): Promise<string | null> {
    return enqueue(async () => {
      let value: string | undefined;
      try {
        const db = await open();
        try {
          value = await new Promise<string | undefined>((resolve, reject) => {
            const transaction = db.transaction(STORE, "readonly");
            const request = transaction.objectStore(STORE).get("state");
            transaction.oncomplete = () => resolve(request.result);
            transaction.onabort = () => reject(transaction.error || new Error("本机读取已中止"));
            transaction.onerror = () => reject(transaction.error);
          });
        } finally { db.close(); }
      } catch (error) {
        const legacy = localStorage.getItem(DRAFT_STORAGE_KEY);
        if (legacy === null) throw error;
        value = undefined;
      }
      const raw = value === undefined ? localStorage.getItem(DRAFT_STORAGE_KEY) : value;
      baseline = parseState(raw);
      migrationSource = value === undefined ? baseline : undefined;
      blockedConflict = undefined;
      return raw;
    });
  }
  function write(local: DraftState, clear: boolean): Promise<void> {
    return enqueue(async () => {
      if (!clear && blockedConflict) throw blockedConflict;
      if (!clear && !baseline) throw new Error("请先读取本机草稿，再保存当前内容。");
      const db = await open();
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction(STORE, "readwrite");
          const store = transaction.objectStore(STORE);
          let failure: unknown;
          transaction.oncomplete = () => {
            // Keep the state this page actually observed. Absorbing unseen remote
            // projects here would make the next stale page snapshot delete them.
            baseline = local;
            migrationSource = undefined;
            blockedConflict = undefined;
            resolve();
          };
          transaction.onerror = () => reject(failure || transaction.error);
          transaction.onabort = () => reject(failure || transaction.error || new Error("本机保存已中止"));
          const request = store.get("state");
          request.onsuccess = () => {
            try {
              const remote = clear ? emptyState() : request.result === undefined ? migrationSource ?? emptyState() : parseState(request.result);
              const merged = clear ? emptyState() : mergeDraftStates(baseline!, local, remote);
              store.put(JSON.stringify(merged), "state");
            } catch (error) {
              if (error instanceof DraftConflictError) blockedConflict = error;
              failure = error;
              transaction.abort();
            }
          };
        });
      } finally { db.close(); }
    });
  }
  function saveDraftDatabase(state: DraftState): Promise<void> {
    // Capture before joining the queue; later caller mutations cannot change a save.
    return write(snapshot(state), false);
  }
  async function clearDraftDatabase(): Promise<void> {
    // Clear is an explicit whole-database action, not an ordinary project deletion.
    await write(emptyState(), true);
    localStorage.removeItem(DRAFT_STORAGE_KEY);
  }
  return { readDraftDatabase, saveDraftDatabase, clearDraftDatabase };
}

export const { readDraftDatabase, saveDraftDatabase, clearDraftDatabase } = createDraftDatabase();
