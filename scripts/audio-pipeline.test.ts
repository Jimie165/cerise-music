import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

await test('native sample rates, PCM queue and lookahead limiter invariants', (t) => {
  const directory = dirname(
    resolve(process.env['CERISE_NATIVE_TEST_EXE'] ?? 'build/native/release/cerise-core.exe'),
  );
  const fixtures = mkdtempSync(resolve('build/audio-pipeline-test-'));
  t.after(() => rmSync(fixtures, { recursive: true, force: true }));
  const inputs = [44100, 48000].map((rate) => {
    const wav = Buffer.alloc(44 + rate * 4);
    wav.write('RIFF');
    wav.writeUInt32LE(wav.length - 8, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(2, 22);
    wav.writeUInt32LE(rate, 24);
    wav.writeUInt32LE(rate * 4, 28);
    wav.writeUInt16LE(4, 32);
    wav.writeUInt16LE(16, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(rate * 4, 40);
    for (let i = 44; i < wav.length; i += 2) wav.writeInt16LE(8192, i);
    const input = join(fixtures, rate + '.wav');
    writeFileSync(input, wav);
    return input;
  });
  const result = execFileSync(join(directory, 'cerise-audio-tests.exe'), inputs, {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 30000,
  });
  assert.match(result, /PCM growth\/wrap and lookahead tests passed/);
});
