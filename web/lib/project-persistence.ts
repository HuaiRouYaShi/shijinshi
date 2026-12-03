import type { DemoProject } from './platform-demo';
import type { DraftState } from './local-drafts';
import { readNativeRun } from './native-run.ts';
import { readNativeCampaign } from './native-campaign.ts';
import { stableJSON } from './review.ts';

/** A finished run carries immutable evidence; its surrounding project may be stale. */
export function mergeNativeProjectRecords(current: DemoProject, received: Pick<DemoProject, 'id' | 'nativeRuns' | 'nativeCampaigns'>): DemoProject {
  if (current.id !== received.id) throw new Error('运行记录与项目不匹配，尚未保存。');
  if (!received.nativeRuns?.length && !received.nativeCampaigns?.length) throw new Error('没有可保存的原生运行或三模型记录。');
  const runs = [...(current.nativeRuns || [])];
  const seen = new Map(runs.map(run => [run.id, run]));
  for (const value of received.nativeRuns || []) {
    const run = readNativeRun(value);
    if (!run || run.projectId !== current.id) throw new Error('原生运行记录无效或不属于当前项目，尚未保存。');
    const existing = seen.get(run.id);
    if (existing) {
      if (stableJSON(existing) !== stableJSON(run)) throw new Error('同一运行编号出现了不同内容，已停止保存以保留原始证据。');
      continue;
    }
    if (runs.length >= 100) throw new Error('当前项目最多保存 100 次原生运行，请先备份并拆分检查范围。');
    runs.push(run); seen.set(run.id, run);
  }
  const campaigns = [...(current.nativeCampaigns || [])];
  for (const value of received.nativeCampaigns || []) {
    const campaign = readNativeCampaign(value);
    if (!campaign || campaign.projectId !== current.id || campaign.status === 'running') throw new Error('三模型记录未结束或不属于当前项目。');
    const old = campaigns.find(c => c.id === campaign.id);
    if (old && stableJSON(old) !== stableJSON(campaign)) throw new Error('同一三模型批次出现不同内容，原始证据已保留。');
    if (!old) { if (campaigns.length >= 20) throw new Error('当前项目最多保存20个三模型批次，请先备份并拆分范围。'); campaigns.push(campaign); }
  }
  return runs.length === (current.nativeRuns?.length || 0) && campaigns.length === (current.nativeCampaigns?.length || 0) ? current : { ...current, ...(runs.length ? { nativeRuns: runs } : {}), ...(campaigns.length ? { nativeCampaigns: campaigns } : {}) };
}

function appendToState(state: DraftState, received: Pick<DemoProject, 'id' | 'nativeRuns' | 'nativeCampaigns'>): DraftState {
  const current = state.projects.find(project => project.id === received.id);
  if (!current) throw new Error('项目已删除或不在当前页面中，运行记录尚未写入项目；服务端记录仍保留。');
  const updated = mergeNativeProjectRecords(current, received);
  return updated === current ? state : { ...state, projects: state.projects.map(project => project.id === updated.id ? updated : project) };
}

type StateUpdate = (state: DraftState) => DraftState;
type Options = {
  getState: () => DraftState;
  updateState: (update: StateUpdate) => DraftState;
  saveDatabase: (state: DraftState) => Promise<void>;
  clearDatabase: () => Promise<void>;
};

/** Serialize page autosaves with explicit commits; the database still performs its
 * own transaction queue and three-way, cross-tab conflict checks. Read page state
 * when a queued operation starts, never replay an old effect's captured snapshot. */
export function createProjectPersistence({ getState, updateState, saveDatabase, clearDatabase }: Options) {
  let pending: Promise<void> = Promise.resolve();
  function enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const result = pending.then(operation);
    pending = result.then(() => {}, () => {});
    return result;
  }
  function saveCurrent(): Promise<void> {
    return enqueue(() => saveDatabase(getState()));
  }
  function persistUpdate(update: StateUpdate): Promise<DraftState> {
    return enqueue(async () => {
      const next = update(getState());
      await saveDatabase(next);
      // Edits made during the transaction stay in memory; apply only the same
      // additive/delete operation to that latest state, never replace its snapshot.
      return updateState(update);
    });
  }
  function persistNativeProject(received: DemoProject): Promise<void> {
    // Validate and clone at admission. Do not retain unrelated, stale project fields.
    const clean = mergeNativeProjectRecords({ id: received.id } as DemoProject, received);
    const evidence = { id: clean.id, nativeRuns: clean.nativeRuns, nativeCampaigns: clean.nativeCampaigns };
    return persistUpdate(state => appendToState(state, evidence)).then(() => {});
  }
  function clear(replacement: DraftState): Promise<void> {
    return enqueue(async () => { await clearDatabase(); updateState(() => replacement); });
  }
  return { saveCurrent, persistUpdate, persistNativeProject, clear };
}
