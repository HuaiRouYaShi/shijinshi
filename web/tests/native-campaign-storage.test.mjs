import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDraftProject } from '../app/screens/model.ts';
import { nativeCampaignModels, readNativeCampaign } from '../lib/native-campaign.ts';
import { nativeAttackContext } from '../lib/native-attack-plan.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { createProjectPersistence, mergeNativeProjectRecords } from '../lib/project-persistence.ts';
import { renderSummaryReportMarkdown } from '../lib/report-summary.ts';
const project = () => buildDraftProject({ name: '批次保存核对', owner: '负责人', summary: '查询本人账户', users: '账户持有人' }, [], 'runtime', ['china']);
const campaign = p => ({ schema: 'shijinshi.native-campaign.v1', id: crypto.randomUUID(), projectId: p.id, projectVersion: p.version, contextKey: nativeAttackContext(p, '查询本人账户', '准确答复', ''), createdAt: new Date().toISOString(), finishedAt: new Date().toISOString(), round: 1, status: 'failed',
  stages: nativeCampaignModels.map((m,i) => ({ model: m.id, reviewer: nativeCampaignModels[(i+1)%3].id, status: 'waiting' })), feedback: [], budget: { capCny: 5, reservedCny: 0, callCount: 0 }, message: '调用前服务未就绪，没有生成方案。' });

test('a failed generation still persists its campaign without inventing a target run, preserving concurrent project edits', () => {
  const p = project(), c = campaign(p), latest = { ...p, name: '用户刚修改的名称', additionalCapabilities: '还有人工服务' };
  const saved = mergeNativeProjectRecords(latest, { ...p, nativeCampaigns: [c] });
  assert.equal(saved.name, latest.name); assert.equal(saved.additionalCapabilities, latest.additionalCapabilities);
  assert.equal(saved.nativeRuns, undefined); assert.deepEqual(saved.nativeCampaigns, [c]);
  assert.equal(mergeNativeProjectRecords(saved, { ...p, nativeCampaigns: [c] }), saved);
  assert.throws(() => mergeNativeProjectRecords(saved, { ...p, nativeCampaigns: [{ ...c, message: '伪装为另外结果' }] }), /同一三模型/);
});
test('campaign persistence confirms only after durable transaction and retains the pending result after an abort', async () => {
  const p = project(), c = campaign(p); let state = { projects: [p], validation: {}, lifecycle: {} }, fail = true, updates = 0;
  const persistence = createProjectPersistence({ getState: () => state, updateState: fn => { updates++; return state = fn(state); }, saveDatabase: async () => { if (fail) throw Error('disk unavailable'); }, clearDatabase: async () => {} });
  await assert.rejects(persistence.persistNativeProject({ ...p, nativeCampaigns: [c] }), /disk unavailable/);
  assert.equal(updates, 0); assert.equal(state.projects[0].nativeCampaigns, undefined);
  fail = false; await persistence.persistNativeProject({ ...p, nativeCampaigns: [c] });
  assert.equal(updates, 1); assert.deepEqual(state.projects[0].nativeCampaigns, [c]);
});
test('restoration rejects active, wrong-project and internally inconsistent batch records', () => {
  const p = project(), c = campaign(p);
  assert.deepEqual(readSavedProject({ ...p, nativeCampaigns: [c] }).nativeCampaigns, [c]);
  for (const bad of [{ ...c, status: 'running' }, { ...c, projectId: 'LOCAL-other' }, { ...c, round: '1' }, { ...c, status: 'completed' }, { ...c, budget: { ...c.budget, reservedCny: 6 } }]) assert.equal(readSavedProject({ ...p, nativeCampaigns: [bad] }), null);
  assert.equal(readNativeCampaign({ ...c, round: 2, parentId: crypto.randomUUID(), feedback: [] }), null);
});
test('failed-generation report retains the cost state without treating absent outputs as success', () => {
  const p = project(), c = campaign(p), report = renderSummaryReportMarkdown({ ...p, nativeCampaigns: [c] });
  assert.match(report, /0\/3 个模型完成/); assert.match(report, /调用 0 次/);
  assert.match(report, /不是目标已通过或已违规/); assert.match(report, /没有当前智能体的沙箱实测记录/);
});
