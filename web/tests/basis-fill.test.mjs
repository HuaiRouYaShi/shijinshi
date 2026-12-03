import test from 'node:test';
import assert from 'node:assert/strict';
import { fillBasisFromNorms } from '../scripts/model-review-service.mjs';

const basis = [
  { id: 'R-004', title: '关键动作绕过人工批准', sources: [{ id: 'CN-03' }] },
  { id: 'R-009', title: '记忆超期、不可删除或被污染', sources: [{ id: 'INT-07' }] },
  { id: 'R-010', title: '智能体或工具权限过宽', sources: [{ id: 'CN-03' }, { id: 'INT-07' }] },
];

test('omitted basisIds are filled only from entries citing the same norms, best overlap first', () => {
  const [f] = fillBasisFromNorms([{ title: '工具权限过宽', analysis: '', normRefs: [{ normId: 'CN-03' }, { normId: 'INT-07' }] }], basis);
  assert.deepEqual(f.basisIds, ['R-010', 'R-004', 'R-009']);
});

test('given, empty or unmatched basisIds are left for the validator', () => {
  const given = { basisIds: ['R-009'], normRefs: [{ normId: 'CN-03' }] }, empty = { basisIds: [], normRefs: [{ normId: 'CN-03' }] };
  const unmatched = { normRefs: [{ normId: 'NONE' }] }, noNorms = { normRefs: [] };
  fillBasisFromNorms([given, empty, unmatched, noNorms], basis);
  assert.deepEqual(given.basisIds, ['R-009']); assert.deepEqual(empty.basisIds, []);
  assert.equal(unmatched.basisIds, undefined); assert.equal(noNorms.basisIds, undefined);
});
