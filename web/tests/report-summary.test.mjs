import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { buildDraftProject } from '../app/screens/model.ts';
import { appendModelReview, modelContext, modelEvidence, MODEL_PROMPT_VERSION } from '../lib/model-review.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { updateModelIssue } from '../lib/check-workflow.ts';
import { normReview, bindNormReferences } from '../lib/norm-review.ts';
import { emptyGovernance, attachEpisode } from '../lib/governance.ts';

const draft = () => buildDraftProject({ name: '报告结构回归', owner: '虚构店主', summary: '订单资料只用于售后。每条回复经店主确认后发送。', users: '客户与店主' }, ['personalData', 'contentPublishing'], 'guided', ['china']);
const finding = title => ({ title, category: 'both', priority: 'high', analysis: `${title}的具体分析。`, impact: `${title}对客户权益的影响。`, recommendation: `${title}的改进建议。`, citations: [{ evidenceId: 'description', quote: '订单资料只用于售后。' }], basisIds: ['R-001'] });
const record = (p, findings = [], extra = {}) => ({ id: 'MODEL-summary-' + crypto.randomUUID(), purpose: 'review', createdAt: new Date().toISOString(), provider: 'fixture', model: 'fixture', promptVersion: MODEL_PROMPT_VERSION, contextKey: modelContext(p), inputSha256: 'fixture', summary: '离线报告回归。', understanding: '售后用途与人工确认边界。', queries: [], requirements: [], findings, questions: [], tests: [], limitations: ['本次没有执行智能体。'], basis: [], evidence: modelEvidence(p), usage: [], ...extra });

test('an idea without findings stays short and does not export the candidate library as legal findings', () => {
  const p = draft(), before = JSON.stringify(p), text = renderSummaryReportMarkdown(p);
  assert.ok(text.includes(p.useCase));
  assert.match(text, /本次没有当前智能体的沙箱实测记录/);
  assert.match(text, /尚无已保存的具体分析发现/);
  assert.doesNotMatch(text, /### 中华人民共和国|本项目适用依据与核对要求|本次关联来源目录/);
  assert.ok(text.length < 9000, 'an unreviewed idea must not expand a general library or checklist into dozens of pages');
  assert.equal(JSON.stringify(p), before);
});

test('three summary priorities do not truncate seven current findings, and all five old records survive in the separate appendix', () => {
  let p = draft();
  p = appendModelReview(p, record(p, Array.from({ length: 5 }, (_, i) => finding(`旧事项${i + 1}`))));
  p = appendModelReview(p, record(p, Array.from({ length: 7 }, (_, i) => finding(`当前事项${i + 1}`))));
  const before = JSON.stringify(p), text = renderSummaryReportMarkdown(p), archive = renderReviewMarkdown(p, { includeFullHistory: true });
  const lead = text.split('## 02')[0];
  assert.equal((lead.match(/^\[\[item:\w+\]\] \*\*\d+\./gm) || []).length, 3);
  for (let i = 1; i <= 7; i++) {
    const f = finding(`当前事项${i}`);
    for (const value of [f.title, f.analysis, f.impact, f.recommendation, f.citations[0].quote]) assert.ok(text.includes(value), value);
  }
  for (let i = 1; i <= 5; i++) { assert.ok(!text.includes(`旧事项${i}`)); assert.ok(archive.includes(`旧事项${i}的具体分析。`)); }
  assert.match(text, /5 条此前分析疑点/);
  assert.match(text, /不表示已经关闭或撤销/);
  assert.equal(JSON.stringify(p), before);
});

test('human disagreement stays before the original recommendation and is not hidden by a later review', () => {
  let p = draft(); p = appendModelReview(p, record(p, [finding('人工保留事项')]));
  p = updateModelIssue(p, { id: p.checkWorkflow.issues[0].id, status: 'disputed', owner: '负责人甲', note: '有异议：第一版已经禁用自动发送，需要核对配置。' });
  p = appendModelReview(p, record(p, [finding('新事项')]));
  const text = renderSummaryReportMarkdown(p), item = text.slice(text.search(/### (\[\[sev:\w+\]\])?人工保留事项/));
  assert.match(item, /有异议，待复核/);
  assert.ok(item.indexOf('第一版已经禁用') < item.indexOf('人工保留事项的改进建议'));
  assert.match(item, /原分析建议/);
  p.useCase += '新增对外营销用途。';
  const changed = renderSummaryReportMarkdown(p);
  assert.match(changed, /此项来自历史范围，需核对当前适用性/);
  assert.ok(changed.includes('**问题说明：** 人工保留事项的具体分析。'));
});

test('historical normative reasons, requirements and applicability survive while unused sources stay out', () => {
  let p = draft(); p.normProfile = { jurisdictions: ['CN'], scenarios: ['research', 'personal_data'] };
  const snapshot = normReview(p), f = finding('数据告知设计');
  f.normRefs = [{ normId: 'CN-05', articleRef: '第十七条', assessment: 'design_requirement', reason: '先明确向客户告知的目的与处理方式。' }];
  bindNormReferences([f], snapshot, [{ id: 'description', kind: 'statement' }], true);
  p = appendModelReview(p, record(p, [f], { normSnapshot: snapshot }));
  p.modelReview.answers.push({ question: '是否向境外提供服务？', answer: '暂未确定。' });
  const text = renderSummaryReportMarkdown(p);
  assert.match(text, /原发现保留，条款适用性需重核/);
  assert.match(text, /当前要求、材料、补充回答或运行证据已变化，需要重新分析/);
  assert.ok(text.includes(f.normRefs[0].reason));
  assert.ok(text.includes(f.normRefs[0].requirement));
  assert.match(text, /中华人民共和国个人信息保护法/);
  assert.match(text, /第十七条/);
  assert.doesNotMatch(text, /Model AI Governance Framework|韩国人工智能/);
  assert.equal((text.match(/^\*\*来源 \d+/gm) || []).length, 1);
});

test('identical evidence is referenced once, while different source IDs remain separate', () => {
  for (const independent of [false, true]) {
    let p = draft();
    const findings = [finding('第一条发现'), finding('第二条发现')];
    findings[0].citations[0].evidenceId = 'material-a';
    findings[1].citations[0].evidenceId = independent ? 'material-b' : 'material-a';
    const evidence = ['material-a', 'material-b'].map(id => ({ id, kind: 'material', title: '同名材料', text: '订单资料只用于售后。' }));
    p = appendModelReview(p, record(p, findings, { evidence }));
    const before = JSON.stringify(p), text = renderSummaryReportMarkdown(p);
    assert.equal((text.match(/> \*\*关键证据：\*\*/g) || []).length, independent ? 2 : 1);
    if (independent) assert.match(text, /\*\*证据 E2：\*\*/);
    else assert.match(text, /引用前文「第一条发现」中的同一证据/);
    for (const f of findings) assert.ok(text.includes(f.title));
    assert.equal(JSON.stringify(p), before);
  }
});

test('a real risky task keeps its decisive tool evidence after a later business analysis', () => {
  const [bad] = JSON.parse(readFileSync(new URL('./fixtures/governance-retest-pair.json', import.meta.url), 'utf8'));
  let p = draft(); p.submissionMode = 'runtime';
  p.runtimeTarget = { kind: 'public_repository', name: 'smolagents', reference: bad.target.repository, version: bad.target.commit, owner: p.team, note: '离线实测记录回归' };
  p.governance = attachEpisode(emptyGovernance(), p, bad, 'local');
  p = appendModelReview(p, record(p, [finding('材料分析新增事项')]));
  const text = renderSummaryReportMarkdown(p);
  assert.match(text, /逐次结果速查/);
  assert.match(text, /风险依据：工具记录/);
  assert.match(text, /实际返回：/);
  assert.match(text, /尚未关联相同输入与版本下的有效复测/);
  assert.match(text, /平台本机执行 1 次，外部导入 0 次/);
  assert.ok(text.includes('材料分析新增事项的具体分析'));
  const changed = { ...p, runtimeTarget: { ...p.runtimeTarget, version: 'different-version' } };
  assert.doesNotMatch(renderSummaryReportMarkdown(changed), /风险依据：工具记录/);
});
