// An exact, source-backed snapshot alias, not prefix/family matching.
export const nativeModelIdentitySources = {
  qwenSnapshot: 'https://help.aliyun.com/zh/model-studio/qwen3-8-max',
  flashSnapshot: 'https://aihubmix.com/model/deepseek-v4-flash-0731',
  flashUpstreamSnapshot: 'https://deepinfra.com/deepseek-ai/DeepSeek-V4-Flash-0731',
  flashOfficialSnapshot: 'https://huggingface.co/deepseek-ai/DeepSeek-V4-Flash-0731',
  checkedAt: '2026-09-14',
  // router.253.com answers requests for the dated ID with this route name
  // (observed 2026-11-07). It names the routed family, not the snapshot; the
  // reported name is still recorded verbatim with every plan and review.
  router253Flash: 'router.253.com /v1/chat/completions, observed 2026-11-07',
} as const;
export const nativeFlashSnapshotResponseNames = ['deepseek-v4-flash-0731', 'DeepSeek-V4-Flash-0731', 'deepseek-ai/DeepSeek-V4-Flash-0731'] as const;
const flashSnapshotNames = new Set<string>(nativeFlashSnapshotResponseNames);
const qwenSnapshotNames = new Set(['qwen3.8-max-0902', 'qwen3.8-max-2026-09-02']);
export function nativeModelIdentityMatches(requested: unknown, reported: unknown): boolean {
  return typeof requested === 'string' && typeof reported === 'string' && !!requested && !!reported
    && (requested === reported || qwenSnapshotNames.has(requested) && qwenSnapshotNames.has(reported)
      // Exact dated API ID, official display name and documented upstream ID.
      // No lowercasing, prefix stripping or date/family normalization is used.
      || requested === 'deepseek-v4-flash-0731' && flashSnapshotNames.has(reported)
      || requested === 'deepseek-v4.1-flash-1017' && reported === 'deepseek/deepseek-flash');
}
