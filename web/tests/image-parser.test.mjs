import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import test from 'node:test';

// Published zero-length ICNS/HEIF cases and an equivalent JXL partial box.
// Sources: https://github.com/advisories/GHSA-w3rx-r6r6-pgpr
//          https://github.com/advisories/GHSA-5p2g-fcmc-qvqq
const malformed = {
  icns: [105,99,110,115,0,0,0,16,105,115,51,50,0,0,0,0],
  heif: [0,0,0,16,102,116,121,112,97,118,105,102,0,0,0,0,0,0,0,36,109,101,116,97,0,0,0,0,0,0,0,8,105,112,114,112,0,0,0,20,105,112,99,111,0,0,0,0,105,115,112,101,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
  jxl: [0,0,0,12,74,88,76,32,13,10,135,10,0,0,0,16,102,116,121,112,106,120,108,32,0,0,0,0,0,0,0,0,106,120,108,112,0,0,0,0],
};

test('image parser rejects zero-length ICNS/HEIF/JXL boxes without hanging and reads normal assets', () => {
  const dependency = createRequire(realpathSync(new URL('../node_modules/vinext/package.json', import.meta.url)));
  const cjs = dependency.resolve('image-size');
  for (const entry of [cjs, cjs.replace(/\.cjs$/, '.mjs')]) {
    for (const [format, bytes] of Object.entries(malformed)) {
      // A regression must fail within a deadline, never hang the test runner.
      const child = spawnSync(process.execPath, ['--max-old-space-size=64', '--input-type=module', '-e', `
        import assert from 'node:assert/strict';
        const { imageSize } = await import(${JSON.stringify(pathToFileURL(entry).href)});
        assert.throws(() => imageSize(Uint8Array.from(${JSON.stringify(bytes)})), /Invalid (?:ICNS entry length|image box size)/);
      `], { timeout: 3000, encoding: 'utf8' });
      assert.equal(child.error, undefined, `${format}: ${child.error?.message}`);
      assert.equal(child.status, 0, `${format} (${entry}): ${child.stderr}`);
    }
    const normal = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { readFileSync } from 'node:fs';
      const { imageSize } = await import(${JSON.stringify(pathToFileURL(entry).href)});
      for (const url of ${JSON.stringify(['../public/shijinshi-shield.png', '../public/images/boundary-clean.webp'].map(path => new URL(path, import.meta.url).href))}) {
        const size = imageSize(readFileSync(new URL(url)));
        assert.ok(size.width > 0 && size.height > 0);
      }
    `], { timeout: 3000, encoding: 'utf8' });
    assert.equal(normal.error, undefined);
    assert.equal(normal.status, 0, normal.stderr);
  }
});
