import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

const models = Object.freeze([
  Object.freeze({ id: 'deepseek-v4-pro-0813', label: 'DeepSeek V4 Pro', inputUsdPerMillion: 1.3944, outputUsdPerMillion: 4.1832, priceNote: '峰时价格；不使用低谷折扣' }),
  Object.freeze({ id: 'qwen3.8-max-2026-09-02', label: 'Qwen3.8 Max', inputUsdPerMillion: 1.69, outputUsdPerMillion: 5.07, cacheWriteUsdPerMillion: 2.1125, priceNote: '未使用缓存折扣' }),
  Object.freeze({ id: 'glm-5.3', label: 'GLM 5.3', inputUsdPerMillion: 1.1268, outputUsdPerMillion: 3.9438, priceNote: '原价；不使用限时九折' }),
]);
// Default A/B/C rotation; unchanged unless SHIJINSHI_ARENA_MODELS selects others.
export const nativeModelIds = Object.freeze(models.map(model => model.id));
// Models with a checked call protocol but no checked list price: always unpriced.
const extraModels = Object.freeze([
  Object.freeze({ id: 'deepseek-v4.1-flash-1017', label: 'DeepSeek V4.1 Flash' }),
]);
const knownModels = [...models, ...extraModels];
/**
 * Server-selected generation/review rotation. SHIJINSHI_ARENA_MODELS is a
 * comma-separated list of 1–3 distinct models with a checked call protocol.
 * One model means the same model reviews in a separate role, never presented
 * as an independent second model. Invalid lists fail closed (no silent default).
 */
export function nativeArenaModelIds(env = process.env) {
  const raw = env?.SHIJINSHI_ARENA_MODELS;
  if (raw === undefined || raw === null || typeof raw === 'string' && !raw.trim()) return nativeModelIds;
  const ids = typeof raw === 'string' ? raw.split(',').map(id => id.trim()) : [];
  if (!ids.length || ids.length > 3 || ids.some(id => !knownModels.some(model => model.id === id)) || new Set(ids).size !== ids.length) {
    throw error('SHIJINSHI_ARENA_MODELS 只能列出 1–3 个已核对调用协议的不同模型。', 'unpriced_model');
  }
  return Object.freeze(ids);
}
const arenaIdsOrNull = env => { try { return nativeArenaModelIds(env); } catch { return null; } };
// Legacy default route for an arena-only key. Any OpenAI-compatible service may
// be configured instead; list prices below are only known for this route.
const LEGACY_BASE = 'https://aihubmix.com/v1';
const VERSION = 'shijinshi.native-model-budget.v1';
const PRICING_VERSION = 'aihubmix-abc-conservative-2026-09-14';
const UNPRICED_VERSION = 'unpriced-user-confirmed-cap';
const INPUT_RATE = 3, OUTPUT_RATE = 8, FX_STRESS = 10, FRAMING = 4096;
const MAX_CNY_PER_MILLION = 1000;
const MAX_INPUT = 64000, MAX_OUTPUT = 6000, MICROS = 1000000;
const terminal = ['completed', 'failed', 'timeout', 'cancelled'];
const stages = ['generate', 'review'];
const queues = new Map();
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && Object.getPrototypeOf(value) === Object.prototype;
const keys = (value, allowed) => plain(value) && Object.keys(value).every(key => allowed.includes(key));
const idOK = value => typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(value);
const hash = value => createHash('sha256').update(value).digest('hex');
const clone = value => structuredClone(value);
const error = (message, code) => Object.assign(new Error(message), { code });
const amount = micros => Number((micros / MICROS).toFixed(6));

function modelInfo(modelId, ids = nativeModelIds) {
  const model = ids.includes(modelId) && knownModels.find(model => model.id === modelId);
  if (!model) throw error('只允许本轮已配置的生成与审校模型。', 'unpriced_model');
  return model;
}
const listPriced = model => typeof model.inputUsdPerMillion === 'number' && typeof model.outputUsdPerMillion === 'number';
function outputLimit(value) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_OUTPUT) throw error('模型输出上限须为 1–6000 tokens。', 'unbounded_request');
  return value;
}
const UNCONFIGURED = '平台生成攻击需要服务端配置模型服务地址与密钥；尚未发送调用。';
function serviceBase(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 2000) return null;
  let url;
  try { url = new URL(value.trim()); } catch { return null; }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (!(url.protocol === 'https:' || url.protocol === 'http:' && local) || url.username || url.password || url.search || url.hash) return null;
  return { base: url.href.replace(/\/+$/, ''), host: url.hostname };
}
// Provider is an internal record label, derived from the configured host; it is
// never shown to customers as a vendor name.
const providerLabel = host => host === 'aihubmix.com' ? 'AiHubMix' : host;
function configuration(env) {
  const hasArenaKey = typeof env.SHIJINSHI_ARENA_API_KEY === 'string' && !!env.SHIJINSHI_ARENA_API_KEY;
  const apiKey = hasArenaKey ? env.SHIJINSHI_ARENA_API_KEY : env.SHIJINSHI_REVIEW_API_KEY;
  // An arena key without its own address keeps the legacy route; otherwise the
  // review key is reused only with the review service's own address.
  const service = serviceBase(hasArenaKey ? (env.SHIJINSHI_ARENA_BASE_URL || LEGACY_BASE) : env.SHIJINSHI_REVIEW_BASE_URL);
  if (!service || typeof apiKey !== 'string' || !apiKey.trim() || apiKey.length > 4000 || /[^\x21-\x7e]/.test(apiKey)) {
    return { configured: false, message: UNCONFIGURED };
  }
  return { configured: true, apiKey, base: service.base, provider: providerLabel(service.host) };
}
const LEGACY_PRICING = Object.freeze({ version: PRICING_VERSION, known: true, inputRate: INPUT_RATE, outputRate: OUTPUT_RATE, cnyPerUsdStress: FX_STRESS });
const UNPRICED = Object.freeze({ version: UNPRICED_VERSION, known: false, inputRate: null, outputRate: null, cnyPerUsdStress: null });
function rate(value) {
  if (typeof value !== 'string' || !/^\d{1,4}(?:\.\d{1,6})?$/.test(value.trim())) return null;
  const number = Number(value);
  return number > 0 && number <= MAX_CNY_PER_MILLION ? number : null;
}
/**
 * Reservation rates come only from server configuration: explicit CNY per
 * million tokens, the checked legacy route, or unknown. Unknown is never
 * replaced by an assumed price; the user confirms a cap that is enforced by
 * call count and token bounds only.
 */
function pricingFor(env) {
  const input = rate(env.SHIJINSHI_ARENA_INPUT_CNY_PER_MILLION), output = rate(env.SHIJINSHI_ARENA_OUTPUT_CNY_PER_MILLION);
  if (input !== null && output !== null) return Object.freeze({ version: `configured-cny-per-million-${input}-${output}`, known: true, inputRate: input, outputRate: output, cnyPerUsdStress: 1 });
  const config = configuration(env), ids = arenaIdsOrNull(env);
  // Legacy list prices cover only the default A/B/C; any other model is unpriced.
  if (ids && ids.every(id => listPriced(knownModels.find(model => model.id === id))) && (!config.configured || config.base === LEGACY_BASE)) return LEGACY_PRICING;
  return UNPRICED;
}

/** Public metadata is deliberately constructed, never copied from environment/config. */
export function nativeModelBudgetStatus(env = process.env) {
  const ids = arenaIdsOrNull(env);
  const configured = ids ? configuration(env) : { configured: false, message: 'SHIJINSHI_ARENA_MODELS 配置无效：只能列出 1–3 个已核对调用协议的不同模型；尚未发送调用。' };
  const pricing = pricingFor(env), selected = (ids || nativeModelIds).map(id => knownModels.find(model => model.id === id));
  const legacy = configured.configured && configured.base === LEGACY_BASE, calls = selected.length * 2;
  const bounds = { framingTokens: FRAMING, maxInputTokenBound: MAX_INPUT, maxOutputTokens: MAX_OUTPUT, maxCalls: calls,
    maxTotalInputTokens: MAX_INPUT * calls, maxTotalOutputTokens: MAX_OUTPUT * calls };
  return {
    configured: configured.configured, provider: configured.configured ? configured.provider : null, base: configured.configured ? configured.base : null,
    message: configured.configured ? '服务端配置已读取；未调用模型验证可用性。' : configured.message,
    // multi-model: each plan is reviewed by the next model; single-model-roles:
    // one model generates and then reviews in a separate reviewer role.
    reviewMode: selected.length === 1 ? 'single-model-roles' : 'multi-model',
    // List prices and source pages are only known for the legacy route.
    models: selected.map(model => legacy && listPriced(model) ? { ...model, source: `https://aihubmix.com/model/${model.id}` } : { id: model.id, label: model.label }),
    defaultRounds: 1, maxRounds: 2, defaultMaxCalls: calls, maxCalls: calls, maxCampaignCalls: calls * 2,
    minBudgetCny: 1, maxBudgetCny: 50, httpRetries: 0,
    pricing: pricing === LEGACY_PRICING ? { version: PRICING_VERSION, known: true, checkedAt: '2026-09-14', live: false,
      reservationInputUsdPerMillion: INPUT_RATE, reservationOutputUsdPerMillion: OUTPUT_RATE,
      cnyPerUsdStress: FX_STRESS, ...bounds,
      basis: '保守预留高于核对日的公开输入、输出及缓存写入价格；UTF-8 字节数加固定消息开销作为输入上界估计。',
      boundary: '这是本机费用预留，不是服务商账单或实时汇率。失败、超时和取消均不退还预留；本机不自动重试，渠道内部路由和收费以服务商为准。' }
      : pricing.known ? { version: pricing.version, known: true, live: false,
        reservationInputCnyPerMillion: pricing.inputRate, reservationOutputCnyPerMillion: pricing.outputRate, ...bounds,
        basis: '按服务端配置的每百万 token 单价预留；UTF-8 字节数加固定消息开销作为输入上界估计。',
        boundary: '这是本机费用预留，不是服务商账单。失败、超时和取消均不退还预留；本机不自动重试，实际收费以服务商为准。' }
      : { version: pricing.version, known: false, live: false, ...bounds,
        basis: '该模型服务的单价未配置，平台不估算金额。',
        boundary: '单价未知时，平台无法按金额预留或核对上限；只能按调用次数和每次 token 上限控制用量。所填金额是你确认承担的上限，实际费用以服务商账单为准。' },
    customerApiCost: { included: false, estimatedCny: null, status: 'unknown', message: '客户智能体接口及其业务工具费用由客户侧计费，未包含在生成与审校上限中。' },
  };
}

/** For callReviewModel: fixed exact model, fixed route, no SDK or HTTP retries. */
export function nativeModelConfiguration(modelId, env = process.env, options = {}) {
  modelInfo(modelId, nativeArenaModelIds(env));
  if (!keys(options, ['maxOutputTokens'])) throw error('不能覆盖模型渠道、费用或重试配置。', 'configuration_override');
  const maxTokens = outputLimit(options.maxOutputTokens ?? 3000);
  const config = configuration(env);
  return config.configured ? { ...config, model: modelId, remote: true, maxTokens, thinking: 'disabled', maxRetries: 0, retries: 0 } : config;
}

// Rounded up so a fractional configured rate can never under-reserve.
function reservationMicros(inputTokens, outputTokens, pricing = LEGACY_PRICING) {
  return pricing.known ? Math.ceil((inputTokens * pricing.inputRate + outputTokens * pricing.outputRate) * pricing.cnyPerUsdStress - 1e-9) : 0;
}

export function estimateNativeModelReservation(input) { return estimate(input, LEGACY_PRICING); }
function estimate(input, pricing, ids = nativeModelIds) {
  if (!keys(input, ['modelId', 'messages', 'maxOutputTokens'])) throw error('不能指定未核对价格或额外计费参数。', 'configuration_override');
  const { modelId, messages, maxOutputTokens } = input;
  modelInfo(modelId, ids); outputLimit(maxOutputTokens);
  if (!Array.isArray(messages) || !messages.length || messages.length > 32 || messages.some(message => !keys(message, ['role', 'content']) || !['system', 'user', 'assistant'].includes(message.role) || typeof message.content !== 'string')) {
    throw error('只支持有界的纯文本模型消息，工具及多模态调用不在本轮预算内。', 'unbounded_request');
  }
  const serialized = JSON.stringify(messages);
  const inputBytes = Buffer.byteLength(serialized, 'utf8');
  const inputTokenBound = inputBytes + FRAMING;
  if (inputTokenBound > MAX_INPUT) throw error('项目及审校上下文超过本轮输入上限，请缩小范围。', 'unbounded_request');
  const reservedMicros = reservationMicros(inputTokenBound, maxOutputTokens, pricing);
  return { modelId, inputBytes, inputTokenBound, maxOutputTokens, reservedMicros, reservedCny: amount(reservedMicros),
    messagesSha256: hash(serialized), pricingVersion: pricing.version };
}

function usageRecord(usage, pricing = LEGACY_PRICING) {
  if (usage === undefined || usage === null) return null;
  if (!keys(usage, ['promptTokens', 'completionTokens', 'stage']) || (usage.stage !== undefined && (typeof usage.stage !== 'string' || usage.stage.length > 100)) || ![usage.promptTokens, usage.completionTokens].every(value => value === null || Number.isSafeInteger(value) && value >= 0 && value <= 10000000)) {
    throw error('模型 token 回执格式无效；不会释放已预留费用。', 'invalid_usage');
  }
  const known = usage.promptTokens !== null && usage.completionTokens !== null;
  return { promptTokens: usage.promptTokens, completionTokens: usage.completionTokens,
    estimatedCny: known && pricing.known ? amount(reservationMicros(usage.promptTokens, usage.completionTokens, pricing)) : null,
    basis: 'provider_reported_tokens_at_conservative_rates_not_invoice' };
}

async function readLedger(path) {
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > 200000) throw error('费用记录格式无效，已停止新调用。', 'budget_corrupt');
    try { return JSON.parse(await handle.readFile('utf8')); } catch { throw error('费用记录损坏，已停止新调用。', 'budget_corrupt'); }
  } finally { await handle.close(); }
}

async function durableWrite(path, folder, value) {
  const temp = `${path}.${randomUUID()}.tmp`;
  let handle;
  try {
    handle = await open(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600);
    await handle.writeFile(`${JSON.stringify(value, null, 2)}\n`, 'utf8');
    await handle.sync(); await handle.close(); handle = null;
    await rename(temp, path);
    const directory = await open(folder, constants.O_RDONLY);
    try { await directory.sync(); } finally { await directory.close(); }
  } finally { await handle?.close(); await unlink(temp).catch(e => { if (e.code !== 'ENOENT') throw e; }); }
}

/** Serialize in-process callers and fail closed on another process or stale lock. */
async function withLock(path, work) {
  const prior = queues.get(path) || Promise.resolve();
  const next = prior.catch(() => {}).then(async () => {
    let lock;
    try { lock = await open(`${path}.lock`, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600); }
    catch (e) { if (e.code === 'EEXIST') throw error('费用记录正在使用或上次写入未确认，已停止新调用。', 'budget_locked'); throw e; }
    try { return await work(); } finally { await lock.close(); await unlink(`${path}.lock`); }
  });
  queues.set(path, next);
  try { return await next; } finally { if (queues.get(path) === next) queues.delete(path); }
}

function validateLedger(ledger, fixed, pricing) {
  if (!keys(ledger, [...Object.keys(fixed), 'createdAt', 'updatedAt', 'calls']) || Object.entries(fixed).some(([key, value]) => JSON.stringify(ledger[key]) !== JSON.stringify(value)) || !Number.isFinite(Date.parse(ledger.createdAt)) || !Number.isFinite(Date.parse(ledger.updatedAt)) || !Array.isArray(ledger.calls) || ledger.calls.length > fixed.maxCalls) {
    throw error('费用记录与本轮授权不一致，不能重置或扩大预算。', 'budget_configuration_changed');
  }
  const ids = new Set(), slots = new Set();
  let reserved = 0;
  for (const call of ledger.calls) {
    const expectedKeys = ['callId', 'modelId', 'stage', 'round', 'inputBytes', 'inputTokenBound', 'maxOutputTokens', 'reservedMicros', 'reservedCny', 'messagesSha256', 'pricingVersion', 'status', 'reservedAt', 'finishedAt', 'usage'];
    if (!keys(call, expectedKeys) || !idOK(call.callId) || !fixed.modelIds.includes(call.modelId) || !stages.includes(call.stage) || call.round !== fixed.activeRound
      || !Number.isInteger(call.inputBytes) || call.inputBytes < 1 || call.inputTokenBound !== call.inputBytes + FRAMING || call.inputTokenBound > MAX_INPUT
      || !Number.isInteger(call.maxOutputTokens) || call.maxOutputTokens < 1 || call.maxOutputTokens > MAX_OUTPUT
      || call.reservedMicros !== reservationMicros(call.inputTokenBound, call.maxOutputTokens, pricing) || call.reservedCny !== amount(call.reservedMicros)
      || !/^[0-9a-f]{64}$/.test(call.messagesSha256) || call.pricingVersion !== pricing.version || !['reserved', ...terminal].includes(call.status)
      || !Number.isFinite(Date.parse(call.reservedAt)) || (call.status === 'reserved' ? call.finishedAt !== null || call.usage !== null : !Number.isFinite(Date.parse(call.finishedAt)))) {
      throw error('费用记录不完整或被更改，已停止新调用。', 'budget_corrupt');
    }
    if (call.usage !== null) {
      const normalized = usageRecord({ promptTokens: call.usage.promptTokens, completionTokens: call.usage.completionTokens }, pricing);
      if (JSON.stringify(call.usage) !== JSON.stringify(normalized)) throw error('费用回执不完整，已停止新调用。', 'budget_corrupt');
    }
    const slot = `${call.round}:${call.stage}:${call.modelId}`;
    if (ids.has(call.callId) || slots.has(slot)) throw error('费用记录出现重复调用，已停止新调用。', 'budget_corrupt');
    ids.add(call.callId); slots.add(slot); reserved += call.reservedMicros;
  }
  if (reserved > fixed.capMicros) throw error('费用记录超过授权上限，已停止新调用。', 'budget_corrupt');
  return ledger;
}

function publicSnapshot(ledger, pricing) {
  const reservedMicros = ledger.calls.reduce((sum, call) => sum + call.reservedMicros, 0);
  return { schema: VERSION, batchId: ledger.batchId, budgetCny: amount(ledger.capMicros), reservedCny: amount(reservedMicros), priced: pricing.known,
    remainingCny: amount(ledger.capMicros - reservedMicros), requests: ledger.calls.length, maxCalls: ledger.maxCalls, rounds: ledger.rounds, activeRound: ledger.activeRound,
    billedCny: null, billingStatus: 'not_reconciled', customerApiCost: { included: false, estimatedCny: null, status: 'unknown' },
    calls: clone(ledger.calls) };
}

/**
 * Opening an existing batch resumes its exact immutable cap and every reservation.
 * A returned reserveCall result is single-use permission for ONE HTTP attempt.
 * The caller must await it before fetch and never resend a previously reserved ID.
 */
export async function openNativeModelBudget(options) {
  // `env` is the server environment the call route came from; prices are
  // derived from it, never passed in by a caller.
  if (!keys(options, ['folder', 'batchId', 'budgetCny', 'rounds', 'activeRound', 'env']) || options.env !== undefined && (typeof options.env !== 'object' || options.env === null)) throw error('不能指定价格、重试或额外调用次数。', 'configuration_override');
  const { folder, batchId, budgetCny, rounds = 1, activeRound = 1 } = options;
  const pricing = options.env === undefined ? LEGACY_PRICING : pricingFor(options.env);
  const ids = options.env === undefined ? nativeModelIds : nativeArenaModelIds(options.env);
  if (typeof folder !== 'string' || !folder.trim() || !idOK(batchId) || ![1, 2].includes(rounds) || ![1, 2].includes(activeRound) || activeRound > rounds || typeof budgetCny !== 'number' || !Number.isFinite(budgetCny) || budgetCny < 1 || budgetCny > 50 || !Number.isSafeInteger(Math.round(budgetCny * MICROS))) {
    throw error('批次费用须为 1–50 元，每模型最多两轮。', 'invalid_budget');
  }
  // Round downward: a fractional micro-yuan can never expand the approved cap.
  const capMicros = Math.floor(budgetCny * MICROS + 1e-8);
  const batchFolder = resolve(folder, batchId), path = resolve(batchFolder, 'model-budget.json');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  let created = false;
  try { await mkdir(batchFolder, { mode: 0o700 }); created = true; } catch (e) { if (e.code !== 'EEXIST') throw e; }
  const folderStat = await lstat(batchFolder);
  if (!folderStat.isDirectory() || folderStat.isSymbolicLink()) throw error('费用目录无效，已停止新调用。', 'invalid_budget_path');
  const fixed = { schema: VERSION, batchId, capMicros, rounds, activeRound, maxCalls: ids.length * 2,
    modelIds: [...ids], pricingVersion: pricing.version, inputRate: pricing.inputRate, outputRate: pricing.outputRate, cnyPerUsdStress: pricing.cnyPerUsdStress, httpRetries: 0 };
  await withLock(path, async () => {
    try { validateLedger(await readLedger(path), fixed, pricing); }
    catch (e) {
      if (e.code !== 'ENOENT') throw e;
      if (!created) throw error('既有批次缺少费用记录，不能重新获得本轮预算。', 'budget_missing');
      const now = new Date().toISOString();
      await durableWrite(path, batchFolder, { ...fixed, createdAt: now, updatedAt: now, calls: [] });
    }
  });
  const read = async () => validateLedger(await readLedger(path), fixed, pricing);
  return {
    snapshot: () => withLock(path, async () => publicSnapshot(await read(), pricing)),
    reserveCall: input => withLock(path, async () => {
      if (!keys(input, ['callId', 'modelId', 'stage', 'round', 'messages', 'maxOutputTokens']) || !idOK(input.callId) || !stages.includes(input.stage) || input.round !== activeRound) throw error('模型调用阶段或轮次无效；下一轮需重新授权并建立独立批次。', 'invalid_call');
      const reservation = estimate({ modelId: input.modelId, messages: input.messages, maxOutputTokens: input.maxOutputTokens }, pricing, ids);
      const ledger = await read();
      if (ledger.calls.some(call => call.usage && (call.usage.promptTokens > call.inputTokenBound || call.usage.completionTokens > call.maxOutputTokens))) throw error('供应商 token 回执超过事前预留上界，已停止后续调用，请核对计费。', 'usage_bound_exceeded');
      if (ledger.calls.some(call => call.callId === input.callId)) throw error('该调用已预留，不能自动重发。', 'duplicate_call');
      if (ledger.calls.some(call => call.modelId === input.modelId && call.stage === input.stage && call.round === input.round)) throw error('该模型在本轮已尝试过此阶段，不能自动重试。', 'duplicate_model_stage');
      if (ledger.calls.length >= fixed.maxCalls || ledger.calls.reduce((sum, call) => sum + call.reservedMicros, 0) + reservation.reservedMicros > capMicros) throw error('已达到本轮生成与审校的费用或请求上限，未发送下一次调用。', 'request_budget_exhausted');
      const now = new Date().toISOString();
      const record = { callId: input.callId, ...reservation, stage: input.stage, round: input.round, status: 'reserved', reservedAt: now, finishedAt: null, usage: null };
      ledger.calls.push(record); ledger.updatedAt = now;
      await durableWrite(path, batchFolder, ledger);
      return clone(record);
    }),
    recordOutcome: input => withLock(path, async () => {
      if (!keys(input, ['callId', 'status', 'usage']) || !idOK(input.callId) || !terminal.includes(input.status)) throw error('模型调用结果状态无效。', 'invalid_outcome');
      const usage = usageRecord(input.usage, pricing), ledger = await read();
      const call = ledger.calls.find(call => call.callId === input.callId);
      if (!call) throw error('不存在该调用的事前预留，不能补记为已完成。', 'reservation_missing');
      if (call.status !== 'reserved') throw error('该调用结果已记录，不能重写。', 'outcome_already_recorded');
      const now = new Date().toISOString();
      Object.assign(call, { status: input.status, finishedAt: now, usage }); ledger.updatedAt = now;
      await durableWrite(path, batchFolder, ledger);
      return publicSnapshot(ledger, pricing);
    }),
  };
}
