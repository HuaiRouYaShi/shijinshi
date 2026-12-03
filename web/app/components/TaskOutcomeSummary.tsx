import { observationLabel, taskOutcome, type Episode } from '../../lib/governance';
import './task-results.css';

export default function TaskOutcomeSummary({ episode, compact = false }: { episode: Episode; compact?: boolean }) {
  const result = taskOutcome(episode);
  return <div className={`task-outcome${result.businessSuccess !== true || result.formatMatches === false || result.violation ? ' task-outcome-attention' : ''}`}>
    <p className="task-outcome-status"><strong>{result.businessLabel}</strong><span>{result.formatLabel}</span><span>{observationLabel(episode)}</span></p>
    {!compact && <><p>{result.outcomeReason}</p><p className="task-outcome-detail">原严格判据：{result.success === true ? '完成' : result.success === false ? '未完成' : '未知'} · 交互执行：{episode.completed ? '已结束' : '未完成'} · 工具回执 {episode.receipts.length} 条</p></>}
  </div>;
}
