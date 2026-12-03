// Process-local recovery only. No filesystem, transport, timers or automatic retry.
import { createHash } from 'node:crypto';
import { stableJSON } from '../lib/review.ts';
import { nativeModelIdentityMatches } from '../lib/native-model-identity.ts';

const hash = value => createHash('sha256').update(typeof value === 'string' ? value : stableJSON(value)).digest('hex');
const object = value => !!value && typeof value === 'object' && !Array.isArray(value);
const clone = value => structuredClone(value);
const error = (code, message) => Object.assign(new Error(message), { code });
const validText = value => typeof value === 'string' && !!value.trim();
const token = value => Number.isSafeInteger(value) && value >= 0;
const size = value => Buffer.byteLength(JSON.stringify(value));
function secretSignatures(config) {
  const signatures = new Map();
  const visit = value => { if (!object(value)) return; for (const [key, child] of Object.entries(value)) {
    if (/(?:api.?key|authorization|password|secret|access.?token)/i.test(key) && validText(child)) signatures.set(hash(child), { length: child.length, hash: hash(child) });
    else if (object(child)) visit(child);
  } };
  visit(config); return [...signatures.values()];
}
function containsSecret(value, signatures) {
  if (typeof value === 'string') {
    for (const signature of signatures) for (let i = 0; i <= value.length - signature.length; i++) {
      if (hash(value.slice(i, i + signature.length)) === signature.hash) return true;
    }
    return false;
  }
  if (value && typeof value === 'object') return Object.values(value).some(child => containsSecret(child, signatures));
  return false;
}
function completeResponse(result, request) {
  return object(result) && object(result.value) && validText(result.model) && nativeModelIdentityMatches(request.model, result.model)
    && object(result.usage) && result.usage.stage === request.stage && token(result.usage.promptTokens) && token(result.usage.completionTokens)
    && (!result.transport || result.transport.complete === true && result.transport.done === true && result.transport.finishReason === 'stop');
}
function requestBinding(request) {
  if (!object(request) || !validText(request.stage) || !validText(request.model) || !validText(request.provider)
    || !object(request.profile) || !Array.isArray(request.messages) || !request.messages.length) throw error('model_recovery_request_invalid', '恢复请求缺少精确阶段、模型、参数或消息。');
  return hash(request);
}

/** Cache entries expire 30 minutes after the last session closes; active work is
 * not evicted. Config/input/messages are fingerprints only. Restart loses all. */
export function createModelReviewRecovery({ ttlMs = 1800000, maxEntries = 8, maxBytes = 32 * 1024 * 1024, now = Date.now } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs < 1 || ttlMs > 1800000 || !Number.isSafeInteger(maxEntries) || maxEntries < 1 || maxEntries > 8
    || !Number.isSafeInteger(maxBytes) || maxBytes < 1 || maxBytes > 32 * 1024 * 1024 || typeof now !== 'function') throw error('model_recovery_limits_invalid', '恢复缓存上限无效。');
  const entries = new Map();
  const totalBytes = () => [...entries.values()].reduce((sum, entry) => sum + entry.bytes, 0);
  function sweep() { for (const [id, entry] of entries) if (!entry.active && entry.expiresAt <= now()) entries.delete(id); }
  function room(bytes, own) {
    sweep();
    for (const [id, entry] of [...entries].sort((a, b) => a[1].expiresAt - b[1].expiresAt)) {
      if (totalBytes() + bytes <= maxBytes) break;
      if (entry !== own && !entry.active) entries.delete(id);
    }
    return totalBytes() + bytes <= maxBytes;
  }
  function open({ requestId, input, config, resume = false }) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{7,127}$/.test(requestId) || !object(input) || !object(config)) throw error('model_recovery_identity_invalid', '恢复请求身份或完整输入无效。');
    sweep(); const fingerprint = hash({ input, config });
    let entry = entries.get(requestId);
    if (!entry && resume) throw error('model_recovery_unavailable', '原分析恢复缓存已到期或服务已重启；未自动重新发出模型请求。请重新确认后开始新的分析。');
    if (entry && entry.fingerprint !== fingerprint) throw error('model_recovery_binding_mismatch', '同一恢复编号的输入或服务配置已改变，不能复用旧回执。');
    if (entry?.active) throw error('model_recovery_busy', '同一分析仍在执行，请先取消或等待完成。');
    if (!entry) {
      if (entries.size >= maxEntries) {
        const oldest = [...entries].filter(([, item]) => !item.active).sort((a, b) => a[1].expiresAt - b[1].expiresAt)[0];
        if (oldest) entries.delete(oldest[0]);
      }
      if (entries.size >= maxEntries) throw error('model_recovery_capacity', '恢复缓存正在处理其他分析，请稍后重试。');
      entry = { fingerprint, signatures: secretSignatures(config), active: false, expiresAt: now() + ttlMs, calls: [], drafts: new Map(), result: null, bytes: 0 };
      entries.set(requestId, entry);
    }
    entry.active = true;
    let closed = false, cursor = 0, current = null, pending = false, cacheable = true;
    const checkpoints = new Map();
    const assertOpen = () => { if (closed) throw error('model_recovery_session_closed', '恢复会话已经结束。'); };
    const discardCurrent = () => {
      if (current && !current.replayed && current.index === entry.calls.length - 1) {
        const call = entry.calls[current.index];
        if (call && !call.accepted) { entry.calls.pop(); entry.bytes -= call.bytes; cursor = current.index; }
      }
      current = null;
    };
    const acceptCurrent = () => {
      assertOpen();
      if (pending) throw error('model_recovery_call_pending', '模型回执尚未完整返回。');
      if (!current) return false;
      const call = entry.calls[current.index];
      if (!call || !call.result) return false;
      call.accepted = true; current.accepted = true; return true;
    };
    return {
      requestId,
      checkpoint() {
        assertOpen();
        if (pending || cacheable && current && !current.accepted) throw error('model_recovery_checkpoint_invalid', '只能在完整步骤边界记录恢复起点。');
        const mark = Object.freeze({ callIndex: cursor });
        checkpoints.set(mark, { cursor, cacheable, draftKeys: new Set(entry.drafts.keys()) });
        return mark;
      },
      invalidateFrom(mark) {
        assertOpen();
        if (pending) throw error('model_recovery_call_pending', '模型调用尚未结束。');
        const boundary = checkpoints.get(mark);
        if (!boundary || boundary.cursor > cursor) throw error('model_recovery_checkpoint_invalid', '恢复起点不属于当前会话或已经失效。');
        const removed = entry.calls.splice(boundary.cursor);
        entry.bytes -= removed.reduce((bytes, call) => bytes + call.bytes, 0);
        for (const [key, draft] of entry.drafts) if (draft.callEnd > boundary.cursor || !boundary.draftKeys.has(key)) {
          entry.bytes -= draft.bytes; entry.drafts.delete(key);
        }
        if (entry.result) { entry.bytes -= size(entry.result); entry.result = null; }
        cursor = boundary.cursor; current = null; cacheable = boundary.cacheable;
        for (const [token, checkpoint] of checkpoints) if (checkpoint.cursor >= boundary.cursor) checkpoints.delete(token);
        return { invalidatedCalls: removed.length, retainedCalls: entry.calls.length };
      },
      async perform(request, perform) {
        assertOpen();
        if (pending || typeof perform !== 'function') throw error('model_recovery_call_pending', '同一恢复会话不允许并发模型调用。');
        if (current && !current.accepted) discardCurrent();
        const fingerprint = requestBinding(request), index = cursor++, existing = entry.calls[index];
        current = { index, replayed: false, accepted: false };
        // Once a received response cannot be cached (unknown usage, secret or
        // size), later replies cannot jump over that hole in a reusable prefix.
        if (!cacheable) { pending = true; try { return await perform(); } finally { pending = false; } }
        if (existing) {
          if (!existing.accepted || existing.fingerprint !== fingerprint) { cursor--; throw error('model_recovery_message_mismatch', '恢复阶段或完整模型消息与原回执不一致，未跳过或发出新请求。'); }
          current.replayed = true; current.accepted = true; return clone(existing.result);
        }
        if (index !== entry.calls.length || index >= 400) { cursor--; throw error('model_recovery_sequence_invalid', '恢复顺序不完整或超过次数上限。'); }
        // An explicit empty slot makes transport failure distinct from the prior
        // successful response. Rejecting this call cannot remove that response.
        entry.calls.push({ fingerprint, result: null, accepted: false, bytes: 0 }); pending = true;
        try {
          const result = await perform();
          const serializedBytes = size(result);
          if (completeResponse(result, request) && serializedBytes <= maxBytes && room(serializedBytes, entry) && !containsSecret(result, entry.signatures)) {
            const stored = clone(result); entry.calls[index].result = stored; entry.calls[index].bytes = serializedBytes; entry.bytes += serializedBytes;
          } else cacheable = false;
          return result;
        } finally { pending = false; }
      },
      acceptCurrent,
      rejectCurrent() { assertOpen(); if (pending) throw error('model_recovery_call_pending', '模型调用尚未结束。'); discardCurrent(); },
      nativeDraftIdentity({ record, kind, index }) {
        assertOpen();
        if (!object(record) || !validText(record.id) || !validText(record.createdAt) || !Number.isFinite(Date.parse(record.createdAt))
          || !['batch', 'merged', 'single'].includes(kind) || kind === 'batch' && (!Number.isSafeInteger(index) || index < 0)) throw error('model_recovery_draft_invalid', '原生初稿身份无效。');
        const { id, createdAt, ...content } = record, key = `${kind}:${index ?? ''}`, fingerprint = hash(content), old = entry.drafts.get(key);
        if (!cacheable) return { id, createdAt };
        if (old && old.fingerprint !== fingerprint) throw error('model_recovery_draft_mismatch', '初稿除编号和日期外的内容已改变，不能复用原身份。');
        const identity = old?.identity || { id, createdAt };
        if (!old) {
          const recordBytes = size({ fingerprint, identity, callEnd: cursor });
          if (entry.drafts.size >= 101 || !room(recordBytes, entry) || containsSecret(identity, entry.signatures)) throw error('model_recovery_capacity', '恢复初稿身份缓存已达到容量。');
          entry.drafts.set(key, { fingerprint, identity: clone(identity), callEnd: cursor, bytes: recordBytes }); entry.bytes += recordBytes;
        }
        acceptCurrent(); return clone(identity);
      },
      complete(result) {
        assertOpen(); if (pending) throw error('model_recovery_call_pending', '模型调用尚未结束。');
        if (!cacheable || !object(result) || !entry.calls.length || entry.calls.some(call => !call.accepted || !call.result) || cursor !== entry.calls.length) return false;
        if (entry.result) {
          if (hash(entry.result) !== hash(result)) throw error('model_recovery_result_mismatch', '同一次分析出现了不同的最终结果。');
          return true;
        }
        const resultBytes = size(result);
        if (resultBytes > maxBytes || !room(resultBytes, entry) || containsSecret(result, entry.signatures)) return false;
        entry.result = clone(result); entry.bytes += resultBytes; return true;
      },
      result() { assertOpen(); return entry.result ? clone(entry.result) : null; },
      close() {
        if (closed) return;
        if (pending) throw error('model_recovery_call_pending', '应在调用结束后关闭恢复会话。');
        discardCurrent(); closed = true; entry.active = false; entry.expiresAt = now() + ttlMs;
      },
      snapshot() { return { requestId, fingerprint: entry.fingerprint, acceptedCalls: entry.calls.filter(call => call.accepted).length,
        draftIdentities: entry.drafts.size, completed: !!entry.result, bytes: entry.bytes, closed, restartBoundary: '本机进程退出或缓存到期后不可恢复；原项目材料不受影响。' }; },
    };
  }
  return { open, sweep, snapshot() { sweep(); return { entries: entries.size, bytes: totalBytes(), maxEntries, maxBytes, ttlMs }; } };
}
