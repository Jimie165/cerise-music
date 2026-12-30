import type { Beat, TrackAnalysis } from '@main/automix/planner.js';

const PHRASE_BARS = 4;
/** Contradicting downbeats needed before the bar count restarts, as after a two-beat bar. */
const BAR_JUMP = 3;
/** Over a whole song the detector slips more often than the music really changes its bars. */
const SONG_BAR_JUMP = 10;
const MAX_SILENT_BARS = 2;
/** Section evidence needed off the count before it restarts, as after an extra bar. */
const PHRASE_JUMP = 1;

export interface Bar {
  time: number;
  /** Position in `beats`, for counting back a number of beats. */
  beat: number;
  /** Starts a four-bar phrase. */
  phrase: boolean;
  /** How strongly the section changes here, from 0 to 1. */
  section: number;
}

export interface PhraseGrid {
  /** Measured beats, with the missing ones filled in. */
  beats: number[];
  meter: number;
  bars: Bar[];
  /** Phrases are counted from the first bar of the song. */
  counted: boolean;
}

function beatPeriod(track: TrackAnalysis): number | null {
  const beats = track.beats.filter(({ probability }) => probability >= 0.5);
  const gaps = beats
    .slice(1)
    .map((beat, i) => beat.time - beats[i]!.time)
    .filter((gap) => gap >= 0.25 && gap <= 1.2)
    .sort((x, y) => x - y);
  return gaps.length >= 8 ? gaps[gaps.length >> 1]! : null;
}

function filledBeats(beats: readonly Beat[], period: number): number[] {
  const times: number[] = [];
  for (const { time, probability } of beats) {
    if (probability < 0.5) continue;
    const previous = times.at(-1);
    if (previous !== undefined) {
      const gap = time - previous;
      if (gap < 0.6 * period) continue;
      const steps = Math.max(1, Math.round(gap / period));
      for (let i = 1; i < steps; i++) times.push(previous + (gap * i) / steps);
    }
    times.push(time);
  }
  return times;
}

/**
 * Finds which steps start a cycle of `length`, given evidence for a start at each step.
 * The count carries through missing or doubled evidence, and restarts only where that
 * explains at least `jump` more of it.
 */
function cycleStarts(evidence: readonly number[], length: number, jump: number): boolean[] {
  let scores = Array<number>(length).fill(0);
  const origins: number[][] = [];
  for (const value of evidence) {
    const best = scores.indexOf(Math.max(...scores));
    const origin: number[] = [];
    scores = scores.map((_, position) => {
      const previous = (position + length - 1) % length;
      const from = scores[best]! - jump > scores[previous]! ? best : previous;
      origin.push(from);
      return scores[from]! - (from === previous ? 0 : jump) + (position === 0 ? value : 0);
    });
    origins.push(origin);
  }
  const starts = Array<boolean>(evidence.length).fill(false);
  let position = scores.indexOf(Math.max(...scores));
  for (let i = evidence.length - 1; i >= 0; i--) {
    starts[i] = position === 0;
    position = origins[i]![position]!;
  }
  return starts;
}

function nearest(times: readonly number[], time: number): number {
  let best = 0;
  for (let i = 1; i < times.length; i++)
    if (Math.abs(times[i]! - time) < Math.abs(times[best]! - time)) best = i;
  return best;
}

/** How far a level moves, in log units, from the `bars` before each bar line to those after. */
function levelSteps(
  track: TrackAnalysis,
  times: readonly number[],
  values: readonly number[],
  floor: number,
  bars: number,
): number[] {
  const mean = (from: number, to: number) => {
    const slice = values.slice(
      Math.max(0, Math.round((from - track.start) * 10)),
      Math.max(0, Math.round((to - track.start) * 10)),
    );
    return slice.length ? slice.reduce((sum, value) => sum + value, 0) / slice.length : 0;
  };
  return times.map((time, i) => {
    const before = times[i - bars];
    const after = times[i + bars];
    if (before === undefined || after === undefined) return 0;
    return Math.abs(Math.log((mean(time, after) + floor) / (mean(before, time) + floor)));
  });
}

/** Keeps local peaks, from 0 to 1 for the clear changes of the window. */
function boundaryPeaks(values: readonly number[]): number[] {
  const base = values.toSorted((x, y) => x - y)[values.length >> 1] ?? 0;
  const peaks = values.map((value, i) =>
    value >= (values[i - 1] ?? 0) && value > (values[i + 1] ?? 0) ? Math.max(0, value - base) : 0,
  );
  // The stop at the end of a track outweighs every musical change, so scale to the typical one.
  const strongest = peaks
    .filter((value) => value > 0)
    .sort((x, y) => y - x)
    .slice(0, 5);
  const typical = strongest[strongest.length >> 1] ?? 1;
  return peaks.map((value) => Math.min(1, value / typical));
}

/**
 * Downbeats go missing or double in breakdowns and outros, and one loud accent says little
 * about where a phrase starts. Bars are counted on the beats, and phrases on all the section
 * changes in the window together. With `fromStart`, phrases are counted from the first bar of
 * the song instead, where its beats are known from there.
 */
export function phraseGrid(track: TrackAnalysis, fromStart = false): PhraseGrid | null {
  const period = beatPeriod(track);
  if (!period) return null;
  const downbeats = track.downbeats.filter(({ probability }) => probability >= 0.5);
  const gaps = downbeats
    .slice(1)
    .map((beat, i) => beat.time - downbeats[i]!.time)
    .sort((x, y) => x - y);
  if (!gaps.length) return null;
  const meter = Math.round(gaps[gaps.length >> 1]! / period);
  if (meter < 2 || meter > 7) return null;

  const beats = filledBeats(track.beats, period);
  // Bars cannot be counted through a long passage without beats.
  const steady = !track.beats.some(
    ({ time }, i) => i > 0 && time - track.beats[i - 1]!.time > MAX_SILENT_BARS * meter * period,
  );
  const counted = fromStart && steady && beats[0]! < track.start;
  // The last beats often go undetected as the song rings out, while its final phrase still counts.
  if (counted) while (beats.at(-1)! + period <= track.end) beats.push(beats.at(-1)! + period);
  const downbeat = Array<number>(beats.length).fill(0);
  for (const { time, probability } of downbeats) {
    const i = nearest(beats, time);
    if (Math.abs(beats[i]! - time) <= period / 4) downbeat[i] = probability;
  }
  const barsAt = (jump: number) =>
    cycleStarts(downbeat, meter, jump).flatMap((start, i) => (start ? [i] : []));
  const barBeats = barsAt(BAR_JUMP).filter((i) => beats[i]! >= track.start);
  // The song's count says which bars start a phrase. A short bar late in the song moves them off
  // it, so where they are comes from the downbeats nearby.
  const lines = counted ? barsAt(SONG_BAR_JUMP).filter((_, i) => i % PHRASE_BARS === 0) : [];

  const times = barBeats.map((i) => beats[i]!);
  const novelty = Array<number>(times.length).fill(0);
  for (const anchor of track.anchors) {
    const i = nearest(times, anchor.time);
    if (Math.abs(times[i]! - anchor.time) <= period / 4) novelty[i] = anchor.novelty;
  }
  const loud = track.rms.toSorted((x, y) => y - x)[Math.floor(track.rms.length / 10)]!;
  const voice = levelSteps(track, times, track.vocal_ratio, 0.1, 2).map((step, i) =>
    times[i - 2]! >= track.voice_start && times[i + 2]! <= track.voice_end ? step : 0,
  );
  const evidence = [
    novelty,
    levelSteps(track, times, track.rms, loud / 20, 1),
    levelSteps(track, times, track.low_rms, loud / 20, 1),
    voice,
  ].map(boundaryPeaks);
  // The spectrum counts as much as the two levels together, and so do the vocals.
  const section = times.map((_, i) => {
    const [spectrum, level, bass, voice] = evidence.map((values) => values[i]!) as [
      number,
      number,
      number,
      number,
    ];
    return (spectrum + (level + bass) / 2 + voice) / 3;
  });
  // A track usually opens on a phrase.
  if (track.start === 0) {
    const opening = track.rms.findIndex((value) => value >= loud / 60) / 10;
    const first = times.findIndex((time) => time >= opening - 0.15);
    if (first >= 0) section[first] = 1;
  }
  const phrases = counted
    ? barBeats.map((beat, i) =>
        lines.some((line) => line <= beat && line > (barBeats[i - 1] ?? beat - meter)),
      )
    : cycleStarts(section, PHRASE_BARS, PHRASE_JUMP);
  return {
    beats,
    meter,
    counted,
    bars: barBeats.map((beat, i) => ({
      time: beats[beat]!,
      beat,
      phrase: phrases[i]!,
      section: section[i]!,
    })),
  };
}
