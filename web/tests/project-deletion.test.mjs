import assert from 'node:assert/strict';
import test from 'node:test';
import { demoProjects } from '../lib/platform-demo.ts';
import { DRAFT_STORAGE_KEY, deleteLocalProject, writeDraftState } from '../lib/local-drafts.ts';
import { readSavedProject } from '../lib/project-storage.ts';

const draft = (id) => ({ ...structuredClone(demoProjects[0]), id, origin: 'user', name: id });
const storage = () => {
  const entries = new Map();
  return { entries, setItem: (key, value) => entries.set(key, value), removeItem: (key) => entries.delete(key) };
};

test('delete only the selected project and its records; reload preserves the other project and modified examples', () => {
  const first = draft('LOCAL-delete');
  const keep = draft('LOCAL-keep');
  const example = { ...structuredClone(demoProjects[0]), review: { runs: [], issues: [], input: '保留的示例练习' } };
  const state = { projects: [first, keep, example, ...demoProjects.slice(1)], validation: { [first.id]: { completed: true, note: 'deleted' }, [keep.id]: { completed: false, note: 'keep' } }, lifecycle: { [first.id]: ['deleted'], [keep.id]: ['keep'] } };
  const original = structuredClone(state);
  const store = storage();
  writeDraftState(store, state);
  const next = deleteLocalProject(store, state, first.id);
  assert.deepEqual(state, original);
  assert.deepEqual(next.projects, original.projects.slice(1));
  assert.deepEqual(next.validation, { [keep.id]: original.validation[keep.id] });
  assert.deepEqual(next.lifecycle, { [keep.id]: ['keep'] });
  const saved = JSON.parse(store.entries.get(DRAFT_STORAGE_KEY));
  const reloaded = saved.projects.map(readSavedProject);
  assert.ok(reloaded.every(Boolean));
  assert.ok(!reloaded.some((item) => item.id === first.id));
  assert.ok(reloaded.some((item) => item.id === keep.id));
  assert.equal(reloaded.find((item) => item.id === example.id).review.input, '保留的示例练习');
  assert.deepEqual(saved.validation, next.validation);
  assert.deepEqual(saved.lifecycle, next.lifecycle);
});

test('deleting the last local project clears its saved data and keeps the built-in examples', () => {
  const local = draft('LOCAL-last');
  const state = { projects: [local, ...demoProjects], validation: { [local.id]: { completed: false, note: '' } }, lifecycle: { [local.id]: ['approval'] } };
  const store = storage();
  writeDraftState(store, state);
  const next = deleteLocalProject(store, state, local.id);
  assert.deepEqual(next, { projects: demoProjects, validation: {}, lifecycle: {} });
  const saved = store.entries.get(DRAFT_STORAGE_KEY);
  // Some built-in examples may carry saved contracts; none may retain the deleted ID.
  assert.ok(!saved || !saved.includes(local.id));
});

test('a restored example copy can be deleted, but built-in examples and unknown IDs cannot', () => {
  const copy = { ...draft('LOCAL-restored'), origin: 'example' };
  const state = { projects: [copy, ...demoProjects], validation: {}, lifecycle: {} };
  const store = storage();
  for (const id of [demoProjects[0].id, 'missing']) assert.throws(() => deleteLocalProject(store, state, id));
  assert.equal(store.entries.size, 0);
  assert.deepEqual(deleteLocalProject(store, state, copy.id).projects, demoProjects);
});

test('storage failures do not return a successful deletion or mutate the original state', () => {
  for (const otherProjects of [[], [draft('LOCAL-keep')]]) {
    const state = { projects: [draft('LOCAL-delete'), ...otherProjects], validation: {}, lifecycle: {} };
    const original = structuredClone(state);
    const fail = () => { throw new Error('storage unavailable'); };
    assert.throws(() => deleteLocalProject({ setItem: fail, removeItem: fail }, state, 'LOCAL-delete'), /storage unavailable/);
    assert.deepEqual(state, original);
  }
});
