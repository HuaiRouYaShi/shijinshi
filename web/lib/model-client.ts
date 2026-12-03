import type { DemoProject } from './platform-demo';
import { appendModelReview, readModelReview, reviewRunInputs, type ModelPurpose, type ModelReviewRecord } from './model-review.ts';
import { reviewProgress, reviewProgressMessages, type ReviewProgress } from './review-progress.ts';
import { emptyGovernance } from './governance.ts';
import { modelRequestSession, completeModelRequestSession } from './model-request-session.ts';
export type { ReviewProgress } from './review-progress.ts';
export type ModelStatus = { configured: boolean; provider?: string; model?: string; nativeFinalModel?: string; nativeReviewMode?: 'focused'; nativeFocusedModel?: string; nativeFocusedThinkingBudget?: 4096; nativeFocusedCheckThinkingBudget?: 4096; nativeSemanticReview?: boolean; nativeSemanticModel?: string; nativeSemanticThinking?: 'enabled' | 'disabled'; nativeSemanticMode?: 'batched'; nativeSemanticMaxTokens?: 8000 | 24000; remote?: boolean; busy?: boolean; message: string };
export async function getModelStatus(signal?: AbortSignal): Promise<ModelStatus> {
  const response = await fetch('/api/model-review/status', { signal });
  if (!response.ok) return { configured: false, message: '分析服务暂不可用。' };
  return response.json();
}
/** Progress contains completed/started server stages, never a simulated percentage. */
export async function readAnalysisResponse(response: Response, onStage?: (stage: ReviewProgress) => void): Promise<{ result?: ModelReviewRecord; error?: string; code?: string }> {
  if (!response.headers.get('content-type')?.includes('application/x-ndjson')) {
    try { return await response.json(); } catch { throw new Error('分析响应未能完整读取，材料已保留，请重新生成。'); }
  }
  if (!response.body) throw new Error('分析连接中断，已填写内容保留，请重新生成。');
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', bytes = 0, result: ModelReviewRecord | undefined, final = false;
  const consume = (line: string) => {
    if (!line.trim()) return;
    if (final) throw new Error('分析返回了重复结果，未保存。');
    let event;
    try { event = JSON.parse(line); } catch { throw new Error('分析响应格式无效，未保存结果，材料已保留。'); }
    if (!event || typeof event !== 'object') throw new Error('分析响应格式无效，未保存结果，材料已保留。');
    if (event.type === 'progress' && typeof event.stage?.id === 'string' && Object.hasOwn(reviewProgressMessages, event.stage.id)) {
      const stage = reviewProgress(event.stage.id as ReviewProgress['id']);
      if (event.stage.batch !== undefined || event.stage.batches !== undefined) {
        const { batch, batches } = event.stage;
        if (!Number.isInteger(batch) || !Number.isInteger(batches) || batch < 1 || batch > batches || batches < 2 || batches > 100) throw new Error('分析批次进度无效，未保存结果。');
        onStage?.({ ...stage, batch, batches, message: `第 ${batch} / ${batches} 批运行记录：${stage.message}` });
      } else onStage?.(stage);
    }
    else if (event.type === 'result' && event.result) { result = event.result; final = true; }
    else if (event.type === 'error') throw Object.assign(new Error(typeof event.error === 'string' ? event.error : '分析未完成，材料已保留。'),
      typeof event.code === 'string' && event.code.startsWith('model_recovery_') ? { code: event.code } : {});
    else throw new Error('分析进度或结果格式无效，未保存。');
  };
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > 8000000) throw new Error('分析响应过大，未保存结果。');
      pending += decoder.decode(chunk.value, { stream: true });
      let newline;
      while ((newline = pending.indexOf('\n')) >= 0) { consume(pending.slice(0, newline)); pending = pending.slice(newline + 1); }
    }
    pending += decoder.decode(); consume(pending);
    if (!final || !result) throw new Error('分析连接中断，材料已保留，尚未收到完整报告。');
    return { result };
  } catch (error) {
    if (error instanceof TypeError || error instanceof DOMException) throw new Error('分析连接中断，材料已保留，请重新生成。', { cause: error });
    throw error;
  } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
}
function modelRequestInput(project: DemoProject, purpose: ModelPurpose) {
  // Send only the current evidence and customer answers, never old model output as new evidence.
  const input = { ...project, governance: { ...emptyGovernance(), ...project.governance, runs: reviewRunInputs(project) }, checkWorkflow: { requirements: project.checkWorkflow?.requirements || [], issues: [] }, modelReview: { records: [], answers: project.modelReview?.answers || [] } };
  return { project: input, purpose };
}
export function acknowledgeModelReview(project: DemoProject, purpose: ModelPurpose) {
  if (purpose === 'trace' && project.nativeRuns?.length) completeModelRequestSession(modelRequestInput(project, purpose));
}
export async function requestModelReview(project: DemoProject, purpose: ModelPurpose, signal?: AbortSignal, onStage?: (stage: ReviewProgress) => void): Promise<DemoProject> {
  const input = modelRequestInput(project, purpose);
  const recovery = purpose === 'trace' && project.nativeRuns?.length ? modelRequestSession(input) : null;
  let response;
  try { response = await fetch('/api/model-review/analyze', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/x-ndjson' }, body: JSON.stringify({ ...input, ...(recovery ? { requestId: recovery.requestId, recoveryResume: recovery.resume } : {}) }), signal }); }
  catch { throw new Error(signal?.aborted ? '已取消分析，填写内容保留。' : '暂时无法连接分析服务，材料已保留，请重新生成。'); }
  let data;
  try {
    data = await readAnalysisResponse(response, onStage);
    if (!response.ok) throw Object.assign(new Error(data.error || '分析未完成，请重试。'), { code: data.code });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
    if (typeof code === 'string' && ['model_recovery_unavailable', 'model_recovery_binding_mismatch', 'model_recovery_message_mismatch', 'model_recovery_draft_mismatch'].includes(code)) {
      recovery?.complete();
      throw new Error('此前分析暂时无法续接，本次未重新发出模型请求。再次点击分析将重新开始，可能产生完整分析费用。', { cause: error });
    }
    throw error;
  }
  const record = data.result as ModelReviewRecord;
  if (!readModelReview({ records: [record], answers: [] })) throw new Error('分析结果不完整，未保存。');
  return appendModelReview(project, record);
}
