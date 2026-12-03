import assert from 'node:assert/strict';
import test from 'node:test';
import { buildDraftProject } from '../app/screens/model.ts';
import { requestModelReview } from '../lib/model-client.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { modelContext } from '../lib/model-review.ts';

for (const mode of ['guided', 'documents', 'runtime']) test(`fresh ${mode} analysis request serializes a complete empty governance state`, async t => {
  const project = buildDraftProject({ name: '新建项目', owner: '离线测试', summary: '只整理公开文字，不对外执行。', users: '内部使用者' }, [], mode, ['china']);
  assert.equal(project.governance, undefined);
  assert.equal(project.modelReview, undefined);
  const original = structuredClone(project);
  let sent;
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    sent = JSON.parse(init.body);
    return new Response(JSON.stringify({ error: 'offline fixture: serialization captured' }), { status: 400, headers: { 'Content-Type': 'application/json' } });
  });
  await assert.rejects(requestModelReview(project, mode === 'runtime' ? 'test-plan' : 'review'), /offline fixture/);
  const restored = readSavedProject(sent.project);
  assert.ok(restored, 'the serialized request must satisfy the unchanged server project reader');
  assert.deepEqual(sent.project.governance.runs, []);
  assert.deepEqual(sent.project.governance.resolutions, []);
  assert.deepEqual(sent.project.modelReview, { records: [], answers: [] });
  assert.equal(modelContext(restored), modelContext(project));
  assert.deepEqual(project, original, 'request preparation must not initialize or mutate the original draft');
});
