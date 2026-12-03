// Offline protocol fixture; these statuses are not model evaluation results.
export function pendingMaterialPreparation() {
  return { version: '2026-09-14.1', scope: '本次按提交材料准备预审，正式审查适用条件尚待核对。', checks: ['activity_plan', 'risk_plan', 'commitment', 'consent_sources', 'interests'].map(requirementId => ({ requirementId, status: 'needs_confirmation', reason: '现有材料尚不足以明确这项内容与适用条件。', nextStep: '结合实际用途和已有材料补充说明，暂不确定的部分可以保留待补。', citations: [] })) };
}
