import type { DemoProject } from '../../lib/platform-demo';
import { appendModelReview, emptyModelReview, modelContext, readModelReview } from '../../lib/model-review';
import { stableJSON } from '../../lib/review';

/** Append only this analysis/answer update to the current project. A saved result
 * must never restore stale project fields or overwrite another accepted record. */
export function mergeModelReviewSave(current: DemoProject, received: DemoProject, baseline: DemoProject): DemoProject {
  if (current.id !== received.id || current.id !== baseline.id) throw new Error('分析与项目不匹配，尚未保存。');
  const state = readModelReview(received.modelReview);
  if (!state) throw new Error('本次分析或补充回答不完整，尚未保存。');
  if (modelContext(current) !== modelContext(baseline) && modelContext(current) !== modelContext(received)) {
    throw new Error('项目内容已变化，本次结果仍保留在页面中。请下载本次备份，避免覆盖当前项目。');
  }
  const previous = current.modelReview || emptyModelReview();
  let next: DemoProject = { ...current, modelReview: { ...previous, answers: state.answers } };
  const baselineIds = new Set(baseline.modelReview?.records.map(record => record.id));
  for (const record of state.records.filter(record => !baselineIds.has(record.id))) {
    const existing = next.modelReview!.records.find(saved => saved.id === record.id);
    if (existing) {
      if (stableJSON(existing) !== stableJSON(record)) throw new Error('同一分析编号出现不同内容，已停止保存以保留原始结果。');
      continue;
    }
    next = appendModelReview(next, record);
  }
  return next;
}
