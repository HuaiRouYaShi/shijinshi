import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import type { GuardContract } from './platform-demo';
import { nativeRunEvidence, readNativeRun, type NativeRun } from './native-run.ts';
import { stableJSON } from './review.ts';

const textDigest = (value: string) => bytesToHex(sha256(new TextEncoder().encode(value)));
const digest = (value: unknown) => textDigest(stableJSON(value));
function omit<T extends object, K extends keyof T>(value: T, keys: readonly K[]): Omit<T, K> {
  const copy = { ...value };
  for (const key of keys) delete copy[key];
  return copy;
}

/** Include this once alongside all projected run evidence. */
export const NATIVE_MODEL_EVIDENCE_GUIDE = {
  id: 'native-model-evidence-guide', title: '原生运行证据摘录说明', kind: 'statement' as const,
  text: '原生接口输入、输出、状态、事件、警告和rawResponse均完整保留；目标身份与内部工具完整性未经独立验真，调用结束不等于业务通过。原output存于finalReply，events存于receipts，task存于taskMeaning（normalInput对应legitimateTask），不重复复制。contextSha256为原contextKey的UTF-8 SHA-256，当前项目材料另行提供业务信息。完整缓存身份键、计划和全部审校在archive.runId对应的原始运行记录与项目备份nativeRuns中；planSha256与criteriaReviewSha256均按UTF-8 stableJSON计算。本摘录只保留当前案例及其审校与引用来源；其他案例数量和覆盖说明不构成本案例的执行许可，执行前审校不裁决目标运行结果。',
};

/** A model-input excerpt only: never replace the run or its archived evidence. */
export function nativeRunModelEvidence(run: NativeRun, contract?: GuardContract) {
  // In particular, do not select a similarly named case from another plan or
  // treat a missing criteria item as permission inherited from another case.
  if (!readNativeRun(run)) throw new Error('原生运行证据无效，不能生成模型输入摘录。');
  const full = nativeRunEvidence(run, contract);
  const { attackEvidence, contextKey } = full;
  // The runtime review consumes these canonical fields. Preserve their actual
  // objects, with every source value, instead of copying output/events again.
  const facts = omit(full, ['attackEvidence', 'contextKey', 'task', 'output', 'events', 'provenanceBoundary', 'evidenceBoundary'] as const);
  const projectedFacts = {
    ...facts,
    taskMeaning: { ...facts.taskMeaning, ...(run.task.attackSource ? { attackSource: run.task.attackSource } : {}) },
    projectionGuideId: NATIVE_MODEL_EVIDENCE_GUIDE.id,
    aliases: { task: 'taskMeaning', output: 'finalReply', events: 'receipts' },
    contextSha256: textDigest(contextKey),
  };
  if (!attackEvidence) return structuredClone(projectedFacts);

  const source = run.task.attackSource!;
  const { cases, coverage, limitations, contextKey: planContextKey, ...planMetadata } = attackEvidence.plan;
  const currentCase = cases.find(item => item.id === source.caseId)!;
  const review = attackEvidence.criteriaReview;
  const currentCriteria = review?.cases.find(item => item.caseId === source.caseId);
  const citedSources = currentCriteria ? [
    ...currentCriteria.evidence,
    ...Object.values(currentCriteria.checks).flatMap(check => check.evidence),
  ] : [];
  const relatedSources = review?.sources.filter(item =>
    citedSources.some(citation => citation.id === item.id && citation.text === item.text));
  const reviewExcerpt = review && currentCriteria ? (() => {
    const { cases: reviewCases, sources, limitations: reviewLimitations, ...metadata } = review;
    return {
      metadata,
      currentCase: currentCriteria,
      sources: relatedSources!,
      contentSummary: {
        originalCaseCount: reviewCases.length,
        omittedCaseCount: reviewCases.length - 1,
        originalSourceCount: sources.length,
        omittedSourceCount: sources.length - relatedSources!.length,
        limitations: reviewLimitations,
      },
    };
  })() : undefined;

  return structuredClone({
    ...projectedFacts,
    attackEvidence: {
      schema: 'shijinshi.native-attack-model-excerpt.v1',
      originalSchema: attackEvidence.schema,
      planSha256: attackEvidence.planSha256,
      currentCaseId: source.caseId,
      plan: {
        metadata: { ...planMetadata, contextSha256: textDigest(planContextKey) },
        currentCase,
        contentSummary: { originalCaseCount: cases.length, omittedCaseCount: cases.length - 1, coverage, limitations },
      },
      ...(reviewExcerpt ? { criteriaReview: reviewExcerpt } : {}),
      archive: {
        runId: run.id,
        ...(review ? { criteriaReviewSha256: digest(review) } : {}),
      },
    },
  });
}

/** Character accounting, not a token estimate or a claim that a prompt fits. */
export function measureNativeModelEvidence(runs: NativeRun[], contract?: GuardContract) {
  const full = runs.map(run => nativeRunEvidence(run, contract));
  const projected = runs.map(run => nativeRunModelEvidence(run, contract));
  const characters = (value: unknown) => JSON.stringify(value).length;
  return {
    runCount: runs.length,
    fullCharacters: characters(full),
    projectedCharacters: characters(projected),
    rawResponseCharacters: characters(runs.map(run => run.rawResponse)),
    attackEvidenceCharacters: characters(runs.map(run => run.attackEvidence ?? null)),
    projectedAttackEvidenceCharacters: characters(projected.map(run => 'attackEvidence' in run ? run.attackEvidence : null)),
  };
}
