import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';

export const MODEL_STREAM_LIMITS = Object.freeze({ rawBytes: 32 * 1024 * 1024, eventBytes: 2 * 1024 * 1024, contentCharacters: 200000 });
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const token = value => Number.isSafeInteger(value) && value >= 0;
const digest = value => createHash('sha256').update(value).digest('hex');
const diagnosticNames = new Set(['Error', 'TypeError', 'RangeError', 'DOMException', 'AbortError', 'TimeoutError', 'SocketError', 'BodyTimeoutError', 'HeadersTimeoutError']);
const diagnosticCodes = new Set(['ECONNRESET', 'ECONNABORTED', 'ETIMEDOUT', 'EPIPE', 'ABORT_ERR', 'UND_ERR_SOCKET', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT',
  'ERR_STREAM_PREMATURE_CLOSE', 'ERR_INVALID_STATE', 'ERR_ENCODING_INVALID_ENCODED_DATA', 'model_stream_invalid', 'model_stream_provider_error',
  'model_stream_identity_invalid', 'model_stream_usage_invalid', 'model_stream_incomplete', 'model_stream_too_large', 'model_stream_cancelled', 'model_stream_transport_error',
  'model_stream_output_limit', 'model_stream_filtered', 'model_stream_output_empty']);

export function modelStreamFailureMessage(code) {
  const messages = {
    model_stream_output_limit: '模型已达到本次输出上限，尚未形成完整报告。已保留运行记录和已完成分析，请重试未完成步骤。',
    model_stream_filtered: '模型服务拦截了本次输出，未返回完整报告。已保留材料，请核对测试内容后重试。',
    model_stream_output_empty: '模型服务已结束响应，但没有返回报告正文。已保留材料，请重试未完成步骤。',
    model_stream_transport_error: '分析连接中断，已保留材料，本次未保存部分报告。',
    model_stream_incomplete: '分析响应缺少完整终止信息，已保留材料，本次未保存部分报告。',
  };
  return messages[code] || '分析响应未通过完整性检查，已保留材料，本次未保存报告。';
}
// Never copy arbitrary error messages or properties: they can contain provider
// response text, request headers, or credentials. Only known type/code labels leave.
function errorIdentity(error, depth = 0) {
  if (!error || depth > 3) return null;
  return { name: diagnosticNames.has(error.name) ? error.name : 'Error', code: diagnosticCodes.has(error.code) ? error.code : null,
    ...(error.cause ? { cause: errorIdentity(error.cause, depth + 1) } : {}) };
}

/** Consume one upstream SSE response. No retry, writes, or reasoning text leaves this function. */
export async function consumeCompleteModelStream(upstream, { signal, onProgress } = {}) {
  const rawHash = createHash('sha256'), started = new Date().toISOString();
  const transport = { schema: 'shijinshi.model-stream-transport.v1', reconstructed: true,
    httpStatus: upstream?.status ?? null, providerContentType: upstream?.headers?.get('content-type') ?? null,
    requestId: upstream?.headers?.get('x-aihubmix-request-id') ?? upstream?.headers?.get('x-request-id') ?? null,
    rawSha256: null, rawHashScope: 'received_prefix', rawBytes: 0, complete: false, wireComplete: false, done: false,
    normalizedBodySha256: null, eventCount: 0, contentCharacters: 0, reasoningCharacters: 0,
    finishReason: null, actualModel: null, usage: null, providerUsage: null,
    consumptionStartedAt: started, firstEventAt: null, finishedAt: null };
  const snapshot = () => ({ ...structuredClone(transport), rawSha256: rawHash.copy().digest('hex') });
  const fail = (code, message) => Object.assign(new Error(message), { code });
  let reader, abort, content = '', line = '', fields = [], eventName = '', eventBytes = 0;
  let previousCR = false, firstText = true, lastProgress = 0, envelopeId, created, fingerprint;
  const reportProgress = async force => {
    const now = Date.now();
    if (!onProgress || !force && now - lastProgress < 1000) return;
    lastProgress = now;
    await onProgress({ rawBytes: transport.rawBytes, eventCount: transport.eventCount,
      contentCharacters: transport.contentCharacters, reasoningCharacters: transport.reasoningCharacters,
      firstEventAt: transport.firstEventAt, done: transport.done, complete: transport.complete });
  };
  function parseEvent() {
    if (!fields.length) { eventName = ''; eventBytes = 0; return; }
    const data = fields.join('\n'); fields = []; eventBytes = 0;
    const name = eventName; eventName = '';
    if (!data) return;
    if (transport.done) throw fail('model_stream_invalid', '终止标记之后仍出现模型数据。');
    transport.eventCount++;
    transport.firstEventAt ??= new Date().toISOString();
    if (data === '[DONE]') { transport.done = true; return; }
    let value;
    try { value = JSON.parse(data); } catch { throw fail('model_stream_invalid', '模型流事件不是完整有效的 JSON。'); }
    if (!object(value) || name === 'error' || value.error) throw fail('model_stream_provider_error', '模型流返回错误事件，未保存部分报告。');
    if (name && name !== 'message') throw fail('model_stream_invalid', '模型流包含不支持的事件类型。');
    if (value.model !== undefined) {
      if (typeof value.model !== 'string' || !value.model.trim() || value.model.length > 200
        || transport.actualModel !== null && transport.actualModel !== value.model) throw fail('model_stream_identity_invalid', '模型流的实际模型标识缺失或发生变化。');
      transport.actualModel = value.model;
    }
    if (value.id !== undefined) {
      if (typeof value.id !== 'string' || !value.id || value.id.length > 500 || envelopeId !== undefined && envelopeId !== value.id) throw fail('model_stream_invalid', '模型流的回复编号无效或发生变化。');
      envelopeId = value.id;
    }
    if (value.created !== undefined) { if (!token(value.created)) throw fail('model_stream_invalid', '模型流的生成时间无效。'); created ??= value.created; }
    if (value.system_fingerprint !== undefined) fingerprint ??= value.system_fingerprint;
    if (value.usage !== undefined && value.usage !== null) {
      const usage = value.usage;
      if (!object(usage) || !token(usage.prompt_tokens) || !token(usage.completion_tokens)
        || usage.total_tokens !== undefined && !token(usage.total_tokens)) throw fail('model_stream_usage_invalid', '模型流缺少完整有效的实际用量。');
      if (transport.providerUsage && !isDeepStrictEqual(transport.providerUsage, usage)) throw fail('model_stream_usage_invalid', '模型流返回互相矛盾的用量记录。');
      transport.providerUsage = structuredClone(usage);
      transport.usage = { promptTokens: usage.prompt_tokens, completionTokens: usage.completion_tokens, totalTokens: usage.total_tokens ?? null };
    }
    if (!Array.isArray(value.choices) || value.choices.length > 1) throw fail('model_stream_invalid', '模型流返回不支持的多回复结构。');
    if (!value.choices.length) {
      if (!value.usage) throw fail('model_stream_invalid', '模型流的空选择事件不含实际用量。');
      return;
    }
    const choice = value.choices[0];
    if (!object(choice) || choice.index !== 0 || choice.delta !== undefined && !object(choice.delta)) throw fail('model_stream_invalid', '模型流的回复增量结构无效。');
    const delta = choice.delta || {};
    if (delta.role !== undefined && delta.role !== 'assistant' || delta.refusal
      || delta.tool_calls?.length || delta.function_call) throw fail('model_stream_invalid', '模型流返回拒绝或工具调用，不能作为最终报告。');
    for (const key of ['content', 'reasoning_content']) if (delta[key] !== undefined && delta[key] !== null && typeof delta[key] !== 'string') throw fail('model_stream_invalid', '模型流的文本增量不是字符串。');
    if (transport.finishReason !== null && (delta.content || delta.reasoning_content || choice.finish_reason)) throw fail('model_stream_invalid', '模型流在完成回复后继续生成内容。');
    if (delta.content) {
      transport.contentCharacters += delta.content.length;
      if (transport.contentCharacters > MODEL_STREAM_LIMITS.contentCharacters) throw fail('model_stream_too_large', '模型流正文超过允许大小。');
      content += delta.content;
    }
    // Some gateways mirror this string in reasoning_details. Count one channel
    // only, so duplicated metadata never doubles the reported reasoning length.
    if (delta.reasoning_content) transport.reasoningCharacters += delta.reasoning_content.length;
    else if (object(delta.reasoning_details) && typeof delta.reasoning_details.thinking === 'string') transport.reasoningCharacters += delta.reasoning_details.thinking.length;
    if (choice.finish_reason !== undefined && choice.finish_reason !== null) {
      transport.finishReason = choice.finish_reason;
      // Read the terminal usage event even when the provider reports length or
      // content filtering. Failure must not erase usage already sent afterwards.
    }
  }
  function parseLine() {
    const value = line; line = '';
    if (value === '') { parseEvent(); return; }
    if (value.startsWith(':')) return;
    const colon = value.indexOf(':'), key = colon < 0 ? value : value.slice(0, colon);
    let data = colon < 0 ? '' : value.slice(colon + 1); if (data.startsWith(' ')) data = data.slice(1);
    if (key === 'data') { fields.push(data); eventBytes += Buffer.byteLength(data) + 1; }
    else if (key === 'event') eventName = data;
    // SSE id/retry and unknown fields do not change a Chat Completions reply.
    if (eventBytes > MODEL_STREAM_LIMITS.eventBytes) throw fail('model_stream_too_large', '单个模型流事件超过允许大小。');
  }
  function consumeText(text) {
    if (firstText && text) { firstText = false; if (text[0] === '\uFEFF') text = text.slice(1); }
    for (const character of text) {
      if (previousCR) { previousCR = false; if (character === '\n') continue; }
      if (character === '\r') { parseLine(); previousCR = true; }
      else if (character === '\n') parseLine();
      else line += character;
    }
    if (Buffer.byteLength(line) > MODEL_STREAM_LIMITS.eventBytes) throw fail('model_stream_too_large', '模型流事件行超过允许大小。');
  }
  try {
    if (!(signal instanceof AbortSignal) || !upstream?.ok || !upstream.body
      || !/^text\/event-stream(?:\s*;|\s*$)/i.test(transport.providerContentType || '')) throw fail('model_stream_invalid', '预期有界的成功 SSE 模型响应。');
    reader = upstream.body.getReader();
    const aborted = new Promise((_resolve, reject) => {
      abort = () => { void reader.cancel(signal.reason).catch(() => {}); reject(fail('model_stream_cancelled', '模型流读取已取消，未保存部分报告。')); };
      signal.addEventListener('abort', abort, { once: true });
    });
    if (signal.aborted) throw fail('model_stream_cancelled', '模型流读取已取消，未保存部分报告。');
    await reportProgress(true);
    const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
    while (true) {
      let chunk;
      try { chunk = await Promise.race([reader.read(), aborted]); }
      catch (error) {
        if (signal.aborted || error?.code === 'model_stream_cancelled') throw error;
        throw Object.assign(fail('model_stream_transport_error', '模型流连接中断，未保存部分报告。'), { cause: error });
      }
      if (signal.aborted) throw fail('model_stream_cancelled', '模型流读取已取消，未保存部分报告。');
      if (chunk.done) break;
      if (!(chunk.value instanceof Uint8Array)) throw fail('model_stream_invalid', '模型流不是原始字节。');
      rawHash.update(chunk.value); transport.rawBytes += chunk.value.byteLength;
      if (transport.rawBytes > MODEL_STREAM_LIMITS.rawBytes) throw fail('model_stream_too_large', '模型流超过允许大小。');
      consumeText(decoder.decode(chunk.value, { stream: true }));
      await reportProgress(false);
    }
    consumeText(decoder.decode());
    if (line || fields.length) throw fail('model_stream_incomplete', '模型流缺少完整事件分隔，未保存部分报告。');
    if (!transport.done || !['stop', 'length', 'content_filter'].includes(transport.finishReason)) throw fail('model_stream_incomplete', '模型流缺少完整正文或正常终止标记。');
    if (!transport.actualModel) throw fail('model_stream_identity_invalid', '模型流缺少实际模型标识。');
    if (!transport.usage) throw fail('model_stream_usage_invalid', '模型流没有收到实际用量，不能标为完整成功。');
    // A complete transport and known usage do not imply a usable report.
    // Preserve the terminal reason instead of misreporting a token limit as a disconnect.
    transport.wireComplete = true; transport.rawHashScope = 'complete_stream';
    if (transport.finishReason === 'length') throw fail('model_stream_output_limit', modelStreamFailureMessage('model_stream_output_limit'));
    if (transport.finishReason === 'content_filter') throw fail('model_stream_filtered', modelStreamFailureMessage('model_stream_filtered'));
    if (!content.trim()) throw fail('model_stream_output_empty', modelStreamFailureMessage('model_stream_output_empty'));
    const data = { ...(envelopeId ? { id: envelopeId } : {}), object: 'chat.completion', ...(created !== undefined ? { created } : {}),
      model: transport.actualModel, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage: transport.providerUsage,
      ...(fingerprint !== undefined ? { system_fingerprint: fingerprint } : {}) };
    const body = JSON.stringify(data), headers = new Headers({ 'Content-Type': 'application/json', 'X-Shijinshi-Reconstructed-From': 'text/event-stream' });
    if (transport.requestId) headers.set('X-Aihubmix-Request-Id', transport.requestId);
    try { JSON.parse(content); } catch {
      // The HTTP wire ended normally with a real identity and usage, but its
      // final answer is invalid JSON. Preserve only that final answer for a
      // private receipt; this remains an exception, never an accepted report.
      transport.normalizedBodySha256 = digest(body);
      throw Object.assign(fail('model_stream_invalid', '模型流最终正文不是完整有效的 JSON。'), { response: new Response(body, { status: upstream.status, headers }) });
    }
    transport.complete = true; transport.rawHashScope = 'complete_stream'; transport.normalizedBodySha256 = digest(body);
    transport.finishedAt = new Date().toISOString();
    await reportProgress(true);
    return { response: new Response(body, { status: upstream.status, headers }), transport: snapshot() };
  } catch (error) {
    if (reader) void reader.cancel().catch(() => {}); else void upstream?.body?.cancel().catch(() => {});
    transport.complete = false; transport.rawHashScope = transport.wireComplete ? 'complete_stream' : 'received_prefix';
    if (!(error.response instanceof Response)) transport.normalizedBodySha256 = null;
    transport.finishedAt = new Date().toISOString();
    const failure = error?.code?.startsWith('model_stream_') ? error : fail(signal?.aborted ? 'model_stream_cancelled' : 'model_stream_invalid', signal?.aborted ? '模型流读取已取消，未保存部分报告。' : '模型流读取或 UTF-8 编码不完整，未保存部分报告。');
    transport.failure = { code: failure.code, error: errorIdentity(error), signal: { aborted: signal?.aborted === true,
      reason: signal?.aborted ? errorIdentity(signal.reason) : null } };
    failure.transport = snapshot(); throw failure;
  } finally { if (abort) signal.removeEventListener('abort', abort); reader?.releaseLock(); }
}
