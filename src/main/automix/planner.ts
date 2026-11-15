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
function fit(track: TrackAnalysis, start: number, end: number) {
  if (start < track.valid_start || end > track.valid_end) return null;
  const beats = track.beats.filter((beat) => beat.time >= start - 0.04 && beat.time <= end + 0.04);
  if (
    beats.length < 8 ||
    beats.some((beat) => beat.probability < 0.5) ||
    beats.reduce((sum, beat) => sum + beat.probability, 0) / beats.length < 0.75 ||
    Math.abs(beats[0]!.time - start) > 0.04
  )
    return null;
  const center = (beats.length - 1) / 2;
  const mean = beats.reduce((sum, beat) => sum + beat.time, 0) / beats.length;
  let numerator = 0,
    denominator = 0;
  beats.forEach((beat, i) => {
    numerator += (i - center) * (beat.time - mean);
    denominator += (i - center) ** 2;
  });
  const period = numerator / denominator;
  const errors = beats.map((beat, i) => Math.abs(beat.time - (mean + (i - center) * period)));
  if (period < 0.25 || period > 1.2 || Math.max(...errors) > 0.04) return null;
  return { period, error: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length) };
}
/** Observed grids only: missing beats, weak evidence, vocal conflicts or uncovered cues reject. */
export function planMix(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  let best: { cost: number; plan: MixPlan } | null = null;
  const endings = [...a.anchors.map((anchor) => anchor.time), a.valid_end];
  for (const outgoing of a.anchors) {
    const aStart = outgoing.time;
    if (aStart < position + 4) continue;
    for (const end of endings) {
      if (end <= aStart || end > a.valid_end) continue;
      if (envelope(a, 'vocal_ratio', end - 0.1) > 0.15) continue;
      const gridA = fit(a, aStart, end);
      if (!gridA) continue;
      for (const incoming of b.anchors) {
        const bStart = incoming.time;
        if (
          envelope(b, 'vocal_ratio', bStart) > 0.15 ||
          envelope(b, 'vocal_ratio', bStart - 0.3) > 0.15
        )
          continue;
        let gridB = fit(b, bStart, Math.min(b.valid_end, bStart + end - aStart));
        if (!gridB) continue;
        const bEnd = bStart + ((end - aStart) * gridB.period) / gridA.period;
        gridB = fit(b, bStart, bEnd);
        if (!gridB || bEnd > b.valid_end) continue;
        const ratio = gridB.period / gridA.period;
        if (Math.abs(ratio - 1) > 0.08 || Math.abs(1 / ratio - 1) > 0.08) continue;
        let conflict = 0;
        for (let time = aStart; time < end; time += 0.1)
          if (
            envelope(a, 'vocal_ratio', time) > 0.15 &&
            envelope(b, 'vocal_ratio', bStart + (time - aStart) * ratio) > 0.15
          )
            conflict += 0.1;
        if (conflict > 0.5) continue;
        // Both decks follow a common phase. Its period moves smoothly from A to B.
        const steps = Math.max(64, Math.ceil((end - aStart) / 0.04));
        const phase = [0];
        let previous = 1 / gridA.period;
        for (let i = 1; i <= steps; i++) {
          const u = i / steps;
          const frequency =
            1 / (gridA.period + (gridB.period - gridA.period) * u * u * (3 - 2 * u));
          phase.push(phase[i - 1]! + (previous + frequency) / 2 / steps);
          previous = frequency;
        }
        const beatCount = (end - aStart) / gridA.period;
        const duration = beatCount / phase[steps]!;
        const clockA: [number, number][] = [],
          clockB: [number, number][] = [];
        for (let i = 0; i <= steps; i++) {
          const time = (duration * i) / steps,
            beats = duration * phase[i]!;
          clockA.push([time, aStart + gridA.period * beats]);
          clockB.push([time, bStart + gridB.period * beats]);
        }
        const levelA = envelope(a, 'rms', aStart),
          levelB = envelope(b, 'rms', bStart);
        if (levelA < 0.001 || levelB < 0.001) continue;
        const gain = Math.max(10 ** (-6 / 20), Math.min(10 ** (6 / 20), levelA / levelB));
        const cost =
          (a.valid_end - end) * 0.15 +
          bStart * 0.03 +
          conflict * 10 +
          Math.abs(Math.log(ratio)) * 3 -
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
  return best?.plan ?? null;
}
