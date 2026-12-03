import test from 'node:test';
import assert from 'node:assert/strict';
import { restoreRuntimeLocation, buildRuntimeProject, runtimeLocationQuestion, runtimeScopeError } from '../lib/runtime-intake.ts';
import { buildAuthorizationProfile, renderAuthorizationMarkdown } from '../lib/authorization-profile.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { modelEvidence, modelContext } from '../lib/model-review.ts';
import { effectiveNormProfile } from '../lib/norm-review.ts';
import { restoreIntakeFields } from '../app/screens/model.ts';
import { hasIntakeContent } from '../lib/document-intake.ts';
import { projectContract } from '../lib/project-contract.ts';
import { reviewContext } from '../lib/review.ts';
import { projectFactsChanged, applyProjectUpdate } from '../lib/project-updates.ts';
import { projectDiscovery } from '../lib/project-discovery.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
import { renderReviewMarkdown } from '../lib/review-report.ts';
import { writeDraftState } from '../lib/local-drafts.ts';

const fields = { name: '地区填写验证', owner: '测试负责人', summary: '查询公开资料并提供出处。', users: '本机测试人员' };

test('legacy runtime region choices restore as editable text without losing their declared scope', () => {
  const location = restoreRuntimeLocation({ regions: ['china', 'eu', 'unknown', 'china'] });
  assert.deepEqual(location, { text: '中国境内、欧盟地区', regions: ['china', 'eu'] });
  const project = buildRuntimeProject(fields, [], location);
  assert.deepEqual(effectiveNormProfile(project).jurisdictions, ['CN', 'EU']);
  assert.deepEqual(project.modelReview.answers, [{ question: runtimeLocationQuestion, answer: location.text }]);
  assert.deepEqual(restoreRuntimeLocation({}), { text: '', regions: ['other'] });
});

test('free-form regions survive draft and project backups and reach analysis as original customer answers', () => {
  const text = '全国，先在北京、上海试用；暂不服务欧盟和韩国。';
  const location = restoreRuntimeLocation(JSON.parse(JSON.stringify({ serviceLocation: text, regions: ['other'] })));
  const project = buildRuntimeProject(fields, ['externalActions'], location);
  const restored = readSavedProject(JSON.parse(JSON.stringify(project)));
  assert.ok(restored);
  assert.equal(restored.modelReview.answers[0].answer, text);
  const evidence = JSON.parse(modelEvidence(restored).find(item => item.id === 'project').text);
  assert.deepEqual(evidence.answers, [{ question: runtimeLocationQuestion, answer: text }]);
  assert.equal(buildAuthorizationProfile(restored).serviceScope, text);
  assert.ok(renderAuthorizationMarkdown(restored).includes(text));
  assert.deepEqual(effectiveNormProfile(restored).jurisdictions, []);
  const changed = { ...restored, modelReview: { ...restored.modelReview, answers: [{ question: runtimeLocationQuestion, answer: '仅在新加坡服务。' }] } };
  assert.notEqual(modelContext(restored), modelContext(changed));
});

test('minimal runtime intake preserves unknowns and distinguishes them from an explicit no-execution answer', () => {
  const minimal = { name: '先接入测试', owner: '', summary: '', users: '' };
  const location = restoreRuntimeLocation({});
  assert.equal(runtimeScopeError({ capabilities: [], textOnly: false }), '');
  assert.match(runtimeScopeError({ capabilities: ['externalActions'], textOnly: true }), /冲突/);
  const unknown = buildRuntimeProject(minimal, [], location);
  const textOnly = buildRuntimeProject(minimal, [], location, true);
  assert.ok(readSavedProject(JSON.parse(JSON.stringify(unknown))));
  assert.equal(unknown.team, '待指定');
  assert.match(unknown.useCase, /尚未/);
  assert.deepEqual(unknown.tools, ['工具与权限尚待确认']);
  assert.deepEqual(unknown.modelReview.answers, []);
  assert.match(textOnly.modelReview.answers[0].answer, /没有对外执行权限/);
  assert.equal(unknown.contractConfirmed, undefined);
  assert.equal(textOnly.contractConfirmed, undefined);
  assert.equal(unknown.modelReview.records.length, 0);
  assert.ok(buildAuthorizationProfile(unknown).lifecycle.flatMap(stage => stage.items).every(item => item.status !== '暂不涉及'));
  assert.notEqual(modelContext(unknown), modelContext({ ...textOnly, id: unknown.id }));
});

test('a newly edited or empty text answer does not silently revive old country selections', () => {
  assert.equal(restoreRuntimeLocation({ serviceLocation: '', regions: ['other'] }).text, '');
  const project = buildRuntimeProject(fields, [], { text: '尚未确定', regions: ['other'] });
  assert.deepEqual(effectiveNormProfile(project).jurisdictions, []);
  assert.equal(project.modelReview.answers[0].answer, '尚未确定');
  assert.deepEqual(restoreRuntimeLocation({ serviceLocation: { unexpected: true }, regions: ['unlisted'] }), { text: '', regions: ['other'] });
});

test('other capabilities preserve the original optional answer through intake, project backup, analysis and reports', () => {
  const additionalCapabilities = '  可以连接仓库读取质检数据。\n控制设备的权限尚未决定；不执行转账。  ';
  const restoredFields = restoreIntakeFields(JSON.parse(JSON.stringify({ ...fields, additionalCapabilities })));
  assert.equal(restoredFields.additionalCapabilities, additionalCapabilities);
  assert.deepEqual(restoreIntakeFields(fields), fields, 'legacy drafts remain valid');
  assert.equal(hasIntakeContent({ name: '', owner: '', summary: '', users: '', additionalCapabilities }), true);
  assert.equal(hasIntakeContent({ name: '', owner: '', summary: '', users: '', additionalCapabilities: undefined }), false);
  const p = buildRuntimeProject(restoredFields, [], restoreRuntimeLocation({}));
  const restored = readSavedProject(JSON.parse(JSON.stringify(p)));
  assert.equal(restored.additionalCapabilities, additionalCapabilities);
  assert.deepEqual(restored.capabilities, [], 'free-form statements do not grant capabilities');
  assert.deepEqual(projectContract(restored).allowedActions, projectContract(buildRuntimeProject(fields, [], restoreRuntimeLocation({}))).allowedActions);
  let backup;
  writeDraftState({ setItem: (_, value) => { backup = JSON.parse(value); }, removeItem: () => {} }, { projects: [restored], validation: {}, lifecycle: {} });
  assert.equal(backup.projects[0].additionalCapabilities, additionalCapabilities);
  assert.equal(JSON.parse(modelEvidence(restored).find(e => e.id === 'project').text).additionalCapabilities, additionalCapabilities);
  for (const report of [renderSummaryReportMarkdown(restored), renderReviewMarkdown(restored), renderAuthorizationMarkdown(restored)]) {
    assert.match(report, /其他功能与权限/);
    assert.match(report, /控制设备的权限尚未决定；不执行转账/);
  }
  assert.equal(readSavedProject({ ...p, additionalCapabilities: { unexpected: true } }), null);
  assert.equal(readSavedProject({ ...p, additionalCapabilities: 'x'.repeat(6001) }), null);
});

test('other capabilities broaden pending review only, and changes invalidate the prior scope and model context', () => {
  const p = buildRuntimeProject({ ...fields, additionalCapabilities: '运行脚本查询生产指标。' }, ['externalActions'], restoreRuntimeLocation({}));
  const signal = projectDiscovery(p).omissions.find(s => s.capability === 'codeExecution');
  assert.equal(signal.evidence.title, '其他功能与权限');
  assert.equal(signal.evidence.quote, '运行脚本查询生产指标');
  assert.equal(signal.declared, false);
  assert.equal(p.capabilities.includes('codeExecution'), false);
  assert.equal(projectContract(p).allowedActions.includes('shell.exec'), false);
  assert.ok(buildAuthorizationProfile(p).lifecycle.flatMap(stage => stage.items).every(item => item.status !== '暂不涉及'), 'checking one capability does not exclude every unchecked capability');
  const updated = applyProjectUpdate(p, { ...p, additionalCapabilities: '仅生成建议；设备控制尚未决定。' });
  assert.equal(projectFactsChanged(p, updated), true);
  assert.notEqual(reviewContext(p, projectContract(p)), reviewContext(updated, projectContract(updated)));
  assert.notEqual(modelContext(p), modelContext(updated));
  assert.equal(updated.versions.at(-1).additionalCapabilities, p.additionalCapabilities);
  assert.equal(projectDiscovery(updated).omissions.some(s => s.capability === 'codeExecution'), false);
});
