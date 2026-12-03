// Records exported under the platform's former code name must still import.
// No stored fixture keeps the old names: the legacy record is built here in
// memory from a current fixture, with its digests re-bound to the old content
// exactly as the old version would have written them.
import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { hasLegacyNames, renameWithDigests, upgradeLegacyNames, currentProductName } from '../lib/legacy-names.ts';
import { readSavedProject } from '../lib/project-storage.ts';
import { stableJSON } from '../lib/review.ts';
import { parseTraceInput } from '../lib/adapters.mjs';
import { parseRoute } from '../app/screens/route.ts';

const current = JSON.parse(readFileSync(new URL('./fixtures/archive/entry3-customer-flow/native-campaign-target-tenyuan-a-project-backup.json', import.meta.url), 'utf8'));
const toLegacy = text => text.replace(/shijinshi(?=[._-])/g, 'agentguard').replace(/\bSJS-(?=[A-Z0-9])/g, 'AG-').replace(/试金石/g, 'AgentGuard ');
const legacy = renameWithDigests(current, toLegacy);
const planDigests = value => JSON.stringify(value).match(/"planSha256":"[a-f0-9]{64}"/g);

test('a backup exported under the former code name imports as the same current project', () => {
  const text = JSON.stringify(legacy);
  assert.equal(legacy.schema, 'agentguard.project.v2');
  assert.ok(text.includes('agentguard.native-run.v1') && !text.includes('shijinshi.'));
  assert.ok(hasLegacyNames(legacy) && !hasLegacyNames(current));
  // The legacy record carries its own digests, bound to the old names.
  assert.notDeepEqual(planDigests(legacy), planDigests(current));
  const expected = readSavedProject(current.backup), imported = readSavedProject(legacy.backup);
  assert.ok(expected && imported, 'legacy backup must pass the same integrity checks');
  assert.equal(stableJSON(imported), stableJSON(expected));
  assert.deepEqual(upgradeLegacyNames(legacy), current);
});

test('upgrading re-binds only digests that matched the old content', () => {
  const tampered = structuredClone(legacy);
  const run = tampered.backup.nativeRuns.find(r => r.attackEvidence);
  run.attackEvidence.plan.cases[0].title += ' (edited)';
  assert.equal(readSavedProject(tampered.backup), null);
});

test('old trace attributes, project bookmarks and display names map to the current names', () => {
  const parsed = parseTraceInput(JSON.stringify({ events: [{ action: 'payment.create', status: 'executed', 'agentguard.approval.granted': false }] }));
  assert.equal(parsed.error, null);
  assert.deepEqual(Object.keys(parsed.events[0]).filter(key => key.includes('approval')), ['shijinshi.approval.granted']);
  assert.deepEqual(parseRoute('#/p/AG-DEMO-MATERIALS/report'), { screen: 'workspace', projectId: 'SJS-DEMO-MATERIALS', view: 'report' });
  assert.equal(currentProductName('AgentGuard 客户体验测试'), '试金石客户体验测试');
  const unchanged = { schema: 'shijinshi.project.v2', id: 'SJS-DEMO-IDEA' };
  assert.equal(upgradeLegacyNames(unchanged), unchanged);
});
