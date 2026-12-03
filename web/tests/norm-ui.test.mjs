import { pendingMaterialPreparation } from './fixtures/material-preparation.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import ts from 'typescript';
import { buildIdeaProject } from '../lib/idea-intake.ts';
import { normReview } from '../lib/norm-review.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';

// Render real components in memory; no site, browser, or analysis service starts.
const modules = new Map();
function component(url, cache = modules, reactOverride) {
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {}, require = createRequire(url);
  cache.set(url.href, exports);
  const { outputText } = ts.transpileModule(readFileSync(url, 'utf8'), {
    compilerOptions: { jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  new Function('require', 'exports', outputText)(specifier => {
    if (specifier.endsWith('.css')) return {};
    if (specifier === 'react' && reactOverride) return reactOverride;
    if (!specifier.startsWith('.')) return require(specifier);
    const jsx = new URL(`${specifier}.tsx`, url);
    if (existsSync(jsx)) return component(jsx, cache, reactOverride);
    return require(fileURLToPath(new URL(/\.[cm]?[jt]s$/.test(specifier) ? specifier : `${specifier}.ts`, url)));
  }, exports);
  return exports;
}
const NormReviewPanel = component(new URL('../app/components/NormReviewPanel.tsx', import.meta.url)).default;
const { ModelAnalysisView } = component(new URL('../app/components/ModelReviewPanel.tsx', import.meta.url));
const ModelIssueWorkbench = component(new URL('../app/components/ModelIssueWorkbench.tsx', import.meta.url)).default;
const ReviewBasis = component(new URL('../app/components/ReviewBasis.tsx', import.meta.url)).default;
const idea = () => buildIdeaProject({ name: '', owner: '', summary: '我想做一个整理资料的助手。', users: '' });
const renderPanel = (project, onSave) => renderToStaticMarkup(createElement(NormReviewPanel, { project, onSave }));

test('a one-sentence idea keeps jurisdiction questions optional and read-only cases cannot save', () => {
  const project = idea(), before = JSON.stringify(project);
  const html = renderPanel(project);
  assert.match(html, /核对使用的地域：尚未指定/);
  assert.match(html, /条件待确认/);
  assert.doesNotMatch(html, /<form|<input|保存核对范围/);
  assert.equal(JSON.stringify(project), before);
});

test('legacy service regions are visible and preselected without granting new permissions', () => {
  const project = { ...idea(), serviceRegions: ['china'] }, before = JSON.stringify(project);
  const html = renderPanel(project, () => assert.fail('rendering cannot save'));
  assert.match(html, /核对使用的地域：中国境内/);
  assert.match(html, /服务或运营地域（选填）/);
  assert.match(html, /<input[^>]*type="checkbox"[^>]*checked=""[^>]*\/>中国境内/);
  assert.doesNotMatch(html, /required=""/);
  assert.match(html, /不授予智能体行动权限/);
  assert.equal(JSON.stringify(project), before);
  assert.match(renderPanel({ ...project, normProfile: { jurisdictions: [], scenarios: [] } }), /核对使用的地域：尚未指定/);
});

test('a Beijing project can learn from verified Shanghai clauses without receiving Shanghai legal obligations', () => {
  const project = { ...idea(), normProfile: { jurisdictions: ['CN-BJ'], scenarios: ['research'] } };
  const snapshot = normReview(project, { asOf: '2026-09-14' });
  const shanghai = snapshot.checks.find(check => check.normId === 'LOCAL-SH-01');
  assert.ok(shanghai?.articles.length, 'the Shanghai source must retain its verified clauses');
  assert.equal(shanghai.applicability, 'reference');
  const html = renderPanel(project);
  assert.ok(html.includes(`<summary>${shanghai.title} · 借鉴与方法参考</summary>`));
  assert.ok(html.includes(shanghai.articles[0].requirement));
  assert.ok(html.includes(`href="${shanghai.url.replace(/&/g, '&amp;')}"`));
  assert.ok(!html.includes(`<summary>${shanghai.title} · 当前范围需核对</summary>`));
  assert.ok(!html.includes(`<summary>${shanghai.title} · 本次不适用</summary>`));
  assert.match(html, /借鉴这些条款不等于本项目承担当地法定义务/);
});

test('a model finding exposes its clause, reason and recorded version instead of claiming a fresh analysis', () => {
  const snapshot = normReview(idea(), { asOf: '2026-09-14' });
  const check = snapshot.checks.find(item => item.articles.length && ['conditional', 'reference', 'applicable'].includes(item.applicability));
  assert.ok(check);
  const reference = { ...check, articleRef: check.articles[0].ref, requirement: check.articles[0].requirement, assessment: 'evidence_gap', reason: '这是界面测试的关联理由，仍需补充材料。' };
  const record = { purpose: 'review', summary: '界面测试记录', createdAt: '2026-09-14T00:00:00Z', understanding: '仅测试展示', queries: [], limitations: [], tests: [], evidence: [], basis: [], normSnapshot: { ...snapshot, version: 'recorded-ui-fixture-version' }, findings: [{ title: '材料尚待补充', category: 'ethics', priority: 'medium', analysis: '尚未判断运行行为', impact: '待确认', recommendation: '补充材料', citations: [], basisIds: [], normRefs: [reference] }] };
  const before = JSON.stringify(record);
  const html = renderToStaticMarkup(createElement(ModelAnalysisView, { record }));
  assert.ok(html.includes(check.title));
  assert.ok(html.includes(reference.articleRef));
  assert.ok(html.includes(reference.requirement));
  assert.ok(html.includes(reference.reason));
  assert.match(html, /分析时依据版本：recorded-ui-fixture-version/);
  assert.match(html, /原分析的条款与判断（保留记录）/);
  assert.match(html, /原判断：证据不足，待核实/);
  assert.equal(JSON.stringify(record), before);
  const legacy = { ...record };
  delete legacy.normSnapshot;
  assert.match(renderToStaticMarkup(createElement(ModelAnalysisView, { record: legacy })), /历史分析未记录具体条款版本/);
});

function normativeIssueFixture() {
  const project = { ...idea(), normProfile: { jurisdictions: ['CN-BJ'], scenarios: ['research', 'personal_data'] } };
  const snapshot = normReview(project), check = snapshot.checks.find(item => item.normId === 'CN-05');
  assert.equal(check.applicability, 'applicable');
  const fact = '离线流程夹具：处理个人资料前不告知用途。';
  const reference = { normId: check.normId, title: check.title, url: check.url, force: check.force, applicability: check.applicability, articleRef: '第十七条', requirement: check.articles.find(article => article.ref === '第十七条').requirement, assessment: 'potential_conflict', reason: '仅为界面夹具：原分析认为需核对用途告知及例外。' };
  const finding = { title: '原分析的用途告知疑点', category: 'ethics', priority: 'high', analysis: '原材料描述未告知用途，需核查例外。', impact: '用户知情可能受影响', recommendation: '补充告知并核查例外', citations: [{ evidenceId: 'material-ui-only', quote: fact }], basisIds: ['R-007'], normRefs: [reference] };
  const record = { id: 'MODEL-original-scope', purpose: 'review', createdAt: '2026-09-14T00:00:00Z', findings: [finding], evidence: [{ id: 'material-ui-only', title: '虚构流程材料', kind: 'material', text: fact }], normSnapshot: snapshot };
  project.modelReview = { records: [record], answers: [] };
  project.checkWorkflow = { requirements: [], issues: [{ id: 'ISSUE-original-scope', recordId: record.id, purpose: record.purpose, finding, sources: [{ evidenceId: 'material-ui-only', title: '虚构流程材料', kind: 'material', quote: fact }], scopeKey: reviewContext(project, projectContract(project)), createdAt: record.createdAt, updatedAt: record.createdAt, occurrences: [record.id], status: 'open', owner: '', note: '', history: [] }] };
  return project;
}

test('changing the confirmed jurisdiction preserves the old finding without presenting its law as currently applicable', () => {
  const project = normativeIssueFixture();
  const current = renderToStaticMarkup(createElement(ModelIssueWorkbench, { project }));
  assert.match(current, /当前范围需核对/);
  assert.doesNotMatch(current, /原发现保留，条款适用性需重核/);
  const changed = { ...project, normProfile: { jurisdictions: ['EU'], scenarios: ['personal_data'] } };
  const html = renderToStaticMarkup(createElement(ModelIssueWorkbench, { project: changed }));
  assert.match(html, /原发现保留，条款适用性需重核/);
  assert.match(html, /原判断：涉嫌违反适用要求，需复核/);
  assert.match(html, /原分析按当时范围核对/);
  assert.doesNotMatch(html, /当前范围需核对/);
  assert.ok(html.includes(project.modelReview.records[0].normSnapshot.version));
  assert.match(html, /原分析的用途告知疑点/);
  assert.match(html, /虚构流程材料/);
});

test('a later matching reanalysis exposes both versions and clears the obsolete-clause warning', () => {
  const project = normativeIssueFixture(), origin = project.modelReview.records[0];
  const fresh = structuredClone(origin);
  origin.normSnapshot.version = 'previous-law-version-for-ui';
  const before = renderToStaticMarkup(createElement(ModelIssueWorkbench, { project }));
  assert.match(before, /原发现保留，条款适用性需重核/);
  fresh.id = 'MODEL-matching-recheck';
  fresh.createdAt = '2026-09-14T01:00:00Z';
  project.modelReview.records.push(fresh);
  project.checkWorkflow.issues[0].occurrences.push(fresh.id);
  const html = renderToStaticMarkup(createElement(ModelIssueWorkbench, { project }));
  assert.match(html, /原分析依据版本：previous-law-version-for-ui/);
  assert.ok(html.includes(`最近一次相同发现复核依据版本：${fresh.normSnapshot.version}`));
  assert.match(html, /关联复核的依据版本与已保存范围一致/);
  assert.match(html, /当前范围需核对/);
  assert.doesNotMatch(html, /原发现保留，条款适用性需重核/);
  assert.equal(project.checkWorkflow.issues[0].recordId, origin.id, 'rendering preserves the original source identity');
});

test('the method explanation describes verified clauses and cross-region learning accurately', () => {
  const html = renderToStaticMarkup(createElement(ReviewBasis, { ids: ['R-007'] }));
  assert.match(html, /已核验条款按地域、业务活动和文件效力筛选/);
  assert.match(html, /其他地区相关条款可用于设计与测试借鉴/);
  assert.match(html, /未取得或未核验的全文保留待核/);
  assert.doesNotMatch(html, /尚未形成逐条法规全文的自动适用判断/);
});

test('the customer issue card and its historical section retain the actual clause, assessment, reason and source', () => {
  const project = idea(), snapshot = normReview(project, { asOf: '2026-09-14' });
  const check = snapshot.checks.find(item => item.articles.length && item.applicability === 'conditional');
  assert.ok(check);
  const reference = { ...check, articleRef: check.articles[0].ref, requirement: check.articles[0].requirement, assessment: 'evidence_gap', reason: '界面夹具：需确认活动和地域，不能认定已经违规。' };
  const finding = { title: '界面夹具中的待核对条件', category: 'ethics', priority: 'medium', analysis: '这是静态渲染测试记录。', impact: '影响待确认', recommendation: '补充说明', citations: [{ evidenceId: 'description', quote: project.useCase }], basisIds: ['R-001'], normRefs: [reference] };
  const record = { id: 'MODEL-ui-fixture', purpose: 'review', createdAt: '2026-09-14T00:00:00Z', findings: [finding], evidence: [{ id: 'description', title: '测试描述', kind: 'statement', text: project.useCase }], normSnapshot: { ...snapshot, version: 'original-issue-version' } };
  project.modelReview = { records: [record], answers: [] };
  project.checkWorkflow = { requirements: [], issues: [{ id: 'ISSUE-ui-fixture', recordId: record.id, purpose: record.purpose, finding, sources: [{ evidenceId: 'description', title: '测试描述', kind: 'statement', quote: project.useCase }], scopeKey: reviewContext(project, projectContract(project)), createdAt: record.createdAt, updatedAt: record.createdAt, occurrences: [record.id], status: 'open', owner: '', note: '', history: [] }] };
  const before = JSON.stringify(project);
  const render = value => renderToStaticMarkup(createElement(ModelIssueWorkbench, { project: value }));
  const html = render(project);
  for (const text of [reference.title, reference.articleRef, reference.requirement, reference.reason, '证据不足，待核实', '条件待确认', 'original-issue-version']) assert.ok(html.includes(text), text);
  assert.ok(html.includes(`href="${reference.url.replace(/&/g, '&amp;')}"`));
  assert.equal(JSON.stringify(project), before);
  const historical = structuredClone(project);
  historical.modelReview.records.push({ ...record, id: 'MODEL-later-ui-fixture', findings: [], normSnapshot: { ...snapshot, version: 'later-version' } });
  const archivedHtml = render(historical);
  assert.match(archivedHtml, /此前分析，待复核/);
  assert.ok(archivedHtml.includes(reference.reason));
  assert.match(archivedHtml, /original-issue-version/);
  assert.doesNotMatch(archivedHtml, /later-version/);
  const legacy = structuredClone(project);
  delete legacy.checkWorkflow.issues[0].finding.normRefs;
  assert.match(render(legacy), /原分析未附具体条款引用/);
});

test('scope form saves only changed choices, preserves other data and resets at project/profile boundaries', () => {
  // Exercise the actual form event handlers with isolated hook state. React owns
  // the remount behavior; this test also checks the real child boundary keys.
  let active;
  const stateByKey = new Map();
  const hooks = { useState(initial) {
    const state = active, index = state.cursor++;
    if (!(index in state.values)) state.values[index] = typeof initial === 'function' ? initial() : initial;
    return [state.values[index], value => { state.values[index] = typeof value === 'function' ? value(state.values[index]) : value; }];
  } };
  const Panel = component(new URL('../app/components/NormReviewPanel.tsx', import.meta.url), new Map(), hooks).default;
  const invoke = (fn, props, key) => { if (!stateByKey.has(key)) stateByKey.set(key, { values: [] }); active = stateByKey.get(key); active.cursor = 0; return fn(props); };
  const nodes = value => !value || typeof value !== 'object' ? [] : Array.isArray(value) ? value.flatMap(nodes) : [value, ...nodes(value.props?.children)];
  let saved;
  const project = { ...idea(), serviceRegions: ['china'] }, before = JSON.stringify(project);
  const getForm = p => nodes(invoke(Panel, { project: p, onSave: next => { saved = next; } }, `panel-${p.id}`)).find(node => typeof node.type === 'function' && node.props.onMessage);
  const child = getForm(project), form = () => invoke(child.type, child.props, child.key);
  let tree = form();
  assert.equal(nodes(tree).find(node => node.type === 'button' && node.props.type === 'submit').props.disabled, true);
  tree.props.onSubmit({ preventDefault() {} });
  assert.equal(saved, undefined, 'unchanged old profiles must not invalidate an existing analysis');
  const beijing = nodes(tree).find(node => node.type === 'label' && nodes(node).some(item => item.type === 'input') && node.props.children.includes('北京'));
  nodes(beijing).find(node => node.type === 'input').props.onChange();
  assert.equal(saved, undefined, 'checkbox changes wait for explicit save');
  tree = form(); tree.props.onSubmit({ preventDefault() {} });
  assert.ok(saved.normProfile.jurisdictions.includes('CN-BJ'));
  assert.deepEqual(saved.actions, project.actions);
  assert.deepEqual(saved.capabilities, project.capabilities);
  assert.equal(JSON.stringify(project), before);
  const savedChild = getForm(saved);
  assert.notEqual(savedChild.key, child.key);
  assert.notEqual(getForm({ ...project, id: `${project.id}-other` }).key, child.key);
  const savedForm = () => invoke(savedChild.type, savedChild.props, savedChild.key);
  nodes(savedForm()).find(node => node.type === 'button' && node.props.children === '清空选择').props.onClick();
  savedForm().props.onSubmit({ preventDefault() {} });
  assert.deepEqual(saved.normProfile, { jurisdictions: [], scenarios: [] });
});


test('official material guidance and conditional gaps render without turning gaps into defects', () => {
  const { MaterialPreparationGuide, MaterialPreparationResult } = component(new URL('../app/components/MaterialPreparation.tsx', import.meta.url));
  const guide = renderToStaticMarkup(createElement(MaterialPreparationGuide));
  assert.match(guide, /已有一份也能开始/);
  assert.equal((guide.match(/<summary/g) || []).length, 4);
  assert.equal((guide.match(/download=/g) || []).length, 3);
  const review = pendingMaterialPreparation();
  review.checks[2].status = 'not_provided';
  const result = renderToStaticMarkup(createElement(MaterialPreparationResult, { record: { materialPreparation: review, evidence: [] } }));
  assert.match(result, /本次未提供/);
  assert.match(result, /缺项不计作已发生的违规/);
  assert.match(result, /下一步/);
  assert.doesNotMatch(result, /违规总数|完整度.*100/);
});
