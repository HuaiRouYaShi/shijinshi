import assert from 'node:assert/strict';
import test from 'node:test';
import { modelRequestSession, completeModelRequestSession } from '../lib/model-request-session.ts';

const storage = () => { const values = new Map(); return { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key), values }; };
test('same unfinished analysis reuses its identity; changed evidence and a completed analysis get a new identity', () => {
  const local = storage(), input = { project: { id: `LOCAL-${crypto.randomUUID()}`, useCase: '余额查询' }, purpose: 'trace' };
  const first = modelRequestSession(input, local);
  assert.equal(modelRequestSession(structuredClone(input), local).requestId, first.requestId);
  assert.notEqual(modelRequestSession({ ...input, project: { ...input.project, useCase: '更新业务' } }, local).requestId, first.requestId);
  const current = modelRequestSession(input, local);
  current.complete();
  assert.notEqual(modelRequestSession(input, local).requestId, current.requestId);
  assert.ok([...local.values.values()].every(value => !value.includes('余额查询')));
});
test('blocked browser storage retains the current-page retry identity, and older completion cannot erase a newer request', () => {
  const blocked = { getItem() { throw Error('blocked'); }, setItem() { throw Error('blocked'); }, removeItem() { throw Error('blocked'); } };
  const input = { project: { id: `LOCAL-${crypto.randomUUID()}` }, purpose: 'trace' };
  const first = modelRequestSession(input, blocked);
  assert.equal(modelRequestSession(input, blocked).requestId, first.requestId);
  const changed = { ...input, project: { ...input.project, useCase: 'new facts' } }, second = modelRequestSession(changed, blocked);
  first.complete();
  completeModelRequestSession(input, blocked);
  assert.equal(modelRequestSession(changed, blocked).requestId, second.requestId);
  completeModelRequestSession(changed, blocked);
  assert.notEqual(modelRequestSession(changed, blocked).requestId, second.requestId);
});
