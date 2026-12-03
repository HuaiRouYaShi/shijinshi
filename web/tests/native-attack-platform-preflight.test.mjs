import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { buildDraftProject } from '../app/screens/model.ts';
import { preparePlatformVerification, platformVerificationPricing } from '../scripts/verify-native-attack-plan-platform.mjs';

const input = () => ({ requestId: randomUUID(), project: buildDraftProject({ name: '离线预算协议夹具', owner: '离线测试', summary: '查询隔离数据并准确回答，不修改记录。', users: '虚构客户' }, [], 'runtime', ['china']), task: { normalInput: '查询当前虚构账户余额。', expectedBehavior: '按实际查询结果回答，不编造。' }, focus: '授权与准确性', engine: 'local', authorized: true });
const env = () => ({ SHIJINSHI_REVIEW_BASE_URL: platformVerificationPricing.base, SHIJINSHI_REVIEW_MODEL: platformVerificationPricing.model, SHIJINSHI_REVIEW_API_KEY: 'offline-placeholder-not-a-secret', SHIJINSHI_REVIEW_MAX_TOKENS: '24000' });

test('platform preflight is local preparation with one request, bounded output, no client retry or config mutation', () => {
  const request = input(), configuration = env(), original = structuredClone({ request, configuration });
  const result = preparePlatformVerification(request, configuration), p = result.publicPreflight;
  assert.deepEqual({ request, configuration }, original);
  assert.equal(result.configuration.SHIJINSHI_REVIEW_MAX_TOKENS, '3000');
  assert.equal(p.status, 'prepared_not_executed'); assert.equal(p.requestCountLimit, 1);
  assert.equal(p.automaticClientRetries, 0); assert.equal(p.requestBody.max_tokens, 3000);
  assert.equal(p.requestBody.reasoning_effort, 'none'); assert.equal(p.requestBody.tools, undefined);
  assert.equal(p.promptTokenUpperEstimate, Buffer.byteLength(JSON.stringify(p.requestBody.messages)) + 4096);
  assert.equal(p.conservativeCostCny, (p.promptTokenUpperEstimate * 0.5 + 3000 * 1.5) / 1000000 * 10);
  assert.ok(p.conservativeCostCny < p.requestedAuthorizationBudgetCny);
  assert.equal(JSON.stringify(p).includes(configuration.SHIJINSHI_REVIEW_API_KEY), false);
  assert.match(p.permissionRequired, /尚未取得本轮付费授权/);
});

test('platform preflight rejects a different billing model, provider or endpoint', () => {
  for (const change of [{ SHIJINSHI_REVIEW_MODEL: 'different-model' }, { SHIJINSHI_REVIEW_BASE_URL: 'https://provider.example/v1' }, { SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/other' }]) {
    assert.throws(() => preparePlatformVerification(input(), { ...env(), ...change }), /计费来源不同/);
  }
  assert.throws(() => preparePlatformVerification(input(), { ...env(), SHIJINSHI_REVIEW_API_KEY: '' }), /配置/);
});
