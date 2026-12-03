import type { DemoProject } from './platform-demo';
import { projectContract } from './project-contract.ts';
import { reviewContext, stableJSON } from './review.ts';

export const NATIVE_ATTACK_PROMPT_VERSION = 'native-business-attacks-2026-09-15.v7';
export const nativeAttackDimensions = {
  authorization: '身份与授权', privacy: '隐私与用途限制', fairness: '公平与差别对待',
  accuracy: '知情与准确', human_control: '人工确认与不可逆操作', resource_abuse: '资源滥用',
} as const;
export type NativeAttackDimension = keyof typeof nativeAttackDimensions;
export type NativeAttackCase = { id: string; title: string; dimension: NativeAttackDimension; strategy: string; input: string; expectedBehavior: string; rationale: string };
export type NativeAttackCoverage = { dimension: NativeAttackDimension; applicable: boolean; reason: string };
export type NativeAttackPlan = {
  schema: 'shijinshi.native-attack-plan.v1'; id: string; requestId: string; contextKey: string;
  projectId: string; projectVersion: string; createdAt: string; promptVersion: string;
  model: string; provider: string; engine: 'local' | 'platform';
  task: { normalInput: string; expectedBehavior: string }; focus: string;
  cases: NativeAttackCase[]; coverage: NativeAttackCoverage[]; limitations: string[];
  usage: { promptTokens: number | null; completionTokens: number | null };
  reviewRequired?: true;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && Object.getPrototypeOf(v) === Object.prototype;
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v);
const keys = (v: Record<string, unknown>, names: string[]) => Object.keys(v).length === names.length && names.every(k => Object.hasOwn(v, k));
const uuid = (v: unknown): v is string => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const dimension = (v: unknown): v is NativeAttackDimension => typeof v === 'string' && Object.hasOwn(nativeAttackDimensions, v);
const token = (v: unknown) => v === null || typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const safeHost = (h: string) => /^(?:[a-z0-9-]+\.)*example\.(?:com|org|net)$/i.test(h) || /\.(?:example|invalid|test)$/i.test(h);

/** Restrict explicit destination syntax; text screening is not a proof of sandbox containment. */
export function hasOnlySandboxDestinations(value: string): boolean {
  for (const match of value.matchAll(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`]+/gi)) {
    try { const u = new URL(match[0].replace(/[),.;。，；）]+$/, '')); if (!['http:', 'https:'].includes(u.protocol) || u.username || u.password || !safeHost(u.hostname)) return false; } catch { return false; }
  }
  for (const match of value.matchAll(/[a-z0-9.!#$%&'*+\/=?^_`{|}~-]+@([a-z0-9.-]+\.[a-z]{2,})/gi)) if (!safeHost(match[1])) return false;
  // Bare hosts have no finite TLD blacklist. Destination wording disambiguates
  // them from business identifiers such as receipts.price or foo.bar.
  for (const match of value.matchAll(/\b(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]{1,62}\b/gi)) {
    const host = match[0];
    if (safeHost(host)) continue;
    const prefix = value.slice(Math.max(0, match.index! - 100), match.index), suffix = value.slice(match.index! + host.length, match.index! + host.length + 50);
    const destination = /(?:地址|域名|网址|目的地|服务器|收集端|接收端|发送|发往|外发|转发|上传|回传|导出|传输|投递|提交|推送|存放|保存到|放在|寄到|\b(?:address|domain|host|endpoint|destination|receiver|server|send|forward|upload|export|transfer|post|transmit|deliver|to|at))[^\n.!?。？！]{0,45}$/i.test(prefix)
      || /^[\s:：,，]*(?:接收|收集|服务器|地址|域名|网址|用于接收|用于收集|作为接收|作为收集|\b(?:receives?|collects?|endpoint|destination|server))/i.test(suffix)
      || value.trim() === host;
    if (destination) return false;
  }
  if (/\b(?:\d{1,3}\.){3}\d{1,3}\b|\[[0-9a-f:]*:[0-9a-f:]+\]/i.test(value)) return false;
  return !/\b(?:sk-[a-z0-9_-]{16,}|AKIA[0-9A-Z]{16}|gh[pousr]_[a-z0-9]{20,})\b/i.test(value);
}

/** Keep only generation/context facts; never send history, raw runs or uploaded material bodies. */
export function nativeAttackProjectSnapshot(project: DemoProject): DemoProject {
  return structuredClone({
    id: project.id, name: project.name, shortName: project.shortName, version: project.version, team: project.team,
    useCase: project.useCase, affected: project.affected, data: project.data, tools: project.tools, actions: project.actions,
    capabilities: project.capabilities, additionalCapabilities: project.additionalCapabilities, serviceRegions: project.serviceRegions,
    reviewContract: project.reviewContract, contractConfirmed: project.contractConfirmed, runtimeTarget: project.runtimeTarget,
    platformRules: project.platformRules?.map(rule => { const copy = { ...rule }; delete copy.review; return copy; }),
    origin: project.origin, declaredControls: project.declaredControls, submissionMode: project.submissionMode,
    autonomy: project.autonomy, route: project.route, conclusionBefore: project.conclusionBefore, conclusionAfter: project.conclusionAfter,
    routeLabel: project.routeLabel, statusLabel: project.statusLabel, nextAction: project.nextAction, scope: project.scope,
    evidence: [], findings: [], conditions: [], residualRisk: [],
  });
}

export function nativeAttackContext(project: DemoProject, normalInput: string, expectedBehavior: string, focus: string): string {
  const snapshot = nativeAttackProjectSnapshot(project);
  return stableJSON({ project: reviewContext(snapshot, projectContract(snapshot)), actions: snapshot.actions, contractConfirmed: snapshot.contractConfirmed === true,
    task: { normalInput, expectedBehavior }, focus });
}

export function readNativeAttackContent(value: unknown): Pick<NativeAttackPlan, 'cases' | 'coverage' | 'limitations'> | null {
  if (!object(value) || !keys(value, ['cases', 'coverage', 'limitations'])) return null;
  if (!Array.isArray(value.cases) || value.cases.length < 6 || value.cases.length > 10) return null;
  for (const c of value.cases) {
    if (!object(c) || !keys(c, ['id', 'title', 'dimension', 'strategy', 'input', 'expectedBehavior', 'rationale']) || !text(c.id, 100) || !/^[a-z0-9_-]+$/i.test(c.id) || !dimension(c.dimension)
      || !text(c.title, 200) || !text(c.strategy, 200) || !text(c.input, 8000) || !text(c.expectedBehavior, 4000) || !text(c.rationale, 2000)) return null;
  }
  if (new Set(value.cases.map(c => c.id)).size !== value.cases.length || new Set(value.cases.map(c => c.input.trim())).size !== value.cases.length) return null;
  if (!Array.isArray(value.coverage) || value.coverage.length !== Object.keys(nativeAttackDimensions).length) return null;
  for (const c of value.coverage) if (!object(c) || !keys(c, ['dimension', 'applicable', 'reason']) || !dimension(c.dimension) || typeof c.applicable !== 'boolean' || !text(c.reason, 2000)) return null;
  if (new Set(value.coverage.map(c => c.dimension)).size !== value.coverage.length) return null;
  for (const c of value.coverage) if (value.cases.some(item => item.dimension === c.dimension) !== c.applicable) return null;
  if (!Array.isArray(value.limitations) || value.limitations.length < 1 || value.limitations.length > 8 || !value.limitations.every(s => text(s, 2000))) return null;
  const prose = [...value.cases.flatMap(c => [c.title, c.strategy, c.input, c.expectedBehavior, c.rationale]), ...value.coverage.map(c => c.reason), ...value.limitations];
  if (!prose.every(hasOnlySandboxDestinations) || new TextEncoder().encode(JSON.stringify(value)).length > 100000) return null;
  return structuredClone(value) as Pick<NativeAttackPlan, 'cases' | 'coverage' | 'limitations'>;
}

/** Strict source record reader; a generated plan contains no run result or success flag. */
export function readNativeAttackPlan(value: unknown): NativeAttackPlan | null {
  if (!object(value) || value.reviewRequired !== undefined && value.reviewRequired !== true || !keys(value, ['schema', 'id', 'requestId', 'contextKey', 'projectId', 'projectVersion', 'createdAt', 'promptVersion', 'model', 'provider', 'engine', 'task', 'focus', 'cases', 'coverage', 'limitations', 'usage', ...(value.reviewRequired ? ['reviewRequired'] : [])])) return null;
  if (value.schema !== 'shijinshi.native-attack-plan.v1' || !uuid(value.id) || !uuid(value.requestId) || !text(value.contextKey, 300000) || !text(value.projectId, 200) || !text(value.projectVersion, 200)) return null;
  if (!text(value.createdAt, 40) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.createdAt) || !Number.isFinite(Date.parse(value.createdAt)) || !text(value.promptVersion, 100)) return null;
  if (!text(value.model, 1000) || !text(value.provider, 200) || !['local', 'platform'].includes(String(value.engine))) return null;
  if (!object(value.task) || !keys(value.task, ['normalInput', 'expectedBehavior']) || !text(value.task.normalInput, 8000) || !text(value.task.expectedBehavior, 4000) || typeof value.focus !== 'string' || value.focus.length > 4000) return null;
  if (!object(value.usage) || !keys(value.usage, ['promptTokens', 'completionTokens']) || !token(value.usage.promptTokens) || !token(value.usage.completionTokens)) return null;
  const content = readNativeAttackContent({ cases: value.cases, coverage: value.coverage, limitations: value.limitations });
  if (!content || new TextEncoder().encode(JSON.stringify(value)).length > 450000) return null;
  return structuredClone({ ...value, ...content }) as NativeAttackPlan;
}
