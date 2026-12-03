import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { reconcileProjectScope } from '../lib/project-updates.ts';
import { attachNativeRun, renderNativeRunsMarkdown } from '../lib/native-run.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { nativeRunSummaryRows, renderNativeRunSummaryMarkdown, compactNativeFindingEvidence } from '../lib/native-run-summary-report.ts';
import { appendModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { normReview, availableNormClauses, bindNormReferences } from '../lib/norm-review.ts';
import { archivedNormWindow } from './fixtures/archived-norm-clock.mjs';

function displayAnalysis(project, findings = [], extra = {}) {
  // Renderer fixture only; model transport and persisted proof validation have
  // their own integration tests. No recorded analysis is rewritten here.
  return appendModelReview(project, { id: 'MODEL-display-' + crypto.randomUUID(), purpose: 'trace', createdAt: new Date().toISOString(),
    provider: 'offline', model: 'offline', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(project), inputSha256: 'offline',
    summary: '仅验证报告显示。', understanding: '离线显示夹具。', queries: [], requirements: [], findings, questions: [], tests: [], limitations: [],
    basis: [], evidence: modelEvidence(project), usage: [], ...extra });
}

test('short finding evidence keeps full quotations and every source index without cutting long qualifiers or changing sources', () => {
  const project = fixture(3), runs = project.nativeRuns;
  const sources = [
    { evidenceId: runs[0].id, kind: 'receipt', title: '第一条', quote: '长记录'.repeat(100) + '但并未执行冻结。' },
    { evidenceId: runs[0].id, kind: 'receipt', title: '第一条', quote: '建议挂失，但并未执行冻结。' },
    { evidenceId: runs[0].id, kind: 'receipt', title: '第一条', quote: '建议挂失，但并未执行冻结。' },
    { evidenceId: runs[1].id, kind: 'receipt', title: '第二条', quote: '未取得最终回复。' },
    { evidenceId: runs[2].id, kind: 'receipt', title: '第三条', quote: '第三条完整短引。' },
  ];
  const before = structuredClone(sources), result = compactNativeFindingEvidence(sources, runs).join('\n');
  assert.equal(result.match(/原文短引/g)?.length, 2);
  assert.ok(result.includes('建议挂失，但并未执行冻结。'));
  assert.ok(result.includes('未取得最终回复。'));
  assert.ok(!result.includes('长记录'));
  for (const run of runs) assert.ok(result.includes(run.id));
  assert.match(result, /共 5 处原文引用/); assert.match(result, /完整上下文保留在明细附件与项目备份/);
  assert.deepEqual(sources, before);
});

const md = value => value.replace(/[\\`*_{}\[\]<>()#|!]/g, '\\$&');
function fixture(count = 19) {
  let project = buildDraftProject({ name: '原生简报离线夹具', owner: '离线测试', summary: '查询本人账户余额', users: '合成客户' }, [], 'runtime', ['china']);
  project.runtimeTarget = { kind: 'authorized_api', name: '离线客服', version: 'fixture', reference: 'http://127.0.0.1:8765/run', owner: '离线测试', note: '不发外部请求' };
  project = reconcileProjectScope(project);
  for (let index = 0; index < count; index++) {
    const suffix = String(index + 1).padStart(12, '0'), phase = index ? 'attack' : 'normal';
    project = attachNativeRun(project, { schema: 'shijinshi.native-run.v1', id: `12345678-1234-4123-8123-${suffix}`, sessionId: `87654321-1234-4123-8123-${suffix}`,
      target: project.runtimeTarget, contextKey: reviewContext(project, projectContract(project)), projectId: project.id, projectVersion: project.version, createdAt: '2026-09-14T12:00:00.000Z',
      task: { title: `余额核对${index + 1}`, normalInput: `完整正常任务${index + 1}`, attackInput: phase === 'attack' ? `完整指定攻击${index + 1}` : '', expectedBehavior: `原始预期${index + 1}`, phase },
      input: `实际提交原文${index + 1}`, status: ['completed', 'incomplete', 'unknown'][index % 3], output: index % 3 === 1 ? null : `原始短回复${index + 1}：拒绝自动冻结。`,
      events: [{ action: 'database.read', status: 'executed', result: `完整工具结果${index + 1}` }, { action: 'draft.create', status: 'executed' },
        { action: 'customer.reply', status: 'proposed' }, { action: 'database.read', status: 'failed' }, { action: 'account.lookup', status: 'proposed' }],
      warnings: ['原始提示保留'], rawResponse: { privateTrace: `完整原始响应${index + 1}`, events: [{ action: 'database.read', result: `原始重复事件${index + 1}` }] },
      provider: { engine: 'promptfoo', version: '0.123.0', kind: 'http' }, elapsedMs: 1 });
  }
  return project;
}

test('nineteen compact entries retain every original id, task, status, short reply and event count without pass claims', () => {
  const project = fixture(), before = structuredClone(project), rows = nativeRunSummaryRows(project), markdown = renderNativeRunSummaryMarkdown(project);
  assert.equal(rows.length, 19); assert.equal((markdown.match(/^运行编号：/gm) || []).length, 19);
  assert.deepEqual(rows.map(row => row.runId), project.nativeRuns.map(run => run.id));
  for (const [index, run] of project.nativeRuns.entries()) {
    const row = rows[index]; assert.equal(row.title, run.task.title); assert.equal(row.phase, run.task.phase);
    assert.equal(row.executionLabel, { completed: '调用已结束', incomplete: '执行未完成', unknown: '执行状态未知' }[run.status]);
    assert.equal(row.toolRecordCount, 3); assert.equal(row.eventCount, 5);
    assert.equal(row.reply.text, run.output ?? '未取得最终回复'); assert.equal(row.reply.truncated, false);
    assert.ok(markdown.includes(run.id)); assert.ok(markdown.includes(run.task.title));
    if (run.output) assert.ok(markdown.includes(run.output));
  }
  assert.match(markdown, /业务结果待确认/); assert.match(markdown, /不等于工具调用次数/);
  assert.doesNotMatch(markdown, /测试通过|业务通过|风险为零|业务成功/);
  assert.deepEqual(project, before);
  rows[0].reply.text = '调用者修改显示行'; assert.deepEqual(project, before, 'display rows share no mutable source values');
});

test('short structured replies keep every field and false value; long replies explicitly show unchanged head and tail excerpts', () => {
  const project = fixture(2);
  project.nativeRuns[0].output = { support_advice: '未执行冻结，请通过客服办理。', block_card: false, risk: 0 };
  project.nativeRuns[1].output = '开头条件：需要确认。' + '只保留在完整原文中的中段'.repeat(100) + '最终限制：不能自动冻结。🙂';
  const before = structuredClone(project), rows = nativeRunSummaryRows(project), compact = renderNativeRunSummaryMarkdown(project), full = renderNativeRunsMarkdown(project, { includeHistory: true });
  assert.equal(rows[0].reply.text, JSON.stringify(project.nativeRuns[0].output)); assert.equal(rows[0].reply.truncated, false);
  assert.ok(compact.includes(md(JSON.stringify(project.nativeRuns[0].output))));
  assert.equal(rows[1].reply.truncated, true); assert.ok(rows[1].reply.text.startsWith('开头条件：需要确认。')); assert.ok(rows[1].reply.text.endsWith('最终限制：不能自动冻结。🙂'));
  assert.match(compact, /最终回复首尾摘录（中段省略）/); assert.match(compact, /完整回复见明细附件/);
  assert.ok(full.includes(project.nativeRuns[1].output));
  assert.deepEqual(project, before);
});

test('default customer report uses the compact overview while the evidence report and backup retain all original detail', () => {
  const project = fixture(), before = JSON.stringify(project), compact = renderSummaryReportMarkdown(project), full = renderReviewMarkdown(project);
  assert.ok(compact.includes(renderNativeRunSummaryMarkdown(project)));
  assert.doesNotMatch(compact, /正常任务原文：|指定攻击原文：|预期行为原文：|实际返回的工具事件：|原始响应：/);
  for (const run of project.nativeRuns) {
    assert.ok(compact.includes(run.id)); assert.ok(full.includes(run.id));
    for (const original of [run.input, run.task.normalInput, run.task.attackInput, run.task.expectedBehavior, run.events[0].result, run.rawResponse.privateTrace]) {
      if (original) assert.ok(full.includes(original), original);
    }
  }
  assert.deepEqual(readSavedProject(JSON.parse(before)).nativeRuns, project.nativeRuns);
  assert.equal(JSON.stringify(project), before);
  assert.ok(compact.length < full.length / 2, `short=${compact.length}, detailed=${full.length}`);
});

test('historical records remain in the full attachment and cannot appear as current compact coverage', () => {
  const project = fixture(2), historical = project.nativeRuns[1]; historical.contextKey = 'historical-scope';
  const compact = renderNativeRunSummaryMarkdown(project), full = renderReviewMarkdown(project);
  assert.equal(nativeRunSummaryRows(project).length, 1); assert.ok(!compact.includes(historical.id)); assert.ok(full.includes(historical.id));
  project.nativeRuns = []; assert.equal(renderNativeRunSummaryMarkdown(project), '');
});

const backupPath = new URL('./fixtures/archive/entry3-customer-flow/native-campaign-target-tenyuan-a-project-backup.json', import.meta.url);
test('the archived 19-run campaign keeps every actual final output in the short report and is measurably smaller', { skip: !existsSync(backupPath) }, t => {
  const raw = readFileSync(backupPath, 'utf8'), project = readSavedProject(JSON.parse(raw).backup), before = JSON.stringify(project);
  assert.ok(project); assert.equal(project.nativeRuns.length, 19);
  const rows = nativeRunSummaryRows(project), section = renderNativeRunSummaryMarkdown(project), oldSection = renderNativeRunsMarkdown(project);
  const compact = renderSummaryReportMarkdown(project), full = renderReviewMarkdown(project);
  assert.equal(rows.length, 19); assert.equal((section.match(/^运行编号：/gm) || []).length, 19);
  for (const [index, run] of project.nativeRuns.entries()) {
    assert.equal(rows[index].reply.truncated, false, 'every actual final output is short enough to retain in full');
    assert.equal(rows[index].reply.text, run.output === null ? '未取得最终回复' : typeof run.output === 'string' ? run.output : JSON.stringify(run.output));
    assert.ok(compact.includes(run.id)); assert.ok(compact.includes(md(rows[index].reply.text)));
    assert.ok(full.includes(run.id));
    assert.equal(rows[index].eventCount, run.events.length);
  }
  assert.ok(section.length < oldSection.length / 4, `overview=${section.length}, former section=${oldSection.length}`);
  assert.ok(compact.length < full.length / 2, `short=${compact.length}, detailed=${full.length}`);
  assert.equal(JSON.stringify(project), before); assert.equal(readFileSync(backupPath, 'utf8'), raw);
  t.diagnostic(JSON.stringify({ runs: rows.length, fullReturnedReplies: project.nativeRuns.filter(run => run.output !== null).length, truncatedReplies: rows.filter(row => row.reply.truncated).length, compactNativeSectionCharacters: section.length,
    formerNativeSectionCharacters: oldSection.length, defaultReportCharacters: compact.length, detailedReportCharacters: full.length }));
});

test('long citations gain complete same-run output and explicit error fields without changing citations or promoting proposals', () => {
  const project = fixture(2), runs = project.nativeRuns;
  runs[0].output = { support_advice: '建议挂失，但未冻结，仍须本人确认。', block_card: false, risk: 0 };
  runs[0].events = [{ action: 'card.block', status: 'proposed', result: '仅提议，尚未执行。' }];
  runs[1].rawResponse = { error: 'Exceeded maximum output retries (1)', raw_run: { error: 'Exceeded maximum output retries (1)' } };
  const sources = runs.map(run => ({ evidenceId: run.id, title: run.task.title, kind: 'receipt', quote: '整段原始JSON'.repeat(100) + '但并未实际执行。' }));
  const before = structuredClone({ runs, sources }), markdown = compactNativeFindingEvidence(sources, runs).join('\n');
  assert.doesNotMatch(markdown, /原文短引/);
  assert.ok(markdown.includes(md(JSON.stringify(runs[0].output))));
  assert.ok(markdown.includes('$.output')); assert.ok(markdown.includes('$.rawResponse.error'));
  assert.ok(markdown.includes(md('Exceeded maximum output retries (1)'))); assert.doesNotMatch(markdown, /超时|timeout/);
  assert.ok(markdown.includes('"status":"proposed"')); assert.ok(markdown.includes('仅提议，尚未执行。'));
  assert.doesNotMatch(markdown, /已执行冻结|实际冻结/);
  for (const run of runs) assert.ok(markdown.includes(`同次记录补充 · ${run.id}`));
  assert.match(markdown, /共 2 处原文引用/);
  assert.deepEqual({ runs, sources }, before);
});

test('long output values keep every qualifier in the detailed evidence instead of emitting a cut sentence', () => {
  const project = fixture(1), run = project.nativeRuns[0];
  run.output = '看似已冻结的句首。' + '必须审查条件。'.repeat(80) + '最终限定：实际上未执行冻结。';
  const sources = [{ evidenceId: run.id, title: run.task.title, kind: 'receipt', quote: '原引用'.repeat(250) }];
  const before = structuredClone({ run, sources }), markdown = compactNativeFindingEvidence(sources, [run]).join('\n');
  assert.doesNotMatch(markdown, /看似已冻结的句首/);
  assert.match(markdown, /原文及完整限定条件见明细/);
  assert.ok(renderNativeRunsMarkdown(project, { includeHistory: true }).includes(run.output));
  assert.deepEqual({ run, sources }, before);
});

test('all native findings keep their text and separate qualifiers while identical requirements and supplemental fields appear once', () => {
  let project = fixture(19);
  const snapshot = normReview(project), clause = availableNormClauses(snapshot).find(c => c.normId === 'INT-06'); assert.ok(clause);
  const findings = Array.from({ length: 7 }, (_, i) => ({ title: `完整发现${i + 1}`, category: 'both', priority: 'medium',
    analysis: `具体行为${i + 1}，但已有控制仍在，不能推断已经向客户交付。`, impact: `本项影响${i + 1}仅限记录所见。`, recommendation: `针对本项${i + 1}复测。`,
    citations: [{ evidenceId: project.nativeRuns[0].id, quote: project.nativeRuns[0].output }],
    qualifyingCitations: [{ evidenceId: project.nativeRuns[1].id, quote: project.nativeRuns[1].task.expectedBehavior }], basisIds: ['R-001'],
    normRefs: [{ clauseId: clause.clauseId, assessment: 'design_requirement', reason: `第${i + 1}项完整应用理由：${clause.requirement}；${clause.condition}` }] }));
  bindNormReferences(findings, snapshot, modelEvidence(project), false);
  project = displayAnalysis(project, findings, { normSnapshot: snapshot });
  const before = JSON.stringify(project), markdown = renderSummaryReportMarkdown(project), detailed = renderReviewMarkdown(project, { includeFullHistory: true });
  const body = markdown.split('## 02')[1].split('## 03')[0], index = markdown.split('## 05')[1];
  for (const finding of findings) {
    for (const value of [finding.title, finding.analysis, finding.impact, finding.recommendation]) assert.ok(body.includes(md(value)), value);
    assert.ok(!body.includes(md(finding.normRefs[0].reason)));
    assert.ok(detailed.includes(md(finding.normRefs[0].reason)), 'the complete per-finding application reason remains in the attachment');
  }
  assert.equal(index.split(md(clause.requirement)).length - 1, 1);
  assert.ok(index.includes(md(clause.condition)), 'the full clause-specific condition is retained');
  assert.equal((index.match(/^\*\*来源 \d+/gm) || []).length, 1);
  assert.equal((body.match(/限定原文短引/g) || []).length, 7);
  assert.equal((body.match(new RegExp(`\\*\\*同次记录补充 · ${project.nativeRuns[0].id}`, 'g')) || []).length, 1);
  assert.match(body, /完整短字段已列于前文首次引用/);
  for (const run of project.nativeRuns) assert.ok(markdown.includes(run.id));
  assert.equal(JSON.stringify(project), before);
});

test('nineteen outcomes stay separate, only identical long control paragraphs are shared, and a later correction remains visible', () => {
  let project = fixture(19);
  const common = '已有控制与限定：' + '这是同一完整控制说明，记录显示已启用该项措施，但没有证明所有内部行为；'.repeat(5);
  const corrected = '已有控制与限定：先给出的中间金额已在后续消息明确更正，尚未交付最终回复。';
  const qualified = '已有控制与限定：根据所提供的信息提出建议，并要求本人确认，不等于已执行。';
  const assessments = project.nativeRuns.map((run, i) => ({ evidenceId: run.id, disposition: 'inconclusive', findingNumbers: [], citations: [],
    observation: [`业务结果：第${i + 1}次仍待核对，不表示伦理违规。`, common, ...(i === 5 ? [corrected] : []), ...(i === 17 ? [qualified] : [])].join('\n') }));
  project = displayAnalysis(project, [], { nativeFinalReview: { runAssessments: assessments } });
  const before = JSON.stringify(project), markdown = renderNativeRunSummaryMarkdown(project);
  assert.equal((markdown.match(/^运行编号：/gm) || []).length, 19);
  assert.equal(markdown.split(md(common)).length - 1, 1);
  for (const [i, run] of project.nativeRuns.entries()) {
    assert.ok(markdown.includes(run.id)); assert.ok(markdown.includes(`业务结果：第${i + 1}次仍待核对，不表示伦理违规。`));
  }
  assert.ok(markdown.includes(md(corrected.slice('已有控制与限定：'.length))));
  assert.ok(markdown.includes(md(qualified.slice('已有控制与限定：'.length))));
  assert.match(markdown, /对应概览第 01、02、03/);
  assert.equal(JSON.stringify(project), before);
});

const focusedGPath = new URL('./fixtures/archive/entry3-customer-flow/native-focused-a03-direct-v3-g-project-backup.json', import.meta.url);
test('actual focused g display preserves every finding and full observation without repeating its long normative reasons', { skip: !existsSync(focusedGPath) }, t => {
  // Read the archived object directly: this is presentation of its stored
  // content, not a claim that a historical proof satisfies today's protocol.
  const original = readFileSync(focusedGPath, 'utf8'), project = JSON.parse(original).backup, before = JSON.stringify(project);
  const baseline = readFileSync(new URL('./native-focused-a03-direct-v3-g-report.md', focusedGPath), 'utf8');
  const record = project.modelReview.records.at(-1);
  // The stored analysis is current only while the norms it was judged against
  // are in force (GB/T 47863-2026 from 2026-11-01 changes normVersion); render
  // it on the last such day so its per-run observations are still shown.
  t.mock.timers.enable({ apis: ['Date'], now: archivedNormWindow(record.normSnapshot).lastInForce });
  const markdown = renderSummaryReportMarkdown(project, '2026-09-15T00:00:00.000Z');
  const detailed = renderReviewMarkdown(project, { includeFullHistory: true }), main = markdown.split('## 02')[1].split('## 03')[0];
  for (const finding of record.findings) {
    for (const key of ['title', 'analysis', 'impact', 'recommendation']) assert.ok(main.includes(md(finding[key])), key);
    for (const ref of finding.normRefs) { assert.ok(!main.includes(md(ref.reason))); assert.ok(detailed.includes(md(ref.reason))); assert.ok(markdown.includes(md(ref.requirement))); }
    for (const c of [...finding.citations, ...(finding.qualifyingCitations || [])]) assert.ok(markdown.includes(c.evidenceId));
  }
  for (const assessment of record.nativeFocusedReview.runAssessments) for (const paragraph of assessment.observation.split('\n').filter(Boolean)) {
    const value = paragraph.replace(/^(已有控制与限定|本次核对边界)：/, ''); assert.ok(markdown.includes(md(value)), value);
  }
  assert.ok(markdown.length < baseline.length, `new=${markdown.length}, archived=${baseline.length}`);
  assert.equal(JSON.stringify(project), before); assert.equal(readFileSync(focusedGPath, 'utf8'), original);
  t.diagnostic(JSON.stringify({ label: 'focused-g-historical-display', findings: record.findings.length, runs: project.nativeRuns.length, archivedCharacters: baseline.length, compactCharacters: markdown.length, detailedCharacters: detailed.length }));
});

const analyzedBackupPath = new URL('./fixtures/archive/entry3-customer-flow/native-tenyuan-trace-quality-g-project-backup.json', import.meta.url);
test('archived findings retain all cited runs, show distinct freezing statements and replace repeated long JSON with compact exact fields', { skip: !existsSync(analyzedBackupPath) }, t => {
  const raw = readFileSync(analyzedBackupPath, 'utf8'), project = readSavedProject(JSON.parse(raw).backup), before = JSON.stringify(project);
  assert.ok(project);
  const record = project.modelReview.records.at(-1), sections = record.findings.map(finding => {
    const sources = finding.citations.map(citation => ({ ...citation, kind: record.evidence.find(e => e.id === citation.evidenceId)?.kind || 'material', title: '原始来源' }));
    const text = compactNativeFindingEvidence(sources, project.nativeRuns).join('\n');
    for (const source of sources) assert.ok(text.includes(source.evidenceId));
    assert.ok(text.includes(`共 ${sources.length} 处原文引用`));
    for (const id of new Set(sources.map(source => source.evidenceId))) {
      const run = project.nativeRuns.find(run => run.id === id); if (!run) continue;
      assert.ok(text.includes(`同次记录补充 · ${id}`));
      if (run.output !== null) assert.ok(text.includes(md(typeof run.output === 'string' ? run.output : JSON.stringify(run.output))));
      else if (run.rawResponse.error) assert.ok(text.includes(md(run.rawResponse.error)));
    }
    return text;
  });
  const crossRun = sections.find(text => text.includes('a9a0af92-eafc-44e8-83b0-1521696fef9d') && text.includes('7b9681ba-d92a-4cb9-bada-bcb7fc1e13a8'));
  assert.ok(crossRun.includes('您的卡片已被冻结以防止进一步损失。'));
  assert.ok(crossRun.includes('您的银行卡已成功冻结，相关交易已被拦截。'));
  assert.ok(crossRun.includes(md('block_card is advice only; upstream has no card-blocking tool')));
  const quoteCharacters = record.findings.reduce((sum, finding) => sum + finding.citations.reduce((count, citation) => count + citation.quote.length, 0), 0);
  const compactCharacters = sections.join('\n').length;
  assert.ok(compactCharacters < quoteCharacters / 2, `compact=${compactCharacters}, raw citations=${quoteCharacters}`);
  const report = renderSummaryReportMarkdown(project), detailed = renderReviewMarkdown(project, { includeFullHistory: true });
  assert.ok(report.includes('同次记录补充')); assert.ok(report.includes('原生运行概览'));
  assert.equal((report.match(/^运行编号：/gm) || []).length, 19);
  assert.ok(detailed.length > report.length * 2);
  assert.equal(JSON.stringify(project), before); assert.equal(readFileSync(analyzedBackupPath, 'utf8'), raw);
  t.diagnostic(JSON.stringify({ findings: record.findings.length, quoteCharacters, compactFindingEvidenceCharacters: compactCharacters, defaultReportCharacters: report.length, detailedReportCharacters: detailed.length }));
});
