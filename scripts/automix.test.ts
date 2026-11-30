import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import fsPromises from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
const { planMix, planSpatialMix, quietBlend } = await import('@main/automix/planner.js');
const { MixAnalyzer } = await import('@main/automix/analyzer.js');
const { MixCoordinator } = await import('@main/automix/coordinator.js');
const { bandGains } = await import('@main/automix/bands.js');
const { AudioFileCache } = await import('@main/online/audio-cache.js');

function analysis(period = 0.5): TrackAnalysis {
  const bar = 4 * period;
  return {
    version: 2,
    start: 0,
    end: 60,
    valid_start: 2,
    valid_end: 58,
    beats: Array.from({ length: Math.floor(60 / period) }, (_, i) => ({
      time: i * period,
      probability: 0.99,
    })),
    downbeats: Array.from({ length: Math.floor(60 / bar) }, (_, i) => ({
      time: i * bar,
      probability: 0.99,
    })),
    // A final cadence on the last downbeat before 52 s.
    anchors: [
      { time: period * 40, novelty: 1 },
      { time: Math.floor(52 / bar) * bar, novelty: 1 },
    ],
    rms: Array<number>(600).fill(0.1),
    pulse: Array<number>(600).fill(0.8),
    vocal_ratio: Array<number>(600).fill(0),
  };
}
const nativeSpeed = (plan: MixPlan) =>
  plan.clock_a.length === 2 &&
  plan.clock_b.length === 2 &&
  Math.abs(plan.clock_a[1]![1] - plan.clock_a[0]![1] - plan.duration) < 1e-6 &&
  Math.abs(plan.clock_b[1]![1] - plan.clock_b[0]![1] - plan.duration) < 1e-6;
await test('aggressive relaxes vocal rejection while retaining vocal entry cues', () => {
  const a = analysis(),
    b = analysis();
  a.vocal_ratio.fill(1);
  b.vocal_ratio.fill(1);
  assert.equal(planMix(a, b, 0, 'conservative'), null);
  assert.equal(planMix(a, b, 0), null, 'standard is the default');
  const free = planMix(a, b, 0, 'aggressive');
  assert.ok(free, 'vocals do not veto aggressive mixing');
  assert.equal(free.lead_body, false, 'a sung intro is still shaped using real vocal cues');
  assert.notDeepEqual(free, planMix(analysis(), analysis(), 0, 'aggressive'));
  assert.equal(a.vocal_ratio[0], 1, 'planning must not mutate cached analysis');
  const tail = analysis();
  tail.vocal_ratio.fill(1, 590);
  assert.equal(planMix(tail, analysis(), 0, 'conservative'), null);
  assert.ok(planMix(tail, analysis(), 0, 'standard'), 'standard tolerates a short sung tail');
  // Detections shorter than a sung syllable, every few seconds through A's last 20 s.
  const blips = analysis();
  for (let i = 400; i < 600; i += 30) blips.vocal_ratio.fill(1, i, i + 2);
  assert.deepEqual(
    planMix(blips, analysis(), 0, 'conservative'),
    planMix(analysis(), analysis(), 0, 'conservative'),
    'vocal detection noise is not singing',
  );
});
await test('aggressive keeps a standard transition before trying more permissive candidates', () => {
  const a = analysis(),
    b = analysis();
  // A voiced entrance after B's sixth bar offers a better landing than the earlier takeover.
  a.rms = a.rms.map((_, i) => (i < 520 ? 0.1 : i < 540 ? 0.02 : 0.001));
  b.vocal_ratio.fill(0.5, 160);
  const standard = planMix(a, b, 0, 'standard');
  assert.ok(standard);
  assert.deepEqual(planMix(a, b, 0, 'aggressive'), standard);
  a.anchors = [{ time: 58, novelty: 1 }];
  a.rms.fill(0.1);
  b.vocal_ratio.fill(0);
  b.pulse.fill(0.3);
  const filtered = planMix(a, b, 0, 'standard');
  assert.ok(filtered && filtered.filter_knots.length > 0);
  assert.deepEqual(planMix(a, b, 0, 'aggressive'), filtered, 'standard sweeps also take priority');
});
await test('protected fallback removes silent waiting after an abrupt ending', () => {
  const a = analysis(),
    b = analysis();
  a.beats = b.beats = [];
  a.downbeats = b.downbeats = [];
  a.pulse.fill(0);
  b.pulse.fill(0);
  a.rms.fill(0.001, 570);
  b.rms.fill(0.001, 0, 20);
  const plan = quietBlend(a, b, 0);
  assert.ok(plan);
  assert.equal(plan.a_start, 57);
  assert.equal(plan.b_entry, 1.9);
  assert.ok(Math.abs(plan.duration - 0.3) < 1e-6);
  assert.equal(plan.filter_knots.length, 0);
  assert.ok(nativeSpeed(plan));
  assert.equal(quietBlend(a, b, 54), null, 'late plans are rejected');
  assert.ok(quietBlend(a, analysis(), 0), 'an immediate opening no longer blocks the fade');
  const voiced = { ...a, vocal_ratio: a.vocal_ratio.map(() => 1) };
  assert.equal(quietBlend(voiced, b, 0), null, 'quiet vocals are preserved');
});
await test('protected fallback fades low-level shoulders before the silence itself', () => {
  const a = analysis(),
    b = analysis();
  a.beats = b.beats = [];
  a.downbeats = b.downbeats = [];
  a.pulse.fill(0);
  b.pulse.fill(0);
  a.rms.fill(0.001, 570);
  for (let i = 550; i < 570; i++) a.rms[i] = 0.02 - (i - 550) * 0.0008;
  b.rms.fill(0.001, 0, 10);
  for (let i = 10; i < 30; i++) b.rms[i] = 0.004 + (i - 10) * 0.0008;
  for (const mode of ['conservative', 'standard'] as const) {
    const plan = planMix(a, b, 0, mode);
    assert.ok(plan);
    assert.equal(plan.a_start, 55, 'fade starts while the tail is still audible');
    assert.equal(plan.b_entry, 0.9);
    assert.equal(plan.duration, 2);
    assert.equal(plan.filter_knots.length, 0, 'a volume fade, not a filter sweep');
    const gains = bandGains(plan.band_knots, 1);
    assert.ok(gains[1]! < 1 && gains[4]! > 0, 'both volume envelopes move before silence');
    const abrupt = { ...b, rms: b.rms.map((_, i) => (i < 10 ? 0.001 : 0.1)) };
    const short = planMix(a, abrupt, 0, mode);
    assert.ok(short);
    assert.equal(short.duration, 2);
    assert.equal(short.a_start, 55, 'a short head must not delay the outgoing fade');
    assert.equal(short.clock_a.at(-1)![1], 57);
    a.vocal_ratio[560] = 0.5;
    const protectedPlan = planMix(a, b, 0, mode);
    assert.ok(
      protectedPlan && protectedPlan.a_start >= 56.1,
      'extension stops after the last vocal',
    );
    a.vocal_ratio[560] = 0;
    b.vocal_ratio[15] = 0.5;
    const voicedHead = planMix(a, b, 0, mode);
    assert.ok(voicedHead);
    assert.equal(voicedHead.a_start, 55);
    assert.equal(
      bandGains(voicedHead.band_knots, 0.6)[4],
      1,
      'incoming fade finishes before the voice',
    );
    b.vocal_ratio[15] = 0;
  }
});
await test('fallback starts on the declining tail regardless of incoming silence length', () => {
  const a = analysis();
  a.beats = [];
  a.downbeats = [];
  a.pulse.fill(0);
  for (let i = 540; i < 580; i++) a.rms[i] = 0.045 - (i - 540) * 0.001;
  a.rms.fill(0, 580);
  for (const silence of [0, 2, 10, 50]) {
    const b = analysis();
    b.rms.fill(0, 0, silence);
    const plan = quietBlend(a, b, 0);
    assert.ok(plan);
    assert.equal(plan.a_start, 55, 'outgoing timing does not depend on incoming silence');
    assert.equal(plan.duration, 3);
    assert.equal(plan.b_entry, Math.max(0, silence - 1) / 10);
    assert.equal(bandGains(plan.band_knots, 0.5)[4], 1);
    assert.equal(plan.filter_knots.length, 0);
  }
  const stillAudible = { ...a, rms: a.rms.map((value, i) => (i >= 580 ? 0.005 : value)) };
  const plan = quietBlend(stillAudible, analysis(), 0);
  assert.ok(plan);
  assert.equal(plan.a_start, 57, 'a declining ending need not reach silence');
  const voice = analysis();
  voice.vocal_ratio.fill(1);
  const vocalPlan = quietBlend(a, voice, 0);
  assert.ok(vocalPlan);
  assert.equal(
    bandGains(vocalPlan.band_knots, 0.02)[4],
    1,
    'an immediate voice gets only an edge ramp',
  );
});
await test('standard sweeps as aggressive does; conservative only between steady beats at a cadence', () => {
  // A's last downbeat at 58 s is a cadence; B's beat is too soft for an exchange but steady.
  const a = { ...analysis(), anchors: [{ time: 58, novelty: 1 }] },
    b = { ...analysis(), pulse: Array<number>(600).fill(0.3) };
  const steady = planMix(a, b, 0, 'aggressive');
  assert.ok(steady && steady.filter_knots.length > 3, 'swept');
  for (const mode of ['conservative', 'standard'] as const)
    assert.deepEqual(planMix(a, b, 0, mode), steady, `${mode} alike`);
  const pairs: Record<string, [TrackAnalysis, TrackAnalysis]> = {
    'a weak beat': [a, { ...b, pulse: b.pulse.map(() => 0.1) }],
    'a drifting beat': [
      a,
      { ...b, beats: b.beats.map((beat, i) => ({ ...beat, time: beat.time * (1 + i / 400) })) },
    ],
    'tempos 20% apart': [a, analysis(0.6)],
    'no cadence': [{ ...a, anchors: [] }, b],
  };
  for (const [name, [outgoing, incoming]] of Object.entries(pairs)) {
    const free = planMix(outgoing, incoming, 0, 'aggressive');
    assert.ok(free && free.filter_knots.length > 3, `${name}: swept`);
    assert.deepEqual(planMix(outgoing, incoming, 0, 'standard'), free, `${name}: standard alike`);
    assert.equal(planMix(outgoing, incoming, 0, 'conservative'), null, `${name}: not trusted`);
  }
  const loud = { ...b, rms: b.rms.map(() => 2) };
  assert.equal(planMix(a, loud, 0), null, 'twenty times louder');
  assert.equal(
    planMix(a, { ...b, rms: b.rms.map(() => 1) }, 0, 'conservative'),
    null,
    'conservative takes ten times louder neither',
  );
});
const sourceAt = (clock: [number, number][], time: number) => {
  const i = clock.findIndex(([t]) => t >= time);
  const [p, q] = [clock[Math.max(0, i - 1)]!, clock[i]!];
  return p[1] + ((q[1] - p[1]) * (time - p[0])) / (q[0] - p[0] || 1);
};
await test('B enters on its first downbeat, takes over 6 bars in, two bars before A leaves at its cadence', () => {
  const plan = planMix(analysis(), analysis(), 0, 'aggressive');
  assert.ok(plan && !nativeSpeed(plan));
  assert.equal(plan.b_entry, 0, 'B enters on its first downbeat');
  assert.ok(Math.abs(sourceAt(plan.clock_b, plan.handover) - 12) < 0.05, 'B takes over 6 bars in');
  assert.ok(
    Math.abs(sourceAt(plan.clock_a, plan.handover) - 48) < 0.05,
    'A hands over two bars early',
  );
  assert.equal(plan.clock_a.at(-1)![1], 52, 'A leaves at its final cadence');
  const missed = planMix(
    { ...analysis(), beats: analysis().beats.filter((beat) => beat.time !== 40) },
    analysis(),
    0,
    'aggressive',
  );
  assert.ok(missed && !nativeSpeed(missed), 'one missed detection must not shift later beats');
  assert.ok(plan.lead_beat && plan.lead_body, 'matched beats let B’s kick and body play under A');
  assert.ok(
    Math.abs(sourceAt(plan.clock_b, plan.announce) - (sourceAt(plan.clock_b, plan.handover) - 1)) <
      0.05,
    'now-playing switches two of B’s beats before the bass handover',
  );
  assert.deepEqual(
    plan.filter_knots.map(([t, a, b]) => [t, a, b]),
    [
      [0, 22000, 10],
      [plan.handover - 1, 22000, 10],
      [plan.duration, 600, 10],
    ],
    'A is low-passed from a second before the handover to its end; B is left open',
  );
  const singing = Array<number>(600).fill(1);
  assert.equal(
    planMix(analysis(), { ...analysis(), vocal_ratio: singing }, 0, 'standard'),
    null,
    'a sung opening is not masked',
  );
  const sungEnd = planMix({ ...analysis(), vocal_ratio: singing }, analysis(), 0, 'standard');
  assert.ok(
    sungEnd && sungEnd.clock_a.at(-1)![1] === 60,
    'a sung ending is swept to its end, not cut short',
  );
  assert.equal(
    planMix({ ...analysis(), vocal_ratio: singing }, analysis(), 0, 'conservative'),
    null,
    'conservative does not sweep its last line away',
  );
});
await test('a quiet intro moves the takeover to where B reaches full strength', () => {
  const quiet = {
    ...analysis(),
    rms: Array.from({ length: 600 }, (_, i) => (i < 300 ? 0.01 : 0.1)),
  };
  const plan = planMix(analysis(), quiet, 0, 'aggressive');
  assert.ok(plan);
  assert.ok(
    Math.abs(sourceAt(plan.clock_b, plan.handover) - 30) < 0.05,
    'takeover where B is full',
  );
  assert.equal(plan.b_entry, 18, 'B enters 6 bars before');
});
/** Loud until a final hit at 52 s, then a ringing tail at -14 dB to 54 s and near silence. */
const ending = (vocals = 0): TrackAnalysis => ({
  ...analysis(),
  rms: Array.from({ length: 600 }, (_, i) => (i < 520 ? 0.1 : i < 540 ? 0.02 : 0.001)),
  vocal_ratio: Array<number>(600).fill(vocals),
});
const landing = (plan: MixPlan) =>
  sourceAt(plan.clock_b, plan.clock_a.find(([, source]) => source >= 52)![0]);
await test('A’s final hit lands on B’s takeover bar and its tail rings on under B', () => {
  const plan = planMix(ending(), analysis(), 0, 'aggressive');
  assert.ok(plan && !nativeSpeed(plan));
  assert.ok(Math.abs(landing(plan) - 12) < 0.05, 'the hit meets B’s takeover');
  assert.ok(
    Math.abs(sourceAt(plan.clock_b, plan.handover) - 9.5) < 0.05,
    'bass swaps a bar and a beat before',
  );
  assert.ok(Math.abs(plan.clock_a.at(-1)![1] - 54) < 1e-9, 'A’s tail rings out');
  assert.equal(plan.b_entry, 0);
  assert.equal(planMix(ending(0.5), analysis(), 0, 'standard'), null, 'a sung tail is preserved');
});
await test('the final hit waits up to two bars for B’s vocals to start', () => {
  const voice = (from: number, period = 0.5) => ({
    ...analysis(period),
    vocal_ratio: Array.from({ length: 600 }, (_, i) => (i < from * 10 ? 0 : 0.5)),
  });
  const plan = planMix(ending(), voice(16), 0, 'standard');
  assert.ok(plan && !nativeSpeed(plan));
  assert.ok(Math.abs(landing(plan) - 16) < 0.05, 'the hit lands where B starts singing');
  assert.equal(plan.b_entry, 0, 'B still enters on its first downbeat');
  assert.ok(
    Math.abs(landing(planMix(ending(), voice(20), 0, 'standard')!) - 12) < 0.05,
    'three bars is too late',
  );
  const cadence = planMix(analysis(), voice(16), 0, 'standard');
  assert.ok(cadence && Math.abs(sourceAt(cadence.clock_b, cadence.handover) - 12) < 0.05);
});
await test('B opening without a clear pulse is crossfaded, not exchanged, even at equal tempo', () => {
  const soft = { ...analysis(), pulse: Array<number>(600).fill(0.3) };
  const plan = planMix(analysis(), soft, 0, 'aggressive');
  assert.ok(plan && nativeSpeed(plan) && plan.filter_knots.length > 0, 'a filter crossfade');
  const clear = planMix(
    analysis(),
    { ...analysis(), pulse: Array<number>(600).fill(0.45) },
    0,
    'aggressive',
  );
  assert.ok(clear && !nativeSpeed(clear), 'a clear beat is still exchanged on');
});
await test('tempos up to 18% apart are glided together', () => {
  const plan = planMix(analysis(0.5), analysis(0.58), 0, 'aggressive');
  assert.ok(plan && !nativeSpeed(plan), '16% apart');
  const careful = planMix(analysis(0.5), analysis(0.58), 0, 'conservative');
  assert.ok(!careful || nativeSpeed(careful), 'conservative changes speed by 10% at most');
  assert.ok(
    !nativeSpeed(planMix(analysis(0.5), analysis(0.54), 0, 'conservative')!),
    'but glides 8%',
  );
  for (const clock of [plan.clock_a, plan.clock_b])
    for (let i = 1; i < clock.length; i++) {
      const rate = (clock[i]![1] - clock[i - 1]![1]) / (clock[i]![0] - clock[i - 1]![0]);
      assert.ok(rate >= 0.84 && rate <= 1.19, `deck speed ${rate} within the native bounds`);
    }
  const speed = (clock: [number, number][], time: number) => {
    const i = clock.findIndex(([t]) => t >= time);
    return (clock[i]![1] - clock[i - 1]![1]) / (clock[i]![0] - clock[i - 1]![0]);
  };
  // As in Apple Music: A keeps close to its own tempo through the lead, and the change comes late.
  assert.ok(speed(plan.clock_a, plan.handover * 0.5) > 0.965, 'A barely slows mid-lead');
  assert.ok(Math.abs(speed(plan.clock_b, plan.duration - 0.1) - 1) < 1e-6, 'B ends at its tempo');
});
await test('tempos that cannot be matched get a filter crossfade over A’s end, as in Apple Music', () => {
  const plan = planMix(analysis(), analysis(0.6), 0, 'aggressive');
  assert.ok(plan && nativeSpeed(plan));
  assert.equal(plan.b_entry, 0, 'B from its first sound');
  assert.equal(plan.clock_a.at(-1)![1], 58, 'A leaves on its last downbeat before its end');
  assert.equal(plan.duration, 14, 'the seven 2 s bars closest to 14.5 s');
  assert.ok(!plan.lead_beat && !plan.lead_body);
  assert.ok(
    Math.abs(plan.announce - 0.3 * plan.duration) < 1e-9,
    'now-playing switches a third in',
  );
  const [first, last] = [plan.filter_knots[0]!, plan.filter_knots.at(-1)!];
  assert.deepEqual(
    [first[1], first[2]],
    [16000, 3000],
    'A low-passed from 16 kHz, B high-passed from 3 kHz',
  );
  assert.ok(Math.abs(last[1] - 200) < 1e-6 && last[2] === 10, 'A down to 200 Hz, B whole');
  const knot = (t: number) => plan.band_knots.find(([time]) => time === t)!;
  assert.equal(knot(12)[4], 0, 'B’s bass waits until two seconds before A ends');
  assert.ok(knot(13)[1] === 1 && knot(13)[4] === 1, 'both basses sound together just before');
  const slower = planMix(analysis(0.6), analysis(0.5), 0, 'aggressive');
  assert.ok(
    slower && Math.abs(slower.duration - 14.4) < 1e-9,
    'six bars of a slower song last longer',
  );
  const unsteady = planMix(
    { ...analysis(), downbeats: analysis().downbeats.filter(({ time }) => time < 40) },
    analysis(0.6),
    0,
    'aggressive',
  );
  assert.ok(unsteady && unsteady.duration === 14, 'without steady bars, 14 s to A’s end');
  assert.equal(unsteady.clock_a.at(-1)![1], 60);
});
await test('stray and missed beat detections do not break the grid, but a drifting one does', () => {
  const noisy = {
    ...analysis(),
    beats: [
      ...analysis().beats.filter((_, i) => i % 5 !== 3),
      { time: 1.25, probability: 0.6 },
      { time: 7.3, probability: 0.6 },
    ].toSorted((x, y) => x.time - y.time),
  };
  const plan = planMix(analysis(), noisy, 0, 'aggressive');
  assert.ok(plan && !nativeSpeed(plan), 'a fifth of beats missed and two strays');
  assert.ok(
    Math.abs(sourceAt(plan.clock_b, plan.handover) - 12) < 0.05,
    'B still takes over on time',
  );
  const drifting = {
    ...analysis(),
    beats: analysis().beats.map((beat, i) => ({ ...beat, time: beat.time * (1 + i / 400) })),
  };
  assert.ok(
    nativeSpeed(planMix(analysis(), drifting, 0, 'aggressive')!),
    'a slowing tempo no single grid follows',
  );
});
await test('half- and double-time pairs align one shared beat to two beats', () => {
  const plan = planMix(analysis(0.5), analysis(0.25), 0, 'aggressive');
  assert.ok(plan && !nativeSpeed(plan));
  const spanA = plan.clock_a.at(-1)![1] - plan.a_start,
    spanB = plan.clock_b.at(-1)![1] - plan.b_entry;
  assert.ok(Math.abs(spanB / spanA - 1) < 0.01, `B covered ${spanB}s for A's ${spanA}s`);
  assert.deepEqual(planMix(analysis(0.5), analysis(0.25), 0, 'standard'), plan);
  const careful = planMix(analysis(0.5), analysis(0.25), 0, 'conservative');
  assert.ok(!careful || nativeSpeed(careful), 'conservative pairs a beat only with itself');
  assert.ok(!nativeSpeed(planMix(analysis(0.5), analysis(0.5), 0, 'conservative')!));
});
await test('a pre-vocal break softens incoming highs without moving either clock', () => {
  const b = analysis();
  b.vocal_ratio = b.vocal_ratio.map((_, i) => (i >= 159 ? 0.5 : 0));
  const reference = planMix(ending(), b, 0, 'standard')!;
  const quiet = { ...b, rms: b.rms.map((v, i) => (i >= 156 && i < 159 ? 0.005 : v)) };
  const plan = planMix(ending(), quiet, 0, 'standard')!;
  assert.deepEqual(plan.clock_a, reference.clock_a);
  assert.deepEqual(plan.clock_b, reference.clock_b);
  const voice = plan.clock_b.find(([, s]) => s >= 15.9)![0];
  const gain = bandGains(plan.band_knots, voice - 0.25);
  const original = bandGains(reference.band_knots, voice - 0.25);
  assert.ok(gain[5]! < original[5]! * 0.65, 'pickup cymbal no longer dominates the ending');
  assert.equal(gain[4], original[4], 'vocal body is retained');
  assert.deepEqual(bandGains(plan.band_knots, plan.duration), [0, 0, 0, 1, 1, 1]);
  assert.deepEqual(
    planMix(ending(), { ...quiet, vocal_ratio: analysis().vocal_ratio }, 0, 'standard')!.band_knots,
    planMix(ending(), analysis(), 0, 'standard')!.band_knots,
    'a silent instrumental break does not enable vocal ducking',
  );
});
await test('bass ducks across the handover while B’s body and then its bass come in', () => {
  const plan = planMix(analysis(), analysis(), 0, 'aggressive')!;
  assert.ok(plan.band_knots.length >= 4 && plan.band_knots.length <= 32);
  assert.deepEqual(bandGains(plan.band_knots, 0), [1, 1, 1, 0, 0, 0]);
  assert.deepEqual(bandGains(plan.band_knots, plan.duration), [0, 0, 0, 1, 1, 1]);
  for (let time = 0; time < plan.duration; time += 0.05)
    assert.ok(bandGains(plan.band_knots, time).every((v) => v >= 0 && v <= 1));
  const at = (beats: number) => bandGains(plan.band_knots, plan.handover + beats * 0.5);
  const near = (value: number | undefined, expected: number) => Math.abs(value! - expected) < 1e-9;
  assert.ok(near(at(-3)[0], 1) && near(at(-3)[4], 0.22), 'nothing moves three beats before');
  assert.ok(near(at(-2)[0], 0.65), 'A’s bass drops within a beat');
  assert.ok(near(at(-1)[4], 1), 'B’s body is in a beat before the handover');
  assert.ok(near(at(1)[0], 0.35) && at(1)[3] === 0, 'a bass-light stretch follows the handover');
  assert.ok(near(at(3.5)[3], 1), 'B’s bass is in within a bar');
  assert.ok(near(at(4)[0], 0.35) && near(at(4)[2], 1), 'A’s ducked bass and highs carry on');
});
/** Level falls 60 dB over `seconds` from `at`, then silence: A fades out on its own. */
function fading(at: number, seconds: number): TrackAnalysis {
  const track = analysis();
  return {
    ...track,
    rms: track.rms.map((_, i) => {
      const time = i / 10;
      if (time < at) return 0.1;
      return time >= at + seconds ? 0 : 0.1 * 10 ** ((-60 * (time - at)) / seconds / 20);
    }),
  };
}
await test('a long fade-out is blended over its fade; a short one gets the filter crossfade', () => {
  const b = { ...analysis(), rms: Array.from({ length: 600 }, (_, i) => (i < 15 ? 0 : 0.1)) };
  const short = planMix(fading(40, 3), b, 0, 'aggressive'),
    long = planMix(fading(40, 18), b, 0, 'aggressive');
  assert.ok(short && nativeSpeed(short) && long && nativeSpeed(long));
  for (const plan of [short, long]) {
    assert.equal(plan.b_entry, 1.5, 'B enters at its first audible frame');
    assert.equal(plan.incoming_gain, 1);
  }
  // -40 dB is two thirds into the fade.
  assert.ok(Math.abs(long.clock_a[1]![1] - 52) < 0.2, 'A’s own fade runs to near silence');
  assert.equal(long.filter_knots.length, 0, 'A’s own fade needs no filter');
  assert.equal(short.clock_a[1]![1], 40, 'a short fade is swept over, leaving on its downbeat');
  assert.ok(short.duration === 14 && short.filter_knots.length > 0);
  const abrupt = planMix(fading(40, 0.2), b, 0, 'aggressive');
  assert.ok(abrupt && abrupt.duration === 14, 'an abrupt ending gets the crossfade too');
});
await test('a seek near the end shortens the blend, and impossible blends are rejected', () => {
  const a = fading(40, 18),
    b = analysis();
  const end = planMix(a, b, 0, 'aggressive')!.clock_a[1]![1];
  const late = planMix(a, b, end - 7, 'aggressive');
  assert.ok(
    late && Math.abs(late.a_start - (end - 3)) < 1e-9,
    'only the time after the seek is used',
  );
  assert.equal(planMix(a, b, end - 4.5, 'aggressive'), null, 'no time left to prepare a handover');
  assert.equal(
    planMix(a, { ...b, rms: Array<number>(600).fill(0) }, 0, 'aggressive'),
    null,
    'B never sounds',
  );
});
await test('both deck clocks follow common beat phase and incoming returns to native speed', () => {
  const a = { ...analysis(60 / 128), anchors: [{ time: 54.375, novelty: 1 }] },
    b = { ...analysis(60 / 120), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0, 'aggressive');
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
await test('spatial mixes use native-speed cues and preserve vocal limits', () => {
  const a = analysis(),
    b = analysis();
  b.rms.fill(0, 0, 15);
  assert.deepEqual(planSpatialMix(a, b, 0, 'standard'), {
    a_start: 59,
    b_entry: 1.5,
    duration: 1,
    fade_in: 0,
  });
  a.vocal_ratio.fill(1);
  b.vocal_ratio.fill(1);
  assert.equal(planSpatialMix(a, b, 0, 'conservative'), null);
  assert.ok(planSpatialMix(a, b, 0, 'aggressive'));
  assert.equal(planSpatialMix(a, b, 56, 'aggressive'), null);
});
await test('the coordinator plans PCM into Atmos and revokes an expired cue after a seek', async () => {
  let position = 0;
  const a = analysis(),
    b = analysis();
  a.rms.fill(0, 570);
  b.rms.fill(0, 0, 15);
  const calls: unknown[] = [];
  const coordinator = new MixCoordinator(
    { analyze: (file) => Promise.resolve(file === 'A' ? a : b) },
    (method, args) => {
      if (method === 'audio.snapshot')
        return Promise.resolve({
          session_id: 1,
          path: 'A',
          position,
          spatial_playback: false,
          spatial_next: true,
        });
      calls.push(args);
      return Promise.resolve(true);
    },
  );
  const source = (identity: string) => ({
    identity,
    duration: 60,
    file: () => Promise.resolve(identity),
  });
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('next', source('B'));
  await new Promise<void>((done) => setImmediate(done));
  const plan = planSpatialMix(a, b, position, 'standard');
  assert.ok(plan && plan.fade_in > 0);
  assert.deepEqual(calls, [{ session: 1, token: 'next', spatial: plan }]);
  position = 57;
  coordinator.refresh();
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(calls[1], { session: 1, token: 'next', spatial: null });
  await coordinator.close();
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
await test('a shared download goes on for its callers and stops once they all give up', async (t) => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/automix-materialize-test-'));
  const bytes = Buffer.alloc(3 * 512 * 1024 + 10, 7);
  let requests = 0;
  const platform = createServer((request, response) => {
    requests++;
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')!;
    const last = Math.min(Number(end), bytes.length - 1);
    // Slow enough that a caller can give up mid-download.
    setTimeout(() => {
      response.writeHead(206, {
        'Content-Range': `bytes ${start}-${last}/${bytes.length}`,
        'Content-Length': String(last - Number(start) + 1),
      });
      response.end(bytes.subarray(Number(start), last + 1));
    }, 100);
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  const origin = `http://127.0.0.1:${(platform.address() as { port: number }).port}`;
  const cache = new AudioFileCache(directory);
  const open = (name: string) => {
    const spec = { url: `${origin}/${name}.flac`, referer: '', quality: 'high' };
    return new AudioStream(spec, () => Promise.resolve(spec), undefined, cache).open();
  };
  const shared = await open('shared');
  const abandoned = await open('abandoned');
  t.after(async () => {
    shared.close();
    abandoned.close();
    platform.close();
    await rm(directory, { recursive: true, force: true });
  });
  // One caller giving up leaves the other's download going.
  const first = new AbortController();
  const leaving = shared.materialize(first.signal);
  const staying = shared.materialize(new AbortController().signal);
  first.abort();
  await assert.rejects(leaving);
  assert.equal((await readFile(await staying)).length, bytes.length);
  // The only caller giving up stops the download.
  const only = new AbortController();
  const stopped = abandoned.materialize(only.signal);
  await new Promise((resolve) => setTimeout(resolve, 150));
  only.abort();
  await assert.rejects(stopped);
  await new Promise((resolve) => setTimeout(resolve, 300));
  const settled = requests;
  await new Promise((resolve) => setTimeout(resolve, 600));
  assert.equal(requests, settled, 'the abandoned download kept requesting ranges');
  assert.equal(
    (await readdir(directory)).filter((name) => name.endsWith('.audio')).length,
    1,
    'only the completed download is cached',
  );
});

await test('a cancelled download does not hold up the next file the cache writes', async (t) => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/automix-stalled-test-'));
  const bytes = Buffer.alloc(2 * 512 * 1024 + 10, 7);
  const held: (() => void)[] = [];
  const platform = createServer((request, response) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')!;
    const last = Math.min(Number(end), bytes.length - 1);
    const send = () => {
      response.writeHead(206, {
        'Content-Range': `bytes ${start}-${last}/${bytes.length}`,
        'Content-Length': String(last - Number(start) + 1),
      });
      response.end(bytes.subarray(Number(start), last + 1));
    };
    // The stalled file answers its first range (opening it) and holds every later one.
    if (request.url === '/stalled.flac' && Number(start) > 0) held.push(send);
    else send();
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  const origin = `http://127.0.0.1:${(platform.address() as { port: number }).port}`;
  const cache = new AudioFileCache(directory);
  const open = (name: string) => {
    const spec = { url: `${origin}/${name}.flac`, referer: '', quality: 'high' };
    return new AudioStream(spec, () => Promise.resolve(spec), undefined, cache).open();
  };
  const stalled = await open('stalled');
  const next = await open('next');
  t.after(async () => {
    for (const send of held) send();
    stalled.close();
    next.close();
    platform.close();
    await rm(directory, { recursive: true, force: true });
  });
  const caller = new AbortController();
  const abandoned = stalled.materialize(caller.signal);
  while (held.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  caller.abort();
  await assert.rejects(abandoned);
  // Its range is still held, yet the next file is written right away.
  const written = await Promise.race([
    next.materialize(new AbortController().signal),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
  ]);
  assert.ok(written, 'the next file waited behind the cancelled download');
  assert.equal((await readFile(written)).length, bytes.length);
});

await test('retrying a cancelled download requests its ranges afresh', async (t) => {
  const { createServer } = await import('node:http');
  const { once } = await import('node:events');
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/automix-retry-test-'));
  const bytes = Buffer.alloc(2 * 512 * 1024 + 10, 7);
  const held: (() => void)[] = [];
  const asked = new Map<number, number>();
  const platform = createServer((request, response) => {
    const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(request.headers.range ?? '')!;
    const last = Math.min(Number(end), bytes.length - 1);
    const send = () => {
      if (response.destroyed) return;
      response.writeHead(206, {
        'Content-Range': `bytes ${start}-${last}/${bytes.length}`,
        'Content-Length': String(last - Number(start) + 1),
      });
      response.end(bytes.subarray(Number(start), last + 1));
    };
    const times = (asked.get(Number(start)) ?? 0) + 1;
    asked.set(Number(start), times);
    // The second range is held the first time it is asked for, and answered after that.
    if (Number(start) === 512 * 1024 && times === 1) held.push(send);
    else send();
  });
  platform.listen(0, '127.0.0.1');
  await once(platform, 'listening');
  const origin = `http://127.0.0.1:${(platform.address() as { port: number }).port}`;
  const spec = { url: `${origin}/retry.flac`, referer: '', quality: 'high' };
  const stream = await new AudioStream(
    spec,
    () => Promise.resolve(spec),
    undefined,
    new AudioFileCache(directory),
  ).open();
  t.after(async () => {
    for (const send of held) send();
    stream.close();
    platform.close();
    await rm(directory, { recursive: true, force: true });
  });
  const caller = new AbortController();
  const abandoned = stream.materialize(caller.signal);
  while (held.length === 0) await new Promise((resolve) => setTimeout(resolve, 10));
  caller.abort();
  await assert.rejects(abandoned);
  // The held range is no longer waited for: the retry asks for it again and finishes.
  const written = await Promise.race([
    stream.materialize(new AbortController().signal),
    new Promise<null>((resolve) => setTimeout(() => resolve(null), 3000)),
  ]);
  assert.ok(written, 'the retry waited for the cancelled request');
  assert.equal((await readFile(written)).length, bytes.length);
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
await test('a cancel during the cache read never holds the analysis queue for its wait', async (t) => {
  const directory = await mkdtemp(resolve('build/automix-wait-test-'));
  const audio = join(directory, 'audio.bin');
  await writeFile(audio, 'audio');
  const controller = new AbortController();
  const original = fsPromises.readFile;
  // The cancel lands while the cache lookup is in flight, before its miss is known.
  fsPromises.readFile = ((...args: Parameters<typeof original>) => {
    if (typeof args[0] === 'string' && args[0].endsWith('.json')) controller.abort();
    return original(...args);
  }) as typeof original;
  syncBuiltinESMExports();
  t.after(async () => {
    fsPromises.readFile = original;
    syncBuiltinESMExports();
    await rm(directory, { recursive: true, force: true });
  });
  const analyzer = new MixAnalyzer(process.execPath, directory, directory);
  const analysis = analyzer.analyze(audio, 60, 'tail', controller.signal, new Promise(() => {}));
  await assert.rejects(
    Promise.race([
      analysis,
      new Promise((_, reject) => setTimeout(() => reject(new Error('still waiting')), 1000)),
    ]),
    { name: 'AbortError' },
  );
});
await test('analyzer requests recover after an invalid reply or worker exit', async (t) => {
  const directory = await mkdtemp(resolve('build/automix-worker-test-'));
  const script = join(directory, 'worker.cjs');
  const result = analysis();
  await writeFile(
    script,
    `const input = require('node:readline').createInterface({ input: process.stdin });
let invalid = false;
input.on('line', (line) => {
  const { file } = JSON.parse(line);
  if (file === 'oversized') {
    process.stdout.write('x'.repeat(4 * 1024 * 1024 + 1));
    return;
  }
  if (file === 'device-lost') {
    process.stderr.write('DirectML device removed', () => process.exit(1));
    return;
  }
  invalid ||= file === 'bad';
  if (invalid) console.log('unexpected worker output');
  else process.stdout.write(${JSON.stringify(JSON.stringify({ result }) + '\n')}, () => process.exit());
});`,
  );
  t.after(() => rm(directory, { recursive: true, force: true }));
  const analyzer = new MixAnalyzer(process.execPath, script, directory);
  const signal = AbortSignal.timeout(5000);
  await assert.rejects(analyzer['request']('bad', 0, 12, signal), /无法读取自动混音进程回包/);
  await assert.rejects(analyzer['request']('oversized', 0, 12, signal), /自动混音进程回包过长/);
  await assert.rejects(
    analyzer['request']('device-lost', 0, 12, signal),
    /DirectML device removed/,
  );
  assert.deepEqual(await analyzer['request']('good', 0, 12, signal), result);
});

await test('inference waits into a long track unless cached, restored late, advanced late or sought', async () => {
  const analyzed: string[] = [];
  const coordinator = new MixCoordinator(
    {
      // Files named cached-* stand for analyses already on disk.
      analyze: async (file, _duration, _role, _signal, ready) => {
        if (!file.startsWith('cached-')) await ready;
        analyzed.push(file);
        return analysis();
      },
    },
    () => Promise.resolve(false),
  );
  const source = (identity: string) => ({
    identity,
    duration: 300,
    file: () => Promise.resolve(identity),
  });
  const settle = () => new Promise<void>((done) => setTimeout(done, 20));
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('next', source('B'));
  await settle();
  assert.deepEqual(analyzed, []);
  coordinator.refresh();
  await settle();
  assert.deepEqual(analyzed, ['A', 'B']);
  coordinator.setCurrent(2, source('C'), 250);
  coordinator.setNext('later', source('D'));
  await settle();
  assert.deepEqual(analyzed, ['A', 'B', 'C', 'D']);
  coordinator.advance(3, 'later', 25);
  coordinator.setNext('final', source('E'));
  await settle();
  assert.deepEqual(analyzed, ['A', 'B', 'C', 'D', 'D', 'E']);
  coordinator.setCurrent(4, source('cached-F'));
  coordinator.setNext('cached', source('cached-G'));
  await settle();
  assert.deepEqual(analyzed.slice(6), ['cached-F', 'cached-G']);
  await coordinator.close();
});
await test('seek reuses analysis while next audio prepares', { timeout: 5000 }, async () => {
  const analyzed: string[] = [];
  let preparedNext!: () => void;
  const nextPreparing = new Promise<void>((resolve) => {
    preparedNext = resolve;
  });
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
    file: () => {
      if (identity === 'B') preparedNext();
      return Promise.resolve(identity);
    },
  });
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('pair', source('B'));
  coordinator.refresh();
  await nextPreparing;
  assert.deepEqual(analyzed, ['A'], 'next source preparation overlaps the current inference');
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
await test('changing preset cancels stale planning and reuses the pair analysis', async (t) => {
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  let rejected!: () => void, installed!: () => void;
  const noPlan = new Promise<void>((resolve) => {
    rejected = resolve;
  });
  const ready = new Promise<void>((resolve) => {
    installed = resolve;
  });
  t.mock.method(console, 'info', (message: string) => {
    if (message.includes('No covered')) rejected();
  });
  let analyses = 0,
    plans = 0;
  const coordinator = new MixCoordinator(
    {
      analyze: async () => {
        analyses++;
        await gate;
        const track = analysis();
        track.vocal_ratio.fill(1);
        return track;
      },
    },
    (method) => {
      if (method === 'audio.setMixPlan') {
        plans++;
        installed();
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
  coordinator.setMode('aggressive');
  coordinator.setEnabled(true);
  coordinator.setCurrent(1, source('A'));
  coordinator.setNext('pair', source('B'));
  coordinator.setMode('standard');
  release();
  await noPlan;
  assert.equal(plans, 0, 'the old aggressive pass cannot publish after changing mode');
  coordinator.setMode('aggressive');
  await ready;
  await coordinator.close();
  assert.equal(plans, 1);
  assert.equal(analyses, 2, 'changing mode does not run analysis again');
});
