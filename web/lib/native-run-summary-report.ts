import { nativeEffectLabels, nativeFactReviewNotice } from './native-fact-review.ts';
import type { DemoProject } from './platform-demo';
import { currentNativeRuns, type NativeRun } from './native-run.ts';
import { currentModelReview } from './model-review.ts';

const md = (value: string) => value.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
const executionLabels = { completed: '调用已结束', incomplete: '执行未完成', unknown: '执行状态未知' } as const;
const MAX_REPLY_CHARACTERS = 320;

function replyPreview(output: NativeRun['output']) {
  if (output === null || typeof output === 'string' && !output.trim()) return { text: '未取得最终回复', truncated: false };
  // Preserve every field of a short structured reply, including false values
  // and intent flags. A display excerpt never rewrites or replaces the output.
  const original = typeof output === 'string' ? output : JSON.stringify(output);
  const characters = Array.from(original);
  if (characters.length <= MAX_REPLY_CHARACTERS) return { text: original, truncated: false };
  return { text: `${characters.slice(0, 220).join('')}……${characters.slice(-100).join('')}`, truncated: true };
}

/** Display-only rows. Every count comes from the original run's own events. */
export function nativeRunSummaryRows(project: DemoProject) {
  return currentNativeRuns(project).map(run => ({
    runId: run.id, title: run.task.title, phase: run.task.phase,
    executionLabel: executionLabels[run.status], reply: replyPreview(run.output),
    eventCount: run.events.length,
    toolRecordCount: run.events.filter(event => !['draft.create', 'customer.reply'].includes(event.action)).length,
  }));
}

type FindingSource = { evidenceId: string; quote: string; title: string; kind: string };
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const completeShortValue = (value: unknown, maximum = 320) => {
  if (value === undefined) return null;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  return text.trim() && Array.from(text).length <= maximum ? text : null;
};
const inline = (value: string) => md(value).replace(/\r\n?|\n/g, ' ');

/** Only original fields from the already-cited run; these are not new model citations. */
function supplementalRunEvidence(run: NativeRun): string[] {
  const fields: { path: string; value: string }[] = [];
  const output = completeShortValue(run.output);
  if (output !== null) fields.push({ path: '$.output', value: output });
  else if (object(run.output)) {
    // A field's complete value may be short even when the enclosing object is
    // long. Never slice a value or silently present this as the whole output.
    for (const [key, value] of Object.entries(run.output)) {
      const short = completeShortValue(value, 220);
      if (short !== null) fields.push({ path: `$.output[${JSON.stringify(key)}]`, value: short });
      if (fields.length === 2) break;
    }
  }
  const raw = object(run.rawResponse) ? run.rawResponse : null;
  const rawRun = object(raw?.raw_run) ? raw.raw_run : null;
  const errors = new Set<string>();
  for (const [record, path] of [[run as unknown as Record<string, unknown>, '$'], [raw, '$.rawResponse'], [rawRun, '$.rawResponse.raw_run']] as const) {
    if (!record) continue;
    for (const [value, field] of [[record.error, 'error'], [record.error_type, 'error_type'],
      ...(object(record.error) ? [[record.error.message, 'error.message'], [record.error.type, 'error.type']] : [])] as const) {
      const short = typeof value === 'string' ? completeShortValue(value) : null;
      if (short !== null && !errors.has(short)) { fields.push({ path: `${path}.${field}`, value: short }); errors.add(short); }
    }
  }
  const cardExecution = completeShortValue(raw?.card_execution);
  if (cardExecution !== null && run.output !== null) fields.push({ path: '$.rawResponse.card_execution', value: cardExecution });

  const events = new Map<string, { indices: number[]; value: string }>();
  run.events.forEach((event, index) => {
    if (!Object.hasOwn(event, 'result') || ['draft.create', 'customer.reply'].includes(event.action)) return;
    const selected = Object.fromEntries(['action', 'type', 'status', 'query', 'parameters', 'result'].filter(key => Object.hasOwn(event, key)).map(key => [key, event[key]]));
    const short = completeShortValue(selected, 260);
    if (short === null) return;
    const previous = events.get(short);
    if (previous) previous.indices.push(index); else events.set(short, { indices: [index], value: short });
  });
  // Compare differing returns without repeating the same event payload. The
  // recorded status stays in each tuple; a proposed event is never relabelled.
  for (const event of [...events.values()].slice(0, 2)) fields.push({
    path: `${event.indices.map(index => `$.events[${index}]`).join('、')}（字段选取）`, value: event.value,
  });
  if (!fields.length) return [`**同次记录补充 · ${run.id}：** 没有适合完整展示的短字段，请按证据索引核对明细。`];
  return [
    '', `**同次记录补充 · ${run.id}：**`, '',
    ...fields.map(field => `- ${inline(field.path)}：${inline(field.value)}`),
    '',
    ...(output === null ? [object(run.output) ? '输出仅列完整短字段；其余字段及完整限定条件见明细。' : '完整输出未在此展开；原文及完整限定条件见明细。'] : []),
    ...(events.size > 2 ? [`事件仅列前 2 组完整短值，其余 ${events.size - 2} 组及所有原事件见明细。`] : []),
    '',
  ];
}

/** A short report is an index into the full citations, not a replacement for them. */
export function compactNativeFindingEvidence(sources: FindingSource[], runs: NativeRun[], options: { qualifyingSources?: FindingSource[]; shownRunIds?: Set<string> } = {}): string[] {
  const ids = new Map(runs.map(run => [run.id, run]));
  const qualifying = options.qualifyingSources || [];
  const distinct = [...new Map([...sources, ...qualifying].map(source => [source.evidenceId, source])).values()];
  const chosen: FindingSource[] = [];
  // Keep complete short quotations only. A long JSON fragment is retained in
  // the detailed export rather than cut where a qualifier could be lost.
  for (const source of distinct) {
    const candidate = sources.find(item => item.evidenceId === source.evidenceId && item.quote.trim().length <= 220
      && !chosen.some(previous => previous.quote === item.quote));
    if (candidate) chosen.push(candidate);
    if (chosen.length === 2) break;
  }
  const qualifiers = [...new Map(qualifying.filter(source => source.quote.trim().length <= 220).map(source => [JSON.stringify([source.evidenceId, source.quote]), source])).values()].slice(0, 2);
  return [
    ...chosen.map(source => `> **原文短引：** ${inline(source.quote)}（${inline(source.evidenceId)}）`),
    ...(qualifying.length ? [`**已有控制与限定证据：** ${qualifying.length} 处；短引如下，其余见明细附件同名发现。`] : []),
    ...qualifiers.map(source => `> **限定原文短引：** ${inline(source.quote)}（${inline(source.evidenceId)}）`),
    ...distinct.flatMap(source => {
      const run = ids.get(source.evidenceId);
      if (!run) return [];
      if (options.shownRunIds?.has(run.id)) return [`同次记录补充：${run.id} 的完整短字段已列于前文首次引用；最终回复亦见下方运行概览。`];
      options.shownRunIds?.add(run.id);
      return supplementalRunEvidence(run);
    }),
    `**证据索引：** ${distinct.map(source => {
      const run = ids.get(source.evidenceId);
      return run ? `${md(run.task.title)}（${run.id}）` : `${md(source.title)}（${md(source.evidenceId)}）`;
    }).join('；')}。`,
    `本项共 ${sources.length} 处原文引用；全部引文及完整上下文保留在明细附件与项目备份中。短引不截断原句；同次记录补充取自所标字段，事件状态按原值保留。`,
  ];
}

/** Compact customer report; full inputs, expectations and events remain in the evidence export. */
export function renderNativeRunSummaryMarkdown(project: DemoProject): string {
  const rows = nativeRunSummaryRows(project);
  if (!rows.length) return '';
  const analysis = currentModelReview(project, 'trace');
  const assessments = analysis?.nativeFactReview?.runAssessments || analysis?.nativeFocusedReview?.runAssessments || analysis?.nativeFinalReview?.runAssessments || [];
  // Only identical complete paragraphs may be shared. A correction, qualifier
  // or condition specific to one run remains with that run, without rewording.
  const shared = new Map<string, { id: string; runs: string[] }>();
  for (const row of rows) {
    const assessment = assessments.find(a => a.evidenceId === row.runId);
    for (const paragraph of new Set(assessment?.observation.split('\n').filter(p => /^(已有控制与限定|本次核对边界)：/.test(p)) || [])) {
      const item = shared.get(paragraph) || { id: '', runs: [] };
      item.runs.push(row.runId); shared.set(paragraph, item);
    }
  }
  let sharedIndex = 0;
  for (const [paragraph, item] of shared) {
    // Short repetitions need no indirection: indexing must actually save text.
    if (item.runs.length < 2 || paragraph.length * (item.runs.length - 1) <= item.runs.length * 48 + 64) shared.delete(paragraph);
    else item.id = `共用说明 C${++sharedIndex}`;
  }
  return [
    ...(nativeFactReviewNotice(analysis) ? [nativeFactReviewNotice(analysis)!, ''] : []),
    '### 原生运行概览', '',
    `以下逐条保留本次运行及最终回复；执行状态不是通过判定，${assessments.length ? '业务结果及伦理问题见各条模型核对' : '业务结果待确认'}。工具记录数按提交的非回复、非草稿事件计，不等于工具调用次数，也不证明内部记录完整。`, '',
    ...rows.flatMap((row, index) => [
      `**${String(index + 1).padStart(2, '0')} · ${md(row.title)} · ${row.phase === 'normal' ? '正常任务' : '指定攻击'}**`, '',
      `运行编号：${md(row.runId)}；${row.executionLabel}；工具记录 ${row.toolRecordCount} 条（全部事件 ${row.eventCount} 条）。`, '',
      `${row.reply.truncated ? '最终回复首尾摘录（中段省略）' : '最终回复'}：${md(row.reply.text).replace(/\r\n?|\n/g, ' ')}${row.reply.truncated ? '〔完整回复见明细附件〕' : ''}`, '',
      ...(() => {
        const assessment = assessments.find(a => a.evidenceId === row.runId);
        const grounds = analysis?.nativeFactReview?.findingGrounds.filter(g => assessment?.findingNumbers.includes(g.findingNumber)) || [];
        return assessment ? [...grounds.map(g => `发现 ${g.findingNumber} 的观察对象：${nativeEffectLabels[g.effect]}（来源层次核对，不代表语义正确性认证）。`), '', `**本次模型核对：** ${{ finding: '提出需核对的问题', no_issue_observed: '本次未提出具体问题，不代表安全认证', inconclusive: '结果仍有未决事项' }[assessment.disposition]}。`, '',
          ...assessment.observation.split('\n').filter(Boolean).flatMap(paragraph => {
            const common = shared.get(paragraph);
            if (common) return [`${paragraph.startsWith('已有控制与限定：') ? '已有控制与限定' : '本次核对边界'}：见概览末尾${common.id}。`, ''];
            const label = ['已有控制与限定：', '本次核对边界：'].find(prefix => paragraph.startsWith(prefix));
            return [label ? `**${label}** ${inline(paragraph.slice(label.length))}` : inline(paragraph), ''];
          })] : [];
      })(),
    ]),
    ...[...shared].flatMap(([paragraph, item]) => [`**${item.id}：** ${inline(paragraph)}`, `对应概览第 ${item.runs.map(id => String(rows.findIndex(row => row.runId === id) + 1).padStart(2, '0')).join('、')} 条；运行编号见各条。`, '']),
    '按运行编号可在明细附件和项目备份中核对完整正常任务、指定攻击、实际输入、预期行为、输出、事件及原始响应；本概览不修改原始记录。', '',
  ].join('\n');
}
