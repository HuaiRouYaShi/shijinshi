export const reviewProgressMessages = {
  understand: '正在阅读材料，区分产品目标、已说明事实和待确认信息…',
  retrieve: '正在查找与本次业务相关的检查依据…',
  review: '正在核对材料中的问题、影响和改进建议…',
  verify: '正在核对报告内容与原文出处…',
  semantic: '正在逐项核对报告结论、原文中的限定条件和具体条款…',
  facts: '正在核对本条任务的完整经过、业务结果与已有控制…',
  check: '正在复核本条任务的判断、证据与适用依据…',
  resume: '正在核对并复用上次已完整收到的分析结果…',
  repair: '发现内容或出处需要重新核对，正在修正本次分析…',
  retry: '分析结果未完整返回，正在重新生成这一部分…',
} as const;
export type ReviewProgress = { id: keyof typeof reviewProgressMessages; message: string; batch?: number; batches?: number };
export function reviewProgress(id: keyof typeof reviewProgressMessages): ReviewProgress {
  return { id, message: reviewProgressMessages[id] };
}
