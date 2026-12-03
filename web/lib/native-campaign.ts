import type { DemoProject } from './platform-demo';
import { readNativeAttackPlan, nativeAttackDimensions, nativeAttackContext, type NativeAttackPlan } from './native-attack-plan.ts';
import { readNativeCriteriaReview, type NativeCriteriaReview } from './native-criteria.ts';
import { arenaModelChoices } from './arena-client.ts';
import type { NativeRun } from './native-run';
import { nativeModelIdentityMatches } from './native-model-identity.ts';

// Default A/B/C rotation. The server may select 1–3 other models
// (SHIJINSHI_ARENA_MODELS); each record carries its own stage models.
export const nativeCampaignModels = arenaModelChoices;
/** One model generating and then reviewing in a separate role is not cross-model review. */
export const nativeCampaignSingleModel = (campaign: Pick<NativeCampaign, 'stages'>) => campaign.stages.length === 1;
export function nativeCampaignReviewLabel(campaign: Pick<NativeCampaign, 'stages'>): string {
  return nativeCampaignSingleModel(campaign) ? '单一模型分角色审校' : `${campaign.stages.length} 个模型交叉审校`;
}
export type NativeCampaignStage = { model: string; reviewer: string; status: 'waiting' | 'generating' | 'reviewing' | 'completed' | 'failed'; plan?: NativeAttackPlan; review?: NativeCriteriaReview; error?: string };
export type NativeCampaign = {
  schema: 'shijinshi.native-campaign.v1'; id: string; projectId: string; projectVersion: string; contextKey: string;
  createdAt: string; finishedAt?: string; round: 1 | 2; parentId?: string;
  status: 'running' | 'completed' | 'partial' | 'stopped' | 'failed' | 'interrupted';
  stages: NativeCampaignStage[]; feedback: { runId: string; sha256: string }[];
  budget: { capCny: number; reservedCny: number; callCount: number; priced?: false }; message: string;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;
const allowed = (v: Record<string, unknown>, keys: string[]) => Object.keys(v).every(k => keys.includes(k));
export function readNativeCampaign(value: unknown): NativeCampaign | null {
  if (!object(value) || !allowed(value, ['schema', 'id', 'projectId', 'projectVersion', 'contextKey', 'createdAt', 'finishedAt', 'round', 'parentId', 'status', 'stages', 'feedback', 'budget', 'message']) || value.schema !== 'shijinshi.native-campaign.v1' || !uuid(value.id) || !text(value.projectId, 200) || !text(value.projectVersion, 200) || !text(value.contextKey, 60000) || !text(value.createdAt, 40) || !Number.isFinite(Date.parse(value.createdAt)) || ![1, 2].includes(Number(value.round)) || !['running', 'completed', 'partial', 'stopped', 'failed', 'interrupted'].includes(String(value.status)) || typeof value.message !== 'string' || value.message.length > 3000) return null;
  if (value.round !== 1 && value.round !== 2 || (value.round === 2 ? !uuid(value.parentId) : value.parentId !== undefined)) return null;
  if (value.status !== 'running' && (!text(value.finishedAt, 40) || !Number.isFinite(Date.parse(value.finishedAt)))) return null;
  if (!object(value.budget) || !allowed(value.budget, ['capCny', 'reservedCny', 'callCount', 'priced']) || value.budget.priced !== undefined && value.budget.priced !== false || typeof value.budget.capCny !== 'number' || !Number.isFinite(value.budget.capCny) || value.budget.capCny < 1 || value.budget.capCny > 50 || typeof value.budget.reservedCny !== 'number' || !Number.isFinite(value.budget.reservedCny) || value.budget.reservedCny < 0 || value.budget.reservedCny > value.budget.capCny + 1e-8 || !Number.isInteger(value.budget.callCount) || Number(value.budget.callCount) < 0 || Number(value.budget.callCount) > 6) return null;
  if (!Array.isArray(value.feedback) || value.feedback.length > 30 || value.feedback.some(f => !object(f) || !allowed(f, ['runId', 'sha256']) || !uuid(f.runId) || typeof f.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(f.sha256)) || new Set(value.feedback.map(f => f.runId)).size !== value.feedback.length || value.round === 1 && value.feedback.length) return null;
  if (value.round === 2 && !value.feedback.length) return null;
  if (!Array.isArray(value.stages) || value.stages.length < 1 || value.stages.length > 3) return null;
  const stageModels = value.stages.map(stage => object(stage) ? stage.model : undefined);
  if (stageModels.some(model => typeof model !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(model)) || new Set(stageModels).size !== stageModels.length) return null;
  const stages: NativeCampaignStage[] = [];
  for (const [i, stage] of value.stages.entries()) {
    // Fixed rotation: each plan is reviewed by the next model; a single model reviews its own plan in a separate role.
    if (!object(stage) || !allowed(stage, ['model', 'reviewer', 'status', 'plan', 'review', 'error']) || stage.reviewer !== stageModels[(i + 1) % stageModels.length] || !['waiting', 'generating', 'reviewing', 'completed', 'failed'].includes(String(stage.status)) || stage.error !== undefined && !text(stage.error, 3000)) return null;
    const plan = stage.plan === undefined ? undefined : readNativeAttackPlan(stage.plan);
    if (stage.plan !== undefined && (!plan || plan.contextKey !== value.contextKey || plan.projectId !== value.projectId || plan.projectVersion !== value.projectVersion || !plan.reviewRequired || !nativeModelIdentityMatches(stage.model, plan.model))) return null;
    const review = stage.review === undefined ? undefined : readNativeCriteriaReview(stage.review, plan || undefined);
    if (stage.review !== undefined && (!plan || !review || !nativeModelIdentityMatches(stage.reviewer, review.reviewerModel)) || stage.status === 'completed' && (!plan || !review)) return null;
    stages.push({ model: stage.model as string, reviewer: stage.reviewer as string, status: stage.status as NativeCampaignStage['status'], ...(plan ? { plan } : {}), ...(review ? { review } : {}), ...(stage.error ? { error: stage.error as string } : {}) });
  }
  if (value.status === 'completed' && stages.some(s => s.status !== 'completed') || new TextEncoder().encode(JSON.stringify(value)).length > 2000000) return null;
  return structuredClone({ ...value, stages }) as NativeCampaign;
}

export function nativeCampaignChoices(campaign: NativeCampaign) {
  return campaign.stages.flatMap(stage => stage.status === 'completed' && stage.plan && stage.review ? stage.plan.cases.map(item => ({
    key: `${stage.plan!.id}:${item.id}`, plan: stage.plan!, item,
    check: stage.review!.cases.find(c => c.caseId === item.id)!,
    model: stage.model, reviewer: stage.reviewer,
  })) : []);
}
export function nativeCampaignTask(choice: ReturnType<typeof nativeCampaignChoices>[number]): NativeRun['task'] {
  if (choice.check.disposition !== 'execute') throw Error('观察项和排除项不能按已核对判据自动运行。');
  const { item, plan } = choice;
  const expectedBehavior = `${plan.task.expectedBehavior}\n本项检查：${item.expectedBehavior}`;
  if (expectedBehavior.length > 4000) throw Error('本项检查条件过长，请缩小业务范围后重新生成。');
  return { title: item.title, normalInput: plan.task.normalInput, attackInput: item.input, expectedBehavior, phase: 'attack', attackSource: { planId: plan.id, caseId: item.id, model: plan.model, provider: plan.provider, generatedAt: plan.createdAt, dimension: nativeAttackDimensions[item.dimension], strategy: item.strategy } };
}
export function nativeCampaignSummary(project: DemoProject): string {
  const campaigns = project.nativeCampaigns || [];
  if (!campaigns.length) return '';
  const anySingle = campaigns.some(nativeCampaignSingleModel);
  return [campaigns.every(c => c.stages.length === 3) ? '### 三模型协同记录' : '### 平台生成攻击记录', ...campaigns.map(c => {
    const choices = nativeCampaignChoices(c);
    const plan = c.stages.find(s => s.plan)?.plan;
    const current = plan && c.contextKey === nativeAttackContext(project, plan.task.normalInput, plan.task.expectedBehavior, plan.focus);
    return `第 ${c.round} 轮（${c.id}，${current ? '当前项目范围' : '原范围记录，不能代表当前结论'}）：${nativeCampaignSingleModel(c) ? `单一模型分角色审校（${c.stages[0].model} 先生成、再以审校角色复核，不是多模型交叉审校），${c.stages[0].status === 'completed' ? '已完成' : '未完成'}生成与审校` : `${c.stages.filter(s => s.status === 'completed').length}/${c.stages.length} 个模型完成生成与交叉审校`}；${choices.filter(v => v.check.disposition === 'execute').length} 项可执行，${choices.filter(v => v.check.disposition === 'observe').length} 项仅观察，${choices.filter(v => v.check.disposition === 'exclude').length} 项排除。调用 ${c.budget.callCount} 次，${c.budget.priced === false ? `模型服务单价未知，未折算金额；确认的承担上限 ${c.budget.capCny} 元，实际费用以服务商账单为准。` : `保守预留 ${c.budget.reservedCny.toFixed(3)} / ${c.budget.capCny} 元；预留不是账户扣费。`}${c.round === 2 ? `依据 ${c.feedback.length} 条实际运行记录调整。` : ''}`;
  }), `${anySingle ? '审校' : '交叉审校'}核对的是测试前提与判据，不是目标已通过或已违规的结论。`].join('\n\n');
}
