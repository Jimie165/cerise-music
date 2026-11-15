export interface Beat {
  time: number;
  probability: number;
}
export interface TrackAnalysis {
  version: number;
  start: number;
  end: number;
  valid_start: number;
  valid_end: number;
  beats: Beat[];
  downbeats: Beat[];
  anchors: { time: number; novelty: number }[];
  rms: number[];
  vocal_ratio: number[];
}
export interface MixPlan {
  a_start: number;
  b_entry: number;
  duration: number;
  handover: number;
  clock_a: [number, number][];
  clock_b: [number, number][];
  incoming_gain: number;
  grid_error_ms: number;
}
function envelope(track: TrackAnalysis, field: 'rms' | 'vocal_ratio', time: number): number {
  const index = Math.floor((time - track.start) * 10);
  if (index < 0 || index >= track[field].length) throw new Error('分析覆盖不足');
  return track[field][index]!;
}
/** Median level; single 100 ms frames are noisy. */
function level(track: TrackAnalysis, from: number, to: number): number {
  const values: number[] = [];
  for (let time = from; time < Math.min(to, track.valid_end); time += 0.1)
    values.push(envelope(track, 'rms', time));
  values.sort((x, y) => x - y);
  return values[values.length >> 1] ?? 0;
}
function incomingGain(a: TrackAnalysis, aStart: number, b: TrackAnalysis, bStart: number) {
  const levelA = level(a, aStart, aStart + 3),
    levelB = level(b, bStart, bStart + 3);
  if (levelA < 0.001 || levelB < 0.001) return null;
  // Never boost: quiet intros are intentional.
  return Math.max(10 ** (-6 / 20), Math.min(1, levelA / levelB));
}
const smooth = (value: number) => {
  const p = Math.min(1, Math.max(0, value));
  return p * p * (3 - 2 * p);
};
/** Mid/high gains of the native envelope (player.cpp). */
const bodyA = (p: number) => Math.cos((smooth((p - 0.65) / 0.35) * Math.PI) / 2);
const bodyB = (p: number) => Math.sin((smooth(p / 0.65) * Math.PI) / 2);
const MAX_VOCAL_OVERLAP = 1.5;
/** Seconds in which both voices sing above -6 dB. */
function vocalConflict(
  a: TrackAnalysis,
  aStart: number,
  end: number,
  b: TrackAnalysis,
  bStart: number,
  ratio: number,
): number {
  let conflict = 0;
  for (let time = aStart; time < end; time += 0.1) {
    const p = (time - aStart) / (end - aStart);
    if (
      bodyA(p) > 0.5 &&
      bodyB(p) > 0.5 &&
      envelope(a, 'vocal_ratio', time) > 0.15 &&
      envelope(b, 'vocal_ratio', bStart + (time - aStart) * ratio) > 0.15
    )
      conflict += 0.1;
  }
  return conflict;
}
/** Entering B mid-phrase costs about as much as dropping 7 s of A. */
const entryPenalty = (b: TrackAnalysis, time: number) =>
  time > b.start &&
  (envelope(b, 'vocal_ratio', time) > 0.15 || envelope(b, 'vocal_ratio', time - 0.3) > 0.15)
    ? 1
    : 0;
/** Constant-tempo fit; a missed beat leaves a gap instead of shifting later beats. */
function fit(track: TrackAnalysis, start: number, end: number) {
  if (start < track.valid_start || end > track.valid_end) return null;
  const window = track.beats.filter((beat) => beat.time >= start - 0.04 && beat.time <= end + 0.04);
  const trusted = window.filter((beat) => beat.probability >= 0.5);
  if (
    trusted.length < 8 ||
    window[0] !== trusted[0] ||
    Math.abs(trusted[0]!.time - start) > 0.04 ||
    trusted.reduce((sum, beat) => sum + beat.probability, 0) / trusted.length < 0.75
  )
    return null;
  const gaps = trusted.slice(1).map((beat, i) => beat.time - trusted[i]!.time);
  const estimate = gaps.toSorted((x, y) => x - y)[gaps.length >> 1]!;
  if (estimate < 0.25 || estimate > 1.2) return null;
  const numbers = [0];
  for (const gap of gaps) {
    const step = Math.round(gap / estimate);
    if (step < 1 || step > 2) return null;
    numbers.push(numbers.at(-1)! + step);
  }
  if (trusted.length / (numbers.at(-1)! + 1) < 0.9) return null;
  const meanN = numbers.reduce((sum, n) => sum + n, 0) / numbers.length;
  const meanT = trusted.reduce((sum, beat) => sum + beat.time, 0) / trusted.length;
  let numerator = 0,
    denominator = 0;
  trusted.forEach((beat, i) => {
    numerator += (numbers[i]! - meanN) * (beat.time - meanT);
    denominator += (numbers[i]! - meanN) ** 2;
  });
  const period = numerator / denominator;
  const errors = trusted.map((beat, i) =>
    Math.abs(beat.time - (meanT + (numbers[i]! - meanN) * period)),
  );
  if (period < 0.25 || period > 1.2 || Math.max(...errors) > 0.04) return null;
  return { period, error: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) };
}
/** Beat-matched plan, including half/double time. A may still sing as it fades out. */
function beatMatched(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  let best: { cost: number; plan: MixPlan } | null = null;
  const endings = [...a.anchors.map((anchor) => anchor.time), a.valid_end];
  for (const outgoing of a.anchors) {
    const aStart = outgoing.time;
    if (aStart < position + 4) continue;
    for (const end of endings) {
      if (end <= aStart || end > a.valid_end) continue;
      const gridA = fit(a, aStart, end);
      if (!gridA) continue;
      for (const incoming of b.anchors) {
        const bStart = incoming.time;
        const probe = fit(b, bStart, Math.min(b.valid_end, bStart + end - aStart));
        if (!probe) continue;
        for (const multiple of [1, 2, 0.5]) {
          const ratio = (probe.period * multiple) / gridA.period;
          if (Math.abs(ratio - 1) > 0.08 || Math.abs(1 / ratio - 1) > 0.08) continue;
          const bEnd = bStart + (end - aStart) * ratio;
          const gridB = fit(b, bStart, bEnd);
          if (!gridB || bEnd > b.valid_end) continue;
          const shared = gridB.period * multiple;
          const conflict = vocalConflict(a, aStart, end, b, bStart, shared / gridA.period);
          if (conflict > MAX_VOCAL_OVERLAP) continue;
          const gain = incomingGain(a, aStart, b, bStart);
          if (gain === null) continue;
          // Both decks follow a common phase. Its period moves smoothly from A to B.
          const steps = Math.max(64, Math.ceil((end - aStart) / 0.04));
          const phase = [0];
          let previous = 1 / gridA.period;
          for (let i = 1; i <= steps; i++) {
            const u = i / steps;
            const frequency = 1 / (gridA.period + (shared - gridA.period) * u * u * (3 - 2 * u));
            phase.push(phase[i - 1]! + (previous + frequency) / 2 / steps);
            previous = frequency;
          }
          const duration = (end - aStart) / gridA.period / phase[steps]!;
          const clockA: [number, number][] = [],
            clockB: [number, number][] = [];
          for (let i = 0; i <= steps; i++) {
            const time = (duration * i) / steps,
              beats = duration * phase[i]!;
            clockA.push([time, aStart + gridA.period * beats]);
            clockB.push([time, bStart + shared * beats]);
          }
          const cost =
            (a.valid_end - end) * 0.15 +
            bStart * 0.03 +
            conflict * 10 +
            Math.abs(Math.log(shared / gridA.period)) * 3 +
            (multiple === 1 ? 0 : 0.5) +
            entryPenalty(b, bStart) -
            outgoing.novelty -
            incoming.novelty;
          if (!best || cost < best.cost)
            best = {
              cost,
              plan: {
                a_start: aStart,
                b_entry: bStart,
                duration,
                // 新歌刚明显出声时切歌：按原生 bodyB 曲线，此时新歌主体约 -6dB，旧歌仍满音量、低频未交接。
                handover: duration * 0.25,
                clock_a: clockA,
                clock_b: clockB,
                incoming_gain: gain,
                grid_error_ms: Math.max(gridA.error, gridB.error) * 1000,
              },
            };
        }
      }
    }
  }
  return best?.plan ?? null;
}
/** Relative to the loud part of the window. */
const SILENCE = 10 ** (-40 / 20),
  FADING = 10 ** (-6 / 20);
const MIN_BLEND = 1,
  MAX_BLEND = 12;
function loudness(track: TrackAnalysis): number {
  const sorted = track.rms.toSorted((x, y) => x - y);
  return sorted[Math.floor(sorted.length * 0.9)]!;
}
/** Native-speed blend from where A fades (-6 dB) to near silence; B enters at its first sound. */
function blend(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  const loudA = loudness(a),
    loudB = loudness(b);
  if (loudA <= 0 || loudB <= 0) return null;
  let last = a.rms.length - 1;
  while (last >= 0 && a.rms[last]! < loudA * SILENCE) last--;
  if (last < 0) return null;
  let fade = last;
  const peak = (i: number) => Math.max(...a.rms.slice(Math.max(0, i - 5), i + 6));
  while (fade > 0 && peak(fade) < loudA * FADING) fade--;
  const end = a.start + (last + 1) / 10;
  const natural = Math.min(MAX_BLEND, Math.max(MIN_BLEND, (last + 1 - fade) / 10));
  const aStart = Math.max(end - natural, a.start, position + 4);
  const duration = end - aStart;
  const first = b.rms.findIndex((value) => value >= loudB * SILENCE);
  if (duration < MIN_BLEND || first < 0) return null;
  const bStart = b.start + first / 10;
  if (bStart + duration > b.end) return null;
  return {
    a_start: aStart,
    b_entry: bStart,
    duration,
    handover: duration * 0.25,
    clock_a: [
      [0, aStart],
      [duration, end],
    ],
    clock_b: [
      [0, bStart],
      [duration, bStart + duration],
    ],
    incoming_gain: 1,
    grid_error_ms: 0,
  };
}
/** Beat-matched when possible, otherwise a native-speed blend. */
export function planMix(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  return beatMatched(a, b, position) ?? blend(a, b, position);
}
