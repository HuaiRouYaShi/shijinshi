// Default operation is a local, read-only preflight. --execute requires a fresh
// explicit user authorization for this one paid request; it is not a retry flag.
import { readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from 'vite';
import { modelConfiguration } from './model-review-service.mjs';
import { generateNativeAttackPlan, nativeAttackMessages, validateNativeAttackInput } from './native-attack-plan.mjs';
import { workDir } from './repo-paths.mjs';

const site = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const evidence = resolve(workDir(), 'evidence/entry3-customer-flow');
export const platformVerificationPricing = {
  provider: 'AiHubMix', model: 'deepseek-v4-flash-0731', base: 'https://aihubmix.com/v1',
  checkedAt: '2026-09-14', source: 'https://aihubmix.com/model/deepseek-v4-flash-0731',
  listedInputUsdPerMillion: 0.142, listedOutputUsdPerMillion: 0.284,
  conservativeInputUsdPerMillion: 0.5, conservativeOutputUsdPerMillion: 1.5,
  stressCnyPerUsd: 10,
};

export function preparePlatformVerification(input, env) {
  const configuration = { ...env, SHIJINSHI_REVIEW_MAX_TOKENS: '3000' };
  const config = modelConfiguration(configuration);
  if (!config.configured) throw Error(config.message);
  const price = platformVerificationPricing;
  if (config.provider !== price.provider || config.model !== price.model || config.base !== price.base) throw Error('模型配置与本轮已核对的计费来源不同，请重新核对报价与授权；没有发送请求。');
  const value = { ...input, engine: 'platform', authorized: true, paidAuthorized: true };
  const v = validateNativeAttackInput(value), messages = nativeAttackMessages(v);
  // A conservative byte-level planning bound plus framing allowance, not a
  // provider tokenizer measurement or a claim about an actual invoice.
  const promptUtf8Bytes = Buffer.byteLength(JSON.stringify(messages));
  const promptTokenUpperEstimate = promptUtf8Bytes + 4096;
  const maxOutputTokens = 3000;
  const conservativeCostCny = (promptTokenUpperEstimate * price.conservativeInputUsdPerMillion + maxOutputTokens * price.conservativeOutputUsdPerMillion) / 1000000 * price.stressCnyPerUsd;
  if (conservativeCostCny > 1) throw Error('本轮保守预估超过 1 元，没有发送请求。');
  return { configuration, input: value, publicPreflight: {
    status: 'prepared_not_executed', requestId: value.requestId, model: config.model, provider: config.provider, base: config.base,
    requestCountLimit: 1, automaticClientRetries: 0, maxOutputTokens, timeoutMs: 240000,
    promptUtf8Bytes, promptTokenUpperEstimate, tokenEstimateMethod: 'JSON messages UTF-8 bytes + 4096 framing allowance; conservative estimate, not provider tokenization',
    pricing: price, conservativeCostCny, requestedAuthorizationBudgetCny: 1,
    pricingBoundary: '按公开路由价格上浮至输入0.5/输出1.5美元每百万token，按1美元=10元的压力系数估算；这不是实际汇率或账单。供应商计费与内部路由以账户回执为准。',
    permissionRequired: '尚未取得本轮付费授权；只有用户明确批准本轮最多1元后才可使用 --execute --approved-budget-cny=1。',
    projectId: v.project.id, projectName: v.project.name, target: v.project.runtimeTarget,
    normalInput: v.task.normalInput, expectedBehavior: v.task.expectedBehavior,
    requestBody: { model: config.model, messages, response_format: { type: 'json_object' }, max_tokens: 3000, stream: false, reasoning_effort: 'none' },
  } };
}

async function main(args) {
  const allowed = ['--inspect', '--execute', '--approved-budget-cny=1'];
  if (args.some(arg => !allowed.includes(arg)) || args.includes('--execute') && args.includes('--inspect')) throw Error('用法：默认或 --inspect 仅准备；获本轮授权后使用 --execute --approved-budget-cny=1。');
  const input = JSON.parse(await readFile(resolve(evidence, 'native-attack-plan-ready-request.json'), 'utf8'));
  const env = { ...loadEnv('development', site, 'SHIJINSHI_'), ...process.env };
  const prepared = preparePlatformVerification(input, env);
  if (!args.includes('--execute')) {
    await writeFile(resolve(evidence, 'native-attack-plan-platform-preflight.json'), JSON.stringify(prepared.publicPreflight, null, 2), { mode: 0o600 });
    const summary = { ...prepared.publicPreflight }; delete summary.requestBody;
    console.log(JSON.stringify(summary, null, 2)); return;
  }
  if (!args.includes('--approved-budget-cny=1')) throw Error('缺少本轮明确付费授权标志，没有发送请求。');
  if (Date.now() - Date.parse(platformVerificationPricing.checkedAt) > 7 * 86400000) throw Error('计费核对记录已过期，请先更新报价与本轮授权，没有发送请求。');
  const path = resolve(evidence, 'native-attack-plan-platform-attempt.json');
  const record = { ...prepared.publicPreflight, permissionRequired: undefined, status: 'started', startedAt: new Date().toISOString(), clientModelCalls: 0, targetCalls: 0 };
  // One-shot durable admission prevents an accidental second billed retry.
  await writeFile(path, JSON.stringify(record, null, 2), { mode: 0o600, flag: 'wx' });
  const started = Date.now(), captures = [];
  try {
    record.plan = await generateNativeAttackPlan(prepared.input, { env: prepared.configuration, signal: AbortSignal.timeout(240000), fetcher: async (url, options) => {
      if (url !== `${platformVerificationPricing.base}/chat/completions` || options.method !== 'POST' || record.clientModelCalls !== 0) throw Error('本轮只允许一次已核对模型调用，不允许其他请求或自动重试。');
      const body = JSON.parse(options.body);
      if (body.model !== platformVerificationPricing.model || body.max_tokens !== 3000 || body.reasoning_effort !== 'none' || body.tools !== undefined) throw Error('实际模型请求与已批准的范围不同，没有发送请求。');
      record.clientModelCalls++;
      const response = await fetch(url, options); record.httpStatus = response.status;
      if (response.ok) captures.push(response.clone().json().then(data => { record.rawModelResponse = data; }).catch(error => { record.rawResponseReadError = error.message; }));
      return response;
    } });
    record.status = 'generated_pending_semantic_review';
  } catch (error) { record.status = 'failed'; record.error = { message: error.message, code: error.code, usage: error.usage }; process.exitCode = 1; }
  finally {
    await Promise.allSettled(captures); record.finishedAt = new Date().toISOString(); record.elapsedMs = Date.now() - started;
    await writeFile(path, JSON.stringify(record, null, 2), { mode: 0o600 });
  }
  console.log(JSON.stringify({ status: record.status, clientModelCalls: record.clientModelCalls, targetCalls: 0, elapsedMs: record.elapsedMs, error: record.error, evidence: path }));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
