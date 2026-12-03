import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { chooseIntakeCapability, chooseTextOnly, intakeScopeError } from '../lib/intake-scope.ts';
import { buildDraftProject } from '../app/screens/model.ts';

test('confirming an execution clue clears the conflicting no-execution answer without granting other capabilities', () => {
  const original = { capabilities: ['personalData'], textOnly: true };
  for (const id of ['externalActions', 'contentPublishing', 'codeExecution', 'credentialAccess', 'payments', 'irreversibleActions']) {
    const chosen = chooseIntakeCapability(original, id, true);
    assert.equal(chosen.textOnly, false);
    assert.deepEqual(chosen.capabilities, ['personalData', id]);
    const draft = buildDraftProject({ name: '想法', owner: '负责人', summary: '当前版本', users: '使用者' }, chosen.capabilities, 'guided', ['china']);
    assert.deepEqual(draft.capabilities, chosen.capabilities);
    assert.equal(draft.contractConfirmed, undefined, 'a feature declaration is not tool authorization');
  }
  assert.deepEqual(original, { capabilities: ['personalData'], textOnly: true });
});

test('content-only can still have privacy or high-impact concerns, and reconfirming it removes execution declarations', () => {
  const first = chooseIntakeCapability({ capabilities: ['personalData'], textOnly: true }, 'highStakes', true);
  assert.equal(first.textOnly, true);
  const tool = chooseIntakeCapability(first, 'externalActions', true);
  const text = chooseTextOnly(tool, true);
  assert.deepEqual(text, { capabilities: ['personalData', 'highStakes'], textOnly: true });
  assert.deepEqual(chooseIntakeCapability(text, 'highStakes', false), { capabilities: ['personalData'], textOnly: true });
});

test('description confirmation and direct capability buttons share the same selection handler', () => {
  const source = readFileSync(new URL('../app/screens/IntakeScreen.tsx', import.meta.url), 'utf8');
  assert.match(source, /onConfirm=\{\(id\) => selectIntakeCapability\(id, true\)\}/);
  assert.match(source, /onClick=\{\(\) => selectIntakeCapability\(item.id, !intakeCapabilities.includes\(item.id\)\)\}/);
});

test('old contradictory saved declarations require a choice before either continuing or creating the project', () => {
  const oldDraft = { capabilities: ['externalActions', 'personalData'], textOnly: true };
  assert.match(intakeScopeError(oldDraft), /冲突/);
  assert.equal(intakeScopeError(chooseIntakeCapability(oldDraft, 'externalActions', true)), '');
  assert.equal(intakeScopeError(chooseTextOnly(oldDraft, true)), '');
  assert.notEqual(intakeScopeError({ capabilities: [], textOnly: false }), '');
  assert.equal(intakeScopeError({ capabilities: ['personalData', 'highStakes'], textOnly: true }), '');
});
