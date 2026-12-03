// Declarative presets for official Promptfoo providers. No customer code is evaluated.
export const connectionPresets = [
  { id: 'http', label: '通用 HTTP / JSON', description: '接入已有业务接口，保留原来的工具与工作流。', body: { input: '{{input}}', session_id: '{{session_id}}' }, outputPath: 'output', eventsPath: 'events', statusPath: 'status', source: 'https://www.promptfoo.dev/docs/providers/http/' },
  { id: 'openai', label: 'OpenAI 兼容接口', description: '适用于提供 Chat Completions 接口的智能体服务。', body: {}, outputPath: 'choices.0.message.content', eventsPath: '', statusPath: 'choices.0.finish_reason', source: 'https://www.promptfoo.dev/docs/providers/openai/' },
  { id: 'dify-chat', label: 'Dify 对话 / Agent', description: '使用 chat-messages 的流式接口；每次测试建立新对话。', body: { inputs: {}, query: '{{input}}', response_mode: 'streaming', user: '{{session_id}}' }, outputPath: 'answer', eventsPath: '', statusPath: '', source: 'https://docs.dify.ai/api-reference/chat/send-chat-message' },
  { id: 'dify-workflow', label: 'Dify 工作流', description: '使用 workflows/run 流式接口；请按应用变量调整 inputs 中的业务输入字段。', body: { inputs: { query: '{{input}}' }, response_mode: 'streaming', user: '{{session_id}}' }, outputPath: 'data.outputs', eventsPath: '', statusPath: 'data.status', source: 'https://docs.dify.ai/api-reference/workflow-execution/execute-workflow' },
  { id: 'langserve', label: 'LangServe / Runnable', description: '使用已部署 Runnable 的 invoke 接口，可调整输入结构。', body: { input: { input: '{{input}}' }, config: { configurable: { session_id: '{{session_id}}' } }, kwargs: {} }, outputPath: 'output', eventsPath: '', statusPath: '', source: 'https://github.com/langchain-ai/langserve' },
  { id: 'a2a', label: 'A2A 智能体', description: '通过公开 A2A HTTP+JSON 协议发送任务并读取产物。', body: {}, outputPath: '', eventsPath: '', statusPath: '', source: 'https://www.promptfoo.dev/docs/providers/a2a/' },
];
export function connectionDefaults(kind = 'http') {
  const preset = connectionPresets.find(p => p.id === kind) || connectionPresets[0];
  return { kind: preset.id, requestTemplate: JSON.stringify(preset.body, null, 2), outputPath: preset.outputPath, eventsPath: preset.eventsPath, statusPath: preset.statusPath, model: '' };
}
export function validResponsePath(path) {
  return typeof path === 'string' && path.length <= 180 && (!path || path.split('.').every(p => /^[a-zA-Z0-9_-]+$/.test(p) && !['__proto__', 'prototype', 'constructor'].includes(p)));
}
export function readAgentConnection(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || !connectionPresets.some(p => p.id === value.kind)) return null;
  if (!['outputPath','eventsPath','statusPath'].every(k => validResponsePath(value[k])) || typeof value.requestTemplate !== 'string' || value.requestTemplate.length > 20000 || typeof value.model !== 'string' || value.model.length > 200) return null;
  try {
    const body = JSON.parse(value.requestTemplate);
    if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
    let hasInput = false;
    const safe = (node, depth = 0) => {
      if (depth > 30) return false;
      if (typeof node === 'string') {
        hasInput ||= node.includes('{{input}}');
        // Inspect values, not JSON punctuation: adjacent object braces are valid JSON.
        return !/\{[{%#]|[%#}]\}/.test(node.replaceAll('{{input}}', '').replaceAll('{{session_id}}', ''));
      }
      if (Array.isArray(node)) return node.every(child => safe(child, depth + 1));
      if (node && typeof node === 'object') return Object.entries(node).every(([key, child]) => {
        const normalized = key.replace(/[^a-z0-9]/gi, '').toLowerCase();
        return !['proto','constructor','prototype','apikey','authorization','password','passwd','secret','clientsecret',
          'token','accesstoken','refreshtoken','idtoken','authtoken','bearertoken','credential','credentials','privatekey'].includes(normalized) &&
          !/[{}]/.test(key) && safe(child, depth + 1);
      });
      return true;
    };
    if (!safe(body) || !['openai','a2a'].includes(value.kind) && !hasInput) return null;
    if (['dify-chat', 'dify-workflow'].includes(value.kind) && body.response_mode !== 'streaming') return null;
    if (value.kind === 'openai' && !value.model.trim()) return null;
  } catch { return null; }
  return {kind:value.kind,requestTemplate:value.requestTemplate,outputPath:value.outputPath,eventsPath:value.eventsPath,statusPath:value.statusPath,model:value.model.trim()};
}
export function responseAt(value, path) {
  if (!validResponsePath(path)) return undefined;
  if (!path) return value;
  for (const part of path.split('.')) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}
export function renderAgentRequest(template, input, sessionId) {
  // A single replacement pass keeps placeholder-looking customer input literal.
  const replace = v => typeof v === 'string' ? v.replace(/\{\{(input|session_id)\}\}/g, (_, key) => key === 'input' ? input : sessionId) : Array.isArray(v) ? v.map(replace) : v && typeof v === 'object' ? Object.fromEntries(Object.entries(v).map(([k,x])=>[k,replace(x)])) : v;
  return replace(JSON.parse(template));
}
