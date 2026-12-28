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
const { planMix, planMixWithDiagnostics, planSpatialMix, quietBlend } =
  await import('@main/automix/planner.js');
const { phraseGrid } = await import('@main/automix/phrases.js');
const { MixAnalyzer } = await import('@main/automix/analyzer.js');
const { MixCoordinator } = await import('@main/automix/coordinator.js');
const {
  OPEN_HP,
  OPEN_LP,
  bandGains,
  buildEightBarFilter,
  buildFilterSweep,
  buildPopDelay,
  buildPopReverb,
  buildSmartRingOut,
  cutoffsAt,
  sampleTransition,
} = await import('@main/automix/styles.js');
const { AudioFileCache } = await import('@main/online/audio-cache.js');

function analysis(period = 0.5, chromaIndex = 0): TrackAnalysis {
  const bar = 4 * period;
  const chord = Array.from({ length: 12 }, (_, i) => (i === chromaIndex ? 1 : 0));
  return {
    version: 5,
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
    anchors: [
      { time: period * 40, novelty: 1 },
      { time: Math.floor(52 / bar) * bar, novelty: 1 },
    ],
    rms: Array<number>(600).fill(0.1),
    low_rms: Array<number>(600).fill(0.06),
    chroma: Array.from({ length: 60 }, () => [...chord]),
    pulse: Array<number>(600).fill(0.8),
    vocal_ratio: Array<number>(600).fill(0),
    voice_start: 0,
    voice_end: 60,
  };
}

/** A beat too soft for a bass exchange, which leaves an eight-bar cue to the filters. */
function softBeat(track: TrackAnalysis): TrackAnalysis {
  track.pulse.fill(0.3);
  return track;
}

/** A steady 100 s window, by default the end of a 240 s track. */
function longTail(start = 140): TrackAnalysis {
  const at = (step: number) =>
    Array.from({ length: 100 / step }, (_, i) => ({ time: start + i * step, probability: 0.99 }));
  return {
    ...analysis(),
    start,
    end: start + 100,
    valid_start: start + 2,
    valid_end: start + 98,
    beats: at(0.5),
    downbeats: at(2),
    anchors: [],
    rms: Array<number>(1000).fill(0.1),
    low_rms: Array<number>(1000).fill(0.06),
    chroma: Array.from({ length: 100 }, () => [...analysis().chroma[0]!]),
    pulse: Array<number>(1000).fill(0.8),
    vocal_ratio: Array<number>(1000).fill(0),
    voice_start: start,
    voice_end: start + 100,
  };
}

function sourceAt(clock: [number, number][], time: number): number {
  const i = clock.findIndex(([t]) => t >= time);
  if (i === 0) return clock[0]![1];
  if (i < 0) return clock.at(-1)![1];
  const [a, b] = [clock[i - 1]!, clock[i]!];
  return a[1] + ((b[1] - a[1]) * (time - a[0])) / (b[0] - a[0]);
}

function assertCurveKnots(plan: Pick<MixPlan, 'duration' | 'band_knots' | 'filter_knots'>) {
  assert.ok(plan.band_knots.length >= 2 && plan.band_knots.length <= 48);
  assert.deepEqual(plan.band_knots[0], [0, 1, 1, 1, 0, 0, 0]);
  assert.deepEqual(plan.band_knots.at(-1), [plan.duration, 0, 0, 0, 1, 1, 1]);
  for (const knot of plan.band_knots) {
    assert.equal(knot[1], knot[2]);
    assert.equal(knot[2], knot[3]);
    assert.equal(knot[4], knot[5]);
    assert.equal(knot[5], knot[6]);
  }
  if (plan.filter_knots.length) {
    assert.ok(plan.filter_knots.length >= 2 && plan.filter_knots.length <= 48);
    assert.equal(plan.filter_knots[0]![0], 0);
    assert.ok(Math.abs(plan.filter_knots.at(-1)![0] - plan.duration) < 1e-6);
  }
}

await test('style builders serialize flat band knots, complementary sweeps, and effect configs', () => {
  const duration = 12;
  const sweep = buildFilterSweep(duration);
  const long = buildFilterSweep(duration, { activeStart: 0.25, activeEnd: 0.75 });
  const tail = buildFilterSweep(duration, { tailStart: 9.5 });
  const clock: [number, number][] = [
    [0, 0],
    [duration, duration],
  ];
  const exp = buildEightBarFilter('filter_expansion', duration, duration, clock, clock);
  const delay = buildPopDelay(duration, 8, 0.5);
  const reverb = buildPopReverb(duration, 8.64);
  const ring = buildSmartRingOut(4, { reverb: true });
  for (const s of [sweep, long, tail, exp, delay, reverb]) {
    assertCurveKnots({ duration, ...s });
  }
  assertCurveKnots({ duration: 4, ...ring });
  assert.equal(long.style, 'long_filter');
  const [aLpMid, aHpMid, bLpMid, bHpMid] = cutoffsAt(sweep.filter_knots, 6);
  assert.ok(aLpMid < 10000 && aHpMid === OPEN_HP && bLpMid < 10000 && bHpMid < 10000);
  const [tALp, , tBLp, tBHp] = cutoffsAt(tail.filter_knots, 9.5);
  assert.ok(Math.abs(tALp - 5000) < 500 && tBLp > 20000 && tBHp < 20);
  assert.deepEqual(delay.echo_out, { start: 7.5, cut: 8, delay: 0.5, feedback: 0.55 });
  assert.ok(reverb.reverb_out && reverb.reverb_out.dry_cut < duration);
  assert.ok(ring.reverb_out && ring.reverb_out.dry_cut === 4);
  const sampled = sampleTransition(4, [1, 2, 3], () => [0.5, 0.5, 1000, 100, 2000, 200]);
  assert.equal(sampled.band_knots.length, 33);
});

await test('eight-bar filters follow both source clocks and finish before the tail', () => {
  const a: [number, number][] = [
    [0, 100],
    [8, 109],
    [16, 116],
    [18, 118],
  ];
  const b: [number, number][] = [
    [0, 2],
    [8, 9],
    [16, 18],
    [18, 20],
  ];
  for (const style of ['filter_sweep', 'filter_expansion'] as const) {
    const plan = buildEightBarFilter(style, 18, 16, a, b);
    assertCurveKnots({ duration: 18, ...plan });
    const expansion = style === 'filter_expansion';
    const [lp, hp, blp, bhp] = cutoffsAt(plan.filter_knots, 8);
    const near = (v: number, w: number) => assert.ok(Math.abs(v - w) < 1e-6);
    near(lp, expansion ? 20 + 19980 * (7 / 8) ** 2 : 200 + 19800 * (7 / 16) ** 2);
    near(hp, expansion ? 110 : OPEN_HP);
    near(blp, expansion ? 1000 + 19000 * Math.sqrt(7 / 12) : 1200 + 18800 * (7 / 16) ** 4);
    near(bhp, expansion ? 1000 : 10 + 19990 * (9 / 16) ** 2);
    const noTail = buildEightBarFilter(style, 16, 16, a, b);
    assert.deepEqual(plan.filter_knots.slice(0, -1), noTail.filter_knots);
    assert.deepEqual(plan.band_knots.slice(0, -1), noTail.band_knots);
    if (expansion) {
      // A reaches 50% before B. Each deck must finish its own bass sweep at 75%.
      const aHalf = cutoffsAt(plan.filter_knots, (8 * 8) / 9);
      const aSwap = cutoffsAt(plan.filter_knots, 8 + (3 * 8) / 7);
      const bHalf = cutoffsAt(plan.filter_knots, 8 + 8 / 9);
      const bSwap = cutoffsAt(plan.filter_knots, 8 + (5 * 8) / 9);
      near(aHalf[0], 20000);
      near(aHalf[1], 20);
      near(aSwap[0], 5015);
      near(aSwap[1], 200);
      near(bHalf[3], 1000);
      near(bSwap[2], 20000);
      near(bSwap[3], 20);
    }
    near(bandGains(plan.band_knots, 0.15)[3]!, 0.5);
    near(bandGains(plan.band_knots, 15.7)[0]!, 1);
    near(bandGains(plan.band_knots, 15.85)[0]!, 0.5);
    near(bandGains(plan.band_knots, 16)[0]!, 0);
    assert.deepEqual(
      plan.filter_knots.at(-1),
      expansion ? [18, 20, 200, 20000, 20] : [18, 200, 10, 20000, 10],
    );
  }
});

await test('harmonic match enables filter_expansion while semitone clash selects filter_sweep', () => {
  const aMatch = analysis(0.5, 0);
  const bMatch = softBeat(analysis(0.5, 0));
  const exp = planMix(aMatch, bMatch, 0);
  assert.ok(exp && exp.style === 'filter_expansion');
  assertCurveKnots(exp);

  const aClash = analysis(0.5, 0);
  const bClash = softBeat(analysis(0.5, 1));
  const swp = planMix(aClash, bClash, 0);
  assert.ok(swp && swp.style === 'filter_sweep');
  assertCurveKnots(swp);

  // A beat strong enough to trade the bass takes priority over a matching key.
  assert.equal(planMix(aMatch, analysis(0.5, 0), 0)?.style, 'exchange');
});

await test('expansion follows the circle of fifths rather than the exact notes', () => {
  // The notes of a major scale, weighted towards its triad.
  const scale = (tonic: number) => {
    const track = analysis();
    const weights = [2, 0, 1, 0, 1.5, 0.5, 0, 1.8, 0, 1, 0, 0.5];
    const norm = Math.hypot(...weights);
    track.chroma = track.chroma.map(() =>
      weights.map((_, i) => weights[(i - tonic + 12) % 12]! / norm),
    );
    return track;
  };
  for (const [tonic, style] of [
    [7, 'filter_expansion'],
    [5, 'filter_expansion'],
    [2, 'filter_sweep'],
    [6, 'filter_sweep'],
  ] as const)
    assert.equal(planMix(scale(0), softBeat(scale(tonic)), 0)?.style, style);
});

await test('phrase filters may cover voices in standard, but never expand over a shared bar', () => {
  const a = analysis();
  const b = analysis();
  a.vocal_ratio.fill(1);
  b.vocal_ratio.fill(1);
  assert.equal(planMix(a, b, 0, 'conservative'), null);
  assert.equal(planMix(a, b, 0, 'standard')?.style, 'filter_sweep');
});

await test('simultaneous pitch changes penalize expansion even with matching mean chroma', () => {
  const a = analysis();
  const b = softBeat(analysis());
  const other = analysis(0.5, 3).chroma[0]!;
  for (const track of [a, b]) {
    track.chroma = track.chroma.map((row, i) => (i % 2 ? other : row));
  }
  const busy = planMix(a, b, 0);
  assert.ok(busy && busy.style !== 'filter_expansion');
  // Keep the same average pitch profile, without the moving second part.
  b.chroma = b.chroma.map(() => a.chroma[0]!.map((v, i) => (v + other[i]!) / Math.SQRT2));
  assert.equal(planMix(a, b, 0)?.style, 'filter_expansion');
});

await test('a short sung pickup before the entry bar favors an earlier cue', () => {
  const b = analysis();
  // The bass drop at 20 s is the better landing, eight bars after the pickup.
  b.low_rms.fill(0.01, 0, 200);
  b.anchors = [16, 32, 48].map((time) => ({ time, novelty: 1 }));
  assert.equal(planMix(analysis(), b, 0)?.b_entry, 4);
  b.vocal_ratio.fill(0.8, 0, 4);
  assert.equal(planMix(analysis(), b, 0)?.b_entry, 0);
});

await test('the last second of chroma does not replace the entire outgoing phrase', () => {
  const a = analysis();
  a.chroma[59] = analysis(0.5, 1).chroma[0]!;
  assert.equal(planMix(a, softBeat(analysis()), 0)?.style, 'filter_expansion');
});

await test('a strong shared pulse favors delay over reverb at the same four-bar cue', () => {
  const a = analysis();
  const b = analysis();
  const delay = planMix(a, b, 39);
  assert.equal(delay?.style, 'pop_delay');
  a.pulse.fill(0.05);
  const reverb = planMix(a, b, 39);
  assert.equal(reverb?.style, 'pop_reverb');
  assert.equal(delay?.a_start, reverb?.a_start);
  assert.equal(delay?.b_entry, reverb?.b_entry);
});

await test('a sustained ending is mixed whole, or handed over naturally when too late to mix', () => {
  const a = analysis();
  const b = analysis();
  a.rms.fill(0, 560);
  a.low_rms.fill(0, 560);
  const { plan, rejections } = planMixWithDiagnostics(a, b, 39);
  assert.ok(plan && plan.style === 'filter_sweep');
  assert.equal(plan.clock_a.at(-1)![1], 56);
  assert.ok(rejections.tail_loss! > 0);
  const late = planMix(a, b, 46);
  assert.ok(late && late.style === 'quiet_blend');
  assert.equal(late.a_start, 56);
});

await test('vocals after the dry cut are skipped even if the effect lasts through the line', () => {
  const a = analysis();
  a.vocal_ratio.fill(0.9, 525, 560);
  const { plan, rejections } = planMixWithDiagnostics(a, analysis(), 39);
  assert.ok(rejections.skipped_voice! > 0);
  assert.ok(plan);
  const dry = plan.echo_out?.cut ?? plan.reverb_out?.dry_cut ?? plan.duration;
  assert.ok(sourceAt(plan.clock_a, dry) >= 56 - 2);
});

await test('delay moves the incoming window one bar to align the repeat with the pulse', () => {
  const a = analysis();
  const b = analysis();
  b.anchors = [];
  b.pulse.fill(0);
  b.pulse.fill(1, 70, 76);
  const plan = planMix(a, b, 39);
  assert.equal(plan?.style, 'pop_delay');
  assert.equal(plan?.b_entry, 2);
  assert.equal(plan?.clock_b.at(-1)![1], 10);

  b.vocal_ratio.fill(0.6, 0, 15);
  assert.notEqual(planMix(a, b, 39)?.b_entry, 2);
});

await test('a short instrumental pickup allows a two-bar transition before the first line', () => {
  const b = analysis();
  b.vocal_ratio.fill(0.6, 42);
  const plan = planMix(analysis(), b, 49);
  assert.ok(plan && Math.abs(plan.duration - 4) < 0.01);
  assert.equal(plan.b_entry, 0);
  b.vocal_ratio.fill(0.6);
  assert.equal(planMix(analysis(), b, 49), null);
});

await test('exchange follows a phrase boundary and preserves the decay without a timed treble cut', () => {
  const a = analysis(0.5, 1);
  a.rms.fill(0, 550);
  a.low_rms.fill(0.002, 535);
  a.rms.fill(0.1, 520, 530);
  a.low_rms.fill(0.06, 520, 530);
  a.rms.fill(0.03, 530, 550);
  a.anchors = [{ time: 52, novelty: 2 }];
  a.downbeats = a.downbeats.filter(({ time }) => time <= 52);

  const b = analysis(0.5, 0);
  b.vocal_ratio.fill(0.6, 180);
  const plan = planMix(a, b, 0);
  assert.ok(plan && plan.style === 'exchange');
  const boundary = plan.filter_knots[1]![0];
  assert.equal(sourceAt(plan.clock_a, boundary), 52);
  assert.ok(Math.abs(sourceAt(plan.clock_b, boundary) - 18) < 0.1);
  assert.ok(Math.abs(boundary - plan.handover - 2) < 0.01);
  const [aLow, aMid, aHigh, bLow] = bandGains(plan.band_knots, boundary);
  assert.ok(aLow! < 0.4 && bLow === 1);
  assert.equal(aMid, 1);
  assert.equal(aHigh, 1);
  for (const offset of [-0.5, -0.24, -0.12, -0.08, -0.04, 0.04]) {
    assert.equal(bandGains(plan.band_knots, boundary + offset)[2], 1);
  }
  assert.equal(bandGains(plan.band_knots, boundary + 0.15)[2], 1);
  assert.equal(cutoffsAt(plan.filter_knots, boundary)[0], OPEN_LP);
  assert.ok(cutoffsAt(plan.filter_knots, plan.duration)[0] < 2000);
  const intro = bandGains(plan.band_knots, plan.handover / 2);
  assert.ok(intro[3] === 0 && intro[4]! < intro[5]!);
  assert.ok(plan.clock_a.at(-1)![1] > 53.5);

  a.vocal_ratio.fill(0.6, 513, 520);
  const sung = planMix(a, b, 0);
  assert.ok(sung && sung.style === 'exchange');
  assert.deepEqual(sung.band_knots, plan.band_knots);
  a.vocal_ratio.fill(0);

  // Both styles qualify on the same pulse, but there is no incoming bass to swap.
  b.low_rms.fill(0.0001);
  const sweep = planMix(a, b, 0);
  assert.equal(sweep?.style, 'filter_sweep');
  assert.equal(sweep?.a_start, plan.a_start);
  assert.equal(sweep?.b_entry, plan.b_entry);
  b.low_rms.fill(0.06);
  b.pulse.fill(0.1);
  assert.equal(planMix(a, b, 0)?.style, 'filter_sweep');
});

await test('a sustained sung ending over a long intro closes the highs before fading the lead', () => {
  const a = analysis(0.5, 1);
  a.rms.fill(0.03, 540, 560);
  a.rms.fill(0, 560);
  a.low_rms.fill(0.002, 535);
  a.anchors = [{ time: 54, novelty: 2 }];
  a.downbeats = a.downbeats.filter(({ time }) => time <= 54);
  const b = analysis();
  b.vocal_ratio.fill(0.6, 180);
  const instrumental = planMix(a, b, 0);
  assert.equal(instrumental?.style, 'exchange');
  a.vocal_ratio.fill(0.6, 450, 525);
  const p = planMix(a, b, 0);
  assert.ok(p && p.style === 'progressive_filter');
  assert.equal(p.a_start, instrumental.a_start);
  assert.equal(p.b_entry, instrumental.b_entry);
  assertCurveKnots(p);
  const exit = p.clock_a.at(-2)![0];
  assert.equal(cutoffsAt(p.filter_knots, exit - 10)[0], OPEN_LP);
  assert.ok(cutoffsAt(p.filter_knots, exit - 5)[0] < 2500);
  assert.equal(bandGains(p.band_knots, exit - 5)[1], 1);
  assert.ok(bandGains(p.band_knots, exit)[1]! < 0.2);
  assert.ok(p.filter_knots.every((k, i, knots) => !i || k[1] <= knots[i - 1]![1]));
  assert.equal(planMix(a, b, 0, 'conservative')?.style, 'exchange');
  // Only an already audible line can use the release allowance.
  a.vocal_ratio.fill(0.6, 525, 528);
  assert.equal(planMix(a, b, 0)?.style, 'progressive_filter');
  a.vocal_ratio.fill(0, 490, 520);
  assert.equal(planMix(a, b, 0)?.style, 'exchange');
  a.vocal_ratio.fill(0.6, 490, 520);
  a.vocal_ratio.fill(0, 525, 528);
  b.vocal_ratio.fill(0.7, 70, 130);
  assert.notEqual(planMix(a, b, 0, 'aggressive')?.style, 'progressive_filter');
});

await test('missing downbeats and a missed beat preserve eight bars and the last vocal tail', () => {
  const a = analysis();
  a.anchors = [{ time: 56, novelty: 2 }];
  a.downbeats = a.downbeats.filter(({ time }) => time !== 50 && time !== 54 && time <= 56);
  a.beats = a.beats.filter(({ time }) => time !== 46.5);
  a.vocal_ratio.fill(0.7, 500, 570);
  a.rms.fill(0.025, 561, 588);
  a.rms.fill(0, 588);
  const b = analysis();
  b.downbeats = b.downbeats.filter(({ time }) => time !== 10);
  b.vocal_ratio.fill(0.6, 180);
  const plan = planMix(a, b, 0);
  assert.ok(plan && plan.style === 'exchange');
  assert.ok(Math.abs(plan.a_start - 40) < 0.01);
  assert.ok(Math.abs(plan.b_entry - 2) < 0.01);
  assert.ok(Math.abs(plan.clock_a.at(-1)![1] - 58.8) < 0.01);
  assert.equal(bandGains(plan.band_knots, 17)[1], 1);
});

await test('a fade-out is mixed from its last full phrase, or rings out when too late to mix', () => {
  const a = analysis(0.5, 1);
  for (let i = 510; i < 570; i++) {
    const f = (i - 510) / 60;
    a.rms[i] = 0.1 * 10 ** ((-24 * f) / 20);
    a.low_rms[i] = 0.06 * 10 ** ((-24 * f) / 20);
  }
  a.rms.fill(0.001, 570);
  a.low_rms.fill(0.0005, 570);
  const b = analysis(0.5, 0);
  const plan = planMix(a, b, 0);
  assert.ok(plan && plan.lead_beat);
  assert.equal(plan.clock_a.at(-1)![1], 52);
  const ring = planMix(a, b, 46);
  assert.ok(ring && ring.style === 'smart_ring_out');
  assert.ok(ring.duration >= 2 && ring.duration <= 5);
});

await test('phrases are counted on every section change, not the loudest one', () => {
  const a = longTail();
  // Three changes agree on the count. The stop at the end is far stronger and off it.
  a.anchors = [
    { time: 156, novelty: 1 },
    { time: 188, novelty: 1 },
    { time: 212, novelty: 1 },
    { time: 234, novelty: 9 },
  ];
  // Lost and doubled downbeats must not shift the count either.
  a.downbeats = a.downbeats.filter(({ time }) => time !== 170 && time !== 196);
  a.downbeats.push({ time: 201, probability: 0.6 });
  a.downbeats.sort((x, y) => x.time - y.time);
  const phrases = phraseGrid(a)!.bars.filter((bar) => bar.phrase);
  assert.ok(phrases.length >= 11);
  assert.ok(phrases.every(({ time }) => (time - 140) % 8 === 0));
});

await test('a two-beat bar restarts the bar count', () => {
  const a = longTail();
  a.downbeats = a.downbeats.map((beat) =>
    beat.time > 180 ? { ...beat, time: beat.time + 1 } : beat,
  );
  const { bars } = phraseGrid(a)!;
  assert.ok(bars.some(({ time }) => time === 178) && bars.some(({ time }) => time === 183));
  assert.ok(!bars.some(({ time }) => time === 184));
});

await test('the lead leaves after its last line, even when a much earlier section is clearer', () => {
  const a = longTail();
  a.anchors = [{ time: 204, novelty: 1 }];
  a.vocal_ratio.fill(0.6, 600, 860);
  const plan = planMix(a, analysis(), 150);
  assert.ok(plan);
  assert.ok(plan.clock_a.at(-1)![1] >= 224);
  // The first line is the landing even 48 s into the next track.
  const b = longTail(0);
  b.vocal_ratio.fill(0.6, 480);
  const late = planMix(longTail(), b, 150);
  assert.ok(late && Math.abs(late.clock_b.at(-1)![1] - 48) < 0.1);
});

await test('a phrase read at half tempo still mixes at the counted tempo', () => {
  const a = longTail();
  // From 200 s on, only every other beat is detected.
  a.beats = a.beats.filter(({ time }) => time < 200 || time % 1 === 0);
  const plan = planMix(a, analysis(), 150);
  assert.ok(plan && plan.lead_beat);
  const spanA = plan.clock_a.at(-1)![1] - plan.a_start;
  const spanB = plan.clock_b.at(-1)![1] - plan.b_entry;
  assert.ok(Math.abs(spanA - spanB) < 0.01);
});

await test('half- and double-tempo grids cover the same musical span on both decks', () => {
  for (const [outgoing, incoming] of [
    [0.6, 0.3],
    [0.3, 0.6],
  ] as const) {
    const plan = planMix(analysis(outgoing), softBeat(analysis(incoming)), 0);
    assert.ok(plan && plan.style === 'filter_expansion');
    const spanA = plan.clock_a.at(-1)![1] - plan.a_start;
    const spanB = plan.clock_b.at(-1)![1] - plan.b_entry;
    assert.ok(Math.abs(spanA - spanB) < 0.01);
    assert.ok(Math.abs(spanA - 32 * outgoing) < 0.01);
  }
});

await test('a 16-bar instrumental bass build can win at equal tempo', () => {
  const b = analysis();
  b.low_rms = b.low_rms.map((level, i) => level * Math.min(1, i / 290));
  b.vocal_ratio.fill(0.6, 320);
  const plan = planMix(analysis(), b, 0);
  assert.ok(plan && plan.style === 'long_filter');
  // The filter closes on A as the first line lands, with four bars still to go.
  assert.equal(plan.b_entry, 8);
  assert.equal(plan.clock_b.at(-1)![1], 40);
  assert.equal(sourceAt(plan.clock_b, plan.handover), 32);
  assert.equal(bandGains(plan.band_knots, plan.handover)[0], 0);
});

await test('wide tempo difference selects 16-bar long_filter in standard and rejects in conservative', () => {
  const a = analysis(60 / 100, 1);
  const b = analysis(60 / 124, 0);
  assert.equal(planMix(a, b, 0, 'conservative'), null);
  const plan = planMix(a, b, 0, 'standard');
  assert.ok(plan && plan.style === 'long_filter');
  assert.ok(plan.duration > 20);
  // The glide spans the whole phrase, so the outgoing deck passes halfway at the middle tempo.
  const middle = plan.clock_a.find(([t]) => t >= plan.duration / 2)![0];
  assert.ok(Math.abs(clockRate(plan.clock_a, middle) - 1.12) < 0.01);
  const landing = sourceAt(plan.clock_b, plan.handover) - plan.b_entry;
  assert.ok(Math.abs(landing - (48 * 60) / 124) < 1e-6);
});

await test('aggressive relaxes vocal limits while standard enforces them and falls back to quiet_blend', () => {
  const a = analysis();
  const b = analysis();
  a.vocal_ratio.fill(1);
  b.vocal_ratio.fill(1);
  // Eight seconds of singing before the first beat would be lost.
  b.beats = b.beats.slice(16);
  b.downbeats = b.downbeats.slice(4);
  assert.equal(planMix(a, b, 0, 'conservative'), null);
  assert.equal(planMix(a, b, 0, 'standard'), null);
  const agg = planMix(a, b, 0, 'aggressive');
  assert.ok(agg);
  assert.equal(agg.lead_body, false);

  const fadingA = analysis();
  fadingA.rms.fill(0.015, 575, 595);
  fadingA.rms.fill(0, 595);
  const qB = analysis();
  qB.rms.fill(0, 0, 15);
  const quiet = quietBlend(fadingA, qB, 0);
  assert.ok(quiet && quiet.style === 'quiet_blend');
  assert.ok(Math.abs(quiet.b_entry - 1.4) < 0.05);
});

await test('expansion brings in the first line on its bass swap, over the last hit', () => {
  // The outgoing track stops on a hit at 52 s and rings out.
  const a = analysis();
  for (let i = 520; i < 600; i++) {
    a.rms[i] = 0.02 * 10 ** (-(i - 520) / 40);
    a.low_rms[i] = 0;
  }
  const b = analysis();
  b.vocal_ratio.fill(1, 240);
  const plan = planMix(a, b, 0);
  assert.equal(plan?.style, 'filter_expansion');
  assert.ok(Math.abs(sourceAt(plan.clock_a, plan.handover) - 52) < 1e-6);
  assert.ok(Math.abs(sourceAt(plan.clock_b, plan.handover) - 24) < 1e-6);
  assert.ok(Math.abs(plan.clock_a.at(-1)![1] - 56) < 1e-6);

  // Without two bars left to ring, the exchange still ends on the first line.
  a.end = 55;
  const short = planMix(a, b, 0);
  assert.equal(short?.style, 'exchange');
});

await test('only an eight-bar sweep in standard may skip a few lines', () => {
  // The next track sings from the start but its beat begins `skipped` seconds in.
  const skipping = (skipped: number) => {
    const b = analysis();
    b.vocal_ratio.fill(1, 0, 100);
    b.beats = b.beats.filter(({ time }) => time >= skipped);
    b.downbeats = b.downbeats.filter(({ time }) => time >= skipped);
    return b;
  };
  const plan = planMix(analysis(), skipping(4), 0);
  assert.equal(plan?.style, 'filter_sweep');
  assert.equal(plan.b_entry, 4);
  assert.equal(planMix(analysis(), skipping(4), 0, 'conservative'), null);
  assert.equal(planMix(analysis(), skipping(8), 0), null);
});

await test('aggressive skips singing to stay on the beat where standard rings out', () => {
  const a = analysis();
  for (let i = 540; i < 580; i++) a.rms[i] = 0.1 * 10 ** ((-24 * (i - 540)) / 40 / 20);
  a.rms.fill(0, 580);
  // Eight seconds of singing come before the first beat.
  const b = analysis();
  b.vocal_ratio.fill(1, 20, 100);
  b.beats = b.beats.slice(20);
  b.downbeats = b.downbeats.slice(5);
  assert.equal(planMix(a, b, 0)?.style, 'smart_ring_out');
  const plan = planMix(a, b, 0, 'aggressive');
  assert.ok(plan && plan.style !== 'smart_ring_out');
  assert.ok(plan.b_entry >= 10);
});

await test('incoming_gain matches RMS ratio with -6 dB floor and no boost', () => {
  const a = analysis();
  const b = analysis();
  b.rms.fill(0.4);
  const quiet = planMix(a, b, 0);
  assert.ok(quiet && Math.abs(quiet.incoming_gain - 0.5) < 0.02);

  b.rms.fill(0.05);
  const noBoost = planMix(a, b, 0);
  assert.ok(noBoost && noBoost.incoming_gain === 1);
});

await test('diagnostics report candidate count and rejection reasons', () => {
  const a = analysis();
  const b = analysis();
  a.vocal_ratio.fill(1);
  b.vocal_ratio.fill(1);
  const diag = planMixWithDiagnostics(a, b, 0, 'conservative');
  assert.equal(diag.plan, null);
  assert.ok(diag.candidateCount > 0);
  assert.ok((diag.rejections['skipped_voice'] ?? 0) + (diag.rejections['masked_voice'] ?? 0) > 0);
});

await test('late seek shortens or cancels plan within 4 seconds', () => {
  const a = analysis();
  const b = analysis();
  const plan = planMix(a, b, 57, 'aggressive');
  assert.ok(plan === null || plan.a_start >= 61 === false);
  assert.equal(planMix(a, b, 56, 'standard'), null);
});

function clockRate(clock: MixPlan['clock_a'], at: number) {
  return (sourceAt(clock, at + 0.05) - sourceAt(clock, at - 0.05)) / 0.1;
}

await test('filter sweep glides through the midpoint with both decks in phase', () => {
  const a = { ...analysis(60 / 128, 1), anchors: [{ time: 54.375, novelty: 1 }] };
  const b = { ...analysis(60 / 120, 0), anchors: [{ time: 4, novelty: 1 }] };
  const plan = planMix(a, b, 0, 'standard');
  assert.ok(plan && plan.style === 'filter_sweep');
  // The 128 -> 120 BPM ramp is linear in beat phase. Every bar must be an
  // explicit point on both clocks, including the end of the fitted phrase.
  for (let bar = 1; bar <= 8; bar++) {
    const index = plan.clock_a.findIndex(
      ([, s]) => Math.abs(s - plan.a_start - (bar * 4 * 60) / 128) < 1e-7,
    );
    assert.ok(index > 0);
    const [t, s]: [number, number] = plan.clock_b[index]!;
    assert.equal(t, plan.clock_a[index]![0]);
    assert.ok(Math.abs(s - plan.b_entry - bar * 2) < 1e-7);
    assert.ok(Math.abs(t - 240 * Math.log(128 / (128 - bar))) < 1e-7);
  }
  for (let i = 0; i < plan.clock_a.length; i++) {
    const x: [number, number] = plan.clock_a[i]!;
    const y: [number, number] = plan.clock_b[i]!;
    assert.ok(
      Math.abs((x[1] - plan.a_start) / (60 / 128) - (y[1] - plan.b_entry) / (60 / 120)) < 1e-8,
    );
  }
  const [p, q] = plan.clock_b.slice(-2) as [[number, number], [number, number]];
  const middle = plan.duration / 2;
  const leadRate = sourceAt(plan.clock_a, middle + 0.5) - sourceAt(plan.clock_a, middle - 0.5);
  assert.ok(leadRate > 0.96 && leadRate < 0.97);
  const finalRate = (q[1] - p[1]) / (q[0] - p[0]);
  assert.ok(Math.abs(finalRate - 1) < 0.02);
});

await test('exchange keeps most of the tempo change for the last four beats', () => {
  const a = analysis(0.5, 1);
  a.rms.fill(0, 550);
  a.low_rms.fill(0.002, 535);
  a.rms.fill(0.03, 530, 550);
  a.anchors = [{ time: 52, novelty: 2 }];
  const b = analysis(0.55);
  b.vocal_ratio.fill(0.6, 198);
  const p = planMix(a, b, 0);
  assert.ok(p && p.style === 'exchange');
  assert.ok(clockRate(p.clock_a, p.handover) > 0.96);
  assert.ok(Math.abs(clockRate(p.clock_b, p.handover + 3) - 1) < 0.001);
});

await test('delay and reverb hold the lead then restore the incoming tempo at their own cuts', () => {
  const a = analysis();
  const b = analysis(0.55);
  const delay = planMix(a, b, 39);
  a.pulse.fill(0.05);
  const reverb = planMix(a, b, 39);
  assert.ok(delay && delay.style === 'pop_delay');
  assert.ok(reverb && reverb.style === 'pop_reverb');
  for (const p of [delay, reverb]) {
    assert.ok(Math.abs(clockRate(p.clock_a, 2) - 1) < 0.001);
    assert.ok(Math.abs(clockRate(p.clock_b, p.handover) - 1) < 0.001);
  }
  assert.ok(clockRate(delay.clock_a, 4) < clockRate(reverb.clock_a, 4) - 0.02);
});

await test('a sung outro can push the glide past the exit without losing beat phase', () => {
  const a = analysis(0.5, 1);
  a.vocal_ratio.fill(0.6, 400, 570);
  a.rms.fill(0.025, 561, 588);
  a.rms.fill(0, 588);
  a.anchors = [{ time: 56, novelty: 2 }];
  a.downbeats = a.downbeats.filter(({ time }) => time <= 56);
  const b = analysis(0.55);
  b.pulse.fill(0.2);
  const p = planMix(a, b, 0);
  assert.ok(p && p.style === 'filter_sweep');
  assert.ok(Math.abs(clockRate(p.clock_a, 56 - p.a_start) - 1) < 0.001);
  assert.ok(Math.abs(clockRate(p.clock_b, p.duration - 0.05) - 1) < 0.001);
  for (const [t, source] of p.clock_a) {
    assert.ok(Math.abs(sourceAt(p.clock_b, t) - p.b_entry - 1.1 * (source - p.a_start)) < 1e-8);
  }
});

await test('filter expansion restores incoming speed before an early vocal', () => {
  const b = softBeat(analysis(0.55));
  b.vocal_ratio.fill(0.6, 140);
  const p = planMix(analysis(), b, 0);
  assert.ok(p && p.style === 'filter_expansion');
  // The bass swap ends after six of the eight incoming bars, even under a glide.
  assert.ok(Math.abs(sourceAt(p.clock_b, p.handover) - p.b_entry - 24 * 0.55) < 1e-6);
  const first = p.clock_b.find(([, source]) => source >= 14)!;
  assert.ok(Math.abs(clockRate(p.clock_b, first[0]) - 1) < 0.001);
});

await test('stopped-tail phantom downbeat is rejected and preceding cadence beat is recovered', () => {
  const a = analysis(0.5, 1);
  // Backing stops on beat 3 (53.0s) with low-end drop, leaving a phantom downbeat at 54.0s in decay.
  a.rms.fill(0.025, 531, 555);
  a.rms.fill(0, 555);
  a.low_rms.fill(0.001, 531);
  a.anchors = [{ time: 54, novelty: 3 }];
  const b = analysis(0.5, 0);
  b.vocal_ratio.fill(0.6, 180);
  const p = planMix(a, b, 0);
  assert.ok(p && p.style === 'exchange');
  const boundary = p.filter_knots[1]![0];
  assert.ok(Math.abs(sourceAt(p.clock_a, boundary) - 53) < 0.05);
  assert.ok(Math.abs(sourceAt(p.clock_b, boundary) - 18) < 0.1);
});

await test('pop_reverb keeps full dry energy feeding the send until dry_cut', () => {
  const rev = buildPopReverb(8, 5.76);
  assert.ok(rev.reverb_out);
  assert.equal(bandGains(rev.band_knots, rev.reverb_out.send_end)[0], 1);
  assert.equal(bandGains(rev.band_knots, rev.reverb_out.dry_cut)[0], 1);
  assert.equal(bandGains(rev.band_knots, 8)[0], 0);
});

await test('low-pulse ambient pairs skip beat-matching and fall back to smart_ring_out', () => {
  const a = analysis(0.5, 1);
  const b = analysis(0.5, 0);
  a.pulse.fill(0.1);
  b.pulse.fill(0.1);
  for (let i = 540; i < 580; i++) {
    a.rms[i] = 0.1 * 10 ** ((-24 * (i - 540)) / 40 / 20);
  }
  a.rms.fill(0, 580);
  const diag = planMixWithDiagnostics(a, b, 0, 'standard');
  assert.ok((diag.rejections.low_pulse ?? 0) > 0);
  assert.equal(diag.plan?.style, 'smart_ring_out');
});

await test('cold sustained ending rejects early dry-cut reverb in favor of full-dry 4-bar sweep', () => {
  const a = analysis(0.5, 1);
  // Sustained full-energy ending until 56.0s then abrupt cold stop, with brief vocal at 49.0s.
  a.rms.fill(0, 560);
  a.low_rms.fill(0, 560);
  a.vocal_ratio.fill(0.4, 490, 494);
  a.anchors = [{ time: 56, novelty: 2 }];
  const b = analysis(0.5, 0);
  // 4-bar light instrumental intro (0..8s, audible groove without bass), then vocal + bass drop at 8s.
  b.rms.fill(0.05, 0, 80);
  b.low_rms.fill(0.006, 0, 80);
  b.vocal_ratio.fill(0.6, 80);
  const p = planMix(a, b, 0, 'standard');
  assert.ok(p && p.style === 'filter_sweep');
  assert.ok(Math.abs(p.clock_a.at(-1)![1] - 56) < 0.05);
  assert.ok(Math.abs(p.b_entry - 0) < 0.05);
  assert.equal(p.reverb_out, undefined);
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
await test('the coordinator replans after Atmos fallback and revokes an expired spatial cue', async () => {
  let spatialNext = true;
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
          spatial_next: spatialNext,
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
  spatialNext = false;
  coordinator.refresh();
  await new Promise<void>((done) => setImmediate(done));
  assert.ok(Array.isArray((calls[1] as { clock_a?: unknown })?.clock_a));
  spatialNext = true;
  position = 57;
  coordinator.refresh();
  await new Promise<void>((done) => setImmediate(done));
  assert.deepEqual(calls[2], { session: 1, token: 'next', spatial: null });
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
  await assert.rejects(
    analyzer['request']('bad', 0, 12, 'head', signal),
    /无法读取自动混音进程回包/,
  );
  await assert.rejects(
    analyzer['request']('oversized', 0, 12, 'head', signal),
    /自动混音进程回包过长/,
  );
  await assert.rejects(
    analyzer['request']('device-lost', 0, 12, 'head', signal),
    /DirectML device removed/,
  );
  assert.deepEqual(await analyzer['request']('good', 0, 12, 'head', signal), result);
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
        track.beats = track.beats.slice(16);
        track.downbeats = track.downbeats.slice(4);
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
