export type MixStyle =
  | 'exchange'
  | 'progressive_filter'
  | 'filter_sweep'
  | 'filter_expansion'
  | 'long_filter'
  | 'pop_delay'
  | 'pop_reverb'
  | 'smart_ring_out'
  | 'sweep'
  | 'quiet_blend'
  | 'blend';

export interface EchoOutConfig {
  start: number;
  cut: number;
  delay: number;
  feedback: number;
}

export interface ReverbOutConfig {
  start: number;
  send_end: number;
  dry_cut: number;
  decay: number;
  wet: number;
}

export type BandKnot = [number, number, number, number, number, number, number];
type Cutoffs = [aLp: number, aHp: number, bLp: number, bHp: number];
export type FilterKnot = [time: number, ...Cutoffs];

export interface TransitionStyle {
  style: MixStyle;
  handover?: number;
  band_knots: BandKnot[];
  filter_knots: FilterKnot[];
  echo_out?: EchoOutConfig;
  reverb_out?: ReverbOutConfig;
}

export const OPEN_LP = 22000;
export const OPEN_HP = 10;

const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const clamp01 = (u: number) => clamp(u, 0, 1);
const progress = (t: number, start: number, end: number) =>
  end <= start ? Number(t >= end) : clamp01((t - start) / (end - start));
const lerp = (a: number, b: number, u: number) => a + (b - a) * u;
const easeOut2 = (u: number) => 1 - (1 - u) ** 2;

function segment<T extends BandKnot | FilterKnot>(knots: readonly T[], time: number) {
  const index = knots.findIndex(([t]) => t >= time);
  const next = index < 0 ? knots.length - 1 : index;
  const a = knots[Math.max(0, next - 1)]!;
  const b = knots[next]!;
  return { a, b, u: a === b ? 0 : progress(time, a[0], b[0]) };
}

/** Match MixClock's smoothstep interpolation of explicit band gain knots. */
export function bandGains(knots: readonly BandKnot[], time: number): number[] {
  if (!knots.length) return [1, 1, 1, 0, 0, 0];
  const { a, b, u } = segment(knots, time);
  const smooth = u * u * (3 - 2 * u);
  return a.slice(1).map((gain, i) => lerp(gain, b[i + 1]!, smooth));
}

/** Match MixClock's log-frequency interpolation of 5-column filter knots. */
export function cutoffsAt(knots: readonly FilterKnot[], time: number): Cutoffs {
  if (!knots.length) return [OPEN_LP, OPEN_HP, OPEN_LP, OPEN_HP];
  const { a, b, u } = segment(knots, time);
  const hz = (i: 1 | 2 | 3 | 4) => a[i] * (b[i] / a[i]) ** u;
  return [hz(1), hz(2), hz(3), hz(4)];
}

function sampleTimes(duration: number, keyTimes: readonly number[]) {
  const times = [0, duration];
  for (const time of keyTimes) {
    if (
      time > 1e-4 &&
      time < duration - 1e-4 &&
      times.every((other) => Math.abs(time - other) >= 1e-4)
    )
      times.push(time);
    if (times.length === 48) break;
  }
  for (let i = 1; i < 32 && times.length < 48; i++) {
    const time = (duration * i) / 32;
    if (times.every((other) => Math.abs(time - other) >= 1e-4)) times.push(time);
  }
  return times.sort((a, b) => a - b);
}

export function sampleTransition(
  duration: number,
  keyTimes: readonly number[],
  evalAt: (time: number) => [gA: number, gB: number, ...Cutoffs],
): Pick<TransitionStyle, 'band_knots' | 'filter_knots'> {
  const band_knots: BandKnot[] = [];
  const filter_knots: FilterKnot[] = [];
  for (const t of sampleTimes(duration, keyTimes)) {
    const [gA, gB, aLp, aHp, bLp, bHp] = evalAt(t);
    const a = t === 0 ? 1 : t === duration ? 0 : clamp01(gA);
    const b = t === 0 ? 0 : t === duration ? 1 : clamp01(gB);
    band_knots.push([t, a, a, a, b, b, b]);
    filter_knots.push([
      t,
      clamp(aLp, 10, 24000),
      clamp(aHp, 10, 24000),
      clamp(bLp, 10, 24000),
      clamp(bHp, 10, 24000),
    ]);
  }
  return { band_knots, filter_knots };
}

/** Let B's percussion lead, trade the bass, and keep A's last accent above the new bass. */
export function buildExchange(
  duration: number,
  handover: number,
  beat: number,
  leadBody: boolean,
  tail?: { start: number; accent: 'instrumental' | 'vocal' | undefined },
): TransitionStyle {
  const tailStart = tail?.start;
  const entry = Math.min(1, duration * 0.1);
  const fade = Math.max(duration - entry, tailStart ?? 0);
  const release = tailStart ?? handover;
  const mid = leadBody ? 0.22 : 0.1;
  // Keep the attack intact, then pull the ringing highs behind B's first line.
  const hit = tail?.accent ? tail.start : undefined;
  const vocal = tail?.accent === 'vocal';
  const times = [
    entry,
    0.4 * handover,
    handover - 3 * beat,
    handover - 2 * beat,
    handover - beat,
    handover + beat,
    handover + 1.5 * beat,
    handover + 3.5 * beat,
    ...(hit === undefined
      ? []
      : [handover, hit - beat, hit - 0.12, hit - 0.04, hit + 0.04, hit + 0.14]),
    fade,
  ]
    .filter((t) => t > 0.01 && t < duration - 0.01)
    .sort((a, b) => a - b)
    .filter((t, i, sorted) => !i || t - sorted[i - 1]! > 0.01);
  const knots: BandKnot[] = [[0, 1, 1, 1, 0, 0, 0]];
  for (const t of times) {
    const body = 1 - progress(t, fade, duration);
    const bass =
      1 -
      0.35 * progress(t, handover - 3 * beat, handover - 2 * beat) -
      0.3 * progress(t, handover - 2 * beat, handover + beat);
    const enter = progress(t, 0, entry);
    const swap = progress(t, handover - 3 * beat, handover - beat);
    const high = 0.6 + 0.4 * progress(t, entry, 0.4 * handover);
    const retreat = vocal ? progress(t, handover, release) : 0;
    const decay = hit === undefined ? 0 : progress(t, hit + 0.04, hit + 0.14);
    knots.push([
      t,
      bass * body * (1 - 0.5 * retreat),
      body * (1 - 0.45 * retreat) * (1 - (vocal ? 0.45 : 0.1) * decay),
      body * (1 - 0.55 * retreat) * (1 - 0.5 * decay),
      progress(t, handover + 1.5 * beat, handover + 3.5 * beat),
      mid * enter + (1 - mid) * swap,
      high * enter + (1 - high) * swap,
    ]);
  }
  knots.push([duration, 0, 0, 0, 1, 1, 1]);
  return {
    style: 'exchange',
    handover,
    band_knots: knots,
    filter_knots: [
      [0, OPEN_LP, OPEN_HP, OPEN_LP, OPEN_HP],
      [release, OPEN_LP, OPEN_HP, OPEN_LP, OPEN_HP],
      [duration, 1200, OPEN_HP, OPEN_LP, OPEN_HP],
    ],
  };
}

// For a sung outro over a long instrumental intro, close the top end first.
// Cutoffs interpolate logarithmically. The gain fade is independent of the sweep.
export function buildProgressiveFilter(duration: number, exit: number): TransitionStyle {
  const span = Math.min(10, exit * 0.8);
  const start = exit - span;
  const fade = exit - 0.3 * span;
  return {
    style: 'progressive_filter',
    handover: fade,
    band_knots: [
      [0, 1, 1, 1, 0, 0, 0],
      [0.5, 1, 1, 1, 1, 1, 1],
      [fade, 1, 1, 1, 1, 1, 1],
      [exit - 0.14 * span, 0.8, 0.8, 0.8, 1, 1, 1],
      [exit, 0.12, 0.12, 0.12, 1, 1, 1],
      [duration, 0, 0, 0, 1, 1, 1],
    ],
    filter_knots: [
      [0, OPEN_LP, OPEN_HP, OPEN_LP, 18000],
      [start, OPEN_LP, OPEN_HP, OPEN_LP, 3500],
      [exit - 0.8 * span, 8000, OPEN_HP, OPEN_LP, 1800],
      [exit - 0.6 * span, 2500, 30, OPEN_LP, 300],
      [exit - 0.45 * span, 1600, 80, OPEN_LP, 100],
      [fade, 1300, 180, OPEN_LP, OPEN_HP],
      [exit - 0.25 * span, 1200, 180, OPEN_LP, OPEN_HP],
      [exit - 0.1 * span, 650, 180, OPEN_LP, OPEN_HP],
      [exit, 200, 180, OPEN_LP, OPEN_HP],
      [duration, 200, 180, OPEN_LP, OPEN_HP],
    ],
  };
}

export function buildFilterSweep(
  duration: number,
  opts?: { activeStart?: number; activeEnd?: number; tailStart?: number },
): TransitionStyle {
  if (opts?.tailStart !== undefined && opts.tailStart > 0 && opts.tailStart < duration) {
    const tailStart = opts.tailStart;
    const fadeIn = Math.min(0.3, tailStart * 0.08);
    const aLpStart = 0.65 * tailStart;
    const aBassStart = 0.8 * tailStart;
    const bArrive = 0.95 * tailStart;
    return {
      style: 'filter_sweep',
      ...sampleTransition(duration, [fadeIn, aLpStart, aBassStart, bArrive, tailStart], (t) => {
        if (t <= tailStart) {
          const bProg = progress(t, 0, bArrive);
          const landing = progress(t, aBassStart, tailStart);
          return [
            lerp(1, 0.82, landing),
            progress(t, 0, fadeIn),
            lerp(OPEN_LP, 5000, easeOut2(progress(t, aLpStart, tailStart))),
            lerp(OPEN_HP, 180, Math.sqrt(landing)),
            lerp(1200, OPEN_LP, bProg ** 2.5),
            lerp(20000, OPEN_HP, easeOut2(bProg)),
          ];
        }
        const tail = progress(t, tailStart, duration);
        return [0.82 * (1 - tail), 1, lerp(5000, 1200, tail), 180, OPEN_LP, OPEN_HP];
      }),
    };
  }

  const start = (opts?.activeStart ?? 0) * duration;
  const end = (opts?.activeEnd ?? 1) * duration;
  const span = Math.max(1e-3, end - start);
  const fadeIn = start + Math.min(0.3, span * 0.08);
  const fadeOut = end - Math.min(0.35, span * 0.08);
  return {
    style: start > 0 || end < duration ? 'long_filter' : 'filter_sweep',
    ...sampleTransition(duration, [start, fadeIn, fadeOut, end], (t) => {
      const v = progress(t, start, end);
      return [
        1 - progress(t, fadeOut, end),
        progress(t, start, fadeIn),
        lerp(OPEN_LP, 200, easeOut2(v)),
        OPEN_HP,
        lerp(1200, OPEN_LP, v ** 4),
        lerp(20000, OPEN_HP, easeOut2(v)),
      ];
    }),
  };
}

export function sourceAt(clock: [number, number][], time: number, from: 0 | 1 = 0): number {
  const to = 1 - from;
  // Long transitions can have over a thousand knots on each clock.
  let i = 0;
  let end = clock.length;
  while (i < end) {
    const mid = (i + end) >> 1;
    if (clock[mid]![from] < time) i = mid + 1;
    else end = mid;
  }
  if (i === 0) return clock[0]![to]!;
  if (i === clock.length) return clock.at(-1)![to]!;
  const a = clock[i - 1]!;
  const b = clock[i]!;
  return a[to]! + ((b[to]! - a[to]!) * (time - a[from])) / (b[from] - a[from]);
}

// Map a fraction of the executed phrase back to elapsed time on this deck.
export function phraseTime(clock: [number, number][], exit: number, fraction: number) {
  return sourceAt(clock, lerp(clock[0]![1], sourceAt(clock, exit), fraction), 1);
}

// Style 8 and 9 sweep on each song's clock. The mixer ramps use elapsed seconds.
// Stop at the phrase boundary, even when the plan includes an additional tail.
export function buildEightBarFilter(
  style: 'filter_sweep' | 'filter_expansion',
  duration: number,
  exit: number,
  clockA: [number, number][],
  clockB: [number, number][],
): TransitionStyle {
  const expansion = style === 'filter_expansion';
  const endA = sourceAt(clockA, exit);
  const endB = sourceAt(clockB, exit);
  // Include the exact window edges and extra points near the steep square-root ramps.
  const keys = expansion
    ? [
        ...[0.5, 0.501, 0.505, 0.51, 0.75, 0.97, 0.98, 0.99].map((u) =>
          phraseTime(clockA, exit, u),
        ),
        ...[0.001, 0.005, 0.01, 0.5, 0.75].map((u) => phraseTime(clockB, exit, u)),
      ]
    : [];
  const filter_knots = sampleTimes(exit, keys).map<FilterKnot>((t) => {
    const a = progress(sourceAt(clockA, t), clockA[0]![1], endA);
    const b = progress(sourceAt(clockB, t), clockB[0]![1], endB);
    if (!expansion)
      return [
        t,
        lerp(20000, 200, easeOut2(a)),
        OPEN_HP,
        lerp(1200, 20000, b ** 4),
        lerp(20000, OPEN_HP, easeOut2(b)),
      ];
    return [
      t,
      lerp(20000, 20, easeOut2(progress(a, 0.5, 1))),
      lerp(20, 200, Math.sqrt(progress(a, 0.5, 0.75))),
      lerp(1000, 20000, Math.sqrt(progress(b, 0, 0.75))),
      lerp(1000, 20, easeOut2(progress(b, 0.5, 0.75))),
    ];
  });
  // Densify the 300 ms linear ramps for the engine's smoothstep gain interpolation.
  const band_knots: BandKnot[] = [];
  for (let i = 0; i <= 6; i++) {
    const gain = i / 6;
    band_knots.push([0.3 * gain, 1, 1, 1, gain, gain, gain]);
  }
  for (let i = 6; i >= 0; i--) {
    const gain = i / 6;
    band_knots.push([exit - 0.3 * gain, gain, gain, gain, 1, 1, 1]);
  }
  if (duration > exit) {
    band_knots.push([duration, 0, 0, 0, 1, 1, 1]);
    const tail: FilterKnot = [...filter_knots.at(-1)!];
    tail[0] = duration;
    filter_knots.push(tail);
  }
  return { style, band_knots, filter_knots };
}

export function buildPopDelay(duration: number, cut: number, delay: number): TransitionStyle {
  const safeDelay = clamp(delay, 0.1, 1.0);
  const start = Math.max(0, cut - safeDelay);
  const entry = Math.max(0, cut - 0.15);
  const open = Math.min(duration, cut + Math.min(safeDelay, 0.45));
  return {
    style: 'pop_delay',
    ...sampleTransition(duration, [start, entry, cut, open], (t) => [
      1 - 0.35 * progress(t, start, cut) - 0.65 * progress(t, cut, duration),
      progress(t, entry, open),
      lerp(OPEN_LP, 3500, easeOut2(progress(t, start, cut))),
      lerp(OPEN_HP, 200, Math.sqrt(progress(t, start, cut))),
      OPEN_LP,
      lerp(4500, OPEN_HP, easeOut2(progress(t, entry, open))),
    ]),
    echo_out: { start, cut, delay: safeDelay, feedback: 0.55 },
  };
}

export function buildPopReverb(duration: number, handover: number): TransitionStyle {
  const start = duration * 0.25;
  const sendEnd = duration * 0.55;
  const dryCut = duration * 0.72;
  const entry = Math.min(sendEnd, handover * 0.75);
  return {
    style: 'pop_reverb',
    ...sampleTransition(duration, [start, sendEnd, dryCut, entry, handover], (t) => {
      const v = progress(t, start, dryCut);
      const b = progress(t, entry, handover);
      return [
        1 - v,
        b,
        lerp(OPEN_LP, 200, easeOut2(v)),
        lerp(OPEN_HP, 550, Math.sqrt(v)),
        lerp(800, OPEN_LP, b * b),
        lerp(3200, OPEN_HP, easeOut2(b)),
      ];
    }),
    reverb_out: { start, send_end: sendEnd, dry_cut: dryCut, decay: 4.5, wet: 0.48 },
  };
}

export function buildSmartRingOut(duration: number, opts?: { reverb?: boolean }): TransitionStyle {
  const fadeIn = Math.min(2.0, duration * 0.65);
  const fadeOut = duration * 0.65;
  const hpEnd = Math.min(1.0, fadeIn);
  return {
    style: 'smart_ring_out',
    ...sampleTransition(duration, [hpEnd, fadeIn, fadeOut], (t) => [
      1 - progress(t, fadeOut, duration),
      Math.sqrt(progress(t, 0, fadeIn)),
      OPEN_LP,
      OPEN_HP,
      OPEN_LP,
      lerp(600, OPEN_HP, progress(t, 0, hpEnd)),
    ]),
    ...(opts?.reverb
      ? {
          reverb_out: {
            start: 0,
            send_end: Math.min(duration * 0.45, 1.5),
            dry_cut: duration,
            decay: 4.5,
            wet: 0.45,
          },
        }
      : {}),
  };
}

export function buildUnsyncedSweep(duration: number): TransitionStyle {
  const fadeIn = Math.min(0.4, duration);
  const fadeOut = Math.max(0, duration - 0.5);
  return {
    style: 'sweep',
    ...sampleTransition(duration, [fadeIn, fadeOut], (t) => {
      const u = progress(t, 0, duration);
      return [
        1 - progress(t, fadeOut, duration),
        progress(t, 0, fadeIn),
        lerp(OPEN_LP, 180, easeOut2(u)),
        OPEN_HP,
        lerp(1200, OPEN_LP, u ** 4),
        lerp(14000, OPEN_HP, easeOut2(u)),
      ];
    }),
  };
}
