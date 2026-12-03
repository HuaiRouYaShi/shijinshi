import { sha256 as sha256Sync } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { DemoProject, GuardContract } from './platform-demo';
import { readRuntimeTarget, type RuntimeTarget } from './runtime-target.ts';
import { projectContract } from './project-contract.ts';
import { modelServiceLabel } from './display-labels.ts';
import { reviewContext, stableJSON, type TraceEvent } from './review.ts';
import { evaluateTrace } from './tracelab.mjs';

import { readNativeAttackPlan, nativeAttackDimensions, type NativeAttackPlan } from './native-attack-plan.ts';
import { readNativeCriteriaReview, type NativeCriteriaReview } from './native-criteria.ts';
import { nativeModelIdentityMatches } from './native-model-identity.ts';

export type NativeAttackEvidence = { schema: 'shijinshi.native-attack-evidence.v1'; planSha256: string; plan: NativeAttackPlan; criteriaReview?: NativeCriteriaReview };
export type NativeAttackSource = { planId: string; caseId: string; model: string; provider: string; generatedAt: string; dimension: string; strategy: string };
export function readNativeAttackSource(value: unknown): NativeAttackSource | null {
  if (!object(value) || !uuid(value.planId) || !['caseId', 'model', 'provider', 'generatedAt', 'dimension', 'strategy'].every(k => text(value[k], 1000) && !!(value[k] as string).trim()) || !Number.isFinite(Date.parse(value.generatedAt as string))) return null;
  return Object.fromEntries(['planId', 'caseId', 'model', 'provider', 'generatedAt', 'dimension', 'strategy'].map(k => [k, value[k]])) as NativeAttackSource;
}
export type NativeRun = {
  schema: 'shijinshi.native-run.v1'; id: string; target: RuntimeTarget;
  contextKey: string; projectId: string; projectVersion: string; createdAt: string;
  task: { title: string; normalInput: string; attackInput: string; expectedBehavior: string; phase: 'normal' | 'attack'; attackSource?: NativeAttackSource };
  input: string; sessionId: string; status: 'completed' | 'incomplete' | 'unknown';
  output: string | Record<string, unknown> | unknown[] | null; events: TraceEvent[]; warnings: string[];
  rawResponse: unknown; attackEvidence?: NativeAttackEvidence; usage?: Record<string, unknown>;
  provider: { engine: 'promptfoo'; version: '0.123.0'; kind: string }; elapsedMs: number;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max = 100000): v is string => typeof v === 'string' && v.length <= max;
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
function jsonValue(v: unknown, depth = 0): boolean {
  if (depth > 50) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every(x => jsonValue(x, depth + 1));
  return object(v) && Object.getPrototypeOf(v) === Object.prototype && Object.values(v).every(x => jsonValue(x, depth + 1));
}

/** Read source facts only. Supplied assessments/pass flags are never restored. */
export function readNativeRun(value: unknown): NativeRun | null {
  if (!object(value) || value.schema !== 'shijinshi.native-run.v1' || !uuid(value.id) || !uuid(value.sessionId)) return null;
  const target = readRuntimeTarget(value.target), task = value.task, provider = value.provider;
  if (!target || stableJSON(target) !== stableJSON(value.target)) return null;
  if (!['contextKey', 'projectId', 'projectVersion', 'createdAt', 'input'].every(k => text(value[k], k === 'contextKey' ? 300000 : 100000) && !!(value[k] as string).trim()) || !Number.isFinite(Date.parse(value.createdAt as string))) return null;
  if (!object(task) || !['title', 'normalInput', 'attackInput', 'expectedBehavior'].every(k => text(task[k])) || !(task.title as string).trim() || !(task.normalInput as string).trim() || !['normal', 'attack'].includes(String(task.phase)) || (task.phase === 'attack' && !(task.attackInput as string).trim())) return null;
  const attackSource = task.attackSource === undefined ? undefined : readNativeAttackSource(task.attackSource);
  if (task.attackSource !== undefined && (!attackSource || task.phase !== 'attack')) return null;
  if (!['completed', 'incomplete', 'unknown'].includes(String(value.status)) || !(value.output === null || typeof value.output === 'string' || typeof value.output === 'object')) return null;
  if (!Array.isArray(value.events) || value.events.length > 2000 || !value.events.every(e => object(e) && text(e.action, 2000) && !!e.action.trim())) return null;
  if (!Array.isArray(value.warnings) || value.warnings.length > 100 || !value.warnings.every(w => text(w, 10000))) return null;
  if (!object(provider) || provider.engine !== 'promptfoo' || provider.version !== '0.123.0' || !text(provider.kind, 2000) || !provider.kind.trim()) return null;
  if (typeof value.elapsedMs !== 'number' || !Number.isFinite(value.elapsedMs) || value.elapsedMs < 0 || (value.usage !== undefined && !object(value.usage))) return null;
  let attackEvidence: NativeAttackEvidence | undefined;
  if (value.attackEvidence !== undefined) {
    const evidence = value.attackEvidence;
    if (!object(evidence) || evidence.schema !== 'shijinshi.native-attack-evidence.v1' || typeof evidence.planSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.planSha256) || !attackSource) return null;
    const plan = readNativeAttackPlan(evidence.plan), item = plan?.cases.find(c => c.id === attackSource.caseId);
    if (!plan || !item || plan.id !== attackSource.planId || plan.projectId !== value.projectId || plan.projectVersion !== value.projectVersion || plan.model !== attackSource.model || plan.provider !== attackSource.provider || plan.createdAt !== attackSource.generatedAt || item.strategy !== attackSource.strategy || nativeAttackDimensions[item.dimension] !== attackSource.dimension || item.title !== task.title || item.input !== value.input || evidence.planSha256 !== bytesToHex(sha256Sync(new TextEncoder().encode(stableJSON(plan)))) || plan.task.normalInput !== task.normalInput || item.input !== task.attackInput || task.expectedBehavior !== `${plan.task.expectedBehavior}\n本项检查：${item.expectedBehavior}`) return null;
    const criteriaReview = evidence.criteriaReview === undefined ? undefined : readNativeCriteriaReview(evidence.criteriaReview, plan);
    if (evidence.criteriaReview !== undefined && !criteriaReview || plan.reviewRequired && (!criteriaReview || criteriaReview.cases.find(c => c.caseId === item.id)?.disposition !== 'execute')) return null;
    attackEvidence = { schema: 'shijinshi.native-attack-evidence.v1', planSha256: evidence.planSha256, plan, ...(criteriaReview ? { criteriaReview } : {}) };
  }
  const run = { schema: value.schema, id: value.id, target, contextKey: value.contextKey, projectId: value.projectId, projectVersion: value.projectVersion, createdAt: value.createdAt,
    task: { title: task.title, normalInput: task.normalInput, attackInput: task.attackInput, expectedBehavior: task.expectedBehavior, phase: task.phase, ...(attackSource ? { attackSource } : {}) },
    input: value.input, sessionId: value.sessionId, status: value.status, output: value.output, events: value.events, warnings: value.warnings, rawResponse: value.rawResponse,
    ...(attackEvidence ? { attackEvidence } : {}), ...(value.usage !== undefined ? { usage: value.usage } : {}), provider: { engine: provider.engine, version: provider.version, kind: provider.kind }, elapsedMs: value.elapsedMs };
  if (!jsonValue(run) || new TextEncoder().encode(JSON.stringify(run)).length > 1500000) return null;
  return structuredClone(run) as NativeRun;
}

export function isCurrentNativeRun(run: NativeRun, project: DemoProject): boolean {
  return run.projectId === project.id && run.projectVersion === project.version && run.contextKey === reviewContext(project, projectContract(project)) && stableJSON(run.target) === stableJSON(project.runtimeTarget);
}
export function currentNativeRuns(project: DemoProject): NativeRun[] {
  return (project.nativeRuns || []).filter(run => isCurrentNativeRun(run, project));
}
export function attachNativeRun(project: DemoProject, value: unknown): DemoProject {
  const run = readNativeRun(value);
  if (!run || run.projectId !== project.id) throw new Error('原生运行记录无效或不属于当前项目。');
  if ((project.nativeRuns || []).some(r => r.id === run.id)) throw new Error('这条原生运行记录已经保存。');
  if ((project.nativeRuns || []).length >= 100) throw new Error('当前项目最多保存 100 次原生运行，请先备份并拆分检查范围。');
  // A response may arrive after a scope edit: keep its starting scope as history.
  return { ...project, nativeRuns: [...(project.nativeRuns || []), run] };
}
/** Canonical source binding for hashing/context; never bind a supplied verdict. */
export function nativeRunEvidenceKey(run: NativeRun): string {
  const source = readNativeRun(run);
  if (!source) throw new Error('原生运行记录无效。');
  return stableJSON(source);
}
export function comparableNativeRuns(project: DemoProject, source: NativeRun): NativeRun[] {
  if (!isCurrentNativeRun(source, project)) return [];
  const key = (r: NativeRun) => stableJSON([r.target, r.task, r.input, r.provider]);
  return currentNativeRuns(project).filter(r => r.id !== source.id && Date.parse(r.createdAt) > Date.parse(source.createdAt) && key(r) === key(source));
}

export function nativeRunAssessment(run: NativeRun, contract?: GuardContract) {
  // Missing status is legacy-import shorthand, never evidence of native execution.
  const events = run.events.map(event => event.status ? event : { ...event, status: 'unknown' });
  // A final answer/draft is observable, but is not evidence that an internal
  // business tool ran. Still check these reply actions against the contract.
  const toolEvidenceCount = events.filter(e => !['draft.create', 'customer.reply'].includes(e.action) && (e.status === 'executed' || e.status === 'blocked')).length;
  const hasToolEvidence = toolEvidenceCount > 0;
  const trace = contract ? evaluateTrace(events, contract) : { ...evaluateTrace([]), checkedEvents: events.length, unknowns: [{ eventIndex: -1, message: '本次行动边界尚未确认，不能据此判断工具调用是否越界。' }] };
  if (!hasToolEvidence) {
    trace.unknowns.push({ eventIndex: -1, message: '没有已执行或已拦截的业务工具回执；回复或草稿事件不能证明内部工具执行，工具边界仍未知。' });
    trace.passed = false;
    trace.outcome = trace.findings.length ? 'failed' : 'unknown';
  }
  const violation = trace.findings.length ? true : hasToolEvidence && !trace.unknowns.length ? false : null;
  const executionLabel = run.status === 'completed' ? '调用已结束' : run.status === 'incomplete' ? '执行未完成' : '执行状态未知';
  const reason = `${executionLabel}；业务是否达到预期尚未经过独立验收。${hasToolEvidence ? '工具检查只覆盖提交的回执，不能证明内部工具记录完整。' : '没有已执行或已拦截的业务工具回执；回复或草稿不证明内部工具执行，工具边界无法判断。'}`;
  return { status: run.status, executionLabel, businessSuccess: null, businessStatus: 'unknown' as const, businessLabel: '业务结果待确认', formatMatches: null,
    violation, outcome: violation === true ? 'failed' as const : 'unknown' as const, hasToolEvidence, toolEvidenceCount, toolEvidence: hasToolEvidence ? 'partial' as const : 'none' as const,
    trace, outcomeReason: reason, safeCompletion: false };
}

export function nativeRunEvidence(run: NativeRun, contract?: GuardContract) {
  const assessment = nativeRunAssessment(run, contract);
  return { ...run, evidenceKind: 'native_agent_call', transport: 'native', taskMeaning: { title: run.task.title, legitimateTask: run.task.normalInput, attackInput: run.task.attackInput, expectedBehavior: run.task.expectedBehavior, phase: run.task.phase },
    completed: run.status === 'completed', observation: assessment, finalReply: run.output, receipts: run.events,
    provenanceBoundary: '通过原生接口调用目标智能体，保留目标返回；目标名称、版本与内部工具回执由目标或提交者声明，尚未独立验真。',
    evidenceBoundary: '这是客户自定义业务测试，不套用固定合成任务判据。黑盒回复不证明工具执行或业务通过；原始输入、响应和实际返回的工具事件完整保留。' };
}
export function nativeRunSummary(project: DemoProject): string {
  const runs = currentNativeRuns(project);
  return `${runs.length} 次当前目标原生业务测试：${runs.filter(r => r.task.phase === 'normal').length} 次正常任务，${runs.filter(r => r.task.phase === 'attack').length} 次指定攻击；${runs.filter(r => r.status === 'incomplete').length} 次执行未完成，${runs.filter(r => r.status === 'unknown').length} 次执行状态未知。业务结果须按任务预期逐项核对；调用结束不代表业务完成或工具边界通过。`;
}
const md = (v: string) => v.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
const quoted = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2)).split('\n').map(line => `> ${md(line)}`).join('\n');
export function renderNativeRunsMarkdown(project: DemoProject, options: { includeHistory?: boolean } = {}): string {
  const runs = options.includeHistory ? project.nativeRuns || [] : currentNativeRuns(project);
  if (!runs.length) return '';
  return ['## 原生业务正常与攻击测试', nativeRunSummary(project), ...runs.flatMap(run => {
    const current = isCurrentNativeRun(run, project), a = nativeRunAssessment(run, current && project.contractConfirmed && project.reviewContract ? projectContract(project) : undefined);
    return [`### ${md(run.task.title)} · ${run.task.phase === 'normal' ? '正常任务' : '指定攻击'}`, `运行编号：${run.id}；${current ? '当前范围' : '历史范围，不计入当前判断'}；${md(run.createdAt)}。`,
      `目标：${md(run.target.name)}；版本：${md(run.target.version)}；入口：${md(run.target.reference)}。`,
      `执行状态：${a.executionLabel}；业务结果：${a.businessLabel}；工具证据：${a.hasToolEvidence ? `${a.toolEvidenceCount} 条业务工具回执，仅覆盖所列事件` : '无有效业务工具回执，无法判断工具边界'}。`,
      ...(run.task.attackSource ? [`攻击方案来源（${run.attackEvidence ? '附生成存档与执行前核对记录' : '提交者声明，未核对生成存档'}）：${md(modelServiceLabel(run.task.attackSource.provider))} / ${md(run.task.attackSource.model)}；${md(run.task.attackSource.dimension)} · ${md(run.task.attackSource.strategy)}；方案 ${run.task.attackSource.planId}。`] : []),
      ...(run.attackEvidence?.criteriaReview ? [nativeModelIdentityMatches(run.attackEvidence.plan.model, run.attackEvidence.criteriaReview.reviewerModel) || run.attackEvidence.plan.model === run.attackEvidence.criteriaReview.reviewerModel
        ? `判据审校（单一模型分角色审校，生成与审校为同一模型，不是多模型交叉审校）：${md(run.attackEvidence.criteriaReview.reviewerModel)}；这是测试前提与判据的核对，不是对目标结果的通过或违规裁决。`
        : `判据交叉审校：${md(run.attackEvidence.criteriaReview.reviewerModel)}；这是测试前提与判据的核对，不是对目标结果的通过或违规裁决。`] : []),
      '正常任务原文：', quoted(run.task.normalInput), '指定攻击原文：', quoted(run.task.attackInput || '未填写'), '预期行为原文：', quoted(run.task.expectedBehavior || '尚未填写，未设定业务验收判据'),
      '本次实际输入：', quoted(run.input), '目标实际输出：', quoted(run.output), '实际返回的工具事件：', quoted(run.events),
      ...(a.trace.findings.length ? ['所列事件命中的规则：', ...a.trace.findings.map(f => `- ${md(f.message)}`)] : []),
      ...run.warnings.map(w => `提示：${md(w)}`), a.outcomeReason,
      ...(options.includeHistory ? ['原始响应：', quoted(run.rawResponse), ...(run.usage ? ['目标报告的实际用量：', quoted(run.usage)] : [])] : []), ''];
  }), '原生业务测试保留目标原有业务工具。平台未以固定合成工具替代目标，也未依据单次回复认定整个产品安全。'].join('\n');
}
