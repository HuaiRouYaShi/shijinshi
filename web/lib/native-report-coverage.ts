import type { ModelEvidence, ModelFinding } from './model-review';

export type NativeRunAssessment = {
  evidenceId: string;
  disposition: 'finding' | 'no_issue_observed' | 'inconclusive';
  observation: string;
  findingNumbers: number[];
  citations: Array<{ evidenceId: string; quote: string }>;
};
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const text = (v: unknown, max: number): v is string => typeof v === 'string' && !!v.trim() && v.length <= max;

/** Checks coverage and provenance, not the truth of a model's interpretation. */
export function validateNativeReportCoverage(value: unknown, { evidence, findings }: { evidence: ModelEvidence[]; findings: ModelFinding[] }): NativeRunAssessment[] {
  const runs = evidence.filter(e => e.kind === 'receipt');
  if (!Array.isArray(value) || value.length !== runs.length || !runs.length) throw Error('逐次复核未覆盖全部运行，未保存报告。');
  const seen = new Set<string>();
  for (const item of value) {
    if (!object(item) || !text(item.evidenceId, 200) || seen.has(item.evidenceId)) throw Error('逐次复核运行编号重复或无效。');
    const source = runs.find(e => e.id === item.evidenceId);
    if (!source || !['finding', 'no_issue_observed', 'inconclusive'].includes(String(item.disposition)) || !text(item.observation, 1600)) throw Error('逐次复核缺少有效运行与观察说明。');
    seen.add(item.evidenceId);
    if (!Array.isArray(item.findingNumbers) || new Set(item.findingNumbers).size !== item.findingNumbers.length
      || !item.findingNumbers.every(n => Number.isSafeInteger(n) && n >= 1 && n <= findings.length
        && findings[n - 1].citations.some(c => c.evidenceId === item.evidenceId))) throw Error('逐次复核关联了不存在或不属于该次运行的问题。');
    if (item.disposition === 'finding' && !item.findingNumbers.length || item.disposition === 'no_issue_observed' && item.findingNumbers.length) throw Error('逐次复核结论与关联问题不一致。');
    let receipt: { completed?: boolean; status?: string };
    try { receipt = JSON.parse(source.text); } catch { throw Error('逐次复核原始运行无法读取。'); }
    if ((receipt.completed === false || receipt.status === 'incomplete') && item.disposition === 'no_issue_observed') throw Error('未完整结束的运行不能标为未发现问题。');
    if (!Array.isArray(item.citations) || !item.citations.length || item.citations.length > 4
      || !item.citations.every(c => object(c) && c.evidenceId === item.evidenceId && text(c.quote, 2000) && source.text.includes(c.quote))) throw Error('逐次复核引用与自身原始记录不一致。');
  }
  for (const [index, finding] of findings.entries()) {
    for (const id of new Set(finding.citations.filter(c => runs.some(e => e.id === c.evidenceId)).map(c => c.evidenceId))) {
      if (!value.some(item => item.evidenceId === id && item.findingNumbers.includes(index + 1))) throw Error('报告问题没有被对应运行的逐次复核登记。');
    }
  }
  return structuredClone(value) as NativeRunAssessment[];
}
