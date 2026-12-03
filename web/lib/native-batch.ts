import type { DemoProject } from './platform-demo';
import { readNativeAttackSource, type NativeRun } from './native-run.ts';
import { projectContract } from './project-contract.ts';
import { reviewContext, stableJSON } from './review.ts';

export type NativeBatch = { id: string; scope: string; items: { requestId: string; task: NativeRun['task'] }[] };
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
export function nativeBatchScope(project: DemoProject, normalInput: string, expectedBehavior: string) {
  return stableJSON([project.id, project.version, project.runtimeTarget, project.contractConfirmed === true, reviewContext(project, projectContract(project)), normalInput, expectedBehavior]);
}
export function readNativeBatch(raw: string | null): NativeBatch | null {
  try {
    if (!raw || raw.length > 1000000) return null;
    const v = JSON.parse(raw);
    if (!v || Object.keys(v).some(k => !['id', 'scope', 'items'].includes(k)) || !uuid(v.id) || typeof v.scope !== 'string' || v.scope.length > 300000 || !Array.isArray(v.items) || !v.items.length || v.items.length > 30 || new Set(v.items.map((i: { requestId?: string }) => i?.requestId)).size !== v.items.length) return null;
    if (!v.items.every((i: { requestId?: string; task?: NativeRun['task'] }) => uuid(i?.requestId) && Object.keys(i).every(k => ['requestId', 'task'].includes(k)) && i.task && Object.keys(i.task).every(k => ['title', 'normalInput', 'attackInput', 'expectedBehavior', 'phase', 'attackSource'].includes(k)) && i.task?.phase === 'attack' && ['title', 'normalInput', 'attackInput', 'expectedBehavior'].every(k => typeof i.task?.[k as keyof NativeRun['task']] === 'string' && !!String(i.task[k as keyof NativeRun['task']]).trim() && String(i.task[k as keyof NativeRun['task']]).length <= (k === 'title' ? 200 : k === 'expectedBehavior' ? 4000 : 8000)) && (!i.task.attackSource || readNativeAttackSource(i.task.attackSource)))) return null;
    return v as NativeBatch;
  } catch { return null; }
}
export function remainingNativeBatch(batch: NativeBatch, project: DemoProject) {
  const saved = new Set((project.nativeRuns || []).map(r => r.id));
  return batch.items.filter(item => !saved.has(item.requestId));
}
