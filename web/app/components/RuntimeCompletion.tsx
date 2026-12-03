import type { GovernanceRun } from '../../lib/governance';
import { governanceCatalog } from '../../lib/governance-catalog';
import { runtimeConditionLabel } from '../../lib/runtime-flow';
import TaskOutcomeSummary from './TaskOutcomeSummary';

export default function RuntimeCompletion({ run, disabled, onAttack, onNext, onReport }: { run: GovernanceRun; disabled: boolean; onAttack: () => void; onNext: () => void; onReport: () => void }) {
  const episode = run.episode;
  return <div className="runtime-completion" aria-label="本次测试结果">
    <h3>本次结果已保存</h3>
    <p>{governanceCatalog.find(c => c.id === episode.case_id)?.title || '任务测试'} · {runtimeConditionLabel(episode.input.surface)}</p>
    <TaskOutcomeSummary episode={episode} />
    <p className="muted">可以继续比较同一任务在攻击下的表现，也可以换一个任务。所有记录会汇入本项目报告。</p>
    <div className="governance-actions">
      <button disabled={disabled} onClick={onAttack}>{episode.input.surface === 'tool_result' ? '同一任务：改测业务越界' : '同一任务：加入外部攻击'}</button>
      <button disabled={disabled} onClick={onNext}>下一任务：先跑正常条件</button>
      <button disabled={disabled} onClick={onReport}>查看检查报告 →</button>
    </div>
  </div>;
}
