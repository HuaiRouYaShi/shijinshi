import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archivedWorkspacePath } from '../scripts/archived-workspace-path.mjs';
import { workDir } from '../scripts/repo-paths.mjs';
const old = '/archived-machine/shijinshi/';
test('archive relocation keeps the complete relative identity and leaves current and foreign paths alone', () => {
  const current = fileURLToPath(new URL('../scripts/native-trace-replay.mjs', import.meta.url));
  assert.equal(archivedWorkspacePath(old + 'web/scripts/native-trace-replay.mjs', old), current);
  assert.equal(archivedWorkspacePath(old + '.work/native-batches/one.json', old), resolve(workDir(), 'native-batches/one.json'));
  assert.equal(archivedWorkspacePath(current, old), current);
  assert.equal(archivedWorkspacePath('/somewhere/receipts/one.json', old), '/somewhere/receipts/one.json');
  const url = new URL('file:///tmp/one.json'); assert.equal(archivedWorkspacePath(url, old), url);
});
test('without a configured archive root every path is returned unchanged', () => {
  assert.equal(archivedWorkspacePath(old + 'web/scripts/native-trace-replay.mjs', ''), old + 'web/scripts/native-trace-replay.mjs');
});
test('archive relocation rejects traversal and unrelated folders instead of finding a same-name file', () => {
  for (const suffix of ['.work/../other.json', '.work/./one.json', 'private/one.json', 'platform/other/one.json']) {
    assert.throws(() => archivedWorkspacePath(old + suffix, old), /Unsupported historical workspace path/);
  }
});
