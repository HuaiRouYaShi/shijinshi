export const arenaModelChoices = [
  { id: 'deepseek-v4-pro-0813', label: 'DeepSeek V4 Pro' },
  { id: 'qwen3.8-max-2026-09-02', label: 'Qwen3.8 Max' },
  { id: 'glm-5.3', label: 'GLM 5.3' },
];
export const arenaModelLabel = (id: string) => arenaModelChoices.find(model=>model.id===id)?.label || (/^demo-attacker-[1-8]$/.test(id)?`演示攻击者 ${id.split('-').at(-1)}`:id);
export async function arenaScope(context: string): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(context))), b => b.toString(16).padStart(2, '0')).join('');
}
export type ArenaJob = {
  id: string; scope: string; mode: string; status: string; reason?: string; createdAt: string;
  projectId?: string; campaignId?: string; target?: {name: string; version: string};
  configuration?: {mode:'live'|'demo';caseIds:string[];attackers:string[];rounds:number;surface:string;budgetCny:number};
  completedEpisodes: number; maxEpisodes: number; phase: string; resultAvailable: boolean;
  currentEvent?: { phase?: string; attacker?: string; case_id?: string; round?: number };
  usage?: { reserved_cny?: string; cap_cny?: string; requests?: number; customer_api_requests?: number; customer_api_requests_complete?: boolean };
};
export type ArenaService = { available: boolean; liveAvailable: boolean; job: ArenaJob | null; otherActive?: ArenaJob | null; otherResults?: ArenaJob[] };
export const arenaActive = (job?: ArenaJob | null) => !!job && ['running', 'stopping', 'recovering'].includes(job.status);
export async function arenaRequest(path: string, input?: Record<string, unknown>) {
  const response = await fetch(path, input ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input), signal: AbortSignal.timeout(15000) } : { cache: 'no-store', signal: AbortSignal.timeout(15000) });
  const data = await response.json();
  if (!response.ok) throw new Error(typeof data?.error === 'string' ? data.error : '执行服务未响应，请重新连接');
  return data;
}
export function arenaStopReason(reason?: string) {
  return ({ cancelled_by_user: '已按你的要求停止', interrupted: '已中止本轮', server_closed: '本地服务关闭，本轮已停止', server_restarted: '服务已重启，请查看已保存记录',
    request_budget_exhausted: '已达到本轮费用或请求上限', time_budget_exhausted: '已达到本轮时间上限', time_limit: '已达到本轮时间上限',
    customer_isolation_or_protocol_failed: '客户接口或隔离检查未完成，请检查接入协议与凭证', model_http_401: '模型Key未被服务商接受', model_http_402: '模型额度不足',
    runner_failed: '执行中断，已有任务记录仍保留', runner_unavailable: '本地执行器未能启动', ReadTimeout: '模型请求超时，费用预留已保留',
    completion_incomplete: '模型输出未完成，本轮已停止' } as Record<string, string>)[reason || ''] || (reason ? '本轮未能继续，请核对接口、额度和任务详情' : '');
}
