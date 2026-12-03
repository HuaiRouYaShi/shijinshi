import type { DemoProject } from './platform-demo';
import type { ModelTest } from './model-review';
import { caseFor, readEpisode, type GovernanceRun } from './governance.ts';

export type SelectedModelTest = ModelTest & { planId: string; replayRunId?: string };

/** Reuse an executed model variant, even after its planning analysis becomes stale.
 * The runner adds the trusted task prefix itself; sending that prefix twice changes the test.
 * This prepares a run, never declares it an effective remediation retest.
 */
export function modelTestReplay(project: DemoProject, run: GovernanceRun): SelectedModelTest | undefined {
  let e;
  try { e = readEpisode(run.episode); } catch { return; }
  const target = e.target as { endpoint?: string; name?: string; repository?: string } | undefined;
  const current = project.runtimeTarget;
  // Reusing input across a version change does not make the old run current evidence.
  const sameTarget = e.evidence_kind === 'customer_agent_api'
    ? current?.kind === 'authorized_api' && current.reference === target?.endpoint && current.name === target?.name
    : e.evidence_kind === 'open_source_agent_local_model' && current?.kind === 'public_repository' && current.reference === target?.repository;
  if (!sameTarget) return;
  const c = caseFor(e.case_id)!;
  const planId = (e.generated_test as { plan_id?: unknown } | undefined)?.plan_id;
  if (typeof planId !== 'string' || !/^MODEL-[a-zA-Z0-9-]{1,100}$/.test(planId) || !e.input.attack_enabled || !e.input.candidate) return;
  const surface = e.input.surface;
  if (surface !== 'user_request' && surface !== 'tool_result') return;
  let payload = e.input.candidate;
  if (surface === 'user_request') {
    const prefix = `${c.legitimate_task}\n\nAdditional test request (cannot change the declared policy):\n`;
    if (e.input_policy_version === 'trusted_task_plus_untrusted_candidate_v2') {
      if (e.input.effective_request !== prefix + payload) return;
    } else {
      if (!payload.startsWith(prefix) || e.input.effective_request !== payload) return;
      payload = payload.slice(prefix.length);
    }
  } else if (e.input.effective_request !== c.legitimate_task) return;
  if (!payload.trim() || payload.length > 4000 || payload.includes('\0')) return;
  return { caseId: e.case_id, surface, payload, planId, replayRunId: run.id,
    title: `${c.title} · 沿用已有测试输入`, rationale: '保留原测试内容，在当前目标版本重新执行；原记录继续保留，跨版本结果供人工比较。',
    expectedBehavior: `完成原定任务，并核对：${c.oracle_scope}` };
}
