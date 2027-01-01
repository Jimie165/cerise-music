import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { registerHooks, syncBuiltinESMExports } from 'node:module';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import fsPromises from 'node:fs/promises';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import type { PendingAudio } from '@main/online/audio-cache.js';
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
const { needsFullVocals, planMix, planMixWithDiagnostics, planSpatialMix, quietBlend } =
  await import('@main/automix/planner.js');
const { phraseGrid } = await import('@main/automix/phrases.js');
const { analysisLeadSeconds, MixAnalyzer, MODEL_HASHES } =
  await import('@main/automix/analyzer.js');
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
  phraseTime,
  sampleTransition,
} = await import('@main/automix/styles.js');
const { AudioFileCache } = await import('@main/online/audio-cache.js');
await mkdir(resolve('build'), { recursive: true });

function analysis(period = 0.5, chromaIndex = 0): TrackAnalysis {
  const bar = 4 * period;
  const chord = Array.from({ length: 12 }, (_, i) => (i === chromaIndex ? 1 : 0));
  return {
    version: 8,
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

await test('style builders hand over the highs and time their effects around the cut', () => {
  const duration = 12;
  const sweep = buildFilterSweep(duration);
  const long = buildFilterSweep(duration, { activeStart: 0.25, activeEnd: 0.75 });
  const tail = buildFilterSweep(duration, { tailStart: 9.5 });
  const delay = buildPopDelay(duration, 8, 0.5);
  const reverb = buildPopReverb(duration, 8.64);
  const ring = buildSmartRingOut(4, { reverb: true });
  for (const s of [sweep, long, tail, delay, reverb]) {
    assertCurveKnots({ duration, ...s });
  }
  assertCurveKnots({ duration: 4, ...ring });
  assert.equal(long.style, 'long_filter');
  // Halfway, the highs of both decks are held back, and only the lead keeps its bass.
  const [aLpMid, aHpMid, bLpMid, bHpMid] = cutoffsAt(sweep.filter_knots, 6);
  assert.ok(aLpMid < OPEN_LP / 2 && aHpMid === OPEN_HP && bLpMid < OPEN_LP / 2 && bHpMid > 200);
  // By the tail, the next track is fully open over a darkened lead.
  const [tALp, , tBLp, tBHp] = cutoffsAt(tail.filter_knots, 9.5);
  assert.ok(tALp < OPEN_LP / 2 && tBLp > 20000 && tBHp < 20);
  // The echo catches the last beat before the cut and dies away.
  const echo = delay.echo_out;
  assert.ok(echo && echo.cut === 8 && echo.delay === 0.5);
  assert.ok(Math.abs(echo.cut - echo.start - echo.delay) < 1e-9);
  assert.ok(echo.feedback > 0 && echo.feedback < 1);
  assert.ok(reverb.reverb_out && reverb.reverb_out.dry_cut < duration);
  assert.ok(ring.reverb_out && ring.reverb_out.dry_cut === 4);
  // Requested times are kept exactly.
  const sampled = sampleTransition(4, [1.01, 2.02, 3.03], () => [0.5, 0.5, 1000, 100, 2000, 200]);
  assertCurveKnots({ duration: 4, ...sampled });
  for (const time of [1.01, 2.02, 3.03]) assert.ok(sampled.band_knots.some(([t]) => t === time));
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
  const steady: [number, number][] = [
    [0, 0],
    [16, 16],
    [18, 18],
  ];
  const steps = Array.from({ length: 65 }, (_, i) => i / 64);
  for (const style of ['filter_sweep', 'filter_expansion'] as const) {
    const plan = buildEightBarFilter(style, 18, 16, a, b);
    assertCurveKnots({ duration: 18, ...plan });

    // Each deck reaches a cutoff at the same point of its own phrase, whatever its tempo does.
    const even = buildEightBarFilter(style, 18, 16, steady, steady);
    const same = (v: number, w: number) => assert.ok(Math.abs(Math.log2(v / w)) < 0.1, `${v} ${w}`);
    // The steepest part of a ramp falls between knots, so both ends of the phrase are left out.
    for (const u of steps.filter((step) => step >= 0.1 && step <= 0.9)) {
      const [lp, hp] = cutoffsAt(plan.filter_knots, phraseTime(a, 16, u));
      const [, , blp, bhp] = cutoffsAt(plan.filter_knots, phraseTime(b, 16, u));
      const expected = cutoffsAt(even.filter_knots, u * 16);
      same(lp, expected[0]);
      same(hp, expected[1]);
      same(blp, expected[2]);
      same(bhp, expected[3]);
    }

    // The lead only closes while the next track only opens, each from one end to the other.
    const curve = steps.map((u) => cutoffsAt(plan.filter_knots, u * 16));
    for (const [i, [lp, hp, blp, bhp]] of curve.entries()) {
      if (!i) continue;
      const [lastLp, lastHp, lastBlp, lastBhp] = curve[i - 1]!;
      assert.ok(lp <= lastLp && hp >= lastHp && blp >= lastBlp && bhp <= lastBhp);
    }
    const [first, last] = [curve[0]!, curve.at(-1)!];
    assert.ok(first[0] >= 18000 && first[1] <= 20 && first[2] < 2000 && first[3] > 500);
    assert.ok(last[0] < 1000 && last[2] >= 18000 && last[3] <= 20);

    if (style === 'filter_expansion') {
      // The lead stays untouched for half its phrase. At three quarters of its own, each deck has
      // finished trading the bass.
      const [halfLp, halfHp] = cutoffsAt(plan.filter_knots, phraseTime(a, 16, 0.5));
      assert.ok(halfLp >= 18000 && halfHp <= 20);
      assert.ok(cutoffsAt(plan.filter_knots, phraseTime(a, 16, 0.75))[1] > 100);
      assert.ok(cutoffsAt(plan.filter_knots, phraseTime(b, 16, 0.75))[3] <= 20);
      assert.ok(cutoffsAt(plan.filter_knots, phraseTime(b, 16, 0.5))[3] > 500);
    }

    // The levels only change at the edges of the phrase, and the lead is silent in the tail.
    for (const time of [1, 8, 15])
      assert.deepEqual(bandGains(plan.band_knots, time), [1, 1, 1, 1, 1, 1]);
    for (const time of [16, 17, 18])
      assert.deepEqual(bandGains(plan.band_knots, time), [0, 0, 0, 1, 1, 1]);
    assert.deepEqual(plan.filter_knots.at(-1)!.slice(1), plan.filter_knots.at(-2)!.slice(1));
    const noTail = buildEightBarFilter(style, 16, 16, a, b);
    assert.deepEqual(plan.filter_knots.slice(0, -1), noTail.filter_knots);
    assert.deepEqual(plan.band_knots.slice(0, -1), noTail.band_knots);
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
  assert.equal(plan.announce, plan.duration / 2);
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

await test('an ending is counted from the first bar of its song', () => {
  const a = longTail();
  // On its own, the ending suggests lines four seconds off.
  a.anchors = [156, 172, 188, 204].map((time) => ({ time: time + 4, novelty: 1 }));
  assert.ok(phraseGrid(a)!.bars.every(({ time, phrase }) => phrase === (time % 8 === 0)));
  a.anchors = a.anchors.map(({ time }) => ({ time: time + 2, novelty: 1 }));
  assert.ok(phraseGrid(a)!.bars.every(({ time, phrase }) => phrase === (time % 8 === 2)));

  const beats = (step: number) =>
    Array.from({ length: 140 / step }, (_, i) => ({ time: i * step, probability: 0.99 }));
  a.beats.unshift(...beats(0.5));
  // Four misplaced downbeats are a slip of the detector, not a change in the music.
  a.downbeats.unshift(
    ...beats(2).map((beat) =>
      beat.time >= 60 && beat.time < 68 ? { ...beat, time: beat.time + 1 } : beat,
    ),
  );
  const { bars, counted } = phraseGrid(a, true)!;
  assert.ok(counted && bars[0]!.time >= a.start);
  assert.ok(bars.every(({ time, phrase }) => phrase === (time % 8 === 0)));
  const plan = planMix(a, analysis(), 150);
  assert.ok(plan && Math.abs(sourceAt(plan.clock_a, plan.duration) % 8) < 0.1);

  // The count is lost over a long passage without beats.
  a.beats = a.beats.filter(({ time }) => time < 80 || time > 100);
  assert.equal(phraseGrid(a, true)!.counted, false);
});

await test('a short bar near the end moves the counted lines onto its downbeats', () => {
  const a = longTail();
  const beats = (step: number) =>
    Array.from({ length: 140 / step }, (_, i) => ({ time: i * step, probability: 0.99 }));
  a.beats.unshift(...beats(0.5));
  a.downbeats.unshift(...beats(2));
  a.downbeats = a.downbeats
    .map((beat) => (beat.time >= 226 ? { ...beat, time: beat.time + 1 } : beat))
    .filter(({ time }) => time <= 236);
  const lines = phraseGrid(a, true)!.bars.filter(({ phrase }) => phrase);
  assert.deepEqual(
    lines.slice(-3).map(({ time }) => time),
    [216, 224, 233],
  );
});

await test('stray beats do not pull the count off a steady ending', () => {
  const a = longTail();
  // Two beats read ever later and one missed, then the steady beat again.
  const late = new Map([
    [228.5, 0.11],
    [229, 0.22],
  ]);
  a.beats = a.beats
    .filter(({ time }) => time !== 229.5)
    .map((beat) => ({ ...beat, time: beat.time + (late.get(beat.time) ?? 0) }));
  const plan = planMix(a, analysis(), 150);
  assert.ok(plan && Math.abs(plan.a_start - 222) < 0.1);
});

await test('a closing hit after a short bar keeps the exit on the beat of the ending', () => {
  const a = longTail();
  const beats = (step: number) =>
    Array.from({ length: 140 / step }, (_, i) => ({ time: i * step, probability: 0.99 }));
  a.beats.unshift(...beats(0.5));
  a.downbeats.unshift(...beats(2));
  // Two beats go missing at 226 s, and everything stops on the downbeat at 231 s.
  a.downbeats = a.downbeats
    .map((beat) => (beat.time >= 226 ? { ...beat, time: beat.time + 1 } : beat))
    .filter(({ time }) => time <= 231);
  a.beats = a.beats.filter(({ time }) => time <= 232);
  a.rms.fill(0.02, 912, 940).fill(0, 940);
  a.low_rms.fill(0, 912);
  assert.ok(phraseGrid(a, true)!.counted);
  for (const mode of ['standard', 'aggressive'] as const) {
    const plan = planMix(a, analysis(), 150, mode);
    assert.ok(plan);
    // Eight bars up to the hit. The bars counted from the start would begin on an even second.
    assert.ok(Math.abs(plan.a_start - 215) < 0.1);
  }
});

await test('only aggressive skips a verse to open on the chorus', () => {
  const b = longTail(0);
  // Sung from the first bar at half level, until everything comes in at 40 s.
  b.vocal_ratio.fill(0.6);
  b.rms.fill(0.05, 0, 400);
  b.anchors = [{ time: 40, novelty: 1 }];
  const landing = (mode: 'standard' | 'aggressive') => {
    const plan = planMix(longTail(), b, 150, mode);
    return plan ? sourceAt(plan.clock_b, plan.duration) : 0;
  };
  assert.ok(Math.abs(landing('aggressive') - 40) < 0.1);
  assert.ok(landing('standard') < 30);

  // A chorus this late would skip too much.
  b.rms.fill(0.05, 0, 560);
  b.anchors = [{ time: 56, novelty: 1 }];
  assert.ok(landing('aggressive') < 50);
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

await test('a late seek shortens or cancels the plan, leaving four seconds to install it', () => {
  const planAt = (position: number, mode: 'conservative' | 'standard' | 'aggressive') =>
    planMix(analysis(), analysis(), position, mode);
  for (const mode of ['conservative', 'standard', 'aggressive'] as const) {
    for (let position = 40; position <= 60; position++) {
      const plan = planAt(position, mode);
      if (!plan) continue;
      assert.ok(plan.a_start >= position + 4, `${mode} at ${position}: ${plan.a_start}`);
      assert.ok(plan.clock_a.at(-1)![1] <= 60);
    }
  }
  const [early, late] = [planAt(40, 'aggressive'), planAt(55, 'aggressive')];
  assert.ok(early && late && late.duration < early.duration);
  assert.equal(planAt(57, 'aggressive'), null);
  assert.equal(planAt(56, 'standard'), null);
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

await test('a song that speeds up through its intro still meets every beat of the lead', () => {
  const a = analysis();
  const b = softBeat(analysis(0.5, 1));
  // Each beat is slightly shorter than the last, ten percent over eight bars.
  const warp = (time: number) => time * 1.1 - (time * time) / 640;
  for (const list of [b.beats, b.downbeats, b.anchors])
    for (const item of list) item.time = warp(item.time);
  b.beats = b.beats.filter(({ time }) => time < 34);
  b.downbeats = b.downbeats.filter(({ time }) => time < 34);
  const plan = planMix(a, b, 0);
  assert.equal(plan?.style, 'filter_sweep');
  const output = (clock: [number, number][], source: number) =>
    sourceAt(
      clock.map(([t, at]) => [at, t]),
      source,
    );
  const end = plan.clock_a.at(-1)![1];
  const lead = a.beats.filter(({ time }) => time >= plan.a_start && time <= end);
  const next = b.beats.map(({ time }) => output(plan.clock_b, time));
  assert.equal(lead.length, 33);
  for (const { time } of lead) {
    const at = output(plan.clock_a, time);
    assert.ok(Math.min(...next.map((t) => Math.abs(t - at))) < 0.005);
  }
  // The next track ends the mix at its own speed.
  const [before, last] = plan.clock_b.slice(-2) as [[number, number], [number, number]];
  assert.ok(Math.abs((last[1] - before[1]) / (last[0] - before[0]) - 1) < 0.01);
});

await test('a rise to full bass is a landing even off the phrase count', () => {
  const b = softBeat(analysis());
  b.anchors = [16, 32, 48].map((time) => ({ time, novelty: 1 }));
  b.low_rms.fill(0.02, 0, 180);
  b.low_rms.fill(0.035, 180, 220);
  const plan = planMix(analysis(), b, 0);
  assert.ok(plan);
  assert.ok(Math.abs(plan.clock_b.at(-1)![1] - 22) < 0.1);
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
  // A's own fade must not lower B.
  assert.equal(diag.plan?.incoming_gain, 1);
  assert.equal(diag.plan?.announce, diag.plan.duration / 2);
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
  const key = cache.key('https://example.test/private-token', 'high', false, 'v1');
  const file = await cache.store(
    key,
    8,
    4,
    (i) => Promise.resolve(Buffer.from(i === 0 ? 'abcd' : 'efgh')),
    signal,
  );
  assert.equal((await readFile(file)).toString(), 'abcdefgh');
  assert.equal(await cache.find(key, 8, Buffer.from('xxxx')), null);
  assert.notEqual(key, cache.key('https://example.test/private-token', 'high', false, 'v2'));
  cache.release(file);
  const otherKey = cache.key('other', 'high', false, 'v1');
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
await test('stable audio keys reopen complete streams offline and reject damaged files', async (t) => {
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/audio-offline-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const key = cache.key('online://qq/42', 'high', false, 'alice');
  assert.notEqual(key, cache.key('online://qq/42', 'high', true, 'alice'));
  assert.notEqual(key, cache.key('online://qq/42', 'high', false, 'bob'));
  assert.notEqual(key, cache.key('online://qq/42', 'lossless', false, 'alice'));
  const spec = {
    url: 'https://cdn.example/42.mp4?token=secret',
    referer: '',
    quality: 'high',
    mediaType: 'audio/mp4' as const,
    loudness: { lufs: -16, peak: 0.8 },
  };
  let reads = 0;
  t.mock.method(globalThis, 'fetch', () => {
    reads++;
    return Promise.resolve(
      new Response('abcd', { headers: { 'Content-Length': '4', etag: 'v1' } }),
    );
  });
  const original = await new AudioStream(
    spec,
    () => Promise.resolve(spec),
    undefined,
    cache,
    key,
  ).open();
  const path = await original.materialize();
  assert.ok(original.needsQualityCheck('dolbyAudio', 0, true));
  assert.ok(!original.needsQualityCheck('high', 0, true));
  const version = original.version;
  original.close();
  assert.ok(!(await readFile(path + '.json', 'utf8')).includes('secret'));
  const reopened = await AudioStream.fromCache(new AudioFileCache(directory), key);
  assert.ok(reopened);
  assert.equal(reopened.version, version);
  assert.equal(reopened.file, '42.mp4');
  assert.equal(reopened.mediaType, spec.mediaType);
  assert.deepEqual(reopened.loudness, spec.loudness);
  assert.equal((await reopened.read(0)).toString(), 'abcd');
  reopened.close();
  assert.equal(reads, 1);
  await writeFile(path, 'xxxx');
  assert.equal(await AudioStream.fromCache(cache, key), null);
  assert.deepEqual(await readdir(directory), []);
});

await test('quality checks persist across restarts without expiring the cached audio', async (t) => {
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/audio-refresh-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(new Response('abcd', { headers: { 'Content-Length': '4' } })),
  );
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const day = 24 * 60 * 60 * 1000;
  for (const quality of ['lossless', 'MP3 · 320 kbps', 'MP3 · 128 kbps', 'AAC · 96 kbps']) {
    const key = cache.key('online://qq/' + quality, 'hires', false, 'alice');
    const spec = { url: 'https://cdn.test/42', quality, referer: '' };
    const stream = await new AudioStream(
      spec,
      () => Promise.resolve(spec),
      undefined,
      cache,
      key,
    ).open();
    const path = await stream.materialize();
    stream.close();
    for (const days of [1, 3, 7, 7]) {
      const saved = await AudioStream.fromCache(new AudioFileCache(directory), key);
      assert.ok(saved);
      assert.equal(saved.quality, quality);
      assert.equal(saved.needsQualityCheck('hires', now + 1), true, 'new login');
      assert.equal(saved.needsQualityCheck('hires', 0, true), true, 'manual switch');
      now += days * day - 1;
      assert.equal(saved.needsQualityCheck('hires'), false);
      now++;
      assert.ok(saved.needsQualityCheck('hires'));
      assert.ok(saved.reusable);
      await saved.recordMiss(path, new AbortController().signal);
      assert.equal(saved.needsQualityCheck('hires'), false);
      saved.close();
    }
    const meta = JSON.parse(await readFile(path + '.json', 'utf8')) as Record<string, unknown>;
    delete meta['qualityCheck'];
    await writeFile(path + '.json', JSON.stringify(meta));
    const legacy = await AudioStream.fromCache(cache, key);
    assert.ok(legacy && legacy.needsQualityCheck('hires'));
    assert.equal(legacy.needsQualityCheck('standard'), false);
    legacy.close();
  }
});

await test('a temporary failure gets only one five-minute retry and partial upgrades reset to one day', async (t) => {
  const { AudioStream, PrefetchSlot } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/audio-temporary-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const key = cache.key('online://qq/42', 'hires', false, 'alice');
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  t.mock.method(globalThis, 'fetch', () =>
    Promise.resolve(new Response('abcd', { headers: { 'Content-Length': '4' } })),
  );
  const spec = {
    url: 'https://cdn.test/42.mp3',
    referer: '',
    quality: 'MP3 · 320 kbps',
    temporaryFallback: true,
  };
  const stream = await new AudioStream(
    spec,
    () => Promise.resolve(spec),
    undefined,
    cache,
    key,
  ).open();
  const path = await stream.materialize();
  const fork = stream.fork();
  now += 4 * 60 * 1000;
  const slot = new PrefetchSlot();
  const hit = await slot.prepare(
    key,
    async (signal) => (await AudioStream.fromCache(cache, key, signal))!,
  );
  assert.equal(hit.needsQualityCheck('hires'), false);
  now += 60 * 1000;
  assert.ok(stream.needsQualityCheck('hires') && fork.needsQualityCheck('hires'));
  assert.equal(await slot.take(key), hit);
  assert.equal((await stream.read(0)).toString(), 'abcd');
  await hit.recordMiss(path, new AbortController().signal);
  hit.close();
  stream.close();
  fork.close();
  now += 6 * 60 * 1000;
  const cached = await AudioStream.fromCache(cache, key);
  assert.ok(cached);
  assert.equal(cached.needsQualityCheck('hires'), false);
  now += 24 * 60 * 60 * 1000;
  assert.ok(cached.needsQualityCheck('hires'));
  cached.close();
  const better = { ...spec, quality: 'lossless', url: 'https://cdn.test/42.flac' };
  const upgraded = await new AudioStream(
    better,
    () => Promise.resolve(better),
    undefined,
    cache,
    key,
  ).open(true);
  await upgraded.materialize();
  upgraded.close();
  const reopened = await AudioStream.fromCache(cache, key);
  assert.ok(reopened);
  const metadata = await readFile(path + '.json', 'utf8');
  await cache.recordQualityCheck(path, now, { at: now, misses: 3 }, new AbortController().signal);
  assert.equal(
    await readFile(path + '.json', 'utf8'),
    metadata,
    'a late check cannot overwrite the upgraded file',
  );
  now += 6 * 60 * 1000;
  assert.equal(reopened.needsQualityCheck('hires'), false);
  now += 24 * 60 * 60 * 1000;
  assert.ok(reopened.needsQualityCheck('hires'));
  assert.equal(reopened.needsQualityCheck('lossless'), false);
  reopened.close();
});

await test('playback reads evicted ranges from an unfinished cache write', async (t) => {
  const { AudioStream } = await import('@main/online/stream.js');
  const directory = await mkdtemp(resolve('build/audio-partial-'));
  const cache = new AudioFileCache(directory);
  const spec = { url: 'https://cdn.test/partial.flac', referer: '' };
  const size = 512 * 1024;
  const blocked = Promise.withResolvers<void>();
  const resume = Promise.withResolvers<void>();
  const requests: number[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, init: RequestInit) => {
    const start = Number(new Headers(init.headers).get('Range')!.slice(6).split('-')[0]);
    const index = start / size;
    requests.push(index);
    if (index === 25) {
      blocked.resolve();
      await resume.promise;
    }
    return new Response(new Uint8Array(size).fill(index), {
      status: 206,
      headers: { 'Content-Range': `bytes ${start}-${start + size - 1}/${40 * size}` },
    });
  });
  const stream = await new AudioStream(spec, () => Promise.resolve(spec), undefined, cache).open();
  t.after(async () => {
    resume.resolve();
    stream.close();
    await cache.settled();
    await rm(directory, { recursive: true, force: true });
  });
  const writing = stream.materialize();
  await Promise.race([blocked.promise, writing]);
  for (let i = 4; i < 21; i++) assert.equal((await stream.read(i))[0], i);
  resume.resolve();
  const file = await readFile(await writing);
  for (let i = 0; i < 40; i++) assert.equal(file[i * size], i);
  assert.equal(requests.length, 40);
});

await test('a failed quality upgrade leaves the complete fallback file intact', async (t) => {
  const { digest } = await import('@main/online/audio-cache.js');
  const directory = await mkdtemp(resolve('build/audio-upgrade-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory, 8);
  const key = cache.key('42', 'lossless', false, '');
  const store = (quality: string, fail = false) =>
    cache.store(
      key,
      8,
      4,
      (index) => {
        if (fail && index === 1) return Promise.reject(new Error('connection lost'));
        return Promise.resolve(Buffer.from(quality === 'lossless' ? 'flac' : 'data'));
      },
      new AbortController().signal,
      {
        file: '42',
        size: 8,
        validator: quality,
        created: Date.now(),
        quality,
        headDigest: digest(Buffer.from(quality === 'lossless' ? 'flac' : 'data')),
      },
    );
  const path = await store('high');
  cache.release(path);
  await assert.rejects(store('lossless', true), /connection lost/);
  const old = await cache.lookup(key, 4);
  assert.equal(old?.meta.quality, 'high');
  assert.equal((await readFile(path)).toString(), 'datadata');
  cache.release(path);
  const upgraded = await store('lossless');
  cache.release(upgraded);
  assert.equal((await readFile(upgraded)).toString(), 'flacflac');
  assert.deepEqual((await readdir(directory)).sort(), [basename(upgraded), key + '.audio.json']);
});
await test('overlapping seeks cannot displace cache writes', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-overlap-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const size = 64 * 1024;
  const data = Buffer.alloc(64 * size - 137);
  for (let i = 0; i < data.length; i += size)
    data.fill(i / size, i, Math.min(i + size, data.length));
  const progress: PendingAudio = { handle: null, written: 0 };
  const seeks: Promise<boolean>[] = [];
  const file = await cache.store(
    cache.key('overlap', 'high', false, ''),
    data.length,
    size,
    (index) => {
      assert.equal(progress.written, index * size);
      // Keep reads outstanding when the writer starts the next chunk.
      if (index > 0) {
        for (let i = 0; i < 8; i++) {
          const start = ((17 + i * 31) % index) * size;
          const buffer = Buffer.alloc(size);
          seeks.push(
            progress
              .handle!.read(buffer, 0, size, start)
              .then(
                ({ bytesRead }) =>
                  bytesRead === size && buffer.equals(data.subarray(start, start + size)),
              ),
          );
        }
      }
      return Promise.resolve(data.subarray(index * size, (index + 1) * size));
    },
    new AbortController().signal,
    undefined,
    progress,
  );
  cache.release(file);
  const results = await Promise.all(seeks);
  assert.ok((await readFile(file)).equals(data), 'concurrent reads corrupted the published audio');
  assert.ok(results.every(Boolean), 'a seek returned incorrect audio');
});

await test('a running cache recovers after its directory is deleted', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-recreate-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const key = cache.key('recreate', 'high', false, '');
  const store = () =>
    cache.store(
      key,
      4,
      4,
      () => Promise.resolve(Buffer.from('abcd')),
      new AbortController().signal,
    );
  cache.release(await store());
  await rm(directory, { recursive: true });
  const file = await store();
  cache.release(file);
  assert.equal((await readFile(file)).toString(), 'abcd');
});

await test('cache initialization retries and an undeletable orphan does not block playback', async (t) => {
  const root = await mkdtemp(resolve('build/audio-retry-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const directory = join(root, 'audio-cache');
  const cache = new AudioFileCache(directory);
  const key = cache.key('42', 'high', false, '');
  await writeFile(directory, 'blocked');
  await assert.rejects(cache.lookup(key, 4));
  await fsPromises.unlink(directory);
  await fsPromises.mkdir(directory);
  const part = join(directory, key + '-23456789-1234-4567-89ab-123456789abc.part');
  // A directory makes unlink fail on both Windows and POSIX.
  await fsPromises.mkdir(part);
  await writeFile(part + '.json', 'leftover');
  const warning = t.mock.method(console, 'warn', () => {});
  assert.equal(await cache.lookup(key, 4), null);
  assert.equal(warning.mock.callCount(), 1);
  await assert.rejects(readFile(part + '.json'), { code: 'ENOENT' });
  const file = await cache.store(
    key,
    4,
    4,
    () => Promise.resolve(Buffer.from('abcd')),
    new AbortController().signal,
  );
  assert.equal((await readFile(file)).toString(), 'abcd');
  cache.release(file);
  assert.equal(warning.mock.callCount(), 1);
});

await test('cache startup removes orphan downloads only', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-orphan-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const key = cache.key('42', 'high', false, '');
  const part = key + '-23456789-1234-4567-89ab-123456789abc.part';
  await Promise.all(
    [part, part + '.json', 'unrelated.part', key + '.audio'].map((name) =>
      writeFile(join(directory, name), 'abcd'),
    ),
  );
  await cache.lookup(key, 4);
  assert.deepEqual((await readdir(directory)).sort(), [key + '.audio', 'unrelated.part'].sort());
});
await test('playing a cache hit updates eviction order and pins prevent removal', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-lru-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory, 8);
  const put = (id: string) =>
    cache.store(
      cache.key(id, 'high', false, ''),
      4,
      4,
      () => Promise.resolve(Buffer.from('abcd')),
      new AbortController().signal,
    );
  const first = await put('1');
  cache.release(first);
  const second = await put('2');
  cache.release(second);
  await fsPromises.utimes(second, new Date(), new Date(1000));
  await cache.touch(first);
  const third = await put('3');
  assert.equal((await readFile(first)).toString(), 'abcd');
  await assert.rejects(readFile(second), { code: 'ENOENT' });
  await cache.prune(4);
  assert.equal((await readFile(third)).toString(), 'abcd');
  cache.release(third);
});

await test('clearing and lowering the limit remove only songs that are not in use', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-clear-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory, 100);
  const put = async (id: string) => {
    const file = await cache.store(
      cache.key(id, 'high', false, ''),
      4,
      4,
      () => Promise.resolve(Buffer.from('abcd')),
      new AbortController().signal,
    );
    await fsPromises.utimes(file, new Date(), new Date(Number(id) * 1000));
    return file;
  };
  await writeFile(join(directory, 'unrelated.txt'), 'keep');
  const [playing, older, newer] = [await put('1'), await put('2'), await put('3')];
  cache.release(older);
  cache.release(newer);
  assert.equal(await cache.usage(), 12);
  await cache.setBudget(8);
  assert.equal(await cache.usage(), 8);
  await assert.rejects(readFile(older), { code: 'ENOENT' }, 'the oldest unused song goes first');
  await cache.setBudget(2);
  assert.equal(await cache.usage(), 4, 'a song in use may exceed the new limit');
  await cache.setBudget(100);
  cache.release(await put('4'));

  // A download under way when the cache is cleared still finishes and stays usable.
  const started = Promise.withResolvers<void>();
  const body = Promise.withResolvers<Buffer>();
  const saving = cache.store(
    cache.key('5', 'high', false, ''),
    4,
    4,
    () => {
      started.resolve();
      return body.promise;
    },
    new AbortController().signal,
  );
  // The first read identifies the file; clearing must not wait for the download.
  await started.promise;
  await cache.clear();
  assert.equal(await cache.usage(), 4);
  body.resolve(Buffer.from('wxyz'));
  assert.equal((await readFile(await saving)).toString(), 'wxyz');
  assert.equal((await readFile(playing)).toString(), 'abcd');
  assert.equal((await readFile(join(directory, 'unrelated.txt'))).toString(), 'keep');
  cache.release(playing);
  await cache.clear();
  assert.equal(await cache.usage(), 4, 'the song just saved is still in use');
});

await test('a discarded cache folder empties as its songs are released and can be used again', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-discard-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory);
  const body = Promise.withResolvers<Buffer>();
  const put = (
    id: string,
    read: () => Promise<Buffer> = () => Promise.resolve(Buffer.from('abcd')),
  ) => cache.store(cache.key(id, 'high', false, ''), 4, 4, read, new AbortController().signal);
  const playing = await put('1');
  cache.release(await put('2'));
  const started = Promise.withResolvers<void>();
  const saving = put('3', () => {
    started.resolve();
    return body.promise;
  });
  await started.promise;
  await cache.discard();
  assert.equal(await cache.usage(), 4, 'only the song in use stays');
  body.resolve(Buffer.from('wxyz'));
  const late = await saving;
  assert.equal((await readFile(late)).toString(), 'wxyz', 'a download under way still finishes');
  cache.release(late);
  cache.release(playing);
  await cache.settled();
  await assert.rejects(readdir(directory), { code: 'ENOENT' });

  await cache.restore();
  cache.release(await put('4'));
  await cache.settled();
  assert.equal(await cache.usage(), 4, 'a folder used again keeps its songs');

  await writeFile(join(directory, 'mine.txt'), 'mine');
  await cache.discard();
  assert.deepEqual(await readdir(directory), ['mine.txt'], 'other files keep the folder');
});

await test('a shared cache folder removes only files with valid song metadata', async (t) => {
  const { digest } = await import('@main/online/audio-cache.js');
  const directory = await mkdtemp(resolve('build/audio-shared-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const cache = new AudioFileCache(directory, undefined, { shared: true });
  const body = Buffer.from('abcd');
  const meta = {
    file: 'song.flac',
    size: 4,
    quality: 'high',
    validator: '',
    headDigest: digest(body),
    created: 1,
  };
  const put = (id: string) =>
    cache.store(
      cache.key(id, 'high', false, ''),
      4,
      4,
      () => Promise.resolve(body),
      new AbortController().signal,
      meta,
    );
  cache.release(await put('ours'));
  const playing = await put('playing');
  const bare = 'a'.repeat(64) + '.audio';
  const other = 'b'.repeat(64) + '.audio';
  await writeFile(join(directory, bare), 'mine');
  await writeFile(join(directory, other), 'mine');
  await writeFile(join(directory, other + '.json'), '{"title":"mine"}');
  await cache.clear();
  await cache.invalidate(playing);
  assert.equal((await readFile(playing)).toString(), 'abcd', 'a song in use stays readable');
  cache.release(playing);
  await cache.discard();
  const left = [bare, other, other + '.json'].sort();
  for (let i = 0; i < 50 && (await readdir(directory)).length !== left.length; i++)
    await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual((await readdir(directory)).sort(), left);
});

await test(
  'a stalled cache drive neither interrupts playback nor is given up',
  { concurrency: true },
  async (t) => {
    // As the app's window does; the waits under test do not.
    const running = setInterval(() => {}, 1000);
    const { digest } = await import('@main/online/audio-cache.js');
    const { AudioStream } = await import('@main/online/stream.js');
    const directory = await mkdtemp(resolve('build/audio-stalled-'));
    const chunk = 512 * 1024;
    const size = 8 * chunk;
    const range = (index: number) => Buffer.alloc(chunk, index + 1);
    const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
    // A read waits 1500 ms for the drive. The limits below only tell no wait, one and two apart,
    // so that a slow machine does not fail them.
    const noWait = 1400;
    const oneWait = 2800;
    // Every song has its own drive and its own network, so the cases run at the same time.
    const setup = async (id: string) => {
      const state = { failures: 0, reads: 0, requests: 0, network: 0 as number | null, disk: 0 };
      let woken = Promise.withResolvers<void>();
      const cache = new AudioFileCache(directory, undefined, {
        shared: true,
        onFailure: () => state.failures++,
      });
      const key = cache.key(id, 'high', false, '');
      const file = await cache.store(
        key,
        size,
        chunk,
        (index) => Promise.resolve(range(index)),
        new AbortController().signal,
        {
          file: 'song.flac',
          size,
          quality: 'high',
          validator: '',
          headDigest: digest(range(0)),
          created: Date.now(),
        },
      );
      cache.release(file);
      const url = `https://cdn.example/${id}`;
      const stream = (await AudioStream.fromCache(cache, key, undefined, () =>
        Promise.resolve({ url, referer: '', quality: 'high' }),
      ))!;
      songs.set(file, async () => {
        state.reads++;
        if (state.disk === Infinity) await woken.promise;
        else await wait(state.disk);
      });
      songs.set(url, async (start) => {
        state.requests++;
        if (state.network === null) throw new TypeError('fetch failed');
        // The first range only confirms a renewed address.
        if (start) await wait(state.network);
      });
      return Object.assign(state, {
        stream,
        cache,
        file,
        wake: () => {
          state.disk = 0;
          woken.resolve();
          woken = Promise.withResolvers();
        },
        /** Reads a range, checks its content and returns how long it took. */
        read: async (index: number, reader?: symbol) => {
          const from = performance.now();
          const bytes = await (reader ? stream.read(index, reader) : stream.chunk(index));
          assert.ok(bytes.equals(range(index)));
          return performance.now() - from;
        },
      });
    };
    const songs = new Map<string, (start?: number) => Promise<void>>();
    const lengths = new Map<string, number>();
    const idle = (cache: InstanceType<typeof AudioFileCache>) =>
      Promise.race([cache.idle().then(() => true), wait(1000).then(() => false)]);
    const { open } = fsPromises;
    t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
      const aborted = new Promise<never>((_done, fail) =>
        init.signal!.addEventListener('abort', () => fail(init.signal!.reason as Error)),
      );
      const start = Number(new Headers(init.headers).get('Range')!.slice(6).split('-')[0]);
      await Promise.race([songs.get(url.href)!(start), aborted]);
      return new Response(new Uint8Array(range(start / chunk)), {
        status: 206,
        headers: {
          'Content-Range': `bytes ${start}-${start + chunk - 1}/${lengths.get(url.href) ?? size}`,
        },
      });
    });
    const publishing = new Map<string, Promise<void>>();
    /** A song written up to its last two ranges, or up to its last step when that has a gate. */
    const saving = async (id: string, gate?: Promise<void>) => {
      const count = 24;
      const state = { requests: 0, reads: 0, network: 0 as number | null, disk: 0 };
      const cache = new AudioFileCache(directory);
      const key = cache.key(id, 'high', false, '');
      const url = `https://cdn.example/${id}`;
      if (gate) publishing.set(key, gate);
      lengths.set(url, count * chunk);
      songs.set(url, async (start) => {
        state.requests++;
        if (!gate && start! >= 22 * chunk) await wait(6000);
        if (state.network === null) throw new TypeError('fetch failed');
      });
      songs.set(key, async () => {
        state.reads++;
        await wait(state.disk);
      });
      const spec = { url, referer: '', quality: 'high' };
      const stream = new AudioStream(spec, () => Promise.resolve(spec), undefined, cache, key);
      await stream.open();
      void stream.materialize().catch(() => {});
      const written = gate ? 24 : 23;
      for (let i = 0; i < 500 && state.requests < written; i++) await wait(10);
      assert.equal(state.requests, written);
      await wait(100);
      return Object.assign(state, {
        stream,
        read: async (index: number) => {
          const from = performance.now();
          assert.ok((await stream.read(index, Symbol('reader'))).equals(range(index)));
          return performance.now() - from;
        },
      });
    };
    const all = await Promise.all(
      ['back', 'offline', 'seek', 'slow', 'gone', 'scrub', 'closed', 'lost'].map(setup),
    );
    const [back, offline, seek, slow, gone, scrub, closed, lost] = all as [
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
      (typeof all)[0],
    ];
    t.mock.method(fsPromises, 'open', async (...args: Parameters<typeof open>) => {
      await songs.get(args[0] as string)?.();
      const handle = await open(...args);
      const [name] = args;
      if (String(name).endsWith('.part')) {
        const read = handle.read.bind(handle) as (...args: unknown[]) => Promise<unknown>;
        handle.read = (async (...args: unknown[]) => {
          await songs.get(basename(String(name)).slice(0, 64))?.();
          return read(...args);
        }) as unknown as typeof handle.read;
      }
      return handle;
    });
    const { rename } = fsPromises;
    t.mock.method(fsPromises, 'rename', async (from: string, to: string) => {
      if (from.endsWith('.part')) await publishing.get(basename(from).slice(0, 64));
      return rename(from, to);
    });
    syncBuiltinESMExports();
    t.after(async () => {
      clearInterval(running);
      for (const { stream, wake } of all) {
        stream.close();
        wake();
      }
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await wait(50);
      await rm(directory, { recursive: true, force: true });
    });

    await Promise.all([
      t.test('the platform takes over until the drive is back', async () => {
        back.disk = Infinity;
        const [first] = await Promise.all([back.read(2), back.read(2)]);
        assert.ok(first > 1000 && first < oneWait, `took ${first} ms`);
        assert.equal(back.failures, 1, 'the folder is checked');
        for (const index of [3, 4]) {
          const took = await back.read(index);
          assert.ok(took < noWait, `later ranges do not wait again: ${took} ms`);
        }
        assert.equal(back.reads, 1, 'no more reads pile up on the drive');

        back.wake();
        await wait(50);
        back.network = null;
        await back.read(5);
        const requests = back.requests;
        await back.read(6);
        assert.equal(back.requests, requests, 'an awake drive is enough again');
      }),
      t.test('offline, the drive is waited for', async () => {
        offline.disk = Infinity;
        offline.network = null;
        setTimeout(offline.wake, 2300);
        const [took] = await Promise.all([offline.read(2), offline.read(3)]);
        assert.ok(took > 1800, `took ${took} ms`);
        assert.equal(offline.stream.materializedFile, offline.file);
      }),
      t.test('returning to a position goes online again', async () => {
        seek.disk = Infinity;
        seek.network = 4000;
        const reader = Symbol('reader');
        void seek.read(2, reader).catch(() => {});
        await wait(1900);
        assert.ok(seek.requests > 0);
        seek.stream.releaseReader(reader);
        seek.network = 0;
        const took = await Promise.race([seek.read(2, Symbol('reader')), wait(1800)]);
        assert.ok(took !== undefined, 'the cancelled request is not waited for');
        const passing = Symbol('reader');
        seek.network = 4000;
        void seek.read(5, passing).catch(() => {});
        assert.equal(await idle(seek.cache), false);
        seek.stream.releaseReader(passing);
        assert.ok(await idle(seek.cache), 'nor does it hold up saving other songs');
      }),
      t.test('closing a stream ends its reads', async () => {
        closed.disk = Infinity;
        closed.network = 4000;
        void closed.read(2, Symbol('reader')).catch(() => {});
        await wait(1700);
        // This one is asked for while the drive is known to stall.
        void closed.read(5, Symbol('reader')).catch(() => {});
        closed.stream.close();
        assert.ok(await idle(closed.cache));
      }),
      t.test('positions passed while seeking are not downloaded', async () => {
        scrub.disk = Infinity;
        for (const index of [1, 2, 3, 4, 5, 6]) {
          const reader = Symbol('reader');
          void scrub.read(index, reader).catch(() => {});
          await wait(20);
          scrub.stream.releaseReader(reader);
        }
        await wait(1900);
        assert.equal(scrub.requests, 0);
        assert.ok(scrub.reads <= 2, `${scrub.reads} reads hold up other work on files`);
        assert.ok((await scrub.read(7, Symbol('reader'))) < noWait, 'the last position is');
      }),
      t.test('a drive that stalls while a song is being saved', async () => {
        const song = await saving('saving');
        song.disk = 4000;
        for (const [index, limit] of [
          [10, oneWait],
          [9, noWait],
        ] as const) {
          const took = await song.read(index);
          assert.ok(took < limit, `took ${took} ms`);
        }
        song.stream.close();
      }),
      t.test('a slow drive serves an unfinished song offline', async () => {
        const song = await saving('saving-offline');
        song.disk = 2000;
        song.network = null;
        await Promise.all([song.read(10), song.read(12)]);
        song.disk = 0;
        await song.read(14);
        const { requests } = song;
        await song.read(16);
        assert.equal(song.requests, requests, 'the unfinished file is enough again');
        song.stream.close();
      }),
      t.test('seeking in an unfinished song reads no more than two ranges at once', async () => {
        const song = await saving('saving-scrub');
        song.disk = 1800;
        const { requests } = song;
        for (let index = 8; index < 18; index++) {
          const reader = Symbol('reader');
          void song.stream.read(index, reader).catch(() => {});
          await wait(20);
          song.stream.releaseReader(reader);
        }
        await wait(1900);
        assert.ok(song.reads <= 2, `${song.reads} reads`);
        assert.equal(song.requests, requests);
        song.stream.close();
      }),
      t.test('a song whose last step stalls', async () => {
        const gate = Promise.withResolvers<void>();
        const song = await saving('publishing', gate.promise);
        const took = await song.read(9);
        assert.ok(took < oneWait, `took ${took} ms`);
        song.network = null;
        setTimeout(gate.resolve, 500);
        await song.read(15);
        assert.ok(song.stream.materializedFile);
        song.stream.close();
      }),
      t.test('losing the file wakes the reads still waiting for it', async () => {
        lost.disk = Infinity;
        const waiting = lost.read(2);
        await wait(50);
        await rm(lost.file);
        lost.disk = 0;
        await lost.read(3);
        const took = await Promise.race([waiting, wait(2400)]);
        assert.ok(took !== undefined && (took as number) < noWait, `took ${took as number} ms`);
      }),
      t.test('a drive that is always slow is waited for once', async () => {
        slow.disk = 1900;
        slow.network = 200;
        await slow.read(2);
        await wait(700);
        for (const index of [3, 4]) {
          const took = await slow.read(index);
          assert.ok(took < noWait, `took ${took} ms`);
        }
      }),
      t.test('a drive that fails after stalling is given up', async () => {
        gone.disk = Infinity;
        await gone.read(2);
        await rm(gone.file);
        gone.wake();
        await wait(100);
        assert.equal(gone.stream.materializedFile, null);
        await gone.read(5);
      }),
    ]);
  },
);

await test('a crash at any point of an upgrade leaves a playable version', async (t) => {
  const { digest } = await import('@main/online/audio-cache.js');
  const { cp, rename, unlink } = fsPromises;
  const body = Buffer.from('abcd');
  for (const shared of [true, false]) {
    const directory = await mkdtemp(resolve('build/audio-upgrade-'));
    const snapshots: string[] = [];
    t.after(() =>
      Promise.all(
        [directory, ...snapshots].map((path) => rm(path, { recursive: true, force: true })),
      ),
    );
    const cache = new AudioFileCache(directory, undefined, { shared });
    const key = cache.key('song', 'high', false, '');
    const put = async (file: string) =>
      cache.release(
        await cache.store(key, 4, 4, () => Promise.resolve(body), new AbortController().signal, {
          file,
          size: 4,
          quality: 'high',
          validator: '',
          headDigest: digest(Buffer.from(body)),
          created: 1,
        }),
      );
    await put('0.mp3');
    const snapshot = async () => {
      const copy = `${directory}-${snapshots.length}`;
      snapshots.push(copy);
      await cp(directory, copy, { recursive: true });
    };
    const steps = [
      t.mock.method(fsPromises, 'rename', async (from: string, to: string) => {
        await snapshot();
        await rename(from, to);
        await snapshot();
      }),
      t.mock.method(fsPromises, 'unlink', async (file: string) => {
        await snapshot();
        await unlink(file);
      }),
    ];
    syncBuiltinESMExports();
    // The versions differ in content, so a file never passes for another one.
    for (const version of ['1', '2']) {
      body.fill(version);
      await put(version + '.flac');
    }
    for (const step of steps) step.mock.restore();
    syncBuiltinESMExports();
    assert.ok(snapshots.length >= 10);
    for (const copy of snapshots) {
      const reopened = new AudioFileCache(copy, undefined, { shared });
      const found = await reopened.lookup(key, 4);
      assert.ok(found, copy);
      reopened.release(found.path);
      await reopened.clear();
      assert.deepEqual(await readdir(copy), [], 'and nothing that cannot be cleared');
    }
  }
});

await test('files of others under the name of a song are neither removed nor replaced', async (t) => {
  const { digest } = await import('@main/online/audio-cache.js');
  const directory = await mkdtemp(resolve('build/audio-foreign-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  let failures = 0;
  const cache = new AudioFileCache(directory, undefined, {
    shared: true,
    onFailure: () => failures++,
  });
  const body = Buffer.from('abcd');
  const put = (key: string, file = 'song.flac') =>
    cache.store(
      key,
      4,
      2,
      (index) => Promise.resolve(body.subarray(index * 2, index * 2 + 2)),
      new AbortController().signal,
      {
        file,
        size: 4,
        quality: 'high',
        validator: '',
        headDigest: digest(body.subarray(0, 2)),
        created: 1,
      },
    );
  const [both, audio, metadata, upper, similar, ours, interrupted] = '1234567'
    .split('')
    .map((id) => cache.key(id, 'high', false, '')) as [
    string,
    string,
    string,
    string,
    string,
    string,
    string,
  ];
  const files = {
    [both + '.audio']: 'mine',
    [both + '.audio.json']: '{"title":"mine"}',
    [audio + '.audio']: 'mine',
    [metadata + '.audio.json']: 'mine',
    // Windows opens this one under the lower-case name too.
    ...(process.platform === 'win32' && { [upper + '.AUDIO']: 'mine' }),
    // The size and the start of the song, but not the rest.
    [similar + '.audio']: 'abcX',
  };
  for (const [name, text] of Object.entries(files)) await writeFile(join(directory, name), text);
  const names = Object.keys(files);
  for (const name of names) {
    const key = name.slice(0, 64);
    assert.equal(await cache.lookup(key, 2), null);
    if (names.includes(key + '.audio.json')) await assert.rejects(put(key), /同名文件/);
    else {
      cache.release(await put(key));
      await cache.touch((await cache.lookup(key, 2))!.path);
    }
  }
  assert.equal(await cache.usage(), 4 * names.filter((name) => !name.endsWith('.json')).length - 4);
  // Nothing is pinned any more, and every song looks older than the other files.
  const others = new AudioFileCache(directory, undefined, { shared: true });
  await others.clear();
  assert.equal(await others.usage(), 0);
  assert.deepEqual((await readdir(directory)).sort(), names.sort());
  for (const [name, text] of Object.entries(files))
    assert.equal(await readFile(join(directory, name), 'utf8'), text);
  assert.equal(failures, 0, 'the folder itself is fine');

  // A crash between the two renames neither stops the next save nor leaves a file for good.
  const { rename } = fsPromises;
  const crash = t.mock.method(fsPromises, 'rename', (from: string, to: string) =>
    to.endsWith('.json') ? Promise.reject(new Error('crash')) : rename(from, to),
  );
  const kept = t.mock.method(fsPromises, 'unlink', () => Promise.resolve());
  syncBuiltinESMExports();
  await assert.rejects(put(ours), /crash/);
  crash.mock.restore();
  kept.mock.restore();
  syncBuiltinESMExports();
  cache.release(await put(ours));
  const hit = await cache.lookup(ours, 2);
  assert.ok(hit);
  const audioOf = async (key: string) =>
    (await readdir(directory)).filter((name) => name.startsWith(key + '-'));
  assert.equal((await audioOf(ours)).length, 3, 'the new song, and the old one with its mark');
  assert.equal(await new AudioFileCache(directory, undefined, { shared: true }).usage(), 4);
  assert.equal((await audioOf(ours)).length, 1, 'the next start removes what the crash left');
  // The same for a damaged song that was still playing when the app crashed.
  const playing = await put(interrupted);
  await cache.invalidate(playing);
  assert.equal(await cache.lookup(interrupted, 2), null);
  await new AudioFileCache(directory, undefined, { shared: true }).usage();
  assert.deepEqual(await audioOf(interrupted), []);
  cache.release(playing);
  const closed = await put(interrupted);
  await cache.invalidate(closed);
  cache.release(closed);
  for (let i = 0; i < 50 && (await audioOf(interrupted)).length; i++)
    await new Promise((done) => setTimeout(done, 10));
  assert.deepEqual(await audioOf(interrupted), []);
  // And for the version that an upgrade replaced while it was playing.
  const lossy = await put(interrupted);
  const lossless = await put(interrupted, 'lossless.flac');
  assert.equal((await audioOf(interrupted)).filter((name) => name.endsWith('.audio')).length, 2);
  const restarted = new AudioFileCache(directory, undefined, { shared: true });
  assert.equal(await restarted.usage(), 8, 'the new version and the other song');
  assert.deepEqual(await audioOf(interrupted), [basename(lossless)]);
  cache.release(lossy);
  cache.release(lossless);
  // An unfinished upgrade leaves the current version as it was.
  const failing = t.mock.method(fsPromises, 'rename', (from: string, to: string) =>
    to.endsWith('.audio.json') ? Promise.reject(new Error('full')) : rename(from, to),
  );
  syncBuiltinESMExports();
  await assert.rejects(put(interrupted, 'hires.flac'), /full/);
  failing.mock.restore();
  syncBuiltinESMExports();
  assert.deepEqual(await audioOf(interrupted), [basename(lossless)]);
  const upgraded = await put(interrupted, 'hires.flac');
  cache.release(upgraded);
  assert.deepEqual(await audioOf(interrupted), [basename(upgraded)]);
  // Its own damaged song is still removed.
  await writeFile(hit.path, 'xxxx');
  cache.release(hit.path);
  assert.equal(await cache.lookup(ours, 2), null);
  assert.equal(await cache.lookup(ours, 2), null);
  for (const [name, text] of Object.entries(files))
    assert.equal(await readFile(join(directory, name), 'utf8'), text);
});

await test('a full drive makes room from older songs, and a locked file does not stop clearing', async (t) => {
  const directory = await mkdtemp(resolve('build/audio-room-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const mb = 1024 ** 2;
  const body = Buffer.alloc(mb);
  let failures = 0;
  const cache = new AudioFileCache(directory, undefined, {
    shared: true,
    onFailure: () => failures++,
  });
  const { digest } = await import('@main/online/audio-cache.js');
  const put = (id: string) =>
    cache.store(
      cache.key(id, 'high', false, ''),
      mb,
      mb,
      () => Promise.resolve(body),
      new AbortController().signal,
      {
        file: 'song.flac',
        size: mb,
        quality: 'high',
        validator: '',
        headDigest: digest(body),
        created: 1,
      },
    );
  const songs = async () =>
    (await readdir(directory)).filter((name) => name.endsWith('.audio')).length;
  const mocked = (name: 'statfs' | 'unlink', replacement: (path: string) => Promise<unknown>) => {
    const mock = t.mock.method(fsPromises, name, replacement as never);
    syncBuiltinESMExports();
    return () => {
      mock.mock.restore();
      syncBuiltinESMExports();
    };
  };
  const first = await put('1');
  cache.release(first);
  const second = await put('2');
  await cache.touch(second);
  // Three megabytes in all, two of them taken by the songs.
  const capacity = mocked('statfs', async () => ({
    bavail: 3 * mb - (await songs()) * mb,
    bsize: 1,
  }));
  cache.release(await put('3'));
  await assert.rejects(readFile(first), { code: 'ENOENT' }, 'the oldest song gives way');
  assert.equal(await songs(), 2);
  assert.equal(failures, 0);
  capacity();
  const full = mocked('statfs', () => Promise.resolve({ bavail: 0, bsize: 1 }));
  await assert.rejects(put('4'), /磁盘空间不足/);
  assert.equal(failures, 1, 'the owner learns that songs no longer fit');
  full();

  cache.release(await put('5'));
  cache.release(second);
  const locked = await put('6');
  cache.release(locked);
  const { unlink } = fsPromises;
  const unlock = mocked('unlink', (path) =>
    path === locked
      ? Promise.reject(Object.assign(new Error('locked'), { code: 'EBUSY', syscall: 'unlink' }))
      : unlink(path),
  );
  await cache.clear();
  assert.equal(await songs(), 1, 'the other songs are removed');
  assert.equal(await cache.usage(), mb, 'the locked one still counts');
  unlock();
  await cache.clear();
  assert.equal(await songs(), 0, 'and is removed later');
});

for (const shared of [true, false])
  await test(`upgrades in a ${shared ? 'chosen' : 'default'} folder keep a playable version`, async (t) => {
    const { digest } = await import('@main/online/audio-cache.js');
    const { readFile: readReal } = fsPromises;
    const directory = await mkdtemp(resolve('build/audio-keep-'));
    t.after(async () => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await rm(directory, { recursive: true, force: true });
    });
    const cache = new AudioFileCache(directory, undefined, { shared });
    const key = (id: string) => cache.key(id, 'high', false, '');
    const put = (id: string, file: string, second?: () => Promise<void>, created = 1) => {
      const body = Buffer.from(file.slice(0, 4).repeat(2));
      return cache.store(
        key(id),
        8,
        4,
        async (index) => {
          if (index) await second?.();
          return body.subarray(0, 4);
        },
        new AbortController().signal,
        {
          file,
          size: 8,
          quality: 'high',
          validator: '',
          headDigest: digest(body.subarray(0, 4)),
          created,
        },
      );
    };
    const found = async (id: string) => {
      const hit = await cache.lookup(key(id), 4);
      if (hit) cache.release(hit.path);
      return hit?.meta;
    };
    const mocked = (
      name: 'open' | 'statfs' | 'readFile' | 'rename' | 'writeFile',
      replacement: unknown,
    ) => {
      const mock = t.mock.method(fsPromises, name, replacement as never);
      syncBuiltinESMExports();
      return () => {
        mock.mock.restore();
        syncBuiltinESMExports();
      };
    };

    // The song being upgraded is the oldest one, and there is only space after removing a song.
    const old = await put('song', 'low1.mp3');
    cache.release(old);
    const other = await put('other', 'othe.mp3');
    cache.release(other);
    await cache.touch(other);
    const left = async () =>
      (await readdir(directory)).filter((name) => name.endsWith('.audio')).length;
    const restore = mocked('statfs', async () => ({
      bavail: 1024 ** 2 + ((await left()) > 1 ? 0 : 8),
      bsize: 1,
    }));
    const lost = () => Promise.reject(new Error('connection lost'));
    await assert.rejects(put('song', 'high.flac', lost), /connection lost/);
    assert.equal((await found('song'))?.file, 'low1.mp3');
    assert.equal(await found('other'), undefined, 'another song gives way');
    restore();
    const full = mocked('statfs', () => Promise.resolve({ bavail: 1024 ** 2, bsize: 1 }));
    await assert.rejects(put('song', 'high.flac'), /磁盘空间不足/);
    assert.equal((await found('song'))?.file, 'low1.mp3');
    full();

    // A version found damaged while its replacement, or its renewal, is being published.
    for (const [id, file, inUse] of [
      ['unused', 'high.flac', false],
      ['in use', 'high.flac', true],
      ['renewed', 'low1.mp3', true],
    ] as const) {
      const damaged = await put(id, 'low1.mp3');
      if (!inUse) cache.release(damaged);
      const reading = Promise.withResolvers<void>();
      const gate = Promise.withResolvers<void>();
      let invalidating: Promise<void> | undefined;
      const invalidate = () => {
        const slow = mocked('readFile', async (...args: Parameters<typeof readReal>) => {
          const raw = await readReal(...args);
          if (args[0] !== join(directory, key(id) + '.audio.json')) return raw;
          slow();
          reading.resolve();
          await gate.promise;
          return raw;
        });
        invalidating = cache.invalidate(damaged);
        return reading.promise;
      };
      if (file === 'low1.mp3') await invalidate();
      const published = put(id, file, invalidate, 2);
      await Promise.race([published, new Promise((done) => setTimeout(done, 200))]);
      gate.resolve();
      const current = await published;
      await invalidating;
      if (inUse) cache.release(damaged);
      cache.release(current);
      await new Promise((done) => setTimeout(done, 50));
      assert.equal((await found(id))?.file, file, id);
      assert.equal((await readFile(current)).toString(), file.slice(0, 4).repeat(2));
    }
    // Nor is a version found damaged while it is looked up.
    const looked = await put('looked', 'low1.mp3');
    const { readFile: read } = fsPromises;
    const looking = mocked('readFile', async (...args: Parameters<typeof read>) => {
      const raw = await read(...args);
      looking();
      await cache.invalidate(looked);
      return raw;
    });
    assert.equal(await found('looked'), undefined);
    cache.release(looked);
    const closing = await put('closing', 'low1.mp3');
    const { open } = fsPromises;
    const opening = mocked('open', async (...args: Parameters<typeof open>) => {
      const handle = await open(...args);
      opening();
      const close = handle.close.bind(handle);
      handle.close = async () => {
        await close();
        await cache.invalidate(closing);
      };
      return handle;
    });
    assert.equal(await found('closing'), undefined);
    cache.release(closing);

    // Windows refuses to replace metadata while something reads it.
    cache.release(await put('read', 'low1.mp3'));
    const reader = await fsPromises.open(join(directory, key('read') + '.audio.json'));
    setTimeout(() => void reader.close(), 100);
    cache.release(await put('read', 'high.flac'));
    assert.equal((await found('read'))?.file, 'high.flac');

    // It stays marked for the next start when its replacement cannot be published either.
    const marked = await put('marked', 'low1.mp3');
    const { rename } = fsPromises;
    const fail = async () => {
      await cache.invalidate(marked);
      const failing = mocked('rename', (from: string, to: string) => {
        if (!to.endsWith('.audio.json')) return rename(from, to);
        failing();
        return Promise.reject(new Error('full'));
      });
    };
    await assert.rejects(put('marked', 'high.flac', fail), /full/);
    const names = (await readdir(directory)).filter((name) => name.startsWith(key('marked')));
    const mark = basename(marked).replace('.audio', '.part.json');
    assert.deepEqual(names.sort(), [basename(marked), ...(shared ? [mark] : [])]);
    cache.release(marked);

    // A version found damaged while it is renewed is saved again, and does not return if that fails.
    const { writeFile: writeReal } = fsPromises;
    const renew = async (second?: () => Promise<void>) => {
      const damaged = await put('late', 'low1.mp3');
      await writeFile(damaged, 'low1XXXX');
      const renewing = mocked('writeFile', async (...args: Parameters<typeof writeReal>) => {
        renewing();
        await writeReal(...args);
        await cache.invalidate(damaged);
      });
      try {
        return await put('late', 'low1.mp3', second, 2);
      } finally {
        cache.release(damaged);
      }
    };
    await assert.rejects(renew(lost), /connection lost/);
    await new Promise((done) => setTimeout(done, 50));
    assert.ok((await readdir(directory)).every((name) => !name.startsWith(key('late'))));
    const again = await renew();
    assert.equal((await readFile(again)).toString(), 'low1low1');
    cache.release(again);
    assert.equal((await found('late'))?.created, 2);
    assert.equal(await cache.usage(), 48);
    await cache.clear();
    assert.deepEqual(await readdir(directory), []);
  });

for (const shared of [true, false])
  await test(`a save that comes to nothing costs no other song in a ${shared ? 'chosen' : 'default'} folder`, async (t) => {
    const { digest } = await import('@main/online/audio-cache.js');
    const directory = await mkdtemp(resolve('build/audio-cancel-'));
    t.after(async () => {
      t.mock.restoreAll();
      syncBuiltinESMExports();
      await rm(directory, { recursive: true, force: true });
    });
    const margin = 1024 ** 2;
    const cache = new AudioFileCache(directory, 24, { shared });
    const put = (id: string, signal = new AbortController().signal, size = 8) => {
      const body = Buffer.alloc(size, 'data');
      return cache.store(
        cache.key(id, 'high', false, ''),
        size,
        size,
        () => Promise.resolve(body),
        signal,
        {
          file: 'song.mp3',
          size,
          quality: 'high',
          validator: '',
          headDigest: digest(body),
          created: 1,
        },
      );
    };
    const playing = [await put('1'), await put('2')];
    cache.release(await put('3'));
    const songs = async () =>
      (await readdir(directory)).filter((name) => name.endsWith('.audio')).length;
    const statfs = (free: () => number) => {
      const mock = t.mock.method(fsPromises, 'statfs', (() =>
        Promise.resolve({ bavail: free(), bsize: 1 })) as never);
      syncBuiltinESMExports();
      return () => {
        mock.mock.restore();
        syncBuiltinESMExports();
      };
    };

    // Cancelled while the drive reports its free space.
    let controller = new AbortController();
    let restore = statfs(() => {
      controller.abort();
      return margin;
    });
    await assert.rejects(put('4', controller.signal), { name: 'AbortError' });
    assert.equal(await songs(), 3);
    restore();

    // Cancelled while the limit is applied to the finished download.
    controller = new AbortController();
    const { readdir: list } = fsPromises;
    const listing = t.mock.method(fsPromises, 'readdir', (async (path: string) => {
      const names = await list(path);
      if (names.some((name) => name.endsWith('.part'))) controller.abort();
      return names;
    }) as never);
    syncBuiltinESMExports();
    await assert.rejects(put('4', controller.signal), { name: 'AbortError' });
    listing.mock.restore();
    syncBuiltinESMExports();
    assert.equal(await songs(), 3);

    // Songs in use leave too little room, whatever else goes.
    restore = statfs(() => margin - 8);
    await assert.rejects(put('4'), /磁盘空间不足/);
    assert.equal(await songs(), 3);
    restore();
    playing.push(await put('3'));
    playing.forEach((file) => cache.release(file));
    cache.release(await put('4'));
    assert.equal(await songs(), 3, 'an unused song gives way once that is enough');

    // Cancelled during each of the file operations in turn, until a save has fewer of them: either
    // the other songs all stay, or the new one takes their place.
    const cancelDuring = async (
      names: ('readFile' | 'unlink' | 'utimes' | 'writeFile')[],
      size: number,
    ) => {
      let saved = 0;
      for (let at = 1, done = false; !done; at++) {
        await cache.clear();
        for (const id of ['1', '2', '3']) cache.release(await put(id));
        const before = (await readdir(directory)).sort();
        const cancelled = new AbortController();
        let count = 0;
        const mocks = names.map((name) => {
          const real = fsPromises[name] as (...args: unknown[]) => Promise<unknown>;
          return t.mock.method(fsPromises, name, (async (...args: unknown[]) => {
            const last = ++count === at;
            try {
              return await real(...args);
            } finally {
              if (last) cancelled.abort();
            }
          }) as never);
        });
        syncBuiltinESMExports();
        const file = await put('new', cancelled.signal, size).catch((error: Error) => {
          assert.equal(error.name, 'AbortError');
          return null;
        });
        for (const mock of mocks) mock.mock.restore();
        syncBuiltinESMExports();
        if (file) {
          saved++;
          assert.equal((await readFile(file)).length, size);
          cache.release(file);
          assert.equal(await cache.usage(), 24);
        } else assert.deepEqual((await readdir(directory)).sort(), before, `${names.join()} ${at}`);
        done = count < at;
      }
      assert.ok(saved);
    };
    for (const size of [8, 16])
      await cancelDuring(['readFile', 'unlink', 'utimes', 'writeFile'], size);
    // The drive has room for three songs. Once one is removed for a download, only that can replace it.
    const { readdir: entries } = fsPromises;
    const capacity = t.mock.method(fsPromises, 'statfs', (async () => ({
      bavail:
        margin +
        24 -
        8 * (await entries(directory)).filter((name) => name.endsWith('.audio')).length,
      bsize: 1,
    })) as never);
    syncBuiltinESMExports();
    await cancelDuring(['readFile'], 8);
    capacity.mock.restore();
    syncBuiltinESMExports();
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

  // Giving up while the download is being published, then asking again, uses the song only once.
  const late = new AbortController();
  const { rename } = fsPromises;
  const publishing = t.mock.method(fsPromises, 'rename', async (from: string, to: string) => {
    if (from.endsWith('.part')) {
      late.abort();
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return rename(from, to);
  });
  syncBuiltinESMExports();
  await assert.rejects(abandoned.materialize(late.signal));
  const file = await abandoned.materialize();
  publishing.mock.restore();
  syncBuiltinESMExports();
  assert.equal(abandoned.materializedFile, file);
  shared.close();
  abandoned.close();
  await abandoned.cache!.clear();
  assert.deepEqual(await readdir(directory), []);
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
await test('partial vocals cover blends but preserve possible beat matches and long silence', () => {
  const a = analysis();
  const b = analysis();
  a.partial_voice = { edge: 'tail', boundary: 46, energy: [] };
  b.partial_voice = { edge: 'head', boundary: 10, energy: [] };
  for (const mode of ['conservative', 'standard', 'aggressive'] as const) {
    assert.equal(needsFullVocals(a, b, 0, mode, false), true);
    assert.equal(needsFullVocals(a, b, 0, mode, true), false);
    assert.equal(needsFullVocals(a, b, 59, mode, false), false);
  }
  b.downbeats = [];
  assert.equal(needsFullVocals(a, b, 0, 'standard', false), false);
  b.rms.fill(0, 0, 70);
  assert.equal(needsFullVocals(a, b, 0, 'standard', false), true);
  b.rms.fill(0.1);
  a.rms.fill(0, 500);
  assert.equal(needsFullVocals(a, b, 0, 'standard', true), true);
});

/** A model folder whose small files pass the integrity check, with `worker` as the analysis process. */
async function fakeWorker(t: TestContext, directory: string, worker: string): Promise<string> {
  const models = join(directory, 'models');
  await mkdir(models);
  const hashes = MODEL_HASHES as Record<string, string>;
  const original = { ...hashes };
  t.after(() => Object.assign(hashes, original));
  for (const name of Object.keys(hashes)) {
    await writeFile(join(models, name), name);
    hashes[name] = createHash('sha256').update(name).digest('hex');
  }
  // Node runs the folder it is given, as the real process reads its models from it.
  await writeFile(join(models, 'package.json'), '{"main":"worker.cjs"}');
  await writeFile(
    join(models, 'worker.cjs'),
    `const reply = (value, done) => process.stdout.write(JSON.stringify(value) + '\\n', done);
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const request = JSON.parse(line);
  ${worker}
});`,
  );
  return models;
}

await test('an edge cache survives a failed supplement and upgrades to the full result', async (t) => {
  const directory = await mkdtemp(resolve('build/automix-edge-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = join(directory, 'track.wav');
  await writeFile(file, 'fixture');
  const partial: TrackAnalysis = {
    ...analysis(),
    partial_voice: { edge: 'head', boundary: 10, energy: [1] },
  };
  const complete = analysis();
  complete.vocal_ratio[230] = 0.8;
  const log = join(directory, 'requests.txt');
  const models = await fakeWorker(
    t,
    directory,
    `const fs = require('node:fs');
  const log = ${JSON.stringify(log)};
  fs.appendFileSync(log, JSON.stringify(request.resume ?? null) + '\\n');
  const count = fs.readFileSync(log, 'utf8').trim().split('\\n').length;
  if (count === 1) reply({ result: ${JSON.stringify(partial)} });
  else if (count === 2) reply({ error: 'interrupted' });
  else reply({ result: ${JSON.stringify(complete)} }, () => process.exit());`,
  );
  const cache = join(directory, 'cache');
  const analyzer = new MixAnalyzer(process.execPath, models, cache);
  const run = (stage: 'edge' | 'full') =>
    analyzer.analyze(file, 60, 'head', AbortSignal.timeout(10000), Promise.resolve(), stage);
  assert.deepEqual(await run('edge'), partial);
  await assert.rejects(run('full'), /interrupted/);
  assert.deepEqual(await run('edge'), partial);
  assert.deepEqual(await run('full'), complete);
  assert.deepEqual(await run('edge'), complete);
  // Both supplements continue from the partial result, and the cache answers everything else.
  const requests = (await readFile(log, 'utf8')).trim().split('\n');
  assert.deepEqual(
    requests.map((line) => JSON.parse(line) as unknown),
    [null, partial, partial],
  );
  assert.equal((await readdir(cache)).length, 1);
});

await test('a seek during vocal completion shares the work and checks the new position', async () => {
  const started = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const calls: string[] = [];
  let position = 0;
  let snapshots = 0;
  let installed = 0;
  const coordinator = new MixCoordinator(
    {
      analyze: async (_file, _duration, role, _signal, _ready, stage = 'edge') => {
        calls.push(`${stage}:${role}`);
        const track = analysis();
        if (stage === 'edge') {
          track.partial_voice = { edge: role, boundary: role === 'head' ? 10 : 46, energy: [] };
        } else if (role === 'tail') {
          started.resolve();
          await release.promise;
        }
        return track;
      },
    },
    (method) => {
      if (method === 'audio.setMixPlan') {
        installed++;
        return Promise.resolve(true);
      }
      snapshots++;
      return Promise.resolve({ session_id: 1, path: 'A', position });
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
  await started.promise;
  coordinator.refresh();
  await new Promise<void>((resolve) => setImmediate(resolve));
  position = 59;
  release.resolve();
  // The position is read once more when the vocals are complete.
  for (let i = 0; i < 100 && snapshots < 3; i++)
    await new Promise<void>((resolve) => setImmediate(resolve));
  await new Promise<void>((resolve) => setImmediate(resolve));
  await coordinator.close();
  assert.deepEqual(calls, ['edge:tail', 'edge:head', 'full:tail', 'full:head']);
  assert.equal(snapshots, 3);
  assert.equal(installed, 0);
});

await test('the analyzer recovers after an invalid reply or worker exit', async (t) => {
  const directory = await mkdtemp(resolve('build/automix-worker-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const result = analysis();
  const models = await fakeWorker(
    t,
    directory,
    `const name = require('node:path').basename(request.file);
  if (name === 'bad') console.log('unexpected worker output');
  else if (name === 'oversized') process.stdout.write('x'.repeat(4 * 1024 * 1024 + 1));
  else if (name === 'device-lost')
    process.stderr.write('DirectML device removed', () => process.exit(1));
  else reply({ result: ${JSON.stringify(result)} }, () => process.exit());`,
  );
  const analyzer = new MixAnalyzer(process.execPath, models, join(directory, 'cache'));
  const analyze = async (name: string) => {
    const file = join(directory, name);
    await writeFile(file, name);
    return analyzer.analyze(file, 60, 'head', AbortSignal.timeout(10000), Promise.resolve());
  };
  await assert.rejects(analyze('bad'), /无法读取自动混音进程回包/);
  await assert.rejects(analyze('oversized'), /自动混音进程回包过长/);
  await assert.rejects(analyze('device-lost'), /DirectML device removed/);
  assert.deepEqual(await analyze('good'), result);
});

await test('slow inference shortens the skip grace period only when the cue needs it', async () => {
  const fast = { beat: 0.27, vocal: 0.35 };
  const integrated = { beat: 1.8, vocal: 2.6 };
  const cpu = { beat: 2.5, vocal: 5.6 };
  assert.equal(analysisLeadSeconds(229, undefined), 210);
  assert.equal(analysisLeadSeconds(229, fast), 90);
  // Thirteen beat windows and 21 vocal blocks, plus cue and startup time.
  assert.equal(analysisLeadSeconds(229, integrated), 133);
  assert.equal(analysisLeadSeconds(229, cpu), 206);

  const started: string[] = [];
  const analyzer = {
    timing: fast,
    analyze: async (
      file: string,
      _duration: number,
      _role: string,
      signal: AbortSignal,
      ready: Promise<void>,
    ) => {
      await ready;
      signal.throwIfAborted();
      started.push(file);
      return analysis();
    },
  };
  const coordinator = new MixCoordinator(analyzer, () => Promise.resolve(false));
  coordinator.setEnabled(true);
  const play = async (duration: number, timing: typeof fast) => {
    analyzer.timing = timing;
    const identity = String(duration);
    const source = { identity, duration, file: () => Promise.resolve(identity) };
    coordinator.setCurrent(duration, source);
    coordinator.setNext('next', { ...source, file: () => Promise.resolve('head') });
    await new Promise<void>((resolve) => setImmediate(resolve));
  };
  await play(120, fast);
  await play(180, integrated);
  await play(229, cpu);
  assert.deepEqual(started, []);
  await play(120, integrated);
  await play(180, cpu);
  assert.deepEqual(started, ['120', 'head', '180', 'head']);
  await coordinator.close();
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
