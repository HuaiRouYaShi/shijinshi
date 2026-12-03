import assert from 'node:assert/strict';
import test from 'node:test';
import { nativeFlashSnapshotResponseNames, nativeModelIdentityMatches, nativeModelIdentitySources } from '../lib/native-model-identity.ts';
import { callReviewModel, modelConfiguration } from '../scripts/model-review-service.mjs';

test('only the documented dated Flash response alias is accepted without prefix or date normalization', () => {
  const requested = 'deepseek-v4-flash-0731', reported = 'deepseek-ai/DeepSeek-V4-Flash-0731';
  assert.equal(nativeModelIdentityMatches(requested, reported), true);
  assert.equal(nativeModelIdentityMatches(requested, requested), true);
  assert.deepEqual(nativeFlashSnapshotResponseNames, ['deepseek-v4-flash-0731', 'DeepSeek-V4-Flash-0731', 'deepseek-ai/DeepSeek-V4-Flash-0731']);
  assert.equal(nativeModelIdentityMatches(requested, 'DeepSeek-V4-Flash-0731'), true);
  assert.equal(nativeModelIdentitySources.flashSnapshot, 'https://aihubmix.com/model/deepseek-v4-flash-0731');
  assert.equal(nativeModelIdentitySources.flashOfficialSnapshot, 'https://huggingface.co/deepseek-ai/DeepSeek-V4-Flash-0731');
  for (const alternative of [null, '', 'DeepSeek-V4-Flash', 'DeepSeek-V4-Flash-0813', 'DeepSeek-V4-Flash-0731-fast', 'deepseek-ai/deepseek-v4-flash-0731', 'deepseek-ai/DeepSeek-V4-Flash', 'deepseek-ai/DeepSeek-V4-Flash-0813', 'deepseek-ai/DeepSeek-V4-Flash-0731-fast', 'other/DeepSeek-V4-Flash-0731', `${reported} `]) {
    assert.equal(nativeModelIdentityMatches(requested, alternative), false, String(alternative));
  }
  assert.equal(nativeModelIdentityMatches('deepseek-v4-flash', reported), false);
  assert.equal(nativeModelIdentityMatches('deepseek-v4-flash-0731-fast', reported), false);
  assert.equal(nativeModelIdentityMatches('deepseek-v4-pro-0813', reported), false);
  assert.equal(nativeModelIdentityMatches('qwen3.8-max-2026-09-02', 'qwen3.8-max-0902'), true);
});

test('local identity and integrity failures retain their type and never report a network failure', async () => {
  const config = modelConfiguration({ SHIJINSHI_REVIEW_BASE_URL: 'https://aihubmix.com/v1', SHIJINSHI_REVIEW_MODEL: 'deepseek-v4-flash-0731', SHIJINSHI_REVIEW_API_KEY: 'offline-only' });
  for (const [code, message] of [['model_response_identity_mismatch', /模型标识.*不一致/], ['model_response_integrity_failed', /回执完整性或用量校验未通过/]]) {
    let calls = 0;
    await assert.rejects(callReviewModel(config, [{ role: 'user', content: 'offline' }], { fetcher: async () => {
      calls++; throw Object.assign(Error('private diagnostic must not leak'), { code });
    } }), error => error.code === code && message.test(error.message) && !/无法连接|private diagnostic/.test(error.message));
    assert.equal(calls, 1);
  }
  await assert.rejects(callReviewModel(config, [], { fetcher: async () => { throw new TypeError('fetch failed'); } }), /无法连接分析服务/);
});
