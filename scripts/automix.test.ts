import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import type { TrackAnalysis } from '@main/automix/planner.js';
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
await test('automix planner rejects late, uncovered, weak, missing-beat and vocal-conflict inputs', () => {
  const a = analysis(),
    b = { ...analysis(), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0);
  assert.ok(plan);
  assert.ok(plan.duration > 12, 'content duration is independent of fixed crossfade limits');
  assert.ok(plan.handover < plan.duration, 'business handover precedes retiring tail end');
  assert.equal(planMix(a, b, 20), null);
  assert.equal(planMix(a, { ...b, valid_end: 5 }, 0), null);
  assert.equal(
    planMix({ ...a, beats: a.beats.map((beat) => ({ ...beat, probability: 0.6 })) }, b, 0),
    null,
  );
  assert.equal(planMix({ ...a, beats: a.beats.filter((beat) => beat.time !== 30) }, b, 0), null);
  assert.equal(planMix(a, { ...b, vocal_ratio: Array<number>(600).fill(1) }, 0), null);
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
