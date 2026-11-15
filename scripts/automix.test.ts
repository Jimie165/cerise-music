import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import type { MixPlan, TrackAnalysis } from '@main/automix/planner.js';
registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@main/'))
      return {
        shortCircuit: true,
        url: pathToFileURL(resolve('src/main', specifier.slice(6).replace(/\.js$/, '.ts'))).href,
      };
    return next(specifier, context);
  },
});
const { planMix } = await import('@main/automix/planner.js');
const { MixCoordinator } = await import('@main/automix/coordinator.js');
const { AudioFileCache } = await import('@main/online/audio-cache.js');

function analysis(period = 0.5): TrackAnalysis {
  return {
    version: 1,
    start: 0,
    end: 60,
    valid_start: 2,
    valid_end: 58,
    beats: Array.from({ length: Math.floor(60 / period) }, (_, i) => ({
      time: i * period,
      probability: 0.99,
    })),
    downbeats: [],
    anchors: [{ time: period * 40, novelty: 1 }],
    rms: Array<number>(600).fill(0.1),
    vocal_ratio: Array<number>(600).fill(0),
  };
}
const nativeSpeed = (plan: MixPlan) =>
  plan.clock_a.length === 2 &&
  plan.clock_b.length === 2 &&
  plan.clock_a[1]![1] - plan.clock_a[0]![1] === plan.duration &&
  plan.clock_b[1]![1] - plan.clock_b[0]![1] === plan.duration;
await test('automix planner beat-matches observed grids and tolerates an isolated missed beat', () => {
  const a = analysis(),
    b = { ...analysis(), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0);
  assert.ok(plan && !nativeSpeed(plan));
  assert.ok(plan.duration > 12, 'content duration is independent of fixed crossfade limits');
  assert.ok(plan.handover < plan.duration, 'business handover precedes retiring tail end');
  const missed = planMix({ ...a, beats: a.beats.filter((beat) => beat.time !== 30) }, b, 0);
  assert.ok(missed && !nativeSpeed(missed), 'one missed detection must not shift later beats');
  const singing = planMix({ ...a, vocal_ratio: Array<number>(600).fill(1) }, b, 0);
  assert.ok(
    singing && !nativeSpeed(singing),
    'A may sing to its end while an instrumental intro enters',
  );
  const sungIntro = planMix(a, { ...b, vocal_ratio: Array<number>(600).fill(1) }, 0);
  assert.ok(
    sungIntro && !nativeSpeed(sungIntro),
    'B may enter mid-phrase when it never pauses; its body fades in from silence',
  );
});
await test('half- and double-time pairs align one shared beat to two beats', () => {
  const a = analysis(0.5),
    b = { ...analysis(0.25), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0);
  assert.ok(plan && !nativeSpeed(plan));
  const spanA = plan.clock_a.at(-1)![1] - plan.a_start,
    spanB = plan.clock_b.at(-1)![1] - plan.b_entry;
  assert.ok(Math.abs(spanB / spanA - 1) < 0.01, `B covered ${spanB}s for A's ${spanA}s`);
});
/** No trusted grid; level falls 60 dB over `seconds`, then silence. */
function fading(at: number, seconds: number): TrackAnalysis {
  const track = analysis();
  return {
    ...track,
    beats: track.beats.map((beat) => ({ ...beat, probability: 0.6 })),
    rms: track.rms.map((_, i) => {
      const time = i / 10;
      if (time < at) return 0.1;
      return time >= at + seconds ? 0 : 0.1 * 10 ** ((-60 * (time - at)) / seconds / 20);
    }),
  };
}
await test('without a trusted grid the blend spans A fading to near silence and skips silences', () => {
  const b = {
    ...analysis(),
    anchors: [{ time: 4, novelty: 1 }],
    rms: Array.from({ length: 600 }, (_, i) => (i < 15 ? 0 : 0.1)),
  };
  const short = planMix(fading(40, 3), b, 0),
    long = planMix(fading(40, 18), b, 0);
  assert.ok(short && nativeSpeed(short) && long && nativeSpeed(long));
  for (const [plan, seconds] of [
    [short, 3],
    [long, 18],
  ] as const) {
    const end = plan.clock_a[1]![1];
    // -40 dB is two thirds into the fade.
    assert.ok(Math.abs(end - (40 + (seconds * 2) / 3)) < 0.2, `A left at ${end}`);
    assert.equal(plan.b_entry, 1.5, 'B enters at its first audible frame');
    assert.equal(plan.incoming_gain, 1);
  }
  assert.ok(long.duration > short.duration + 4, 'a slower fade-out yields a longer transition');
  const abrupt = planMix(fading(40, 0.2), b, 0);
  assert.ok(abrupt && Math.abs(abrupt.duration - 1) < 1e-9, 'an abrupt ending still hands over');
  const weak = planMix(
    { ...analysis(), beats: analysis().beats.map((beat) => ({ ...beat, probability: 0.6 })) },
    b,
    0,
  );
  assert.ok(
    weak && nativeSpeed(weak) && weak.clock_a[1]![1] === 60,
    'a full window ends at its end',
  );
});
await test('a seek near the end shortens the blend, and impossible blends are rejected', () => {
  const a = fading(40, 18),
    b = { ...analysis(), anchors: [{ time: 4, novelty: 1 }] };
  const end = planMix(a, b, 0)!.clock_a[1]![1];
  const late = planMix(a, b, end - 7);
  assert.ok(
    late && Math.abs(late.a_start - (end - 3)) < 1e-9,
    'only the time after the seek is used',
  );
  assert.equal(planMix(a, b, end - 4.5), null, 'no time left to prepare a handover');
  assert.equal(planMix(a, { ...b, rms: Array<number>(600).fill(0) }, 0), null, 'B never sounds');
});
await test('two singing voices are not beat-matched over each other; the fade-out blend takes over', () => {
  const singing = Array<number>(600).fill(1);
  const plan = planMix(
    { ...analysis(), vocal_ratio: singing },
    { ...analysis(), anchors: [{ time: 4, novelty: 1 }], vocal_ratio: singing },
    0,
  );
  assert.ok(plan && nativeSpeed(plan));
});
await test('both deck clocks follow common beat phase and incoming returns to native speed', () => {
  const a = analysis(60 / 128),
    b = { ...analysis(60 / 120), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0);
  assert.ok(plan);
  for (let i = 0; i < plan.clock_a.length; i++) {
    const x: [number, number] = plan.clock_a[i]!;
    const y: [number, number] = plan.clock_b[i]!;
    assert.ok(
      Math.abs((x[1] - plan.a_start) / (60 / 128) - (y[1] - plan.b_entry) / (60 / 120)) < 1e-8,
    );
  }
  const [p, q] = plan.clock_b.slice(-2) as [[number, number], [number, number]];
  assert.ok(Math.abs((q[1] - p[1]) / (q[0] - p[0]) - 1) < 0.001);
});
await test('queue replacement aborts analysis and stale replies cannot install any transition', async () => {
  let finish: ((value: TrackAnalysis) => void) | undefined;
  let started: (() => void) | undefined;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  const calls: string[] = [];
  const coordinator = new MixCoordinator(
    {
      analyze: () => {
        started!();
        return new Promise<TrackAnalysis>((resolve) => {
          finish = resolve;
        });
      },
    },
    (method) => {
      calls.push(method);
      return Promise.resolve({ session_id: 1, path: 'A', position: 0 });
    },
  );
  const source = (identity: string) => ({
    identity,
    duration: 60,
    file: () => Promise.resolve(identity),
  });
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('old', source('B'));
  await ready;
  coordinator.setNext('', null);
  finish!(analysis());
  await coordinator.close();
  assert.deepEqual(calls, []);
});
await test('compressed cache publishes complete files only, validates identity and obeys eviction pins', async (t) => {
  const directory = await mkdtemp(resolve('build/automix-cache-test-'));
  t.after(async () => {
    assert.ok(
      directory.startsWith(resolve('build') + '/') || directory.startsWith(resolve('build') + '\\'),
    );
    await rm(directory, { recursive: true, force: true });
  });
  const cache = new AudioFileCache(directory, 12),
    signal = new AbortController().signal;
  const key = cache.key('https://example.test/private-token', 'high', 8, 'v1');
  const file = await cache.store(
    key,
    8,
    4,
    (i) => Promise.resolve(Buffer.from(i === 0 ? 'abcd' : 'efgh')),
    signal,
  );
  assert.equal((await readFile(file)).toString(), 'abcdefgh');
  assert.equal(await cache.find(key, 8, Buffer.from('xxxx')), null);
  assert.notEqual(key, cache.key('https://example.test/private-token', 'high', 8, 'v2'));
  cache.release(file);
  const otherKey = cache.key('other', 'high', 8, 'v1');
  const other = await cache.store(
    otherKey,
    8,
    4,
    () => Promise.resolve(Buffer.from('ijkl')),
    signal,
  );
  assert.deepEqual(
    (await readdir(directory)).filter((name) => name.endsWith('.audio')),
    [otherKey + '.audio'],
  );
  cache.release(other);
  const abort = new AbortController();
  await assert.rejects(
    cache.store(
      key,
      8,
      4,
      () => {
        abort.abort();
        return Promise.resolve(Buffer.from('abcd'));
      },
      abort.signal,
    ),
  );
  assert.equal(
    (await readdir(directory)).some((name) => name.endsWith('.part')),
    false,
  );
});
await test('failed analysis leaves the pair sequential and the next pair is still planned', async (t) => {
  let warned: (() => void) | undefined;
  const warning = new Promise<void>((resolve) => {
    warned = resolve;
  });
  t.mock.method(console, 'warn', () => warned!());
  const calls: string[] = [];
  let planned: (() => void) | undefined;
  const installed = new Promise<void>((resolve) => {
    planned = resolve;
  });
  const coordinator = new MixCoordinator(
    {
      analyze: (file) =>
        file === 'broken'
          ? Promise.reject(new Error('decoder failed'))
          : Promise.resolve(analysis()),
    },
    (method) => {
      calls.push(method);
      if (method === 'audio.setMixPlan') {
        planned!();
        return Promise.resolve(true);
      }
      return Promise.resolve({ session_id: 1, path: 'A', position: 0 });
    },
  );
  const source = (identity: string) => ({
    identity,
    duration: 60,
    file: () => Promise.resolve(identity),
  });
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('first', source('broken'));
  await warning;
  assert.deepEqual(calls, []);
  coordinator.setNext('second', source('B'));
  await installed;
  await coordinator.close();
  assert.deepEqual(calls, ['audio.snapshot', 'audio.setMixPlan']);
});
await test('seeking re-plans against the running analysis instead of restarting it', async () => {
  const analyzed: string[] = [];
  let release: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const positions = [0, 3];
  const plans: number[] = [];
  let planned: (() => void) | undefined;
  let installed = new Promise<void>((resolve) => {
    planned = resolve;
  });
  const coordinator = new MixCoordinator(
    {
      analyze: async (file, _duration, _role, signal) => {
        analyzed.push(file);
        await gate;
        signal.throwIfAborted();
        return analysis();
      },
    },
    (method, args) => {
      if (method === 'audio.setMixPlan') {
        plans.push(args!['a_start'] as number);
        planned!();
        return Promise.resolve(true);
      }
      return Promise.resolve({ session_id: 1, path: 'A', position: positions.shift() ?? 0 });
    },
  );
  const source = (identity: string) => ({
    identity,
    duration: 60,
    file: () => Promise.resolve(identity),
  });
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('pair', source('B'));
  coordinator.refresh();
  release!();
  await installed;
  assert.deepEqual(analyzed, ['A', 'B']);
  installed = new Promise<void>((resolve) => {
    planned = resolve;
  });
  coordinator.refresh();
  await installed;
  await coordinator.close();
  assert.deepEqual(analyzed, ['A', 'B'], 'a seek after completion reuses the analysis');
  assert.equal(plans.length, 2);
});
