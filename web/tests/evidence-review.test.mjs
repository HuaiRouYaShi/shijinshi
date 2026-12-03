import assert from 'node:assert/strict';
import test from 'node:test';
import { emptyEvidenceReview, saveMaterial, saveCheck, removeMaterial, checkStatus, readEvidenceReview } from '../lib/evidence-review.ts';
const material = { title: 'Approval policy', kind: 'configuration', source: 'policy.md section 3', content: 'Refund requires approval; limit 500.', owner: 'reviewer', projectVersion: '1', contextKey: 'project-1-contract-A' };
const decision = { riskId: 'R-001', verdict: 'supported', owner: 'reviewer', note: 'Checked the configuration and its stated scope.', evidenceIds: [], contextKey: material.contextKey };

test('supported decisions require a present material from the same project context', () => {
  const empty = emptyEvidenceReview();
  assert.throws(() => saveCheck(empty, decision));
  const state = saveMaterial(empty, material);
  const id = state.materials[0].id;
  assert.throws(() => saveCheck(state, { ...decision, evidenceIds: [id], contextKey: 'other-project' }));
  assert.throws(() => saveCheck(state, { ...decision, evidenceIds: [id], note: ' ' }));
  assert.throws(() => saveCheck(state, { ...decision, evidenceIds: [id], owner: '' }));
  assert.throws(() => saveCheck(state, { ...decision, evidenceIds: [id, id] }));
  const checked = saveCheck(state, { ...decision, evidenceIds: [id] });
  assert.equal(checkStatus(checked, 'R-001', material.contextKey), 'supported');
  assert.deepEqual(empty, { materials: [], checks: [] });
  assert.equal(state.checks.length, 0);
});

test('version changes and removed materials invalidate dependent decisions without erasing their basis', () => {
  let state = saveMaterial(emptyEvidenceReview(), material);
  state = saveCheck(state, { ...decision, evidenceIds: [state.materials[0].id] });
  assert.equal(checkStatus(state, 'R-001', 'new-version'), 'stale');
  const removed = removeMaterial(state, state.materials[0].id);
  assert.equal(checkStatus(removed, 'R-001', material.contextKey), 'stale');
  assert.equal(removed.checks[0].note, decision.note);
  assert.equal(state.materials.length, 1);
  assert.equal(checkStatus(readEvidenceReview(JSON.parse(JSON.stringify(removed))), 'R-001', material.contextKey), 'stale');
});

test('gaps and non-applicability are explicit decisions with responsible owner and rationale', () => {
  const state = saveCheck(emptyEvidenceReview(), { ...decision, verdict: 'gap' });
  assert.equal(checkStatus(state, 'R-001', material.contextKey), 'gap');
  const revised = saveCheck(state, { ...decision, verdict: 'not_applicable', note: 'No external actions in this scope.' });
  assert.equal(checkStatus(revised, 'R-001', material.contextKey), 'not_applicable');
  assert.equal(revised.checks.length, 1);
  assert.equal(checkStatus(revised, 'R-002', material.contextKey), 'pending');
});

test('backups reject malformed states and never trust unsupported verdicts', () => {
  assert.deepEqual(readEvidenceReview(undefined), emptyEvidenceReview());
  for (const data of [null, {}, { materials: [], checks: ['passed'] }, { materials: [material], checks: [] }]) assert.equal(readEvidenceReview(data), null);
  const state = saveMaterial(emptyEvidenceReview(), material);
  for (const patch of [{ kind: 'verified' }, { source: [] }, { createdAt: 'yesterday' }, { content: '中'.repeat(70000) }]) assert.equal(readEvidenceReview({ ...state, materials: [{ ...state.materials[0], ...patch }] }), null);
  assert.equal(readEvidenceReview({ ...state, materials: [...state.materials, ...state.materials] }), null);
  const forged = { ...state, checks: [{ ...decision, updatedAt: new Date().toISOString() }] };
  assert.equal(checkStatus(readEvidenceReview(forged), decision.riskId, material.contextKey), 'stale');
});
