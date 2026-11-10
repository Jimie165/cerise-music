import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

await test('native PCM queue and lookahead limiter invariants', () => {
  const directory = dirname(
    resolve(process.env['CERISE_NATIVE_TEST_EXE'] ?? 'build/native/release/cerise-core.exe'),
  );
  const result = execFileSync(join(directory, 'cerise-audio-tests.exe'), {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.match(result, /PCM growth\/wrap and lookahead tests passed/);
});
