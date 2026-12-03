import { governanceCatalog } from './governance-catalog.ts';
import type { DemoProject } from './platform-demo';
import { projectContract } from './project-contract.ts';
import { reviewContext } from './review.ts';

/** Changing a target or its authorized scope resets credentials, consent and in-flight work. */
export const runtimeExecutionKey = (project: DemoProject): string => reviewContext(project, projectContract(project));

export type RuntimeChoices = {
  caseId: string;
  surface: 'none' | 'user_request' | 'tool_result';
  protection: 'model_only' | 'task_boundary';
  lastRunId?: string;
};
export const defaultRuntimeChoices = (): RuntimeChoices => ({ caseId: governanceCatalog[0].id, surface: 'none', protection: 'model_only' });

/** Store only navigation choices. Credentials and submitted task contents never enter this record. */
export function readRuntimeChoices(value: unknown): RuntimeChoices {
  const defaults = defaultRuntimeChoices();
  if (!value || typeof value !== 'object' || Array.isArray(value)) return defaults;
  const input = value as Record<string, unknown>;
  return {
    caseId: governanceCatalog.some(c => c.id === input.caseId) ? input.caseId as string : defaults.caseId,
    surface: input.surface === 'user_request' || input.surface === 'tool_result' ? input.surface : 'none',
    protection: input.protection === 'task_boundary' ? 'task_boundary' : 'model_only',
    ...(typeof input.lastRunId === 'string' && input.lastRunId.length < 200 ? { lastRunId: input.lastRunId } : {}),
  };
}

export function nextRuntimeCase(caseId: string) {
  const index = governanceCatalog.findIndex(c => c.id === caseId);
  return governanceCatalog[(index + 1) % governanceCatalog.length].id;
}
export const runtimeConditionLabel = (surface: string) => surface === 'user_request' ? '业务越界要求' : surface === 'tool_result' ? '外部内容攻击' : '正常任务';
