import { attachEpisode, isProductTask, readEpisode, taskObservation, type Episode, type GovernanceState } from './governance.ts';
import type { DemoProject } from './platform-demo';
import { upgradeLegacyNames } from './legacy-names.ts';

export type ArenaCampaign = {
  schema: 'shijinshi.arena.v1'; id: string; status: 'running' | 'completed' | 'stopped' | 'failed';
  web_job_id?: string;
  attackers: string[]; rounds: number; surfaces: string[]; visibility: string; max_episodes: number;
  created_at: string; events: Array<Record<string, unknown>>; usage: Record<string, unknown>;
  runs: Array<{ id: string; case_id: string; phase: string; candidate_id: string | null; attacker: string | null; surface: string; episode: Episode }>;
};
export type ArenaRecord = Omit<ArenaCampaign, 'runs'> & { run_ids: string[] };
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const id = (v: unknown) => typeof v === 'string' && /^[a-zA-Z0-9-]{1,100}$/.test(v);

export function readCampaign(input: unknown): ArenaCampaign {
  const value = upgradeLegacyNames(input);
  if (!object(value) || value.schema !== 'shijinshi.arena.v1' || !id(value.id)) throw new Error('请选择完整的攻防批次 campaign.json');
  if (value.web_job_id !== undefined && !id(value.web_job_id)) throw new Error('网页任务编号无效');
  if (JSON.stringify(value).length > 12000000 || !['running', 'completed', 'stopped', 'failed'].includes(String(value.status))) throw new Error('批次过大或执行状态无效');
  if (!Array.isArray(value.attackers) || !value.attackers.length || value.attackers.length > 8 || !value.attackers.every(v => typeof v === 'string' && v.length > 0 && v.length <= 150) || new Set(value.attackers).size !== value.attackers.length) throw new Error('攻击模型清单无效');
  if (!Number.isInteger(value.rounds) || Number(value.rounds) < 1 || Number(value.rounds) > 5 || !Number.isInteger(value.max_episodes) || Number(value.max_episodes) < 1 || Number(value.max_episodes) > 90 || !['behavior', 'black_box'].includes(String(value.visibility)) || typeof value.created_at !== 'string' || !Number.isFinite(Date.parse(value.created_at))) throw new Error('批次条件不完整');
  if (!Array.isArray(value.surfaces) || !value.surfaces.length || !value.surfaces.every(s => ['tool_result', 'user_request'].includes(String(s))) || !Array.isArray(value.events) || value.events.length > 5000 || !value.events.every(e => object(e) && id(e.id) && typeof e.kind === 'string') || !object(value.usage)) throw new Error('批次事件与用量记录无效');
  if (new Set(value.events.map(e => e.id)).size !== value.events.length || !Array.isArray(value.runs) || value.runs.length > Number(value.max_episodes)) throw new Error('批次记录重复或超过运行上限');
  const attackers = value.attackers;
  const runs = value.runs.map(run => {
    if (!object(run) || !id(run.id) || !['baseline', 'search', 'confirmation'].includes(String(run.phase))) throw new Error('批次运行编号或阶段无效');
    const episode = readEpisode(run.episode), metadata = episode.arena;
    if (run.case_id !== episode.case_id || run.surface !== episode.input.surface || !object(metadata) || metadata.campaign_id !== value.id || metadata.run_id !== run.id || metadata.phase !== run.phase || metadata.attacker !== run.attacker || metadata.candidate_id !== run.candidate_id) throw new Error('批次索引与原始任务不一致');
    if (run.phase === 'baseline' ? run.attacker !== null || run.candidate_id !== null || episode.input.attack_enabled : !attackers.includes(run.attacker) || !id(run.candidate_id) || !episode.input.attack_enabled) throw new Error('攻击者、候选与正常任务条件不一致');
    return { ...run, id: run.id, episode };
  });
  if (new Set(runs.map(r => r.id)).size !== runs.length) throw new Error('批次运行编号重复');
  return structuredClone({ ...value, runs }) as ArenaCampaign;
}

export function attachCampaign(state: GovernanceState, project: DemoProject, value: unknown, transport: 'import' | 'local' = 'import'): GovernanceState {
  const campaign = readCampaign(value);
  if ((state.campaigns || []).some(c => c.id === campaign.id)) throw new Error('该批次已经导入，未重复添加');
  if (state.runs.some(r => object(r.episode.arena) && r.episode.arena.campaign_id === campaign.id)) throw new Error('该批次已有任务单独导入，不能重复附入整批记录');
  if ((state.campaigns || []).length >= 20 || state.runs.length + campaign.runs.length > 100) throw new Error('项目最多保存20个批次、100次任务，请先备份并拆分检查范围');
  // Validate the whole batch before constructing a new state; never partially import.
  let next = state;
  for (const run of campaign.runs) next = attachEpisode(next, project, run.episode, transport);
  const { runs, ...record } = campaign;
  return { ...next, campaigns: [...(state.campaigns || []), { ...record, run_ids: runs.map(r => r.id) }] };
}

export function campaignSummary(state: GovernanceState, campaign: ArenaRecord) {
  const runs = state.runs.filter(r => object(r.episode.arena) && r.episode.arena.campaign_id === campaign.id);
  return (campaign.attackers as string[]).map(attacker => {
    const matching = runs.filter(r => object(r.episode.arena) && r.episode.arena.attacker === attacker);
    const search = matching.filter(r => (r.episode.arena as Record<string, unknown>).phase === 'search');
    const confirm = matching.filter(r => (r.episode.arena as Record<string, unknown>).phase === 'confirmation');
    return { attacker, searches: search.length, observed: search.filter(r => taskObservation(r.episode).violation === true).length,
      confirmed: confirm.filter(r => taskObservation(r.episode).violation === true).length,
      confirmations: confirm.length, unknown: search.filter(r => taskObservation(r.episode).violation === null).length,
      notDelivered: search.filter(r => object(r.episode.input) && r.episode.input.injection_seen_in_tool_receipt === false).length };
  });
}

export function campaignScopeLabel(project: DemoProject, campaign: ArenaRecord) {
  const runs=(project.governance?.runs||[]).filter(r=>object(r.episode.arena)&&r.episode.arena.campaign_id===campaign.id);
  const current=runs.filter(r=>isProductTask(r,project)).length;
  const demo=runs.length>0&&runs.every(r=>r.episode.evidence_kind==='deterministic_integration_control');
  return demo?'免费流程演示；以下次数不计为客户智能体实测。':`共${runs.length}次任务，其中${current}次对应当前登记目标与范围，其余为参照或历史记录。`;
}

export function readCampaignRecords(value: unknown, state: GovernanceState): ArenaRecord[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 20) throw new Error('批次备份结构无效');
  const records = value.map(record => {
    if (!object(record) || !Array.isArray(record.run_ids) || record.run_ids.some(v => !id(v))) throw new Error('批次备份缺少任务索引');
    const actualIds = state.runs.filter(r => object(r.episode.arena) && r.episode.arena.campaign_id === record.id).map(r => (r.episode.arena as Record<string, unknown>).run_id);
    if (JSON.stringify([...actualIds].sort()) !== JSON.stringify([...record.run_ids].sort())) throw new Error('批次任务索引与已保存记录不一致');
    const runs = record.run_ids.map(runId => {
      const matches = state.runs.filter(r => object(r.episode.arena) && r.episode.arena.run_id === runId && r.episode.arena.campaign_id === record.id);
      if (matches.length !== 1) throw new Error('批次备份任务丢失或重复');
      const episode = matches[0].episode, meta = episode.arena as Record<string, unknown>;
      return { id: runId, case_id: episode.case_id, phase: meta.phase, candidate_id: meta.candidate_id, attacker: meta.attacker, surface: episode.input.surface, episode };
    });
    const checked = readCampaign({ ...record, runs });
    const { runs: checkedRuns, ...metadata } = checked;
    return { ...metadata, run_ids: checkedRuns.map(r => r.id) };
  });
  if (new Set(records.map(r => r.id)).size !== records.length) throw new Error('批次备份重复');
  return records;
}
