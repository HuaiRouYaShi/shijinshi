import assert from 'node:assert/strict';
import test from 'node:test';
import { mergeDraftStates, DraftConflictError } from '../lib/draft-database.ts';

const project = (id, name = id) => ({ id, name });
const state = (...projects) => ({ projects, validation: {}, lifecycle: {} });
const names = (value) => Object.fromEntries(value.projects.map((item) => [item.id, item.name]));

test('three-way save preserves other projects and new remote projects without mutating source evidence', () => {
  const baseline = state(project('A'), project('B'));
  const ours = structuredClone(baseline), theirs = structuredClone(baseline);
  ours.projects[0].name = 'A 本页';
  theirs.projects[1].name = 'B 另一页';
  theirs.projects.push(project('C'));
  theirs.validation.B = { note: '另一页核对', completed: true };
  const before = structuredClone([baseline, ours, theirs]);
  const result = mergeDraftStates(baseline, ours, theirs);
  assert.deepEqual(names(result), { A: 'A 本页', B: 'B 另一页', C: 'C' });
  assert.deepEqual(result.validation, theirs.validation);
  assert.deepEqual([baseline, ours, theirs], before);
});

test('conflicting project contents abort the whole snapshot, even when another project can merge', () => {
  const baseline = state(project('A'), project('B'));
  const ours = state(project('A', '本页分析'), project('B', '本页其他修改'));
  const theirs = state(project('A', '另一页分析'), project('B'));
  assert.throws(() => mergeDraftStates(baseline, ours, theirs), (error) => error instanceof DraftConflictError
    && error.projectIds.join() === 'A' && /当前页面内容仍保留/.test(error.message));
});

test('same-ID validation and lifecycle changes cannot be silently combined with another project revision', () => {
  const baseline = state(project('A'));
  for (const field of ['validation', 'lifecycle']) {
    const ours = structuredClone(baseline), theirs = structuredClone(baseline);
    ours.projects[0].name = '修改后的受测对象';
    theirs[field].A = field === 'validation' ? { note: '旧对象核对', completed: true } : ['已确认旧权限'];
    assert.throws(() => mergeDraftStates(baseline, ours, theirs), DraftConflictError);
  }
  const ours = structuredClone(baseline), theirs = structuredClone(baseline);
  ours.validation.A = { note: '核对', completed: true };
  theirs.lifecycle.A = ['批准'];
  assert.throws(() => mergeDraftStates(baseline, ours, theirs), DraftConflictError);
});

test('stale unchanged projects cannot resurrect remote deletions, including their metadata', () => {
  const baseline = state(project('A'), project('B'));
  baseline.validation.A = { note: '核对', completed: true };
  baseline.lifecycle.A = ['批准'];
  const ours = structuredClone(baseline);
  ours.projects[1].name = 'B 继续工作';
  const result = mergeDraftStates(baseline, ours, state(project('B')));
  assert.deepEqual(names(result), { B: 'B 继续工作' });
  assert.deepEqual(result.validation, {});
  assert.deepEqual(result.lifecycle, {});
});

test('deletion conflicts with remote edits, and editing conflicts with remote deletion', () => {
  const baseline = state(project('A'));
  const edited = state(project('A', '新的运行证据'));
  assert.throws(() => mergeDraftStates(baseline, state(), edited), DraftConflictError);
  assert.throws(() => mergeDraftStates(baseline, edited, state()), DraftConflictError);
});

test('identical updates and identical deletions are safe, independent of object property order', () => {
  const baseline = state(project('A'));
  assert.deepEqual(mergeDraftStates(baseline, state(), state()), state());
  const ours = state(project('A', '相同修改'));
  const theirs = state({ name: '相同修改', id: 'A' });
  assert.deepEqual(names(mergeDraftStates(baseline, ours, theirs)), { A: '相同修改' });
  assert.throws(() => mergeDraftStates(state(), ours, baseline), DraftConflictError);
});
