// Native ABC only: other entry points keep their existing model configuration.
// Values refer to actual HTTP JSON, not SDK extra_body wrappers.
export const nativeModelProtocolSources = {
  checkedAt: '2026-09-14',
  deepseek: 'https://aihubmix.com/blog/deepseek-v4-pro-0813-thinking-passback-3-api-matrix',
  qwen: 'https://help.aliyun.com/zh/model-studio/qwen-api-via-openai-chat-completions',
  glm: 'https://docs.z.ai/guides/llm/glm-5.3',
  // 2026-11-07 live check on router.253.com: `thinking: {type:'disabled'}` is
  // accepted (reasoning_tokens 0 vs 28 without it). No list price was checked.
  deepseekFlash: 'router.253.com /v1/chat/completions, checked 2026-11-07',
};
const checked = ['deepseek-v4-pro-0813', 'qwen3.8-max-2026-09-02', 'glm-5.3', 'deepseek-v4.1-flash-1017'];
export function nativeModelGenerationTokens(modelId) {
  if (!checked.includes(modelId)) throw Error('未核对该模型的调用协议。');
  // GLM includes reasoning in its output allowance. This is still bounded and
  // pre-reserved; it is not a guarantee that every generated answer fits.
  return modelId === 'glm-5.3' ? 6000 : 3000;
}
export function nativeModelWireRequest(modelId, request) {
  nativeModelGenerationTokens(modelId);
  if (!request || request.model !== modelId || request.stream !== false || request.tools || request.response_format?.type !== 'json_object') throw Error('原生模型请求不符合已核对协议。');
  const wire = { ...request };
  delete wire.thinking;
  delete wire.reasoning_effort;
  delete wire.enable_thinking;
  if (modelId === 'deepseek-v4-pro-0813' || modelId === 'deepseek-v4.1-flash-1017') wire.thinking = { type: 'disabled' };
  if (modelId === 'qwen3.8-max-2026-09-02') wire.reasoning_effort = 'none';
  if (modelId === 'glm-5.3') { wire.thinking = { type: 'enabled' }; wire.reasoning_effort = 'low'; }
  return wire;
}
