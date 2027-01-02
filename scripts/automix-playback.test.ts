import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { LocalCore as CoreType } from '@main/local-core.js';
import type { LocalMethod, InternalLocalMethod } from '@shared/local-api.js';
const { LocalCore } = (await import(pathToFileURL(resolve('src/main/local-core.ts')).href)) as {
  LocalCore: typeof CoreType;
};
const suffix = process.platform === 'win32' ? '.exe' : '';
// macOS has no pinned tools and uses those on PATH.
const tools =
  process.env['CERISE_MEDIA_TEST_DIR'] ??
  (process.platform === 'win32' ? 'build/deps/ffmpeg-9.1-full_build-shared/bin' : undefined);
const ffmpeg = tools ? resolve(tools, 'ffmpeg' + suffix) : 'ffmpeg';
const executable = resolve(
  process.env['CERISE_NATIVE_TEST_EXE'] ?? `build/native/release/cerise-core${suffix}`,
);
function tone(file: string, frequency: number, duration: number) {
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-nostdin',
      '-y',
      '-f',
      'lavfi',
      '-i',
      `sine=frequency=${frequency}:sample_rate=48000:duration=${duration}`,
      '-ac',
      '2',
      '-c:a',
      'pcm_f32le',
      file,
    ],
    { windowsHide: true },
  );
}
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
await test('native output follows planned band knots and rejects discontinuous envelopes', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-envelope-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 10);
  tone(b, 60, 12);
  const core = new LocalCore(executable, join(directory, 'data'), () => {}, true);
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 10 });
  const deadline = Date.now() + 18000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  assert.equal(
    await call('audio.queueNext', { session, path: b, duration: 12, token: 'pair' }),
    true,
  );
  // Start on a crest so switching a cold sweep into the path would create a waveform step.
  const cue = 5 + 1 / (4 * 440);
  const plan = {
    session,
    token: 'pair',
    a_start: cue,
    b_entry: 1,
    duration: 4,
    handover: 2,
    announce: 2,
    incoming_gain: 1,
    lead_beat: true,
    lead_body: true,
    clock_a: [
      [0, cue],
      [4, cue + 4],
    ],
    clock_b: [
      [0, 1],
      [4, 5],
    ],
    band_knots: [
      [0, 1, 1, 1, 0, 0, 0],
      [1, 0.8, 0.8, 0.8, 0.4, 0.4, 0.4],
      [3, 0.8, 0.8, 0.8, 0.4, 0.4, 0.4],
      [4, 0, 0, 0, 1, 1, 1],
    ],
    filter_knots: [
      [0, 16000, 10, 22000, 10],
      [4, 16000, 10, 22000, 10],
    ],
  };
  await assert.rejects(
    call('audio.setMixPlan', {
      ...plan,
      band_knots: [
        [0, 0, 1, 1, 0, 0, 0],
        [4, 0, 0, 0, 1, 1, 1],
      ],
    }),
    /envelope endpoints/,
  );
  assert.equal(await call('audio.setMixPlan', plan), true);
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  while (pcm.length < 48000 * 2 * 10.5) {
    assert.ok(Date.now() < deadline);
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(100);
  }
  const pre = magnitude(pcm, 48000, 440),
    during = magnitude(pcm, Math.round(6.5 * 48000), 440);
  const incoming = magnitude(pcm, Math.round(6.5 * 48000), 60),
    solo = magnitude(pcm, Math.round(9.5 * 48000), 60);
  assert.ok(during / pre > 0.72 && during / pre < 0.88, 'outgoing gain is 0.8');
  assert.ok(incoming / solo > 0.32 && incoming / solo < 0.48, 'incoming gain is 0.4');
  for (const [edge, at] of [
    ['start', cue],
    ['end', cue + 4],
  ] as const) {
    const joinFrame = Math.round((at + 0.005) * 48000);
    let jump = 0;
    for (let frame = joinFrame - 64; frame <= joinFrame + 64; frame++)
      for (let channel = 0; channel < 2; channel++) {
        const i = frame * 2 + channel;
        jump = Math.max(jump, Math.abs(pcm[i]! - pcm[i - 2]!));
      }
    assert.ok(jump < 0.02, `filter sweep ${edge} caused a waveform step of ${jump}`);
  }
});
function magnitude(pcm: number[], first: number, frequency: number) {
  let real = 0,
    imag = 0;
  // Hann window: a slightly drifting stretched tone must not leak out of its own bin.
  for (let i = 0; i < 24000; i++) {
    const x = (pcm[(first + i) * 2] ?? 0) * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / 24000));
    real += x * Math.cos((2 * Math.PI * frequency * i) / 48000);
    imag += x * Math.sin((2 * Math.PI * frequency * i) / 48000);
  }
  return Math.hypot(real, imag) / 6000;
}
await test('native echo out validates its settings and plays a decaying outgoing tail', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-echo-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 9);
  tone(b, 880, 10);
  const events = new Set<string>();
  const core = new LocalCore(executable, join(directory, 'data'), (name) => events.add(name), true);
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 9 });
  const deadline = Date.now() + 18000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline, 'B was not prepared');
    await pause(5);
  }
  assert.equal(
    await call('audio.queueNext', { session, path: b, duration: 10, token: 'echo' }),
    true,
  );
  const plan = {
    session,
    token: 'echo',
    a_start: 5,
    b_entry: 0,
    duration: 3,
    handover: 1,
    announce: 1,
    incoming_gain: 1,
    lead_beat: false,
    lead_body: false,
    clock_a: [
      [0, 5],
      [3, 8],
    ],
    clock_b: [
      [0, 0],
      [3, 3],
    ],
    band_knots: [
      [0, 1, 1, 1, 0, 0, 0],
      [0.95, 1, 1, 1, 0, 0, 0],
      [1.15, 1, 1, 1, 1, 1, 1],
      [2.9, 1, 1, 1, 1, 1, 1],
      [3, 0, 0, 0, 1, 1, 1],
    ],
    echo_out: { start: 0, cut: 1, delay: 0.25, feedback: 0.55 },
  };
  for (const invalid of [
    { start: 1 },
    { cut: 3 },
    { delay: 0.05 },
    { delay: '0.25' },
    { feedback: 0.76 },
  ])
    await assert.rejects(
      call('audio.setMixPlan', {
        ...plan,
        echo_out: { ...plan.echo_out, ...invalid },
      }),
      /Invalid echo out/,
    );
  assert.equal(await call('audio.setMixPlan', plan), true);
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  while (pcm.length < 8.8 * 96000 || !events.has('audio:retired')) {
    assert.ok(Date.now() < deadline, 'echo transition did not finish');
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(50);
  }
  const state = await call<{ mixing: boolean; playback_rate: number }>('audio.snapshot');
  assert.ok(events.has('audio:advanced'));
  assert.ok(!events.has('audio:mix-skipped'));
  assert.equal(state.mixing, false);
  assert.equal(state.playback_rate, 1);
  const pitch = (time: number, frequency: number) =>
    magnitude(pcm, Math.round(time * 48000), frequency);
  assert.ok(pitch(5.3, 880) < 0.003, 'B stays silent before the cut');
  assert.ok(pitch(6.05, 440) > 0.008, 'A remains audible as an echo after the dry cut');
  assert.ok(pitch(6.8, 440) < pitch(6.05, 440) / 2, 'the echo decays');
  assert.ok(pitch(8.2, 440) < 0.001 && pitch(8.2, 880) > 0.03, 'only B continues');
  for (let i = 2; i < pcm.length; i += 2)
    assert.ok(Number.isFinite(pcm[i]) && Math.abs(pcm[i]! - pcm[i - 2]!) < 0.03);
});
await test('native reverb out validates its settings and leaves a decaying stereo tail', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-reverb-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 9);
  tone(b, 880, 10);
  const core = new LocalCore(executable, join(directory, 'data'), () => {}, true);
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 9 });
  const deadline = Date.now() + 18000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  const token = 'reverb';
  assert.equal(await call('audio.queueNext', { session, path: b, duration: 10, token }), true);
  const plan = {
    session,
    token,
    a_start: 5,
    b_entry: 0,
    duration: 3,
    handover: 1.2,
    announce: 1.2,
    incoming_gain: 1,
    lead_beat: false,
    lead_body: false,
    clock_a: [
      [0, 5],
      [3, 8],
    ],
    clock_b: [
      [0, 0],
      [3, 3],
    ],
    band_knots: [
      [0, 1, 1, 1, 0, 0, 0],
      [1.2, 1, 1, 1, 1, 1, 1],
      [2.9, 1, 1, 1, 1, 1, 1],
      [3, 0, 0, 0, 1, 1, 1],
    ],
    reverb_out: { start: 0.2, send_end: 0.8, dry_cut: 1.2, decay: 4.5, wet: 0.65 },
  };
  for (const invalid of [
    { start: -0.1 },
    { send_end: 1.3 },
    { dry_cut: 3.1 },
    { decay: 0.9 },
    { wet: 1.1 },
  ])
    await assert.rejects(
      call('audio.setMixPlan', { ...plan, reverb_out: { ...plan.reverb_out, ...invalid } }),
      /Invalid reverb out/,
    );
  assert.equal(await call('audio.setMixPlan', plan), true);
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  while (pcm.length < 8.8 * 96000) {
    assert.ok(Date.now() < deadline);
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(50);
  }
  // Both input tones are mono duplicated to stereo. Only the reverb adds side energy.
  const sideRms = (time: number) => {
    const start = Math.round(time * 48000) * 2;
    let energy = 0;
    for (let i = start; i < start + 24000; i += 2) energy += (pcm[i]! - pcm[i + 1]!) ** 2;
    return Math.sqrt(energy / 12000);
  };
  const wet = sideRms(6.35);
  assert.ok(wet > 0.001, 'the stereo wet signal persists after the dry cut');
  assert.ok(sideRms(7.5) < wet * 0.5, 'the wet tail decays');
  assert.ok(sideRms(8.2) < 0.0001 && magnitude(pcm, Math.round(8.2 * 48000), 880) > 0.03);
  for (let i = 2; i < pcm.length; i++)
    assert.ok(Number.isFinite(pcm[i]) && Math.abs(pcm[i]! - pcm[i - 2]!) < 0.05);
});
await test('stretched incoming audio follows the source clock and returns to raw PCM', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-clock-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 10);
  execFileSync(
    ffmpeg,
    [
      '-v',
      'error',
      '-y',
      '-f',
      'lavfi',
      '-i',
      "aevalsrc='0.15*sin(2*PI*4000*t)*between(mod(t,0.5),0.1,0.16)+0.3*eq(n,154560)+0.1*between(n,154561,155040)*(mod(n*n,997)/498-1)':s=48000:d=14",
      '-ac',
      '2',
      '-c:a',
      'pcm_f32le',
      b,
    ],
    { windowsHide: true },
  );
  const core = new LocalCore(executable, join(directory, 'data'), () => {}, true);
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 10 });
  const deadline = Date.now() + 20000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  await call('audio.queueNext', { session, path: b, duration: 14, token: 'clock' });
  assert.equal(
    await call('audio.setMixPlan', {
      session,
      token: 'clock',
      a_start: 5,
      b_entry: 1,
      duration: 2.08,
      handover: 2,
      announce: 2,
      incoming_gain: 1,
      lead_beat: true,
      lead_body: true,
      clock_a: [
        [0, 5],
        [2.08, 7.08],
      ],
      clock_b: [
        [0, 1],
        [2, 3.1],
        [2.08, 3.18],
      ],
      band_knots: [
        [0, 1, 1, 1, 0, 0, 0],
        [0.5, 1, 1, 1, 1, 1, 1],
        [2.08, 0, 0, 0, 1, 1, 1],
      ],
    }),
    true,
  );
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  while (pcm.length < 48000 * 2 * 11.3) {
    assert.ok(Date.now() < deadline);
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(100);
  }
  const envelope: number[] = [];
  for (let first = 0; first + 240 < pcm.length / 2; first += 240) {
    let re = 0,
      im = 0;
    for (let i = 0; i < 240; i++) {
      const v = pcm[(first + i) * 2]!;
      re += v * Math.cos((2 * Math.PI * 4000 * i) / 48000);
      im += v * Math.sin((2 * Math.PI * 4000 * i) / 48000);
    }
    envelope.push(Math.hypot(re, im) / 120);
  }
  const lag = (expected: number) => {
    const first = Math.floor((expected - 0.15) * 200),
      last = Math.ceil((expected + 0.2) * 200);
    const peak = Math.max(...envelope.slice(first, last));
    assert.ok(peak > 0.015, 'incoming attack remains audible');
    const index = envelope.findIndex((v, i) => i >= first && i < last && v >= peak * 0.4);
    return index / 200 - expected;
  };
  const reference = lag(10);
  for (const source of [2.1, 2.6, 3.1, 3.6, 4.1, 4.6]) {
    const expected = 5 + (source <= 3.1 ? (source - 1) / 1.05 : 2 + source - 3.1);
    assert.ok(
      Math.abs(lag(expected) - reference) < 0.06,
      `attack at source ${source}s follows clock within 60 ms`,
    );
  }
  // The impulse marks a broadband probe at source 3.22 s, just after the stretch ends.
  let impulse = Math.round(7.06 * 48000);
  for (let frame = impulse + 1; frame < 7.22 * 48000; frame++) {
    if (pcm[frame * 2]! > pcm[impulse * 2]!) impulse = frame;
  }
  assert.ok(Math.abs(pcm[impulse * 2]! - 0.3 / Math.SQRT2) < 1e-6);
  const expectedImpulse = 5 + 2 + (3.22 - 3.1) + 0.005;
  assert.ok(
    Math.abs(impulse / 48000 - expectedImpulse) < 0.008,
    `raw PCM returned ${((impulse / 48000 - expectedImpulse) * 1000).toFixed(1)} ms off its source clock`,
  );
  for (let offset = 1; offset <= 480; offset++) {
    const n = 154560 + offset;
    const expected = (0.1 * (((n * n) % 997) / 498 - 1)) / Math.SQRT2;
    assert.ok(Math.abs(pcm[(impulse + offset) * 2]! - expected) < 1e-6);
  }
});
await test('native automix preserves the outgoing tail after handover and reports actual incoming source time', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-playback-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 14);
  tone(b, 880, 20);
  let advanced: Record<string, unknown> | null = null;
  let retired = false;
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name, payload) => {
      if (name === 'audio:advanced') advanced = payload as Record<string, unknown>;
      if (name === 'audio:retired') retired = true;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('history.setEnabled', { enabled: true });
  await call('audio.load', { session, path: a, duration: 14 });
  const deadline = Date.now() + 20000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  assert.equal(
    await call('audio.queueNext', { session, path: b, duration: 20, token: 'pair' }),
    true,
  );
  const sweepPlan = {
    session,
    token: 'pair',
    a_start: 5,
    b_entry: 3,
    duration: 4,
    handover: 2.6,
    // B is reported as current before the bass handover.
    announce: 1,
    incoming_gain: 0.5,
    lead_beat: true,
    lead_body: true,
    clock_a: [
      [0, 5],
      [2, 6.98],
      [4, 8.92],
    ],
    clock_b: [
      [0, 3],
      [2, 5.1],
      [4, 7.14],
    ],
    // The outgoing tail is low-passed after the handover, as a beat-matched exchange is.
    filter_knots: [
      [0, 22000, 10, 22000, 10],
      [2.6, 22000, 10, 22000, 10],
      [4, 1000, 10, 22000, 10],
    ],
  };
  await assert.rejects(
    call('audio.setMixPlan', { ...sweepPlan, filter_knots: [[0, 22000, 10, 22000, 10]] }),
    /Invalid filter sweep/,
  );
  await assert.rejects(
    call('audio.setMixPlan', {
      ...sweepPlan,
      filter_knots: [
        [0, 22000, 10, 22000, 10],
        [3, 1000, 10, 22000, 10],
      ],
    }),
    /Filter sweep outside transition/,
  );
  assert.equal(await call('audio.setMixPlan', sweepPlan), true);
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  let announcedAt: number | null = null;
  while (pcm.length < 48000 * 2 * 10.5) {
    assert.ok(Date.now() < deadline, 'native smart transition stalled');
    pcm.push(...(await call<number[]>('audio.captureRead')));
    if (advanced && announcedAt === null) {
      announcedAt = pcm.length / 2 / 48000;
      await call('audio.setAutoMix', { enabled: false });
      assert.equal(
        (await call<{ mixing: boolean }>('audio.snapshot')).mixing,
        true,
        'disabling during overlap must not cut the audible tail',
      );
    }
    if (advanced && !retired) {
      const state = await call<{ position: number; mixing: boolean }>('audio.snapshot');
      assert.ok(state.position >= 3 && state.position < 10);
    }
    await pause(100);
  }
  const state = await call<{ position: number; playback_rate: number; mixing: boolean }>(
    'audio.snapshot',
  );
  assert.ok(advanced, 'handover emitted');
  assert.ok(
    announcedAt !== null && announcedAt > 5.8 && announcedAt < 7.2,
    `B reported as current at ${announcedAt} s, a second into the mix and before the 7.6 s handover`,
  );
  assert.ok(retired, 'tail was retired');
  assert.equal(state.playback_rate, 1);
  assert.equal(state.mixing, false);
  assert.ok(state.position > 8 && state.position < 10);
  // Both original pitches survive overlap, including AFTER business handover at 7.6s.
  assert.ok(magnitude(pcm, Math.round(8 * 48000), 440) > 0.01, 'outgoing tail was cut at handover');
  assert.ok(
    magnitude(pcm, Math.round(8 * 48000), 880) > 0.01,
    'incoming original pitch did not survive mixing',
  );
  assert.ok(
    magnitude(pcm, Math.round(9.6 * 48000), 440) < 0.003,
    'outgoing remained past its tail',
  );
  assert.ok(
    magnitude(pcm, Math.round(9.6 * 48000), 880) > 0.02,
    'incoming did not continue at its original pitch',
  );
  const native = magnitude(pcm, 48000, 440),
    after = magnitude(pcm, Math.round(9.6 * 48000), 880);
  assert.ok(
    Math.abs(after / native - 1) < 0.1,
    `incoming stayed at ${after / native} of its level`,
  );
  await call('audio.stop');
  const history = await call<{
    play_events: { media_path: string; start_position_ms: number; end_position_ms: number }[];
  }>('history.export');
  const incoming = history.play_events.find((row) => row.media_path === b);
  assert.ok(incoming);
  assert.equal(incoming.start_position_ms, 3000);
});
await test('automix without an approved plan ignores fixed fade and advances from incoming source zero', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-no-plan-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 1);
  tone(b, 880, 1);
  const event: { current?: { position: number; transition: { seconds: number } } } = {};
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name, payload) => {
      if (name === 'audio:advanced') event.current = payload as NonNullable<typeof event.current>;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = (method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args);
  await call('audio.setCrossfade', { seconds: 8 });
  await call('audio.setAutoMix', { enabled: true });
  const session = await call('audio.beginLoad');
  await call('audio.load', { session, path: a });
  const deadline = Date.now() + 5000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  await call('audio.queueNext', { session, path: b, duration: 1, token: 'plain' });
  await call('audio.resume', { session });
  while (!event.current) {
    assert.ok(Date.now() < deadline);
    await pause(20);
  }
  assert.equal(event.current.transition.seconds, 0);
  assert.ok(event.current.position < 0.25, `incoming position was ${event.current.position}`);
});
await test('seeking inside an installed transition discards both clocks and the next track follows from zero', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-seek-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 10);
  tone(b, 880, 6);
  const event: { current?: { position: number; transition: { seconds: number } } } = {};
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name, payload) => {
      if (name === 'audio:advanced') event.current = payload as NonNullable<typeof event.current>;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 10 });
  const deadline = Date.now() + 20000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  await call('audio.queueNext', { session, path: b, duration: 6, token: 'pair' });
  assert.equal(
    await call('audio.setMixPlan', {
      session,
      token: 'pair',
      a_start: 5,
      b_entry: 1,
      duration: 4,
      handover: 2.6,
      announce: 2.6,
      incoming_gain: 1,
      lead_beat: true,
      lead_body: true,
      clock_a: [
        [0, 5],
        [4, 8.92],
      ],
      clock_b: [
        [0, 1],
        [4, 5.08],
      ],
    }),
    true,
  );
  await call('audio.captureStart');
  await call('audio.resume', { session });
  while (!(await call<{ mixing: boolean }>('audio.snapshot')).mixing) {
    assert.ok(Date.now() < deadline, 'planned transition never started');
    await pause(20);
  }
  await pause(500);
  await call('audio.seek', { session, position: 7 });
  const state = await call<{ position: number; playback_rate: number; mixing: boolean }>(
    'audio.snapshot',
  );
  assert.equal(state.mixing, false);
  assert.equal(state.playback_rate, 1);
  assert.ok(Math.abs(state.position - 7) < 0.2, `position after seek was ${state.position}`);
  await call('audio.captureRead');
  await pause(300);
  let pcm = await call<number[]>('audio.captureRead');
  const after = pcm.length / 2 - 24000;
  assert.ok(magnitude(pcm, after, 440) > 0.05, 'outgoing lost native playback after seek');
  assert.ok(magnitude(pcm, after, 880) < 0.003, 'incoming kept mixing after seek');
  while (!event.current) {
    assert.ok(Date.now() < deadline, 'next track did not follow');
    await pause(20);
  }
  assert.equal(event.current.transition.seconds, 0);
  assert.ok(event.current.position < 0.25, `incoming position was ${event.current.position}`);
  await pause(800);
  pcm = await call<number[]>('audio.captureRead');
  assert.ok(magnitude(pcm, pcm.length / 2 - 24000, 880) > 0.05, 'incoming not at native pitch');
  const next = await call<{ playback_rate: number }>('audio.snapshot');
  assert.equal(next.playback_rate, 1);
});
await test('a transition the incoming supply cannot sustain falls back to gapless sequential playback', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-starved-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 9);
  tone(b, 880, 2.5);
  const event: { current?: { position: number; transition: { seconds: number } } } = {};
  let skipped = false;
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name, payload) => {
      if (name === 'audio:advanced') event.current = payload as NonNullable<typeof event.current>;
      if (name === 'audio:mix-skipped') skipped = true;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 9 });
  const deadline = Date.now() + 20000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  // The declared duration overstates the file, so the incoming deck runs dry mid-transition.
  await call('audio.queueNext', { session, path: b, duration: 20, token: 'pair' });
  assert.equal(
    await call('audio.setMixPlan', {
      session,
      token: 'pair',
      a_start: 5,
      b_entry: 1,
      duration: 4,
      handover: 2.6,
      announce: 2.6,
      incoming_gain: 1,
      lead_beat: true,
      lead_body: true,
      clock_a: [
        [0, 5],
        [4, 8.92],
      ],
      clock_b: [
        [0, 1],
        [4, 5.08],
      ],
    }),
    true,
  );
  await call('audio.resume', { session });
  while (!skipped) {
    assert.ok(Date.now() < deadline, 'starved transition was not abandoned');
    await pause(20);
  }
  const state = await call<{ playback_rate: number; mixing: boolean }>('audio.snapshot');
  assert.equal(state.mixing, false);
  assert.equal(state.playback_rate, 1);
  while (!event.current) {
    assert.ok(Date.now() < deadline, 'next track did not follow');
    await pause(20);
  }
  assert.equal(event.current.transition.seconds, 0);
  assert.ok(event.current.position < 0.25, `incoming position was ${event.current.position}`);
});
await test('a native-speed blend ending at the outgoing end of file restores level and releases the queue', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-blend-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav'),
    c = join(directory, 'c.wav');
  tone(a, 440, 12);
  tone(b, 60, 12);
  tone(c, 660, 4);
  const event: { current?: { session_id: number } } = {};
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name, payload) => {
      if (name === 'audio:advanced') event.current = payload as NonNullable<typeof event.current>;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 12 });
  const deadline = Date.now() + 25000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  await call('audio.queueNext', { session, path: b, duration: 12, token: 'pair' });
  const entry = 1 / (4 * 60);
  assert.equal(
    await call('audio.setMixPlan', {
      session,
      token: 'pair',
      a_start: 6,
      b_entry: entry,
      duration: 6,
      handover: 5.98,
      announce: 1.5,
      incoming_gain: 0.5,
      lead_beat: true,
      lead_body: true,
      clock_a: [
        [0, 6],
        [6, 12],
      ],
      clock_b: [
        [0, entry],
        [6, 6 + entry],
      ],
    }),
    true,
  );
  await call('audio.captureStart');
  await call('audio.resume', { session });
  await pause(1500);
  const pcm = await call<number[]>('audio.captureRead');
  const native = magnitude(pcm, pcm.length / 2 - 24000, 440);
  while (!event.current || (await call<{ mixing: boolean }>('audio.snapshot')).mixing) {
    assert.ok(Date.now() < deadline, 'blend never finished');
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(50);
  }
  await pause(800);
  pcm.push(...(await call<number[]>('audio.captureRead')));
  const last = pcm.length / 2 - 24000;
  let jump = 0;
  for (let i = Math.round(11.9 * 96000); i < 12.2 * 96000; i += 2)
    jump = Math.max(jump, Math.abs(pcm[i]! - pcm[i - 2]!));
  assert.ok(jump < 0.012, `automatic handover caused a waveform step of ${jump}`);
  assert.ok(magnitude(pcm, last, 440) < 0.003, 'outgoing outlived its end of file');
  assert.ok(
    Math.abs(magnitude(pcm, last, 60) / native - 1) < 0.1,
    `incoming stayed at ${magnitude(pcm, last, 60) / native} of its own level`,
  );
  while (!(await call('audio.prepare', { path: c }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  assert.equal(
    await call('audio.queueNext', {
      session: event.current.session_id,
      path: c,
      duration: 4,
      token: 'after',
    }),
    true,
    'the next pair could not be queued after the blend',
  );
});

await test('an early outgoing EOF preserves the cue and restores incoming bass and level gradually', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-early-eof-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 0, 6);
  tone(b, 100, 10);
  const core = new LocalCore(executable, join(directory, 'data'), () => {}, true);
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  await call('audio.setAutoMix', { enabled: true });
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 9 });
  const deadline = Date.now() + 15000;
  while (!(await call('audio.prepare', { path: b }))) {
    assert.ok(Date.now() < deadline);
    await pause(5);
  }
  assert.equal(
    await call('audio.queueNext', { session, path: b, duration: 10, token: 'pair' }),
    true,
  );
  assert.equal(
    await call('audio.setMixPlan', {
      session,
      token: 'pair',
      a_start: 5,
      b_entry: 0,
      duration: 4,
      handover: 2,
      announce: 2,
      incoming_gain: 0.5,
      lead_beat: false,
      lead_body: false,
      clock_a: [
        [0, 5],
        [4, 9],
      ],
      clock_b: [
        [0, 0],
        [4, 4],
      ],
      band_knots: [
        [0, 1, 1, 1, 0, 0, 0],
        [0.2, 1, 1, 1, 0.15, 1, 1],
        [3.9, 1, 1, 1, 0.15, 1, 1],
        [4, 0, 0, 0, 1, 1, 1],
      ],
    }),
    true,
  );
  await call('audio.captureStart');
  await call('audio.resume', { session });
  const pcm: number[] = [];
  while (pcm.length < 6.5 * 96000) {
    assert.ok(Date.now() < deadline, 'early EOF did not advance');
    pcm.push(...(await call<number[]>('audio.captureRead')));
    await pause(50);
  }
  const rms = (start: number, length = 0.04) => {
    let power = 0;
    const frames = Math.round(length * 48000);
    for (let i = 0; i < frames; i++) power += pcm[(Math.round(start * 48000) + i) * 2]! ** 2;
    return Math.sqrt(power / frames);
  };
  assert.equal(rms(4.8), 0, 'B must not start before the planned cue');
  const solo = rms(6.3);
  assert.ok(solo > 0.02);
  assert.ok(rms(5.94) / solo < 0.7, 'B keeps its level match just before the early EOF');
  assert.ok(rms(6.02) / solo < 0.63, 'B is still restoring its bass after the early EOF');
  assert.ok(rms(6.14) / solo > 0.95, 'B returns to its unfiltered level');
});
await test('automix toggles and queue replacement preserve continuous current PCM', async (t) => {
  const directory = mkdtempSync(resolve('build/automix-continuity-test-'));
  const a = join(directory, 'a.wav'),
    b = join(directory, 'b.wav');
  tone(a, 440, 16);
  tone(b, 880, 12);
  let resets = 0;
  const core = new LocalCore(
    executable,
    join(directory, 'data'),
    (name) => {
      if (name === 'audio:output-reset') resets++;
    },
    true,
  );
  t.after(async () => {
    await core.close();
    assert.ok(directory.startsWith(resolve('build')));
    rmSync(directory, { recursive: true, force: true });
  });
  const call = <T>(method: LocalMethod | InternalLocalMethod, args: Record<string, unknown> = {}) =>
    core.invoke(method, args) as Promise<T>;
  const session = await call<number>('audio.beginLoad');
  await call('audio.load', { session, path: a, duration: 16 });
  await call('audio.resume', { session });
  await pause(250);
  await call('audio.captureStart');
  await pause(100);
  const initialResets = resets;
  const deadline = Date.now() + 18000;
  const queue = async (token: string) => {
    while (!(await call('audio.prepare', { path: b }))) {
      assert.ok(Date.now() < deadline);
      await pause(5);
    }
    assert.equal(await call('audio.queueNext', { session, path: b, duration: 12, token }), true);
  };
  const plan = async (token: string, start: number) => {
    assert.equal(
      await call('audio.setMixPlan', {
        session,
        token,
        a_start: start,
        b_entry: 0,
        duration: 3,
        handover: 2,
        announce: 2,
        incoming_gain: 1,
        lead_beat: true,
        lead_body: true,
        clock_a: [
          [0, start],
          [3, start + 2.85],
        ],
        clock_b: [
          [0, 0],
          [3, 3.15],
        ],
      }),
      true,
    );
  };
  await call('audio.setAutoMix', { enabled: true });
  await queue('first');
  await plan('first', 6);
  await pause(250);
  const beforeOverlap = await call<number[]>('audio.captureRead');
  assert.ok(beforeOverlap.length > 2400);
  // A 440 Hz tone repeats every 1200 frames at 48 kHz.
  for (let frame = 1200; frame < beforeOverlap.length / 2; frame++) {
    assert.ok(
      Math.abs(beforeOverlap[frame * 2]! - beforeOverlap[(frame % 1200) * 2]!) < 0.0001,
      'installing a plan changed the dry waveform at ' + frame / 48000,
    );
  }
  await call('audio.queueNext', { session, token: '', path: '' });
  await queue('second');
  await plan('second', 9);
  // Cancel with stretched PCM already decoded ahead of the still-unstarted overlap.
  while ((await call<{ position: number }>('audio.snapshot')).position < 7.3) {
    assert.ok(Date.now() < deadline);
    await pause(20);
  }
  await call('audio.setAutoMix', { enabled: false });
  await call('audio.setAutoMix', { enabled: true });
  await call('audio.setAutoMix', { enabled: false });
  await pause(5000);
  const state = await call<{ session_id: number; position: number; mixing: boolean }>(
    'audio.snapshot',
  );
  assert.equal(state.session_id, session);
  assert.ok(state.position > 12, 'current track survives its cancelled planned ending');
  assert.equal(state.mixing, false);
  assert.equal(resets, initialResets, 'settings must not reset the audio output');
  const pcm = beforeOverlap.concat(await call<number[]>('audio.captureRead'));
  assert.ok(pcm.length > 48000 * 2);
  for (let i = 2; i < pcm.length; i += 2)
    assert.ok(Math.abs(pcm[i]! - pcm[i - 2]!) < 0.06, 'no waveform discontinuity at ' + i / 96000);
  for (let first = 0; first + 480 <= pcm.length / 2; first += 480) {
    let power = 0;
    for (let i = 0; i < 480; i++) power += pcm[(first + i) * 2]! ** 2;
    assert.ok(
      Math.sqrt(power / 480) > 0.02,
      'no silent/attenuated 10 ms window at ' + first / 48000,
    );
  }
});

for (const action of ['audio.seek', 'audio.setOutput'] as const) {
  await test(
    action + ' clears temporary AutoMix gain after the incoming track is announced',
    async (t) => {
      const directory = mkdtempSync(resolve('build/automix-interrupt-test-'));
      const a = join(directory, 'a.wav'),
        b = join(directory, 'b.wav');
      tone(a, 440, 12);
      tone(b, 440, 12);
      const core = new LocalCore(executable, join(directory, 'data'), () => {}, true);
      t.after(async () => {
        await core.close();
        assert.ok(directory.startsWith(resolve('build')));
        rmSync(directory, { recursive: true, force: true });
      });
      const call = <T>(
        method: LocalMethod | InternalLocalMethod,
        args: Record<string, unknown> = {},
      ) => core.invoke(method, args) as Promise<T>;
      const peak = async () => {
        await call('audio.captureStart');
        await call('audio.captureRead'); // Discard samples captured during the overlap.
        await pause(200);
        return (await call<number[]>('audio.captureRead')).reduce(
          (max, v) => Math.max(max, Math.abs(v)),
          0,
        );
      };
      await call('audio.setAutoMix', { enabled: true });
      const session = await call<number>('audio.beginLoad');
      await call('audio.load', { session, path: a, duration: 12 });
      const deadline = Date.now() + 15000;
      while (!(await call('audio.prepare', { path: b }))) {
        assert.ok(Date.now() < deadline);
        await pause(10);
      }
      assert.equal(
        await call('audio.queueNext', { session, path: b, token: 'pair', duration: 12 }),
        true,
      );
      assert.equal(
        await call('audio.setMixPlan', {
          session,
          token: 'pair',
          a_start: 5,
          b_entry: 1,
          duration: 4,
          handover: 2,
          announce: 1,
          incoming_gain: 0.6,
          lead_beat: true,
          lead_body: false,
          clock_a: [
            [0, 5],
            [4, 9],
          ],
          clock_b: [
            [0, 1],
            [4, 5],
          ],
        }),
        true,
      );
      await call('audio.resume', { session });
      await pause(300);
      const reference = await peak();
      assert.ok(reference > 0);
      while (true) {
        const state = await call<{ path: string; mixing: boolean }>('audio.snapshot');
        if (state.path === b && state.mixing) break;
        assert.ok(Date.now() < deadline, 'incoming track was never announced during overlap');
        await pause(30);
      }
      await call(action, action === 'audio.seek' ? { position: 3 } : { device: null });
      await pause(400);
      const restored = await peak();
      assert.ok(
        Math.abs(restored / reference - 1) < 0.01,
        'temporary gain persisted after ' + action,
      );
    },
  );
}
