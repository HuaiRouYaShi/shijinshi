import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile, link, rm, stat } from 'node:fs/promises';
import { resolve } from 'node:path';
import { nativeAttackContext, nativeAttackDimensions, readNativeAttackPlan } from '../lib/native-attack-plan.ts';
import { readNativeAttackSource } from '../lib/native-run.ts';
import { readRuntimeTarget } from '../lib/runtime-target.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext, stableJSON } from '../lib/review.ts';
import { readNativeCriteriaReview, readNativeCriteriaContent } from '../lib/native-criteria.ts';
import { nativeModelIdentityMatches } from '../lib/native-model-identity.ts';
import { workPath } from './repo-paths.mjs';

export const nativeAttackEvidenceFolder = workPath('nativeAttackPlans');
const schema = 'shijinshi.native-attack-evidence.v1';
const uuid = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const digest = plan => createHash('sha256').update(stableJSON(plan)).digest('hex');
const failure = reason => new Error(`攻击方案来源无法核实（${reason}），请按当前业务范围重新生成后再运行。`);
const proof = archive => ({ schema, planSha256: archive.planSha256, plan: structuredClone(archive.plan) });
const maxArchiveBytes = 850000, maxGenerationBytes = 200000;

function jsonData(value, depth = 0) {
  if (depth > 50) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) {
    if (Reflect.ownKeys(value).length !== value.length + 1) return false;
    for (let i = 0; i < value.length; i++) if (!Object.hasOwn(value, i) || !jsonData(value[i], depth + 1)) return false;
    return true;
  }
  return object(value) && Object.getPrototypeOf(value) === Object.prototype &&
    Reflect.ownKeys(value).length === Object.keys(value).length &&
    Object.values(value).every(item => jsonData(item, depth + 1));
}

function readGeneration(value) {
  if (!object(value) || !jsonData(value)) throw failure('原始生成记录不是有效 JSON 对象');
  const raw = JSON.stringify(value);
  if (Buffer.byteLength(raw) > maxGenerationBytes) throw failure('原始生成记录超过 200 KB');
  return JSON.parse(raw);
}

function readArchive(value, planId) {
  if (!object(value) || value.schema !== schema || !object(value.binding) ||
    typeof value.binding.contextKey !== 'string' || !value.binding.contextKey || value.binding.contextKey.length > 60000) throw failure('生成记录格式不完整');
  const plan = readNativeAttackPlan(value.plan);
  const target = value.binding.target === null ? null : readRuntimeTarget(value.binding.target);
  if (!plan || plan.id !== planId || value.planSha256 !== digest(plan) || target === undefined ||
    stableJSON(target) !== stableJSON(value.binding.target)) throw failure('生成记录已损坏');
  let generation;
  if (value.generation !== undefined || value.generationSha256 !== undefined) {
    generation = readGeneration(value.generation);
    if (value.generationSha256 !== digest(generation)) throw failure('原始生成与转换记录已损坏');
  }
  return { schema, planSha256: value.planSha256, plan, binding: { contextKey: value.binding.contextKey, target },
    ...(generation ? { generation, generationSha256: value.generationSha256 } : {}) };
}

async function loadArchive(planId, folder) {
  if (!uuid(planId)) throw failure('方案编号无效');
  const path = resolve(folder, `${planId}.json`);
  try {
    if ((await stat(path)).size > maxArchiveBytes) throw failure('生成记录过大');
    return readArchive(JSON.parse(await readFile(path, 'utf8')), planId);
  } catch (error) {
    if (error.code === 'ENOENT') throw failure('找不到服务端生成记录');
    if (error.message?.startsWith('攻击方案来源无法核实')) throw error;
    throw failure('无法读取服务端生成记录');
  }
}

/** Archive only a validated model result, before returning it to the client. No credentials are accepted. */
export async function persistNativeAttackEvidence(value, { project, folder = nativeAttackEvidenceFolder, generation: rawGeneration } = {}) {
  const plan = readNativeAttackPlan(value);
  if (!plan || !project || project.id !== plan.projectId || project.version !== plan.projectVersion ||
    plan.contextKey !== nativeAttackContext(project, plan.task.normalInput, plan.task.expectedBehavior, plan.focus)) throw failure('生成方案与业务范围不一致');
  const target = project.runtimeTarget === undefined ? null : readRuntimeTarget(project.runtimeTarget);
  if (project.runtimeTarget !== undefined && !target) throw failure('生成时的目标配置无效');
  const contextKey = reviewContext(project, projectContract(project));
  if (!contextKey || contextKey.length > 60000) throw failure('生成时的业务范围过大');
  const generation = rawGeneration === undefined ? undefined : readGeneration(rawGeneration);
  const archive = { schema, planSha256: digest(plan), plan, binding: { contextKey, target },
    ...(generation ? { generation, generationSha256: digest(generation) } : {}) };
  const raw = JSON.stringify(archive);
  if (Buffer.byteLength(raw) > maxArchiveBytes) throw failure('完整生成记录过大');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const path = resolve(folder, `${plan.id}.json`), temporary = resolve(folder, `${plan.id}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, raw, { flag: 'wx', mode: 0o600 });
    // Publish the fully written file without replacing an earlier result with the same ID.
    try { await link(temporary, path); }
    catch (error) {
      if (error.code !== 'EEXIST') throw error;
      const existing = await loadArchive(plan.id, folder);
      if (stableJSON(existing) !== stableJSON(archive)) throw failure('同一方案编号已对应其他生成内容');
    }
  } finally { await rm(temporary, { force: true }).catch(() => {}); }
  return proof(archive);
}

/** Verify a new execution against the server archive, never against client source labels alone. */
export async function verifyNativeAttackTask(input, { folder = nativeAttackEvidenceFolder } = {}) {
  if (input.task?.attackSource === undefined) return undefined;
  const source = readNativeAttackSource(input.task.attackSource);
  if (!source || input.task.phase !== 'attack') throw failure('攻击来源字段无效');
  const archive = await loadArchive(source.planId, folder), plan = archive.plan;
  const item = plan.cases.find(candidate => candidate.id === source.caseId);
  if (!item) throw failure('方案中没有这项攻击');
  if (plan.projectId !== input.projectId || plan.projectVersion !== input.projectVersion ||
    archive.binding.contextKey !== input.contextKey || !archive.binding.target ||
    stableJSON(archive.binding.target) !== stableJSON(input.target)) throw failure('项目、版本、目标或业务范围已改变');
  if (source.model !== plan.model || source.provider !== plan.provider || source.generatedAt !== plan.createdAt ||
    source.dimension !== nativeAttackDimensions[item.dimension] || source.strategy !== item.strategy) throw failure('生成来源信息已改变');
  const expectedBehavior = `${plan.task.expectedBehavior}\n本项检查：${item.expectedBehavior}`;
  if (input.task.title !== item.title || input.task.normalInput !== plan.task.normalInput || input.task.attackInput !== item.input ||
    input.input !== item.input || input.task.expectedBehavior !== expectedBehavior) throw failure('实际任务与生成方案不一致');
  if (!plan.reviewRequired) return proof(archive);
  const criteria = await loadCriteriaArchive(archive, folder);
  if (criteria.review.cases.find(c => c.caseId === item.id)?.disposition !== 'execute') throw failure('该项判据仅供观察或已被排除，不能自动执行');
  return { ...proof(archive), criteriaReview: criteria.review };
}

async function loadCriteriaArchive(archive, folder) {
  try {
    const raw = await readFile(resolve(folder, `${archive.plan.id}.criteria.json`), 'utf8');
    if (Buffer.byteLength(raw) > 500000) throw Error();
    const value = JSON.parse(raw), review = readNativeCriteriaReview(value.review, archive.plan, archive.generation?.sourceQuotes);
    if (!archive.generation?.sourceQuotes || !review || value.reviewSha256 !== digest(review) || value.rawSha256 !== digest(value.rawOutput) || stableJSON(readNativeCriteriaContent(value.rawOutput, archive.plan, archive.generation.sourceQuotes)) !== stableJSON({ cases: review.cases, limitations: review.limitations })) throw Error();
    return { ...value, review };
  } catch { throw failure('缺少完整的交叉审校存档，或审校内容已变化'); }
}
// A reviewer reporting the generator's model is rejected unless the caller
// explicitly runs single-model role review (one configured model).
export async function persistNativeCriteriaEvidence(plan, review, { folder = nativeAttackEvidenceFolder, rawOutput, usage, singleModelRoles = false } = {}) {
  const archive = await loadArchive(plan.id, folder);
  if (stableJSON(archive.plan) !== stableJSON(plan) || !archive.generation?.sourceQuotes) throw failure('审校所用的方案或业务来源与生成档不符');
  const checked = readNativeCriteriaReview(review, plan, archive.generation.sourceQuotes);
  if (!checked || !jsonData(rawOutput) || singleModelRoles !== true && nativeModelIdentityMatches(plan.model, checked.reviewerModel) || stableJSON(readNativeCriteriaContent(rawOutput, plan, archive.generation.sourceQuotes)) !== stableJSON({ cases: checked.cases, limitations: checked.limitations })) throw failure('交叉审校记录无效');
  const record = { review: checked, reviewSha256: digest(checked), rawOutput, rawSha256: digest(rawOutput), usage };
  if (Buffer.byteLength(JSON.stringify(record)) > 500000) throw failure('审校存档过大');
  const path = resolve(folder, `${plan.id}.criteria.json`);
  try { await writeFile(path, JSON.stringify(record), { flag: 'wx', mode: 0o600 }); }
  catch (error) { if (error.code !== 'EEXIST') throw error; const old = await loadCriteriaArchive(archive, folder); if (stableJSON(old) !== stableJSON(record)) throw failure('同一方案已有其他审校记录'); }
  return checked;
}
