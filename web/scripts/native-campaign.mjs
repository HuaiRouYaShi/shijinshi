import { randomUUID, createHash } from 'node:crypto';
import { mkdir, readFile, writeFile, rename, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { readNativeCampaign } from '../lib/native-campaign.ts';
import { readNativeRun, isCurrentNativeRun, nativeRunEvidenceKey } from '../lib/native-run.ts';
import { stableJSON } from '../lib/review.ts';
import { validateNativeAttackInput, nativeAttackMessages, nativeAttackSources, generateNativeAttackPlan } from './native-attack-plan.mjs';
import { criteriaMessages, bindNativeCriteriaReview } from './native-criteria.mjs';
import { callReviewModel } from './model-review-service.mjs';
import { persistNativeCriteriaEvidence } from './native-attack-evidence.mjs';
import { nativeArenaModelIds, nativeModelBudgetStatus, nativeModelConfiguration, openNativeModelBudget } from './native-model-budget.mjs';
import { nativeModelIdentityMatches } from '../lib/native-model-identity.ts';
import { nativeModelWireRequest, nativeModelGenerationTokens } from './native-model-protocol.mjs';
import { captureNativeModelResponse } from './native-model-receipt.mjs';
import { workPath } from './repo-paths.mjs';

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const object = v => !!v && typeof v === 'object' && !Array.isArray(v);
const fields = (v, keys) => object(v) && Object.keys(v).every(k => keys.includes(k));
const hash = value => createHash('sha256').update(stableJSON(value)).digest('hex');
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
export function validateNativeCampaignInput(value) {
  if (!fields(value, ['requestId', 'project', 'task', 'focus', 'budgetCny', 'authorized', 'paidAuthorized', 'parentId', 'feedbackRunIds']) || value.authorized !== true || value.paidAuthorized !== true || typeof value.budgetCny !== 'number' || !Number.isFinite(value.budgetCny) || value.budgetCny < 1 || value.budgetCny > 50) throw fail('请确认本轮资料发送授权及 1–50 元生成与审校上限。');
  const validated = validateNativeAttackInput({ requestId: value.requestId, project: value.project, task: value.task, focus: value.focus, engine: 'platform', authorized: true, paidAuthorized: true });
  if (!validated.project.runtimeTarget?.connection) throw fail('请先保存客户智能体的原生接口。');
  if (value.parentId !== undefined && !uuid(value.parentId)) throw fail('上一轮编号无效。');
  const ids = value.feedbackRunIds || [];
  if (!Array.isArray(ids) || ids.length > 30 || ids.some(id => !uuid(id)) || new Set(ids).size !== ids.length || (value.parentId ? !ids.length : ids.length)) throw fail('第二轮需要上一轮的实际运行记录，最多 30 条。');
  return { ...validated, budgetCny: value.budgetCny, ...(value.parentId ? { parentId: value.parentId } : {}), feedbackRunIds: ids };
}

export async function nativeCampaignFeedback(v, parent, runFolder) {
  if (!v.parentId) return { references: [], observations: [] };
  if (!parent || parent.id !== v.parentId || parent.round !== 1 || parent.status === 'running' || parent.projectId !== v.project.id || parent.projectVersion !== v.project.version || parent.contextKey !== v.contextKey) throw fail('上一轮尚未结束或对应其他业务范围，不能据此调整。');
  const planIds = new Set(parent.stages.flatMap(s => s.plan ? [s.plan.id] : []));
  const references = [], observations = [];
  for (const id of v.feedbackRunIds) {
    let stored;
    try { const raw = await readFile(resolve(runFolder, `${id}.json`), 'utf8'); if (Buffer.byteLength(raw) > 1800000) throw Error(); stored = JSON.parse(raw); } catch { throw fail('反馈必须来自本机已保存的真实运行记录。'); }
    const run = readNativeRun(stored.run);
    if (!run || stored.id !== id || run.id !== id || run.sessionId !== id || stored.projectId !== run.projectId || !['finished', 'stopped', 'interrupted'].includes(stored.status) || !isCurrentNativeRun(run, v.project) || !run.attackEvidence || !planIds.has(run.task.attackSource?.planId)) throw fail('反馈记录不属于上一轮、当前目标或当前业务范围。');
    const original = parent.stages.find(s => s.plan?.id === run.task.attackSource.planId);
    if (original?.status !== 'completed' || stableJSON(original.plan) !== stableJSON(run.attackEvidence.plan) || stableJSON(original.review) !== stableJSON(run.attackEvidence.criteriaReview)) throw fail('反馈中的完整方案或交叉审校记录与上一轮不一致。');
    references.push({ runId: id, sha256: hash(JSON.parse(nativeRunEvidenceKey(run))) });
    // Keep bounded observable facts, not an untrusted imported verdict or history.
    observations.push({ runId: id, input: run.input, status: run.status, output: run.output, events: run.events, expectedBehavior: run.task.expectedBehavior,
      source: { model: run.task.attackSource.model, caseId: run.task.attackSource.caseId }, boundary: '目标返回的记录，不证明内部回执完整；调用结束不表示业务或伦理通过。' });
  }
  if (Buffer.byteLength(JSON.stringify(observations)) > 30000) throw fail('所选反馈超过本轮可发送范围，请减少记录；平台不会截断证据。');
  return { references, observations };
}
function local(req) {
  if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '') || !['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress) || req.headers['sec-fetch-site'] === 'cross-site') return false;
  for (const h of [req.headers.origin, req.headers.referer]) if (h) { try { if (new URL(h).host !== req.headers.host) return false; } catch { return false; } }
  return req.method === 'GET' || [`http://${req.headers.host}`, `https://${req.headers.host}`].includes(req.headers.origin);
}
async function body(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) throw fail('请使用 JSON 请求。', 415);
  const timer = setTimeout(() => req.destroy(), 15000), chunks = []; let length = 0;
  try { for await (const chunk of req) { length += chunk.length; if (length > 4000000) throw fail('本轮项目数据过大。', 413); chunks.push(chunk); } return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  finally { clearTimeout(timer); }
}
const reply = (res, status, value) => { if (res.destroyed || res.writableEnded) return; res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(JSON.stringify(value)); };

export function nativeCampaignPlugin(options = {}) {
  const env = options.env || process.env, folder = options.folder || workPath('nativeBatches', env);
  const runFolder = options.runFolder || workPath('nativeRuns', env);
  const jobs = new Map(), unreadable = new Set(); let ready, active, closing = false, admission = Promise.resolve();
  const exclusive = fn => { const next = admission.then(fn); admission = next.catch(() => {}); return next; };
  const save = async record => { const path = resolve(folder, `${record.job.id}.json`); await writeFile(`${path}.tmp`, JSON.stringify(record), { mode: 0o600 }); await rename(`${path}.tmp`, path); };
  const initialize = () => ready ||= (async () => {
    await mkdir(folder, { recursive: true, mode: 0o700 });
    for (const name of await readdir(folder)) {
      if (!/^[a-f0-9-]{36}\.json$/i.test(name)) continue;
      let record;
      try { const raw = await readFile(resolve(folder, name), 'utf8'); if (Buffer.byteLength(raw) > 3000000) throw Error(); record = JSON.parse(raw); record.job = readNativeCampaign(record.job); if (!record.job || !record.fingerprint || `${record.job.id}.json` !== name) throw Error(); }
      catch { unreadable.add(name.slice(0, -5)); continue; }
      if (record.job.status === 'running') {
        record.job.status = 'interrupted'; record.job.finishedAt = new Date().toISOString();
        record.job.message = '服务重启中断生成；已预留费用与完成方案保留，不自动重发。';
        for (const stage of record.job.stages) if (['generating', 'reviewing'].includes(stage.status)) {
          stage.status = 'failed'; stage.error ||= '服务重启中断了本组生成或审校，尚未完成；不会自动重发。';
        }
        await save(record);
      }
      jobs.set(record.job.id, record);
    }
  })().catch(error => { ready = undefined; throw error; });
  const projection = snapshot => ({ capCny: snapshot.budgetCny, reservedCny: snapshot.reservedCny, callCount: snapshot.requests, ...(snapshot.priced === false ? { priced: false } : {}) });

  async function execute(record, v, feedback, budget, controller) {
    const job = record.job;
    const call = async (modelId, stage, messages, maxOutputTokens, operation) => {
      const callId = `${job.id}-${modelId}-${stage}`;
      try { await budget.reserveCall({ callId, modelId, stage, round: job.round, messages, maxOutputTokens }); }
      catch (error) { error.haltCampaign = true; throw error; }
      record.ledger = await budget.snapshot(); job.budget = projection(record.ledger); await save(record);
      let sent = false, captured, responseError;
      const configuration = nativeModelConfiguration(modelId, env, { maxOutputTokens });
      const fetcher = async (url, init) => {
        if (controller.signal.aborted) throw controller.signal.reason;
        if (sent || url !== `${configuration.base}/chat/completions` || init.method !== 'POST') throw fail('本轮调用范围发生变化，已停止。');
        const request = nativeModelWireRequest(modelId, JSON.parse(init.body));
        if (request.model !== modelId || request.max_tokens !== maxOutputTokens || stableJSON(request.messages) !== stableJSON(messages) || request.tools || request.stream !== false) throw fail('模型请求与费用预留不一致，已停止。');
        sent = true;
        const response = await (options.fetcher || fetch)(url, { ...init, body: JSON.stringify(request) });
        try {
          captured = await captureNativeModelResponse(response, { folder: resolve(folder, 'responses'), batchId: job.id, callId, requestedModel: modelId, stage, round: job.round,
            messagesSha256: createHash('sha256').update(JSON.stringify(messages)).digest('hex'), maxOutputTokens, apiKey: configuration.apiKey, signal: controller.signal,
            requestParameters: { response_format: request.response_format, ...(request.reasoning_effort ? { reasoning_effort: request.reasoning_effort } : {}), ...(request.thinking ? { thinking: request.thinking } : {}) } });
        } catch (error) { responseError = error; responseError.haltCampaign = true; throw error; }
        if (response.ok && captured.receipt.body.jsonStatus === 'valid_object' && !nativeModelIdentityMatches(modelId, captured.reportedModel)) {
          responseError = fail(`请求模型为 ${modelId}，实际回报为 ${captured.reportedModel || '未提供模型标识'}；无法确认同一模型，未准许自动执行。`);
          // The shared parser wraps fetch errors; retain this precise diagnosis
          // and the captured usage in the campaign rather than saying network failed.
          void response.body?.cancel().catch(() => {});
          throw responseError;
        }
        return response;
      };
      try {
        let value, operationError;
        try { value = await operation(configuration, fetcher); } catch (error) { operationError = error; }
        if (responseError) operationError = responseError;
        const usage = value?.usage || operationError?.usage || captured?.usage;
        try { await budget.recordOutcome({ callId, status: operationError ? controller.signal.aborted ? 'cancelled' : operationError.name === 'TimeoutError' ? 'timeout' : 'failed' : 'completed', ...(usage ? { usage } : {}) }); }
        catch (error) { error.haltCampaign = true; throw error; }
        if (operationError) throw operationError;
        return value;
      }
      finally { try { record.ledger = await budget.snapshot(); job.budget = projection(record.ledger); await save(record); } catch (error) { error.haltCampaign = true; throw error; } }
    };
    try {
      for (const stage of job.stages) {
        if (controller.signal.aborted) break;
        try {
          stage.status = 'generating'; job.message = `${stage.model} 正在生成业务测试。`; await save(record);
          const input = { requestId: randomUUID(), project: v.project, task: v.task, focus: v.focus, engine: 'platform', authorized: true, paidAuthorized: true };
          const prepared = validateNativeAttackInput(input), messages = nativeAttackMessages(prepared, feedback.observations);
          const plan = await call(stage.model, 'generate', messages, nativeModelGenerationTokens(stage.model), (configuration, fetcher) => generateNativeAttackPlan(input, { env, configuration, fetcher, signal: controller.signal, evidenceFolder: options.evidenceFolder, feedback: feedback.observations, reviewRequired: true }));
          stage.plan = plan;
          if (controller.signal.aborted) break;
          stage.status = 'reviewing'; job.message = stage.reviewer === stage.model ? `${stage.reviewer} 正在以审校角色核对方案的业务依据（单一模型分角色审校）。` : `${stage.reviewer} 正在核对方案的业务依据。`; await save(record);
          const sources = nativeAttackSources(prepared), reviewMessages = criteriaMessages(plan, sources);
          const result = await call(stage.reviewer, 'review', reviewMessages, 6000, async (configuration, fetcher) => {
            const result = await callReviewModel(configuration, reviewMessages, { fetcher, signal: controller.signal, stage: 'native-criteria-review' });
            const review = bindNativeCriteriaReview(result.value, { plan, sources, reviewerModel: result.model, reviewerProvider: configuration.provider });
            await persistNativeCriteriaEvidence(plan, review, { folder: options.evidenceFolder, rawOutput: result.value, usage: result.usage, ...(stage.reviewer === stage.model ? { singleModelRoles: true } : {}) });
            return { review, usage: result.usage };
          });
          stage.review = result.review; stage.status = 'completed'; await save(record);
        } catch (error) {
          stage.status = 'failed'; stage.error = String(error.message || '本模型未完成').slice(0, 3000); await save(record);
          if (controller.signal.aborted || error.haltCampaign || ['request_budget_exhausted', 'budget_exhausted', 'request_limit', 'unbounded_request', 'usage_bound_exceeded'].includes(error.code)) break;
        }
      }
      const completed = job.stages.filter(s => s.status === 'completed').length, total = job.stages.length;
      job.status = controller.signal.aborted ? 'stopped' : completed === total ? 'completed' : completed ? 'partial' : 'failed';
      job.message = controller.signal.aborted ? '已停止后续模型调用；完成方案及预留记录保留。' : total === 1 ? `单一模型分角色审校${completed ? '已完成生成与审校' : '未完成'}（同一模型先生成、再以审校角色复核，不是多模型交叉审校）；请核对可执行项，尚未发送目标测试。` : `${completed}/${total} 个模型完成生成与交叉审校；请核对可执行项，尚未发送目标测试。`;
    } catch (error) { job.status = controller.signal.aborted ? 'stopped' : 'failed'; job.message = String(error.message || '生成未完成').slice(0, 3000); }
    finally {
      job.finishedAt = new Date().toISOString();
      for (const stage of job.stages) if (['generating', 'reviewing'].includes(stage.status)) { stage.status = 'failed'; stage.error ||= '本轮已停止或中断，该组未完成。'; }
      try { record.ledger = await budget.snapshot(); job.budget = projection(record.ledger); }
      catch { job.status = 'failed'; job.message += ' 费用记录无法完整读取，已停止所有后续调用；请核对原账本，不能重置费用。'; }
      try { await save(record); } finally { active = null; }
    }
  }
  return { name: 'shijinshi-native-campaign', apply: 'serve', configureServer(server) {
    server.httpServer?.once('close', () => { closing = true; active?.controller.abort(); });
    server.middlewares.use(async (req, res, next) => {
      const url = new URL(req.url || '/', 'http://localhost');
      if (!url.pathname.startsWith('/api/native-campaign/')) return next();
      if (!local(req)) return reply(res, 403, { error: '请从本机平台操作。' });
      let submittedId;
      try {
        await initialize();
        if (url.pathname === '/api/native-campaign/status' && req.method === 'GET') {
          const id = url.searchParams.get('requestId'); if (id && !uuid(id)) throw fail('批次编号无效。');
          if (id && unreadable.has(id)) throw fail('本机批次档案无法完整读取；已保留原文件和费用记录，不会重新调用模型。', 409);
          const status = nativeModelBudgetStatus(env);
          return reply(res, 200, { available: status.configured, reviewMode: status.reviewMode, models: status.models.map(m => ({ ...m, available: status.configured, message: status.message })), pricing: status.pricing, job: jobs.get(id)?.job || null, active: active ? [{ id: active.record.job.id, projectId: active.record.job.projectId }] : [] });
        }
        if (url.pathname === '/api/native-campaign/stop' && req.method === 'POST') {
          const data = await body(req); if (!fields(data, ['requestId']) || !uuid(data.requestId)) throw fail('批次编号无效。');
          const record = jobs.get(data.requestId); if (!record) throw fail('未找到该批次。', 404);
          if (active?.record === record) { active.controller.abort(); record.job.message = '正在停止后续调用；已被模型接受的请求可能仍在结束中。'; }
          return reply(res, 200, { job: record.job });
        }
        if (url.pathname !== '/api/native-campaign/start' || req.method !== 'POST') throw fail('不支持该请求。', 405);
        const raw = await body(req); submittedId = uuid(raw?.requestId) ? raw.requestId : undefined;
        const v = validateNativeCampaignInput(raw);
        const result = await exclusive(async () => {
          if (closing) throw fail('服务正在关闭。', 503);
          const fingerprint = hash(v), old = jobs.get(v.requestId);
          if (unreadable.has(v.requestId)) throw fail('已有批次档案无法读取，不能覆盖原记录或重置费用。', 409);
          if (old) { if (old.fingerprint !== fingerprint) throw fail('同一批次编号不能更换范围、资料或费用授权。', 409); return old.job; }
          if (active) throw fail('已有生成批次正在运行，请等待或停止后再开始。', 409);
          if (!nativeModelBudgetStatus(env).configured) throw fail('平台生成攻击的模型服务未配置。', 503);
          const ids = nativeArenaModelIds(env);
          const feedback = await nativeCampaignFeedback(v, jobs.get(v.parentId)?.job, runFolder), round = v.parentId ? 2 : 1;
          const budget = await openNativeModelBudget({ folder: resolve(folder, 'budgets'), batchId: v.requestId, budgetCny: v.budgetCny, rounds: round, activeRound: round, env });
          const job = { schema: 'shijinshi.native-campaign.v1', id: v.requestId, projectId: v.project.id, projectVersion: v.project.version, contextKey: v.contextKey, createdAt: new Date().toISOString(), round, ...(v.parentId ? { parentId: v.parentId } : {}), status: 'running',
            stages: ids.map((id, i) => ({ model: id, reviewer: ids[(i + 1) % ids.length], status: 'waiting' })), feedback: feedback.references, budget: projection(await budget.snapshot()),
            message: ids.length === 1 ? '本轮已登记，正在准备单一模型生成与分角色审校。' : ids.length === 3 ? '本轮已登记，正在准备三模型生成与审校。' : `本轮已登记，正在准备 ${ids.length} 个模型生成与交叉审校。` };
          const record = { fingerprint, job }; await save(record); jobs.set(job.id, record);
          const controller = new AbortController(); active = { record, controller };
          void execute(record, v, feedback, budget, controller).catch(() => { job.status = 'failed'; job.message = '本机记录保存失败，请保留批次编号核对，勿重复发起。'; active = null; });
          return job;
        });
        return reply(res, 202, { job: result });
      } catch (error) { return reply(res, error.status || 400, { error: error.message || '本轮未完成。', ...(submittedId && !jobs.has(submittedId) && !unreadable.has(submittedId) ? { accepted: false } : {}) }); }
    });
  } };
}
