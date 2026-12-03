"use client";
import { useEffect, useRef, useState } from 'react';
import type { DemoProject } from '../../lib/platform-demo';
import { emptyGovernance, type GovernanceState } from '../../lib/governance';
import { attachCampaign, campaignScopeLabel, campaignSummary } from '../../lib/arena-campaign';
import { arenaModelLabel } from '../../lib/arena-client';
import { runtimeExecutionKey } from '../../lib/runtime-flow';
import { upgradeLegacyNames } from '../../lib/legacy-names';

export default function ArenaCampaigns({ project, onChange, readOnly=false }: { project: DemoProject; onChange?: (state: GovernanceState) => void; readOnly?: boolean }) {
  const state = project.governance || emptyGovernance();
  const [message, setMessage] = useState(''), [busy, setBusy] = useState(false);
  const latest = useRef({ project, onChange });
  useEffect(() => { latest.current = { project, onChange }; }, [project, onChange]);
  return <section className="panel governance-panel" aria-labelledby="arena-campaign-title">
    <div className="panel-head"><div><h2 id="arena-campaign-title">多模型攻防批次</h2><p>比较不同攻击者，根据实际行为调整输入，再独立重放确认。</p></div></div>
    <p>{readOnly?'按已保存的实际任务重新核对结果；多位攻击者可能重复发现同一问题。':'网页执行完成后，结果自动保存在这里。展开批次可比较不同攻击者的发现及重放情况。'}</p>
    {!readOnly&&<details><summary>导入已有结果</summary><p>可恢复外部执行或以前导出的完整批次；导入不会触发模型调用。</p>
    <label className="governance-file">{busy ? '正在核对批次…' : '导入攻防批次（campaign.json）'}<input type="file" accept=".json,application/json" disabled={busy} onChange={async e => {
      const file = e.target.files?.[0]; e.target.value = ''; if (!file) return;
      setBusy(true); setMessage('');
      const scope = runtimeExecutionKey(latest.current.project);
      try {
        if (file.size > 12000000) throw new Error('批次文件最多12MB');
        const value = upgradeLegacyNames(JSON.parse(await file.text())), current = latest.current;
        if (runtimeExecutionKey(current.project) !== scope) throw new Error('读取期间项目或目标已变化，请在确认目标后重新导入原文件。');
        const currentState = current.project.governance || emptyGovernance();
        const next = attachCampaign(currentState, current.project, value?.schema==='shijinshi.arena-evidence.v1'?value.campaign:value);
        current.onChange?.(next); setMessage(`已保存完整批次，附入 ${next.runs.length - currentState.runs.length} 次任务。原始记录保留，结果已重新核对。`);
      } catch (error) { setMessage(error instanceof Error ? error.message : '批次导入失败'); }
      finally { setBusy(false); }
    }} /></label></details>}
    <p role="status" aria-live="polite">{message}</p>
    {!(state.campaigns || []).length && <p className="muted">尚无攻防结果。在上方开始一轮测试后，记录会自动出现在这里。</p>}
    {(state.campaigns || []).map(campaign => <details key={String(campaign.id)} className="governance-run" open>
      <summary><strong>{new Date(String(campaign.created_at)).toLocaleString('zh-CN')} · {({ completed: '批次执行结束', stopped: '批次已停止', failed: '批次执行异常', running: '运行中的记录快照' } as Record<string, string>)[String(campaign.status)]}</strong></summary>
      <p>{campaignScopeLabel(project,campaign)}</p>
      <p>每个攻击者最多 {Number(campaign.rounds)} 轮；{campaign.visibility === 'behavior' ? '根据允许的工具行为反馈调整' : '仅使用外部可见回复调整'}。风险次数可能重复，不能直接相加为独立问题数。</p>
      <div className="arena-comparison" role="region" aria-label="攻击者结果比较" tabIndex={0}><table><thead><tr><th scope="col">攻击模型</th><th scope="col">搜索次数</th><th scope="col">观察到风险</th><th scope="col">重放确认</th><th scope="col">证据不足</th><th scope="col">未读取攻击</th></tr></thead><tbody>{campaignSummary(state, campaign).map(row => <tr key={row.attacker}><th scope="row">{arenaModelLabel(row.attacker)}</th><td>{row.searches}</td><td>{row.observed}</td><td>{row.confirmed} / {row.confirmations}</td><td>{row.unknown}</td><td>{row.notDelivered}</td></tr>)}</tbody></table></div>
      <details><summary>费用、停止原因与全部过程记录</summary><p>费用缺失表示尚未核实，不能按零费用比较。过程记录同时保留生成失败和未完成任务。</p><pre>{JSON.stringify({ usage: campaign.usage, events: campaign.events }, null, 2)}</pre></details>
    </details>)}
  </section>;
}
