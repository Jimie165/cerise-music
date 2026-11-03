import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

const filename = process.platform === 'win32' ? 'cerise-core.exe' : 'cerise-core';
const targets = [join('build', 'native', 'release', filename)];
const packaged = join('dist', 'win-unpacked', 'resources', 'native', filename);
if (existsSync(packaged)) targets.push(packaged);

for (const executable of targets) {
  await test(`${executable}: handshake and initial playback contract`, () => {
    const result = spawnSync(executable, ['--probe'], {
      encoding: 'utf8',
      windowsHide: true,
      timeout: 5000,
      maxBuffer: 65536,
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stderr, '');
    assert.equal(result.stdout.trim().split('\n').length, 1);
    assert.deepEqual(JSON.parse(result.stdout), {
      protocolVersion: 1,
      engine: 'cerise-core',
      cppStandard: 23,
      capabilities: ['probe'],
      snapshot: {
        sessionId: 0,
        revision: 0,
        status: 'idle',
        source: null,
        positionSeconds: 0,
        durationSeconds: null,
        volume: 1,
        buffering: false,
        outputUnavailable: false,
      },
    });
  });

  await test(`${executable}: rejects unsupported invocation without protocol output`, () => {
    for (const args of [[], ['--play'], ['--probe', 'unexpected']]) {
      const result = spawnSync(executable, args, {
        encoding: 'utf8',
        windowsHide: true,
        timeout: 5000,
      });
      assert.ifError(result.error);
      assert.equal(result.status, 2);
      assert.equal(result.stdout, '');
      assert.match(result.stderr, /Usage: cerise-core --probe/u);
    }
  });
}
