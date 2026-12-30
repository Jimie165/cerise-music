import type { AutoMixMode } from '@shared/automix.js';
import { phraseGrid, type Bar, type PhraseGrid } from '@main/automix/phrases.js';
import {
  bandGains,
  buildExchange,
  buildEightBarFilter,
  buildFilterSweep,
  buildPopDelay,
  buildPopReverb,
  buildProgressiveFilter,
  buildSmartRingOut,
  cutoffsAt,
  phraseTime,
  sourceAt,
  type BandKnot,
  type EchoOutConfig,
  type FilterKnot,
  type MixStyle,
  type ReverbOutConfig,
  type TransitionStyle,
} from '@main/automix/styles.js';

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
  /** At the end of a song, these and the downbeats start from its first beat. */
  beats: Beat[];
  downbeats: Beat[];
  anchors: { time: number; novelty: number }[];
  rms: number[];
  low_rms: number[];
  chroma: number[][];
  pulse: number[];
  /** Zero outside `voice_start` to `voice_end`, where vocals were not separated. */
  vocal_ratio: number[];
  voice_start: number;
  voice_end: number;
  /** Only the blocks nearest this edge have been separated. */
  partial_voice?: { edge: 'head' | 'tail'; boundary: number; energy: number[] };
}

export interface MixPlan {
  style: MixStyle;
  a_start: number;
  b_entry: number;
  duration: number;
  handover: number;
  announce: number;
  clock_a: [number, number][];
  clock_b: [number, number][];
  incoming_gain: number;
  grid_error_ms: number;
  lead_beat: boolean;
  lead_body: boolean;
  band_knots: BandKnot[];
  filter_knots: FilterKnot[];
  echo_out?: EchoOutConfig;
  reverb_out?: ReverbOutConfig;
}

export interface PlanDiagnostics {
  plan: MixPlan | null;
  candidateCount: number;
  rejections: Record<string, number>;
}

const MAX_STRETCH = 0.26;
const MAX_SHORT_STRETCH = 0.16;
const VOICE = 0.15;
const SILENT_VOICE = 0.08;
const MIN_LINE = 0.3;
const MAX_LEAD_ERROR_MS = 15;
const MIN_EXCHANGE_PULSE = 0.38;
const MAX_TAIL = 3.5;
/** Singing an eight-bar sweep may leave out of either song, as Apple's own mixes do. */
const MAX_SWEEP_SKIP = 6;
/** The next track takes over within this share of its analysed opening. */
const MAX_LANDING = 0.7;
/** From here into the next track, landing this much later costs a cue about two thirds. */
const LATE_LANDING = 40;
const LATE_SECONDS = 20;
/** However long its intro, the next track plays alone from here. */
const LATEST_END = 60;
/** The most a phrase may speed up or slow down from its first beat to its last. */
const MAX_TEMPO_DRIFT = 0.15;
const PHRASE_LENGTHS = [8, 4, 16];
/** Aggressive prefers whole phrases, and leaves shorter mixes to the standard rules. */
const MIN_AGGRESSIVE_BARS = 8;
/** The long filter hands over here in its phrase. The rest eases the next track back to speed. */
const LONG_FILTER_LANDING = 0.75;
/** Share of a song's loud bass level that counts as its full level. */
const FULL_BASS = 0.9;
/** Level of a chorus against the loudest passages and against the eight bars before it. */
const CHORUS_LEVEL = 0.8;
const CHORUS_RISE = 1.1;
/** A later chorus would skip too much of the song. */
const LATEST_CHORUS = 55;
const CHORUS_SECTION = 0.3;
/** A section change this clear is a cue even off the phrase count. */
const CLEAR_SECTION = 0.5;
/** Leaving this much music unplayed costs a cue about two thirds of its score. */
const KEEP_SECONDS = 30;
/** Upper bound of styleScore, for skipping pairs that cannot win. */
const MAX_STYLE_SCORE = 18;

const POLICIES = {
  conservative: {
    skippedVoice: 0,
    skippedLead: 0,
    maskedVoice: 0.5,
    overlapVoice: 0,
    stretch: 0.1,
    wideStretch: 0.1,
    levelRatio: 8,
    cut: 8,
    gridError: 15,
    tempoMultiples: [1] as readonly number[],
  },
  standard: {
    skippedVoice: 0.5,
    skippedLead: 2,
    maskedVoice: 2,
    overlapVoice: 1,
    stretch: 0.18,
    wideStretch: MAX_STRETCH,
    levelRatio: 16,
    cut: Infinity,
    gridError: Infinity,
    tempoMultiples: [1, 2, 0.5] as readonly number[],
  },
  aggressive: {
    skippedVoice: Infinity,
    skippedLead: Infinity,
    maskedVoice: Infinity,
    overlapVoice: Infinity,
    stretch: 0.22,
    wideStretch: MAX_STRETCH,
    levelRatio: 16,
    cut: Infinity,
    gridError: Infinity,
    tempoMultiples: [1, 2, 0.5] as readonly number[],
  },
} as const;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function envelope(
  track: TrackAnalysis,
  field: 'rms' | 'low_rms' | 'vocal_ratio' | 'pulse',
  time: number,
): number {
  const arr = track[field];
  if (!arr.length) return 0;
  const index = clamp(Math.floor((time - track.start) * 10), 0, arr.length - 1);
  return arr[index]!;
}

function medianLevel(
  track: TrackAnalysis,
  from: number,
  to: number,
  field: 'rms' | 'low_rms' | 'vocal_ratio' | 'pulse' = 'rms',
): number {
  const values: number[] = [];
  for (let t = Math.max(from, track.start); t < Math.min(to, track.end); t += 0.1)
    values.push(envelope(track, field, t));
  if (!values.length) return 0;
  values.sort((x, y) => x - y);
  return values[values.length >> 1]!;
}

function percentile(values: readonly number[], q: number): number {
  if (!values.length) return 0;
  const sorted = values.toSorted((x, y) => x - y);
  return sorted[clamp(Math.floor(sorted.length * q), 0, sorted.length - 1)]!;
}

function vocalLines(track: TrackAnalysis): boolean[] {
  const sung = track.vocal_ratio.map((value) => value >= VOICE);
  for (let i = 0; i < sung.length;) {
    let j = i;
    while (j < sung.length && sung[j] === sung[i]) j++;
    if (sung[i] && j - i < MIN_LINE * 10 - 1e-6) sung.fill(false, i, j);
    i = j;
  }
  return sung;
}

function singsAt(track: TrackAnalysis, sung: readonly boolean[], time: number): boolean {
  if (!sung.length) return false;
  const index = clamp(Math.floor((time - track.start) * 10), 0, sung.length - 1);
  return sung[index]!;
}

function sungSeconds(
  track: TrackAnalysis,
  sung: readonly boolean[],
  from: number,
  to: number,
): number {
  let seconds = 0;
  for (let t = Math.max(from, track.start); t < Math.min(to, track.end) - 1e-6; t += 0.1)
    if (singsAt(track, sung, t)) seconds += Math.min(0.1, to - t);
  return seconds;
}

function firstSustainedVocal(
  track: TrackAnalysis,
  sung: readonly boolean[],
  minSec = 0.4,
): number | null {
  const minBins = Math.ceil(minSec * 10 - 1e-6);
  for (let i = 0; i < sung.length;) {
    if (!sung[i]) {
      i++;
      continue;
    }
    let j = i;
    while (j < sung.length && sung[j]) j++;
    if (j - i >= minBins) return track.start + i / 10;
    i = j;
  }
  return null;
}

function lastVocalEnd(track: TrackAnalysis, sung: readonly boolean[]): number | null {
  for (let i = sung.length - 1; i >= 0; i--) {
    if (sung[i]) return track.start + (i + 1) / 10;
  }
  return null;
}

/** Fits beat times over their count, optionally with a steady change of tempo. */
function regress(points: { n: number; time: number }[], curved: boolean) {
  const mean = (value: (p: { n: number; time: number }) => number) =>
    points.reduce((sum, p) => sum + value(p), 0) / points.length;
  const meanN = mean((p) => p.n);
  const meanT = mean((p) => p.time);
  const variance = mean((p) => (p.n - meanN) ** 2);
  const slope = mean((p) => (p.n - meanN) * (p.time - meanT)) / variance;
  if (!curved) return (n: number) => meanT + slope * (n - meanN);
  // The square of the count, less what the straight line already explains.
  const skew = mean((p) => (p.n - meanN) ** 3) / variance;
  const square = (n: number) => (n - meanN) ** 2 - variance - skew * (n - meanN);
  const curve = mean((p) => square(p.n) * p.time) / mean((p) => square(p.n) ** 2);
  return (n: number) => meanT + slope * (n - meanN) + curve * square(n);
}

function fit(track: TrackAnalysis, start: number, end: number) {
  if (start < (track.start === 0 ? 0 : track.valid_start) || end > track.valid_end) return null;
  const window = track.beats.filter((b) => b.time >= start - 0.04 && b.time <= end + 0.04);
  const trusted = window.filter((b) => b.probability >= 0.5);
  if (trusted.length < 8 || window[0] !== trusted[0] || Math.abs(trusted[0]!.time - start) > 0.04)
    return null;
  const gaps = trusted.slice(1).map((b, i) => b.time - trusted[i]!.time);
  const estimate = gaps.toSorted((x, y) => x - y)[gaps.length >> 1]!;
  if (estimate < 0.25 || estimate > 1.2) return null;
  const counted = [{ n: 0, time: trusted[0]!.time, probability: trusted[0]!.probability }];
  for (const beat of trusted.slice(1)) {
    const last = counted.at(-1)!;
    const step = Math.round((beat.time - last.time) / estimate);
    // A stray beat let in here would put every later one off the count.
    if (step >= 1 && Math.abs(beat.time - last.time - step * estimate) <= estimate / 5)
      counted.push({ n: last.n + step, time: beat.time, probability: beat.probability });
  }
  const fitted = (curved: boolean) => {
    let at = regress(counted, curved);
    const points = counted.filter((p) => Math.abs(p.time - at(p.n)) <= 0.04);
    if (points.length < 8) return null;
    at = regress(points, curved);
    const errors = points.map((p) => Math.abs(p.time - at(p.n)));
    const { n: lastBeat, time: lastTime } = points.at(-1)!;
    const origin = at(0);
    const beats = lastBeat + Math.round((end - at(lastBeat)) / (at(lastBeat) - at(lastBeat - 1)));
    const period = (at(beats) - origin) / beats;
    // Seconds the middle beat leaves the straight line by, times four.
    const bend = curved ? 4 * (origin + (period * beats) / 2 - at(beats / 2)) : 0;
    if (
      period < 0.25 ||
      period > 1.2 ||
      Math.abs(origin - start) > 0.06 ||
      Math.max(...errors) > 0.04 ||
      Math.abs((2 * bend) / (period * beats)) > MAX_TEMPO_DRIFT ||
      points.length / (lastBeat + 1) < 0.75 ||
      end - lastTime > 4.5 * period ||
      points.reduce((sum, p) => sum + p.probability, 0) / points.length < 0.75
    )
      return null;
    return {
      origin,
      period,
      bend,
      error: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length),
    };
  };
  return fitted(false) ?? fitted(true);
}

// The detector can drop to half tempo for a phrase. Express its period in the counted beats,
// so both decks compare the same unit.
function fitCounted(track: TrackAnalysis, start: number, end: number, beats: number) {
  const grid = fit(track, start, end);
  if (!grid) return null;
  const measured = (end - grid.origin) / grid.period;
  const scale = 2 ** Math.round(Math.log2(measured / beats));
  if (Math.abs(measured / scale - beats) > 0.35) return null;
  return { ...grid, period: grid.period * scale };
}

/** Map output to source seconds, or source to output when locating a beat. */
function linearSlopeDbPerSec(values: readonly number[], floor: number): number {
  const n = values.length;
  if (n < 10) return 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const x = i * 0.1;
    const y = 20 * Math.log10(Math.max(values[i]!, floor));
    sx += x;
    sy += y;
    sxx += x * x;
    sxy += x * y;
  }
  const den = n * sxx - sx * sx;
  return den === 0 ? 0 : (n * sxy - sx * sy) / den;
}

interface EndingProfile {
  loud: number;
  loudLow: number;
  audibleEnd: number;
  fadeStart: number;
}

function endingProfile(a: TrackAnalysis): EndingProfile | null {
  const loud = percentile(a.rms, 0.9);
  if (loud <= 0) return null;
  const loudLow = Math.max(percentile(a.low_rms, 0.9), 1e-6);
  const silence = loud * 10 ** (-36 / 20);
  let lastIdx = a.rms.length - 1;
  while (lastIdx >= 0 && a.rms[lastIdx]! < silence) lastIdx--;
  if (lastIdx < 0) return null;
  const audibleEnd = a.start + (lastIdx + 1) / 10;

  let fadeIdx = lastIdx;
  while (fadeIdx > 0 && a.rms[fadeIdx]! < loud * 10 ** (-6 / 20)) fadeIdx--;
  const fadeStart = a.start + fadeIdx / 10;

  return { loud, loudLow, audibleEnd, fadeStart };
}

interface OpeningProfile {
  loud: number;
  loudLow: number;
  audibleStart: number;
  grooveStart: number;
  firstVocal: number | null;
}

function openingProfile(
  b: TrackAnalysis,
  barsB: readonly Bar[],
  sungB: readonly boolean[],
): OpeningProfile | null {
  const loud = percentile(b.rms, 0.9);
  if (loud <= 0) return null;
  const loudLow = Math.max(percentile(b.low_rms, 0.9), 1e-6);
  const silence = loud * 10 ** (-36 / 20);
  const firstIdx = b.rms.findIndex((v) => v >= silence);
  if (firstIdx < 0) return null;
  const audibleStart = b.start + firstIdx / 10;

  let grooveStart = barsB.find((db) => db.time >= audibleStart - 0.15)?.time ?? audibleStart;
  for (const db of barsB) {
    if (db.time < audibleStart - 0.15) continue;
    if (
      medianLevel(b, db.time, db.time + 1.0, 'rms') >= loud * 10 ** (-8 / 20) ||
      medianLevel(b, db.time, db.time + 1.0, 'low_rms') >= loudLow * 0.35
    ) {
      grooveStart = db.time;
      break;
    }
  }

  return {
    loud,
    loudLow,
    audibleStart,
    grooveStart,
    firstVocal: firstSustainedVocal(b, sungB, 0.4),
  };
}

// Only extend a phrase through contiguous, decaying audio. A later section
// after a gap must not become part of the same release.
function phraseTailEnd(a: TrackAnalysis, end: number, ending: EndingProfile): number {
  const remaining = ending.audibleEnd - end;
  if (
    remaining < 0.5 ||
    remaining > MAX_TAIL ||
    medianLevel(a, end + 0.25, ending.audibleEnd) >= ending.loud * 0.5
  )
    return end;
  const first = Math.ceil((end - a.start) * 10);
  let i = first;
  while (i < a.rms.length && a.rms[i]! >= ending.loud * 10 ** (-28 / 20)) i++;
  return i === first ? end : Math.min(ending.audibleEnd, a.start + i / 10);
}

function passesOutgoingLoudnessGate(
  a: TrackAnalysis,
  startTime: number,
  endTime: number,
  ending: EndingProfile,
  counted: boolean,
): boolean {
  const bodyMed = medianLevel(a, startTime, endTime, 'rms');
  const tailMed = medianLevel(a, Math.max(startTime, endTime - 1.5), endTime, 'rms');
  const finalMed = medianLevel(a, Math.max(startTime, endTime - 0.5), endTime, 'rms');
  if (bodyMed < ending.loud * 10 ** (-18 / 20)) return false;
  // A counted phrase may ring out before its last line. Others would end on a phantom downbeat.
  if (
    !counted &&
    (tailMed < ending.loud * 10 ** (-14 / 20) || finalMed < ending.loud * 10 ** (-16 / 20))
  )
    return false;
  // Reject phantom downbeats sitting in already-stopped decay after the backing dropped out.
  const bodyLow = medianLevel(a, startTime, endTime, 'low_rms');
  const finalLow = medianLevel(a, Math.max(startTime, endTime - 0.5), endTime, 'low_rms');
  if (!counted && finalMed < bodyMed * 10 ** (-8 / 20) && bodyLow > 0 && finalLow < bodyLow * 0.15)
    return false;
  // Outgoing Loudness Gate: reject phrases that are steadily fading out.
  if (endTime - startTime >= 4) {
    const lo = clamp(Math.floor((startTime - a.start) * 10), 0, a.rms.length);
    const hi = clamp(Math.ceil((endTime - a.start) * 10), lo, a.rms.length);
    const silence = ending.loud * 10 ** (-36 / 20);
    if (linearSlopeDbPerSec(a.rms.slice(lo, hi), silence) <= -1.2) return false;
  }
  return true;
}

// When rhythmic backing stops on a strong beat before a ringing tail (e.g. a
// half-bar cadence where beat_this extrapolates a phantom downbeat into decay),
// recover that cadence beat as a normal section-end candidate.
function effectiveSectionEnd(
  a: TrackAnalysis,
  ending: EndingProfile,
  barsA: readonly Bar[],
): number | null {
  let loudIdx = a.rms.length - 1;
  while (
    loudIdx >= 0 &&
    (a.rms[loudIdx]! < ending.loud * 10 ** (-6 / 20) || a.low_rms[loudIdx]! < ending.loudLow * 0.25)
  ) {
    loudIdx--;
  }
  if (loudIdx < 0) return null;
  const loudTime = a.start + (loudIdx + 1) / 10;
  const hitBeat = a.beats.findLast(
    (b) => b.probability >= 0.5 && b.time <= loudTime + 0.15 && b.time >= loudTime - 0.8,
  );
  // A beat the backing never reached is not its closing hit.
  if (!hitBeat || hitBeat.time > loudTime - 0.01 || hitBeat.time > a.valid_end) return null;
  if (barsA.some((db) => Math.abs(db.time - hitBeat.time) <= 0.15)) return null;
  const hitIdx = clamp(Math.floor((hitBeat.time - a.start) * 10), 0, a.rms.length - 1);
  const postLow = a.low_rms.slice(
    Math.min(a.low_rms.length, hitIdx + 5),
    Math.min(a.low_rms.length, hitIdx + 20),
  );
  const postLowMean = postLow.length ? postLow.reduce((s, v) => s + v, 0) / postLow.length : 0;
  const tailEnd = phraseTailEnd(a, hitBeat.time, ending);
  if (postLowMean >= ending.loudLow * 0.15 || tailEnd - hitBeat.time < 0.5) return null;
  return hitBeat.time;
}

interface OutgoingCandidate {
  start: number;
  crossEnd: number;
  tailEnd: number;
  bars: number;
  isPostVocal: boolean;
  /** Ends on a line counted from the start of the song. */
  counted: boolean;
}

// Counts beats back from the exit or landing. A bar of another length in between would leave
// the two decks on different counts, unless the exit is off the bar line to begin with. A song
// counted from its start keeps its exit across a short bar: the beats still match.
function phraseStart(grid: PhraseGrid, endBeat: number, beats: number): number | null {
  const start = endBeat - beats;
  const onBar = (beat: number) => grid.bars.some((bar) => bar.beat === beat);
  if (start < 0 || (!grid.counted && onBar(endBeat) && !onBar(start))) return null;
  return grid.beats[start]!;
}

function outgoingCandidates(
  a: TrackAnalysis,
  ending: EndingProfile,
  grid: PhraseGrid,
  sungA: readonly boolean[],
  position: number,
  shortIntro: boolean,
  probe: boolean,
): OutgoingCandidate[] {
  const out: OutgoingCandidate[] = [];
  const { bars } = grid;
  const minStart = Math.max(a.start, a.voice_start, position + 4);
  const lastVoice = lastVocalEnd(a, sungA);
  const maxEnd = ending.audibleEnd + 0.2;
  const isPostVocal = (time: number) =>
    lastVoice !== null && time >= lastVoice - 0.15 && time <= lastVoice + 2.5;
  // Against the count, only a closing hit on a detected downbeat ends the song: a short bar came
  // before it, and the lines counted past it are off the beat.
  const cadence = effectiveSectionEnd(a, ending, bars);
  const sectionEnd =
    grid.counted &&
    !a.downbeats.some(({ time, probability }) => time === cadence && probability >= 0.5)
      ? null
      : cadence;
  const add = (end: Pick<Bar, 'time' | 'beat'>, length: number, tailEnd: number) => {
    const start = phraseStart(grid, end.beat, length * grid.meter);
    if (start === null || start < minStart) return;
    if (!passesOutgoingLoudnessGate(a, start, end.time, ending, grid.counted)) return;
    out.push({
      start,
      crossEnd: end.time,
      tailEnd,
      bars: length,
      isPostVocal: isPostVocal(end.time),
      counted: grid.counted && end.time !== sectionEnd,
    });
  };

  // The last bar still at level ends the track's final phrase, whatever its count.
  const final = bars.findLast((bar) => bar.time <= ending.fadeStart + 0.3);
  const decaying =
    !grid.counted && final && ending.audibleEnd - final.time <= MAX_TAIL ? final.time : maxEnd;
  for (const bar of bars) {
    const { time } = bar;
    if (time > decaying || (grid.counted && sectionEnd !== null && time > sectionEnd)) continue;
    // The count from the start of the song outranks what the ending alone suggests.
    const regular =
      probe ||
      bar.phrase ||
      (!grid.counted && (bar.section >= CLEAR_SECTION || isPostVocal(time) || bar === final));
    const remaining = ending.audibleEnd - time;
    const keepLine =
      lastVoice !== null && lastVoice > time && remaining > 0 && remaining <= MAX_TAIL;
    const tailEnd = (length: number) => {
      if (keepLine) return ending.audibleEnd;
      return length === 8 ? phraseTailEnd(a, time, ending) : time;
    };
    if (regular) for (const length of PHRASE_LENGTHS) add(bar, length, tailEnd(length));
    if (shortIntro && remaining <= MAX_TAIL) add(bar, 2, tailEnd(2));
  }

  if (sectionEnd !== null && sectionEnd <= maxEnd) {
    const end = { time: sectionEnd, beat: grid.beats.indexOf(sectionEnd) };
    const tailEnd = phraseTailEnd(a, sectionEnd, ending);
    for (const length of shortIntro ? [8, 4, 2] : [8, 4])
      add(end, length, length === 8 ? tailEnd : sectionEnd);
  }
  return out;
}

interface IncomingCandidate {
  delayOnly: boolean;
  start: number;
  end: number;
  bars: number;
  multiple: number;
  /** How good a moment this is for the next track to take over, from 0 to 1. */
  landing: number;
  chorus: boolean;
}

/** The first section change that arrives close to the opening's full level, as a chorus does. */
function firstChorus(b: TrackAnalysis, opening: OpeningProfile, bars: readonly Bar[]): Bar | null {
  const level = (from: number, to: number) => {
    const at = (bar: number) => Math.round((bars[bar]!.time - b.start) * 10);
    const values = b.rms.slice(at(Math.max(0, from)), at(to));
    return Math.sqrt(values.reduce((sum, value) => sum + value ** 2, 0) / values.length);
  };
  const arrives = bars.map(({ time, section }, i) => {
    if (i < 8 || i + 4 >= bars.length || time > LATEST_CHORUS || section < CHORUS_SECTION)
      return false;
    const after = level(i, i + 4);
    return after >= CHORUS_LEVEL * opening.loud && after >= CHORUS_RISE * level(i - 8, i);
  });
  const first = arrives.indexOf(true);
  if (first < 0) return null;
  // The bars around the change all see the rise. It belongs to the clearest of them.
  return bars
    .slice(first, first + 6)
    .filter((_, i) => arrives[first + i])
    .reduce((best, bar) => (bar.section > best.section ? bar : best));
}
function incomingCandidates(
  b: TrackAnalysis,
  opening: OpeningProfile,
  grid: PhraseGrid,
  multiples: readonly number[],
  leadMeter: number,
  mode: AutoMixMode,
  probe: boolean,
): IncomingCandidate[] {
  const { bars, meter } = grid;
  // A half-tempo reading has two beats to the bar and still shares the downbeats of four.
  const shared = Math.max(meter, leadMeter) % Math.min(meter, leadMeter) === 0;
  if (bars.length < 3 || !shared) return [];
  const medianBar = percentile(
    bars.slice(1).map((bar, i) => bar.time - bars[i]!.time),
    0.5,
  );
  const minEnd = opening.grooveStart + 2 * medianBar - 0.1;
  const maxEnd = Math.min(b.voice_end - 4, b.end * MAX_LANDING);

  // The downbeat of the first line is the best landing, then a bass drop, then a new section.
  let firstLine: Bar | undefined;
  if (opening.firstVocal !== null) {
    const distance = (bar: Bar) => Math.abs(bar.time - opening.firstVocal!);
    for (const bar of bars) {
      const late = bar.time - opening.firstVocal;
      if (late >= -0.5 && late <= 0.3 && (!firstLine || distance(bar) < distance(firstLine)))
        firstLine = bar;
    }
  }
  const chorus = mode === 'aggressive' ? firstChorus(b, opening, bars) : null;
  const landingAt = (bar: Bar): number | null => {
    if (bar.time < minEnd || bar.time > maxEnd) return null;
    if (probe || bar === chorus) return 1;
    if (bar === firstLine) return 1;
    const before = medianLevel(b, bar.time - medianBar, bar.time, 'low_rms');
    const after = medianLevel(b, bar.time, bar.time + medianBar, 'low_rms');
    const rise = after / Math.max(before, 1e-4);
    // A smaller rise counts once it brings the bass to its full level.
    if (after >= 0.5 * opening.loudLow && rise >= 1.8) return 0.85;
    if (after >= FULL_BASS * opening.loudLow && rise >= 1.5) return 0.85;
    if (bar.phrase || bar.section >= CLEAR_SECTION) return 0.65 + 0.15 * bar.section;
    return null;
  };

  const out: IncomingCandidate[] = [];
  const add = (bar: Bar, length: number, landing: number, delayOnly = false) => {
    for (const multiple of length === 2 ? [1] : multiples) {
      const beats = length * leadMeter * multiple;
      const endBeat = bar.beat + (length === 16 ? beats * (1 - LONG_FILTER_LANDING) : 0);
      const start = phraseStart(grid, endBeat, beats);
      const end = grid.beats[endBeat];
      if (start === null || end === undefined || end > LATEST_END) continue;
      if (start < opening.audibleStart - 0.25) continue;
      out.push({
        delayOnly,
        start,
        end,
        bars: length,
        multiple,
        landing,
        chorus: bar === chorus,
      });
    }
  };
  const landings = bars.map(landingAt);
  for (const [i, bar] of bars.entries()) {
    const landing = landings[i] ?? null;
    if (landing !== null) {
      for (const length of PHRASE_LENGTHS) add(bar, length, landing);
      continue;
    }
    // Delay can leave one more bar of space before the first repeat.
    const previous = landings[i - 1];
    if (typeof previous === 'number' && bar.time <= maxEnd) add(bar, 4, previous, true);
  }
  // Leave one instrumental bar for the filter to open. An immediate vocal
  // is better served by a native-speed ring-out or a short blend.
  const first = bars.findIndex((bar) => bar.time >= opening.audibleStart - 0.15);
  const short = first < 0 ? undefined : bars[first + 2];
  if (
    short &&
    short.time <= maxEnd &&
    (probe ||
      (opening.firstVocal !== null && Math.abs(opening.firstVocal - short.time) <= medianBar))
  )
    add(short, 2, landingAt(short) ?? 0.65);
  return out;
}

// Temperley's weights of the twelve notes in a key, from the tonic up.
const KEY_PROFILES = [
  [5, 2, 3.5, 2, 4.5, 4, 2, 4.5, 2, 3.5, 1.5, 4],
  [5, 2, 3.5, 4.5, 2, 4, 2, 4.5, 3.5, 2, 1.5, 4],
];

/** The best fitting key, with `fifths` counted on the circle of fifths from its relative major. */
function keyOf(track: TrackAnalysis): { minor: boolean; fifths: number } | null {
  const notes = Array.from({ length: 12 }, (_, c) =>
    track.chroma.reduce((sum, row) => sum + row[c]!, 0),
  );
  const centered = (values: readonly number[]) => {
    const mean = values.reduce((sum, value) => sum + value, 0) / 12;
    const norm = Math.hypot(...values.map((value) => value - mean));
    return norm > 1e-9 ? values.map((value) => (value - mean) / norm) : null;
  };
  const heard = centered(notes);
  if (!heard) return null;
  let best = -Infinity;
  let key = { minor: false, fifths: 0 };
  for (const [mode, profile] of KEY_PROFILES.entries()) {
    const weights = centered(profile)!;
    for (let tonic = 0; tonic < 12; tonic++) {
      const fit = heard.reduce((sum, value, c) => sum + value * weights[(c - tonic + 12) % 12]!, 0);
      if (fit <= best) continue;
      best = fit;
      key = { minor: mode === 1, fifths: ((tonic + 3 * mode) * 7) % 12 };
    }
  }
  return key;
}

/** The same key, its relative major or minor, or a neighbor on the circle of fifths. */
function relatedKeys(a: TrackAnalysis, b: TrackAnalysis): boolean {
  const x = keyOf(a);
  const y = keyOf(b);
  if (!x || !y) return false;
  const distance = (x.fifths - y.fifths + 12) % 12;
  return distance === 0 || (x.minor === y.minor && (distance === 1 || distance === 11));
}

// Chroma rows are L2-normalized seconds. A moving pitch profile or a sung
// line is more likely to compete for attention than a sustained chord.
function melodicActivity(track: TrackAnalysis, sung: readonly boolean[], at: number, loud: number) {
  if (singsAt(track, sung, at)) return 1;
  const i = Math.floor(at - track.start);
  const row = track.chroma[i];
  const prev = track.chroma[i - 1];
  if (!row || !prev || !loud) return 0;
  let change = 0;
  for (let c = 0; c < 12; c++) change += (row[c]! - prev[c]!) ** 2;
  return Math.min(1, change / 2) * Math.min(1, envelope(track, 'rms', at) / loud);
}

function computeIncomingGain(
  a: TrackAnalysis,
  aStart: number,
  aEnd: number,
  b: TrackAnalysis,
  bStart: number,
  bEnd: number,
): number {
  const levelA = medianLevel(a, aStart, Math.min(aEnd, aStart + 4), 'rms');
  const levelB = medianLevel(b, Math.max(bStart, bEnd - 4), bEnd, 'rms');
  if (levelA < 0.001 || levelB < 0.001) return 1;
  return clamp(levelA / levelB, 10 ** (-6 / 20), 1);
}

type BeatStyle = Exclude<MixStyle, 'smart_ring_out' | 'quiet_blend' | 'blend'>;

function rateRamp(start: number, end: number, lead: number, stretch: number, linearTempo: boolean) {
  const weight = (at: number) => {
    const u = clamp((at - start) / (end - start), 0, 1);
    const phase =
      at < start
        ? (lead * at) / start
        : lead + (1 - lead) * (linearTempo ? u : u * u * (3 - 2 * u));
    // Linear BPM interpolates rates, while vocalCost works in seconds per source second.
    return linearTempo ? phase / (stretch + (1 - stretch) * phase) : phase;
  };
  return { start, end, weight };
}

// All positions are seconds on A's source grid. Both decks traverse the same
// beat phase, so a vocal on B can constrain the glide before either clock exists.
function tempoGlide(style: BeatStyle, cross: number, period: number, stretchDiff: number) {
  // Allow at least four beats and roughly one second per five percent change.
  const minimum = Math.min(cross, Math.max(4 * period, 2, 20 * stretchDiff));
  let start = 0;
  let end = cross;
  let lead = 0;
  if (style === 'exchange') {
    start = Math.max(0, cross - minimum);
    lead = start > 0 ? 0.3 : 0;
  } else if (style === 'pop_delay' || style === 'pop_reverb') {
    end = Math.max(minimum, cross * (style === 'pop_delay' ? 0.65 : 0.72));
    start = end - minimum;
  }

  return { start, end, lead, minimum };
}

function buildBeatClocks(
  startA: number,
  crossEndA: number,
  tailEndA: number,
  startB: number,
  stretch: number,
  glide: ReturnType<typeof rateRamp>,
  bars: number,
) {
  const clockA: [number, number][] = [[0, startA]];
  const clockB: [number, number][] = [[0, startB]];
  let time = 0;
  const append = (from: number, to: number, steps: number) => {
    const dt = (to - from) / steps;
    for (let i = 1; i <= steps; i++) {
      const at = i === steps ? to : from + dt * i;
      time += dt * (1 + (stretch - 1) * glide.weight(at - startA - dt / 2));
      clockA.push([time, at]);
      clockB.push([time, startB + stretch * (at - startA)]);
    }
  };
  if (bars >= 8) {
    // Both decks share every fitted bar boundary. Split again at glide edges
    // so an early vocal or a delayed exit can move the ramp off the bar grid.
    const cross = crossEndA - startA;
    const span = tailEndA > crossEndA + 0.01 ? tailEndA - startA : cross;
    const edges = Array.from({ length: bars }, (_, i) => (cross * (i + 1)) / bars);
    edges.push(glide.start, glide.end);
    if (glide.end > cross) edges.push(span);
    let from = 0;
    let crossOutTime = 0;
    for (const to of edges.sort((a, b) => a - b)) {
      if (to <= from + 1e-8 || to > span) continue;
      const r0 = 1 / (1 + (stretch - 1) * glide.weight(from));
      const r1 = 1 / (1 + (stretch - 1) * glide.weight(to));
      const delta = r1 - r0;
      // Integrate inverse tempo exactly and subdivide on the output clock.
      const length =
        (to - from) * (Math.abs(delta) < 1e-9 ? 1 / r0 : Math.log1p(delta / r0) / delta);
      const steps = Math.ceil(length / 0.2);
      for (let i = 1; i <= steps; i++) {
        const dt = (length * i) / steps;
        const at =
          i === steps
            ? to
            : from +
              (Math.abs(delta) < 1e-9
                ? dt * r0
                : ((to - from) * r0 * Math.expm1((delta * dt) / (to - from))) / delta);
        clockA.push([time + dt, startA + at]);
        clockB.push([time + dt, startB + stretch * at]);
      }
      time += length;
      if (Math.abs(to - cross) < 1e-8) crossOutTime = time;
      from = to;
    }
    if (span > cross && glide.end <= cross) append(crossEndA, tailEndA, 1);
    return { clockA, clockB, crossOutTime, duration: time };
  }
  append(startA, crossEndA, Math.max(64, Math.ceil((crossEndA - startA) / 0.04)));
  const crossOutTime = time;
  if (tailEndA > crossEndA + 0.01) {
    const steps =
      glide.weight(crossEndA - startA) === 1 ? 1 : Math.ceil((tailEndA - crossEndA) / 0.04);
    append(crossEndA, tailEndA, steps);
  }
  return { clockA, clockB, crossOutTime, duration: time };
}

/** Seconds a grid that changes tempo is off its straight line, at a share of the phrase. */
function bendAt(bend: number, share: number): number {
  return bend * (share < 1 ? share * (share - 1) : share - 1);
}

/** Moves both clocks onto grids that change tempo, so that every beat still meets. */
function bendClocks(
  clocks: ReturnType<typeof buildBeatClocks>,
  glide: ReturnType<typeof rateRamp>,
  cross: number,
  bendA: number,
  bendB: number,
): ReturnType<typeof buildBeatClocks> {
  const { clockA, clockB } = clocks;
  const startA = clockA[0]![1];
  const outA: [number, number][] = [clockA[0]!];
  const outB: [number, number][] = [clockB[0]!];
  let time = 0;
  let crossOutTime = 0;
  for (let i = 1; i < clockA.length; i++) {
    const at = clockA[i]![1] - startA;
    const a = clockA[i]![1] + bendAt(bendA, at / cross);
    const b = clockB[i]![1] + bendAt(bendB, at / cross);
    const lead = glide.weight((at + clockA[i - 1]![1] - startA) / 2);
    time += (1 - lead) * (a - outA.at(-1)![1]) + lead * (b - outB.at(-1)![1]);
    outA.push([time, a]);
    outB.push([time, b]);
    if (Math.abs(at - cross) < 1e-6) crossOutTime = time;
  }
  return { clockA: outA, clockB: outB, crossOutTime, duration: time };
}

function dryExit(plan: MixPlan): number {
  return plan.echo_out?.cut ?? plan.reverb_out?.dry_cut ?? plan.duration;
}

// Backing music and sung lines left after each moment, in full-level seconds. A line counts
// twice, so an exit after it wins over one that cuts it off.
function musicLeft(a: TrackAnalysis, ending: EndingProfile, sungA: readonly boolean[]) {
  const last = Math.round((ending.audibleEnd - a.start) * 10);
  const left = Array<number>(last + 1).fill(0);
  for (let i = last - 1; i >= 0; i--) {
    const level = Math.min(1, a.rms[i]! / ending.loud);
    const backing = Math.max(Math.min(1, a.low_rms[i]! / ending.loudLow), a.pulse[i]!);
    left[i] = left[i + 1]! + 0.1 * level ** 2 * (0.5 + 0.5 * backing) * (sungA[i] ? 2 : 1);
  }
  return (time: number) => left[clamp(Math.round((time - a.start) * 10), 0, last)]!;
}

function allows(
  a: TrackAnalysis,
  b: TrackAnalysis,
  plan: MixPlan,
  sungA: readonly boolean[],
  sungB: readonly boolean[],
  mode: AutoMixMode,
  loudA = percentile(a.rms, 0.9),
  loudB = percentile(b.rms, 0.9),
  exit = plan.duration,
  phraseFilter = false,
): { ok: boolean; reason?: string } {
  const limits = POLICIES[mode];
  if (loudA <= 0 || loudB <= 0) return { ok: false, reason: 'silent' };

  const silA = loudA * 10 ** (-40 / 20);
  const silB = loudB * 10 ** (-40 / 20);
  let lastA = a.rms.length - 1;
  while (lastA >= 0 && a.rms[lastA]! < silA) lastA--;
  const endA = lastA >= 0 ? a.start + (lastA + 1) / 10 : a.end;
  const firstB = b.rms.findIndex((v) => v >= silB);
  const startB = firstB >= 0 ? b.start + firstB / 10 : b.start;

  const dry = dryExit(plan);
  const planEndA = sourceAt(plan.clock_a, dry);
  // Lines already receding in a fade-out are not missed.
  const present = loudA * 10 ** (-12 / 20);
  // The filters mute A before the plan ends, so later lines are lost rather than dulled.
  const mute = plan.style === 'long_filter' ? plan.handover : phraseFilter ? exit : dry;
  const lastHeard = sourceAt(plan.clock_a, mute);
  const heardA = sungA.map((sung, i) => sung && (mode === 'conservative' || a.rms[i]! >= present));
  const skippedA = sungSeconds(a, heardA, lastHeard, endA);
  const skippedB = sungSeconds(b, sungB, startB, plan.b_entry);
  const skips = skippedA > limits.skippedLead || skippedB > limits.skippedVoice;
  const sweep = mode === 'standard' && phraseFilter && plan.style === 'filter_sweep';
  if (skips && !(sweep && Math.max(skippedA, skippedB) <= MAX_SWEEP_SKIP))
    return { ok: false, reason: 'skipped_voice' };
  if (endA - planEndA > limits.cut + 1e-6 || plan.b_entry - startB > limits.cut + 1e-6)
    return { ok: false, reason: 'cut_limit' };
  if (plan.grid_error_ms > limits.gridError + 1e-6) return { ok: false, reason: 'grid_error' };

  const la = medianLevel(a, plan.a_start, planEndA);
  const lb = medianLevel(b, plan.b_entry, plan.clock_b.at(-1)![1]);
  if (Math.min(la, lb) <= 0 || Math.max(la, lb) / Math.min(la, lb) > limits.levelRatio)
    return { ok: false, reason: 'level_ratio' };
  if (mode === 'aggressive') return { ok: true };

  let masked = 0;
  let overlap = 0;
  let clearLine = 0;
  let fadingLine = 0;
  for (let t = 0; t < plan.duration - 1e-6; t += 0.1) {
    const va = singsAt(a, sungA, sourceAt(plan.clock_a, t));
    const vb = singsAt(b, sungB, sourceAt(plan.clock_b, t));
    const gains = plan.band_knots.length ? bandGains(plan.band_knots, t) : [1, 1, 1, 1, 1, 1];
    const [aLp, aHp, bLp, bHp] = cutoffsAt(plan.filter_knots, t);
    const outGain = t >= dry ? 0 : gains[1]!;
    const inGain = gains[4]!;

    const aMasked = va && (outGain < 0.2 || aLp < 1200 || aHp > 1200);
    const bMasked = vb && (inGain < 0.2 || bLp < 1200 || bHp > 1200);
    const aClear = va && outGain > 0.25 && aLp >= 1200 && aHp <= 1200;
    const bClear = vb && inGain > 0.25 && bLp >= 1200 && bHp <= 1200;
    // Only the end of a previously audible line can recede under the filter.
    // Never discount a new attack, a muted line or a masked incoming word.
    if (!va) clearLine = 0;
    else if (aClear) clearLine += 0.1;
    const intentionalExit =
      mode === 'standard' &&
      t >= plan.handover &&
      t < exit &&
      clearLine >= MIN_LINE &&
      outGain >= 0.2 &&
      aLp < 1200 &&
      fadingLine < MIN_LINE;
    if (intentionalExit) fadingLine += 0.1;
    if ((aMasked && !intentionalExit) || bMasked) masked += 0.1;
    if (aClear && bClear) overlap += 0.1;
  }
  if (masked > limits.maskedVoice + 1e-6) return { ok: false, reason: 'masked_voice' };
  if (overlap > limits.overlapVoice + 1e-6) return { ok: false, reason: 'overlap_voice' };
  if (skips) return { ok: false, reason: 'skipped_line' };
  return { ok: true };
}

interface LevelOverlapResult {
  duration: number;
  aStart: number;
  bEntry: number;
  crossing: number;
  fadeIn: number;
  fadeOut: number;
}

/**
 * Loudness-envelope overlap solver used strictly for non-beat-matched L2/L3 transitions.
 */
function levelOverlap(
  a: TrackAnalysis,
  b: TrackAnalysis,
  ending: EndingProfile,
  opening: OpeningProfile,
  maxWindow = 12,
): LevelOverlapResult | null {
  const buildProfile = (track: TrackAnalysis, loud: number, outgoing: boolean) => {
    const norm = track.rms.map((v) => v / loud);
    if (outgoing) norm.reverse();
    const j = norm.findIndex((v) => v > 0.016);
    if (j < 0) return null;
    const k = norm.findIndex((v) => v > 0.5);
    const spanBins = k >= j ? Math.ceil((k - j) / 5) + 4 : 4;
    const n = Math.min(maxWindow * 2, Math.max(4, spanBins));
    const bins: number[] = [];
    for (let i = 0; i < n; i++) {
      const slice = norm.slice(j + i * 5, j + i * 5 + 5);
      if (!slice.length) break;
      const power = slice.reduce((s, v) => s + v * v, 0) / slice.length;
      bins.push(10 * Math.log10(1e-9 + power));
    }
    if (bins.length < 2) return null;
    const edge = track.start + (outgoing ? norm.length - j : j) / 10;
    const z = outgoing ? bins.reverse() : bins;
    const t = outgoing ? edge - (z.length - 1) * 0.5 : edge;
    return { edge, t, z };
  };

  const x = buildProfile(a, ending.loud, true);
  const y = buildProfile(b, opening.loud, false);
  if (!x || !y) return null;

  const monoEnv = (v: number[], forward: boolean) => {
    let peak = 0;
    const seq = (forward ? v : [...v].reverse()).map((val) => (peak = Math.max(peak, val)));
    return forward ? seq : seq.reverse();
  };
  const sum = (v: number[]) => v.reduce((s, val) => s + val, 0);
  const envA = monoEnv(
    x.z.map((db) => 10 ** (db / 10)),
    false,
  );
  const envB = monoEnv(
    y.z.map((db) => 10 ** (db / 10)),
    true,
  );
  const maxK = Math.min(envA.length, envB.length);
  if (maxK < 2) return null;

  const rows = Array.from({ length: maxK }, (_, k) => {
    const padA = envA.concat(Array<number>(envB.length - k).fill(0));
    const padB = Array<number>(envA.length - k)
      .fill(0)
      .concat(envB);
    const combined = padA.map((v, i) => Math.max(v, padB[i]!));
    const roof = monoEnv(combined, combined[0]! < combined.at(-1)!);
    const roofSum = sum(roof);
    const gap = roofSum > 0 ? (roofSum - sum(combined)) / roofSum : 0;
    const cross = Math.max(
      0,
      padB.findIndex((v, i) => v > padA[i]!),
    );
    const inDen = sum(padB.slice(0, cross));
    const outDen = sum(padA.slice(cross));
    const inRatio = inDen === 0 ? Number.MAX_VALUE : sum(padA.slice(0, cross)) / inDen;
    const outRatio = outDen === 0 ? Number.MAX_VALUE : sum(padB.slice(cross)) / outDen;
    let peak = 0;
    for (let i = 0; i < k; i++)
      peak = Math.max(peak, Math.hypot(envB[i]!, envA[envA.length - k + i]!));
    return { k, peak, gap, cross, inRatio, outRatio };
  });

  const limit = clamp((envA[0]! + envB.at(-1)!) / 2, 0, 1);
  const overIdx = rows.findIndex((r) => r.peak > limit);
  const initial = overIdx < 0 ? rows.at(-1)! : rows[Math.max(0, overIdx - 1)]!;
  const base = rows.find((r) => r.peak > 0.95 * initial.peak) ?? rows[0]!;
  const end = x.t + 0.5 * (envA.length - 1);
  const baseOffset = end - y.t - base.k * 0.5;
  const j = rows.findIndex((r) => r.peak > 0.9 * base.peak || r.gap < 1.1 * base.gap);
  const minOverlap = Math.max(0, Math.max(0, j) - 2);
  const maxDelta = (base.k - minOverlap) * 0.5;

  const markers = (track: TrackAnalysis) => [
    ...track.beats.filter((m) => m.probability >= 0.5).map((m) => [m.time, 0.9] as const),
    ...track.downbeats.filter((m) => m.probability >= 0.5).map((m) => [m.time, 1] as const),
  ];
  let bestDelta = 0;
  let bestScore = 0;
  if (maxDelta > 0) {
    const marksA = markers(a);
    const marksB = markers(b);
    for (const [t, w] of marksA) {
      for (const [u, v] of marksB) {
        const delta = t - (baseOffset + u);
        if (!(delta > 0 && delta < maxDelta)) continue;
        const idx = clamp(base.k - Math.round(2 * delta), 0, rows.length - 1);
        const cand = rows[idx]!;
        const dist = t - (x.t + 0.5 * cand.cross);
        const peakScore = clamp(1 - (cand.peak ? base.peak / cand.peak - 1 : 1) / 0.1, 0, 1);
        const gapScore = clamp(1 - (base.gap ? cand.gap / base.gap - 1 : 1) / 0.1, 0, 1);
        const score =
          w * v * Math.exp(-((dist / 2) ** 2)) ** 0.2 * peakScore ** 0.2 * gapScore ** 0.2;
        if (score > bestScore) {
          bestScore = score;
          bestDelta = delta;
        }
      }
    }
  }

  const finalIdx = clamp(base.k - Math.round(2 * bestDelta), 0, rows.length - 1);
  const finalRow = rows[finalIdx]!;
  const offset = baseOffset + bestDelta;
  const duration = x.edge - y.edge - offset;
  if (!(duration >= 0.35)) return null;
  const aStart = x.edge - duration;
  const crossing = clamp(x.t + 0.5 * finalRow.cross - aStart, 0.1, duration - 0.1);
  const fadeIn = finalRow.inRatio < 8 ? crossing : Math.min(0.6, crossing, duration * 0.35);
  const fadeOut = finalRow.outRatio < 8 ? crossing : Math.max(crossing, duration * 0.65);
  return { duration, aStart, bEntry: y.edge, crossing, fadeIn, fadeOut };
}

function smartRingOut(
  a: TrackAnalysis,
  b: TrackAnalysis,
  ending: EndingProfile,
  opening: OpeningProfile,
  position: number,
  sungA: readonly boolean[],
  sungB: readonly boolean[],
  mode: AutoMixMode,
): MixPlan | null {
  const overlap = levelOverlap(a, b, ending, opening, 12);
  const tailLen = ending.audibleEnd - ending.fadeStart;
  let dur: number;
  let aStart: number;
  let bEntry: number;
  let handover: number;
  let fadeIn: number | undefined;
  let fadeOut: number | undefined;

  if (overlap && overlap.duration >= 1.2) {
    dur = clamp(overlap.duration, 2.0, 5.0);
    aStart = ending.audibleEnd - dur;
    bEntry = overlap.bEntry;
    const scale = dur / overlap.duration;
    handover = clamp(overlap.crossing * scale, 0.2, dur - 0.2);
    fadeIn = clamp(overlap.fadeIn * scale, 0.2, dur);
    fadeOut = clamp(overlap.fadeOut * scale, 0, dur - 0.2);
  } else {
    if (tailLen < 2.0) return null;
    dur = clamp(tailLen, 2.0, 5.0);
    aStart = ending.audibleEnd - dur;
    bEntry = opening.audibleStart;
    handover = dur * 0.5;
  }

  if (aStart < Math.max(a.start, position + 4)) return null;
  if (bEntry + dur > b.end) return null;

  const styled = buildSmartRingOut(dur, {
    reverb: dur < 3.5,
    ...(fadeIn !== undefined ? { fadeIn } : {}),
    ...(fadeOut !== undefined ? { fadeOut } : {}),
  });
  const plan: MixPlan = {
    style: styled.style,
    a_start: aStart,
    b_entry: bEntry,
    duration: dur,
    handover,
    announce: dur / 2,
    clock_a: [
      [0, aStart],
      [dur, ending.audibleEnd],
    ],
    clock_b: [
      [0, bEntry],
      [dur, bEntry + dur],
    ],
    incoming_gain: 1,
    grid_error_ms: 0,
    lead_beat: false,
    lead_body: false,
    band_knots: styled.band_knots,
    filter_knots: styled.filter_knots,
    ...(styled.reverb_out ? { reverb_out: styled.reverb_out } : {}),
  };
  return allows(a, b, plan, sungA, sungB, mode).ok ? plan : null;
}

/** Fade A's declining tail independently of B's intro, removing silent waiting on either side. */
export function quietBlend(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  const levelA = percentile(a.rms, 0.9);
  const levelB = percentile(b.rms, 0.9);
  if (levelA <= 0 || levelB <= 0) return null;
  const quietA = levelA * 10 ** (-30 / 20);
  const quietB = levelB * 10 ** (-30 / 20);
  const fading = levelA * 10 ** (-6 / 20);
  let end = a.rms.length;
  while (end > 0 && a.rms[end - 1]! <= quietA && a.vocal_ratio[end - 1]! < SILENT_VOICE) end--;
  if (end === 0) return null;
  if (end === a.rms.length && a.rms[end - 1]! > levelA * 10 ** (-12 / 20)) return null;
  let tail = end;
  const limit = Math.max(0, end - 30);
  while (tail > limit && a.rms[tail - 1]! <= fading && a.vocal_ratio[tail - 1]! < SILENT_VOICE)
    tail--;
  if (tail === end) {
    if (end === a.rms.length) return null;
    end = Math.min(a.rms.length, end + 3);
  }
  const first = b.rms.findIndex((value, i) => value > quietB || b.vocal_ratio[i]! >= SILENT_VOICE);
  if (first < 0) return null;
  const entry = b.start + Math.max(0, first - 1) / 10;
  let duration = Math.min(3, (end - tail) / 10, b.end - entry);
  let cue = a.start + end / 10 - duration;
  let resolvedEntry = entry;
  // When the raw tail check collapses to a tiny snip (< 0.25s), consult LevelComposer
  // for a cleaner loudness-aware overlap without cutting into sustained endings.
  if (duration < 0.25) {
    const ending = endingProfile(a);
    const sungB = vocalLines(b);
    const opening = openingProfile(b, phraseGrid(b)?.bars ?? [], sungB);
    const overlap = ending && opening ? levelOverlap(a, b, ending, opening, 6) : null;
    if (overlap && overlap.duration > duration && overlap.bEntry + overlap.duration <= b.end) {
      const overlapEnd = overlap.aStart + overlap.duration;
      const nextDur = Math.min(3, overlap.duration, b.end - overlap.bEntry);
      const nextCue = overlapEnd - nextDur;
      if (nextCue > position + 4 && nextCue + nextDur <= a.end) {
        duration = nextDur;
        cue = nextCue;
        resolvedEntry = overlap.bEntry;
      }
    }
  }
  if (duration < 0.1 || cue <= position + 4 || cue + duration > a.end) return null;
  let voice = first;
  while (voice < b.vocal_ratio.length && b.vocal_ratio[voice]! < SILENT_VOICE) voice++;
  const fadeIn = Math.min(duration, 0.5, Math.max(0.02, b.start + voice / 10 - resolvedEntry));
  return {
    style: 'quiet_blend',
    a_start: cue,
    b_entry: resolvedEntry,
    duration,
    handover: duration / 2,
    announce: duration / 2,
    clock_a: [
      [0, cue],
      [duration, cue + duration],
    ],
    clock_b: [
      [0, resolvedEntry],
      [duration, resolvedEntry + duration],
    ],
    incoming_gain: 1,
    grid_error_ms: 0,
    lead_beat: false,
    lead_body: false,
    band_knots: [
      [0, 1, 1, 1, 0, 0, 0],
      ...(fadeIn < duration
        ? [
            [
              fadeIn,
              1 - fadeIn / duration,
              1 - fadeIn / duration,
              1 - fadeIn / duration,
              1,
              1,
              1,
            ] as BandKnot,
          ]
        : []),
      [duration, 0, 0, 0, 1, 1, 1],
    ],
    filter_knots: [],
  };
}

/** L4 fallback: short (1–2s) constant-power overlap when L1–L3 are unavailable. */
function fallbackBlend(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
  const loudA = percentile(a.rms, 0.9);
  const loudB = percentile(b.rms, 0.9);
  if (loudA <= 0 || loudB <= 0) return null;
  let last = a.rms.length - 1;
  while (last >= 0 && a.rms[last]! < loudA * 10 ** (-40 / 20)) last--;
  const first = b.rms.findIndex((v) => v >= loudB * 10 ** (-40 / 20));
  if (last < 0 || first < 0) return null;
  const end = a.start + (last + 1) / 10;
  const bStart = b.start + first / 10;
  let fade = last;
  while (fade > 0 && a.rms[fade]! < loudA * 10 ** (-6 / 20)) fade--;
  const target = clamp((last + 1 - fade) / 10, 1, 2);
  const aStart = Math.max(end - target, a.start, position + 4);
  const duration = end - aStart;
  if (duration < 1 || bStart + duration > b.end) return null;
  return {
    style: 'blend',
    a_start: aStart,
    b_entry: bStart,
    duration,
    handover: duration * 0.5,
    announce: duration / 2,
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
    lead_beat: false,
    lead_body: false,
    band_knots: [],
    filter_knots: [],
  };
}

// Keep style preferences below the first-vocal cue bonus.
function styleScore(
  plan: MixPlan,
  a: TrackAnalysis,
  b: TrackAnalysis,
  sungB: readonly boolean[],
  harmonic: number,
  crossOutTime = plan.duration,
): number {
  const { duration, handover, clock_a, clock_b } = plan;
  const pulseA = envelope(a, 'pulse', sourceAt(clock_a, handover));
  const pulseB = envelope(b, 'pulse', sourceAt(clock_b, handover));
  const sharedPulse = Math.min(pulseA, pulseB);
  const vocalFraction = (start: number, end: number) => {
    const from = sourceAt(clock_b, start);
    const to = sourceAt(clock_b, Math.min(duration, end));
    return sungSeconds(b, sungB, from, to) / Math.max(0.1, to - from);
  };

  switch (plan.style) {
    case 'progressive_filter':
      return 4 * sharedPulse + 8 * (1 - vocalFraction(0, handover));
    case 'exchange': {
      // Measure the bass actually available to trade, not just the beat confidence.
      const bassShare = (track: TrackAnalysis, at: number) =>
        medianLevel(track, at - 1, at + 1, 'low_rms') /
        Math.max(medianLevel(track, at - 1, at + 1), 1e-4);
      const outgoing = bassShare(a, sourceAt(clock_a, handover));
      const incoming = bassShare(b, sourceAt(clock_b, handover));
      const bass = clamp(Math.min(outgoing, incoming) / 0.4, 0, 1);
      const release = clamp(outgoing - bassShare(a, clock_a.at(-1)![1] - 1), 0, 1);
      return (
        6 * sharedPulse +
        2 * harmonic -
        4 * vocalFraction(0, handover) +
        6 * release -
        8 * (1 - bass)
      );
    }
    case 'filter_expansion':
      return 8 * harmonic - 4 * vocalFraction(0, phraseTime(clock_b, crossOutTime, 0.5));
    case 'filter_sweep':
      return 4 * (1 - harmonic) + 3 * sharedPulse;
    case 'long_filter': {
      // Let the filter open with the bass build in an instrumental intro.
      const first = medianLevel(b, plan.b_entry, sourceAt(clock_b, duration * 0.25), 'low_rms');
      const last = medianLevel(
        b,
        sourceAt(clock_b, duration * 0.75),
        clock_b.at(-1)![1],
        'low_rms',
      );
      const build = clamp((last - first) / Math.max(last, 1e-4), 0, 1);
      return 8 * sharedPulse + 10 * build - 10 * vocalFraction(0, duration * 0.75);
    }
    case 'pop_delay': {
      const { cut, delay, feedback } = plan.echo_out!;
      // Weight each repeat by its remaining amplitude. A vocal or a new kick
      // landing on the first repeat matters more than one near the end.
      let conflict = 0;
      let weight = 0;
      let gain = 1;
      for (let t = cut; t < duration; t += delay) {
        const at = sourceAt(clock_b, t);
        const bass = envelope(b, 'low_rms', at);
        const rise = Math.max(0, bass - envelope(b, 'low_rms', at - 0.1));
        const kick = rise / Math.max(bass, 1e-4);
        conflict += gain * Math.max(kick, vocalFraction(t, t + delay));
        weight += gain;
        gain *= feedback;
      }
      return 8 * sharedPulse - 8 * (conflict / weight);
    }
    case 'pop_reverb': {
      const { send_end, decay } = plan.reverb_out!;
      const space = 1 - vocalFraction(send_end, send_end + decay);
      return 5 * (1 - pulseA) + 3 * harmonic + 4 * space - 4;
    }
    case 'smart_ring_out':
    case 'quiet_blend':
    case 'blend':
      // Non-beat-matched L2–L4 fallbacks are dispatched by tier, not scored against L1.
      return 0;
  }
}

function planBeatMatched(
  a: TrackAnalysis,
  b: TrackAnalysis,
  ending: EndingProfile,
  opening: OpeningProfile,
  barsA: PhraseGrid,
  barsB: PhraseGrid,
  sungA: readonly boolean[],
  sungB: readonly boolean[],
  position: number,
  mode: AutoMixMode,
  probe = false,
): { plan: MixPlan | null; candidateCount: number; rejections: Record<string, number> } {
  const limits = POLICIES[mode];
  const rejections: Record<string, number> = {};
  const reject = (reason: string) => {
    rejections[reason] = (rejections[reason] ?? 0) + 1;
  };

  const inCands = incomingCandidates(
    b,
    opening,
    barsB,
    limits.tempoMultiples,
    barsA.meter,
    mode,
    probe,
  ).flatMap((ic) => {
    if (mode === 'aggressive' && ic.bars < MIN_AGGRESSIVE_BARS) return [];
    const grid = fitCounted(b, ic.start, ic.end, ic.bars * barsA.meter * ic.multiple);
    return grid ? [{ ...ic, grid }] : [];
  });
  const shortIntro = inCands.some((ic) => ic.bars === 2);
  // Likely winners first, so the bound below can skip most of the rest.
  const outCands = outgoingCandidates(a, ending, barsA, sungA, position, shortIntro, probe).sort(
    (x, y) => y.crossEnd - x.crossEnd,
  );
  inCands.sort((x, y) => y.landing - x.landing);
  const leftAfter = musicLeft(a, ending, sungA);
  let candidateCount = 0;
  let bestScore = -Infinity;
  let bestPlan: MixPlan | null = null;
  const harmonic = Number(relatedKeys(a, b));

  for (const oc of outCands) {
    const gridA = fitCounted(a, oc.start, oc.crossEnd, oc.bars * barsA.meter);
    if (!gridA) continue;
    // A sustained last line over a full backing track needs room to recede.
    // A brief vocal pickup or an exposed, ringing vocal should not trigger it.
    const sungOutro =
      oc.bars === 8 &&
      oc.crossEnd - gridA.origin >= 10 &&
      sungSeconds(a, sungA, oc.crossEnd - 8, oc.crossEnd) >= 4 &&
      sungSeconds(a, sungA, oc.crossEnd - 2, oc.crossEnd) >= MIN_LINE &&
      medianLevel(a, oc.crossEnd - 8, oc.crossEnd, 'low_rms') >= ending.loudLow * 0.25;
    for (const ic of inCands) {
      if (ic.bars !== oc.bars) continue;
      if (!probe && oc.tailEnd > oc.crossEnd && (ic.bars === 16 || ic.delayOnly)) continue;
      const gridB = ic.grid;
      if (!probe) candidateCount++;

      const stretch = (gridB.period * ic.multiple) / gridA.period;
      // Where the tempo changes, the two songs differ most at an end of the phrase.
      const cross = oc.crossEnd - gridA.origin;
      const curved = gridA.bend !== 0 || gridB.bend !== 0;
      const stretchDiff = Math.max(
        ...[-1, 0, 1].map((side) => {
          const ratio =
            (stretch * (1 + (side * gridB.bend) / (stretch * cross))) /
            (1 + (side * gridA.bend) / cross);
          return Math.max(Math.abs(ratio - 1), Math.abs(1 / ratio - 1));
        }),
      );
      const maxAllow =
        ic.bars === 16
          ? limits.wideStretch
          : ic.bars === 4
            ? Math.min(limits.stretch + 0.04, MAX_STRETCH)
            : Math.min(limits.stretch, MAX_SHORT_STRETCH);
      // Aggressive keeps the long filter for songs too far apart for eight bars.
      const close = mode === 'aggressive' && ic.bars === 16 && stretchDiff <= MAX_SHORT_STRETCH;
      if (stretchDiff > maxAllow || close) {
        reject('tempo_mismatch');
        continue;
      }

      // The probe admits every possible vocal landing and phrase boundary. Only
      // grid and tempo constraints can rule a pair out before separation.
      if (probe) return { plan: null, candidateCount: 1, rejections };

      const startA = gridA.origin;
      const startB = Math.max(0, gridB.origin);
      // The search downbeat can differ slightly from the fitted grid. Score the
      // exact span played by buildBeatClocks, reserving the tail separately.
      const crossEndB = startB + stretch * cross;
      const hasTail = oc.tailEnd > oc.crossEnd + 0.01;
      const span = hasTail ? oc.tailEnd - startA : cross;
      if (startB + stretch * span > b.end) {
        reject('b_too_short');
        continue;
      }
      const leadingVocal = sungSeconds(b, sungB, b.start, startB - 4 * gridB.period) >= MIN_LINE;
      // Factors from 0 to 1. The style adds its fit afterwards.
      const shortVocalIntro =
        opening.firstVocal !== null && opening.firstVocal - opening.audibleStart <= 10;
      const length = ic.bars === 8 || (ic.bars === 4 && shortVocalIntro) ? 1 : 0.95;
      const skipped = startB - opening.audibleStart;
      const landed = skipped + stretch * cross * (ic.bars === 16 ? LONG_FILTER_LANDING : 1);
      // The long filter starts four bars earlier for the same landing, and gains nothing by it.
      const delay = ic.bars === 16 ? skipped + (stretch * cross) / 4 : skipped;
      const cue =
        ic.landing *
        // Opening on the chorus is worth the verse it skips.
        (ic.chorus
          ? 1
          : (leadingVocal ? 0.75 : 1) *
            (ic.landing === 1 ? 1 : 1 - 0.2 * clamp(delay / 20, 0, 1)) *
            Math.exp(-Math.max(0, landed - LATE_LANDING) / LATE_SECONDS)) *
        (1 - 0.5 * stretchDiff) *
        length *
        Math.exp(-Math.max(0, leftAfter(oc.tailEnd) - gridA.period) / KEEP_SECONDS);
      if (100 * cue + MAX_STYLE_SCORE <= bestScore) continue;

      if (
        medianLevel(a, startA, oc.crossEnd, 'pulse') < 0.2 &&
        medianLevel(b, startB, crossEndB, 'pulse') < 0.2
      ) {
        reject('low_pulse');
        continue;
      }

      const gridErrorMs = Math.max(gridA.error, gridB.error) * 1000;
      const leadBeat = gridErrorMs <= MAX_LEAD_ERROR_MS;
      const leadBody = leadBeat && sungSeconds(b, sungB, startB, crossEndB) < 0.2;
      const incGain = computeIncomingGain(a, startA, oc.crossEnd, b, startB, crossEndB);
      const entryVoice = sungSeconds(b, sungB, startB, startB + 4 * gridB.period);

      // Expansion trades the bass at 75% of its phrase, so one that lands on the first line
      // starts two bars later and lets the last hit ring under it.
      const late = ic.bars === 8 && ic.landing === 1 && !ic.chorus ? cross / 4 : 0;
      // The outgoing song keeps its place if it already ends on a counted line.
      const lateA = oc.counted ? 0 : late;
      const stylesToTry: BeatStyle[] = [];
      if (
        sungOutro &&
        hasTail &&
        leadBeat &&
        sungSeconds(b, sungB, startB, crossEndB - gridB.period) < MIN_LINE
      ) {
        stylesToTry.push('progressive_filter');
      }
      if (
        leadBeat &&
        (ic.bars === 4 || ic.bars === 8) &&
        (hasTail || ic.bars === 8 || oc.isPostVocal) &&
        medianLevel(b, startB, crossEndB, 'pulse') >= MIN_EXCHANGE_PULSE
      ) {
        stylesToTry.push('exchange');
      }
      if (hasTail && ic.bars !== 8) {
        stylesToTry.push('filter_sweep');
      } else if (ic.bars === 16) {
        stylesToTry.push('long_filter');
      } else if (ic.bars === 8) {
        // Expansion leaves both songs clear for half the phrase, so their voices must not meet
        // and their beats must be steady.
        const sungTogether = Array.from({ length: ic.bars }, (_, bar) => {
          const from = (cross * bar) / ic.bars;
          const to = (cross * (bar + 1)) / ic.bars;
          return (
            sungSeconds(a, sungA, startA + lateA + from, startA + lateA + to) > 0 &&
            sungSeconds(
              b,
              sungB,
              startB + stretch * (late + from),
              startB + stretch * (late + to),
            ) > 0
          );
        }).includes(true);
        const fits = oc.crossEnd + lateA <= a.end && crossEndB + stretch * late <= b.end;
        if (
          harmonic &&
          !curved &&
          !sungTogether &&
          fits &&
          (late || !stylesToTry.includes('exchange'))
        )
          stylesToTry.unshift('filter_expansion');
        stylesToTry.push('filter_sweep');
      } else {
        if (!ic.delayOnly) stylesToTry.push('pop_reverb');
        stylesToTry.push('pop_delay');
        if (
          !ic.delayOnly &&
          (ic.bars === 2 || sungSeconds(a, sungA, startA + cross * 0.5, oc.crossEnd) < 0.3)
        ) {
          stylesToTry.push('filter_sweep');
        }
      }

      const last = sungA.findLastIndex((v, i) => v && a.start + i / 10 < oc.tailEnd);
      const first = sungB.findIndex((v, i) => v && b.start + (i + 1) / 10 > startB);
      const lastA = last < 0 ? 0 : clamp(a.start + (last + 1) / 10 - startA, 0, span);
      const firstB = first < 0 ? span : clamp((b.start + first / 10 - startB) / stretch, 0, span);
      // Integrate absolute rate error over sung time on the shared grid.
      // dt_output / dt_A = 1 + (stretch - 1) * glide, so the two costs
      // are complementary. Overlapping voices cannot both play at 1x.
      const sharedBars = ic.bars >= 8 ? ic.bars * Math.max(1, ic.multiple) : ic.bars;
      const ramp = (start: number, end: number, lead: number) =>
        rateRamp(start, end, lead, stretch, sharedBars >= 8);
      const vocalCost = ({ weight }: ReturnType<typeof rateRamp>) => {
        if (lastA === 0 && firstB === span) return 0;
        let cost = 0;
        for (let t = 0.05; t < span; t += 0.1) {
          if (t < lastA && singsAt(a, sungA, startA + t)) cost += weight(t);
          if (t >= firstB && singsAt(b, sungB, startB + t * stretch)) cost += 1 - weight(t);
        }
        return cost * 0.1 * Math.abs(stretch - 1);
      };
      let expanded = false;
      for (const style of stylesToTry) {
        if (style === 'exchange' && expanded) continue;
        const shift = style === 'filter_expansion' ? late : 0;
        const shiftA = shift ? lateA : 0;
        const { start, end, lead, minimum } = tempoGlide(style, cross, gridA.period, stretchDiff);
        let glide = ramp(start, end, lead);
        // The first line starts as the tempo settles, so it does not move the glide.
        let cost = shift ? 0 : vocalCost(glide);
        if (cost > 0) {
          // If the gap is too short, center a minimum-length glide on it.
          // Compare against the original curve in case the lines interleave.
          const width = clamp(firstB - lastA, minimum, Math.max(minimum, end - start));
          const at =
            firstB - lastA >= width
              ? clamp(start, lastA, firstB - width)
              : clamp((lastA + firstB - width) / 2, 0, span - width);
          const alternatives = [ramp(at, at + width, lastA > 0 || at === 0 ? 0 : lead)];
          // With competing vocal lines a late glide may protect more of the lead.
          if (style !== 'exchange' && firstB < lastA) {
            const late = tempoGlide('exchange', cross, gridA.period, stretchDiff);
            alternatives.push(ramp(late.start, late.end, late.lead));
          }
          for (const alternative of alternatives) {
            const alternativeCost = vocalCost(alternative);
            if (alternativeCost < cost) {
              glide = alternative;
              cost = alternativeCost;
            }
          }
        }
        const straight = buildBeatClocks(
          startA + shiftA,
          oc.crossEnd + shiftA,
          shift ? oc.crossEnd + shiftA : oc.tailEnd,
          startB + stretch * shift,
          stretch,
          glide,
          sharedBars,
        );
        const { clockA, clockB, crossOutTime, duration } = curved
          ? bendClocks(straight, glide, cross, gridA.bend, gridB.bend)
          : straight;
        let styled: TransitionStyle;
        let handover: number;
        switch (style) {
          case 'progressive_filter':
            styled = buildProgressiveFilter(duration, crossOutTime);
            handover = styled.handover!;
            break;
          case 'exchange': {
            // Reserve the last eighth for bass exchange, with room for the full ramp.
            const swapSource = oc.crossEnd - Math.max(cross / 8, 3.5 * gridA.period);
            handover = sourceAt(clockA, swapSource, 1);
            const beat = sourceAt(clockA, swapSource + gridA.period, 1) - handover;
            styled = buildExchange(
              duration,
              handover,
              beat,
              leadBody,
              hasTail ? crossOutTime : undefined,
            );
            break;
          }
          case 'filter_sweep':
            handover = Math.max(0.1, crossOutTime - 0.25);
            styled =
              ic.bars === 8
                ? buildEightBarFilter(style, duration, crossOutTime, clockA, clockB)
                : buildFilterSweep(duration, hasTail ? { tailStart: crossOutTime } : undefined);
            break;
          case 'long_filter':
            handover = phraseTime(clockB, duration, LONG_FILTER_LANDING);
            styled = buildFilterSweep(duration, {
              activeStart: phraseTime(clockB, duration, 1 - LONG_FILTER_LANDING) / duration,
              activeEnd: handover / duration,
            });
            break;
          case 'filter_expansion':
            handover = phraseTime(clockB, crossOutTime, 0.75);
            styled = buildEightBarFilter(style, duration, crossOutTime, clockA, clockB);
            break;
          case 'pop_delay':
            handover = duration * 0.65;
            styled = buildPopDelay(duration, handover, gridB.period);
            break;
          case 'pop_reverb':
            handover = duration * 0.72;
            styled = buildPopReverb(duration, handover);
            break;
        }
        const candidatePlan: MixPlan = {
          style: styled.style,
          a_start: startA + shiftA,
          b_entry: startB + stretch * shift,
          duration,
          handover,
          announce: duration / 2,
          clock_a: clockA,
          clock_b: clockB,
          incoming_gain: incGain,
          grid_error_ms: gridErrorMs,
          lead_beat: leadBeat,
          lead_body: leadBody,
          band_knots: styled.band_knots,
          filter_knots: styled.filter_knots,
          ...(styled.echo_out ? { echo_out: styled.echo_out } : {}),
          ...(styled.reverb_out ? { reverb_out: styled.reverb_out } : {}),
        };

        const phraseFilter =
          ic.bars >= 8 &&
          (style === 'filter_sweep' || style === 'long_filter' || style === 'filter_expansion');
        const check = allows(
          a,
          b,
          candidatePlan,
          sungA,
          sungB,
          mode,
          ending.loud,
          opening.loud,
          crossOutTime,
          phraseFilter,
        );
        // A filter over a whole phrase may dull, double or skip some lines, but a cleaner mix wins.
        const crowded =
          phraseFilter &&
          mode === 'standard' &&
          (check.reason === 'masked_voice' ||
            check.reason === 'overlap_voice' ||
            check.reason === 'skipped_line');
        if (!check.ok && !crowded) {
          reject(check.reason ?? 'disallowed');
          continue;
        }

        // Mid-song the effect is the exit. At the end it would chop off the closing bars.
        const dry = sourceAt(clockA, dryExit(candidatePlan));
        if (
          leftAfter(oc.crossEnd) < gridA.period &&
          leftAfter(dry) - leftAfter(oc.crossEnd) >= 2.5 * gridA.period
        ) {
          reject('tail_loss');
          continue;
        }

        let score = 100 * cue * (crowded ? 0.75 : 1) * (1 - Math.min(0.5, cost / 8));
        score += styleScore(candidatePlan, a, b, sungB, harmonic, crossOutTime);
        if (style === 'filter_sweep' || style === 'long_filter' || style === 'filter_expansion') {
          score -= (4 * entryVoice) / (4 * gridB.period);
        }
        if (style === 'filter_expansion') {
          // Compare the two parts at matching beat phases until the bass swap ends.
          let overlap = 0;
          const beats = Math.round(oc.bars * barsA.meter * 0.75);
          for (let k = 0; k < beats; k++) {
            const t = (cross * 0.75 * (k + 0.5)) / beats;
            overlap += Math.min(
              melodicActivity(a, sungA, startA + shiftA + t, ending.loud),
              melodicActivity(b, sungB, startB + stretch * (shift + t), opening.loud),
            );
          }
          score -= (8 * overlap) / beats;
          expanded = late > 0;
        }
        if (score > bestScore) {
          bestScore = score;
          bestPlan = candidatePlan;
        }
      }
    }
  }

  return { plan: bestPlan, candidateCount, rejections };
}

// Ring-outs use at most five seconds beyond the audible edge. The -30 dB
// crossing also bounds quietBlend's silence scan. Leave a second for smoothing,
// interpolation and the minimum line length at the incomplete block boundary.
function coversBlend(track: TrackAnalysis, tail: boolean) {
  const partial = track.partial_voice;
  if (!partial) return true;
  const quiet = percentile(track.rms, 0.9) * 10 ** (-30 / 20);
  return track.rms.some((value, i) => {
    const time = track.start + i / 10;
    return value > quiet && (tail ? time >= partial.boundary + 6 : time <= partial.boundary - 6);
  });
}

export function needsFullVocals(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode,
  spatial: boolean,
): boolean {
  if (!a.partial_voice && !b.partial_voice) return false;
  if (!coversBlend(a, true) || !coversBlend(b, false)) return true;
  if (spatial) return false;
  const ending = endingProfile(a);
  const barsB = phraseGrid(b);
  if (!ending || !barsB) return false;
  const opening = openingProfile(b, barsB.bars, []);
  if (!opening) return false;
  const possible = (grid: PhraseGrid | null, policy: AutoMixMode) =>
    grid &&
    planBeatMatched(a, b, ending, opening, grid, barsB, [], [], position, policy, true)
      .candidateCount > 0;
  const song = phraseGrid(a, true);
  const local = song?.counted ? phraseGrid(a) : null;
  const match = (policy: AutoMixMode) => possible(song, policy) || possible(local, policy);
  return !!(match(mode) || (mode === 'aggressive' && match('standard')));
}

function transition(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode,
): { plan: MixPlan | null; candidateCount: number; rejections: Record<string, number> } {
  const sungA = vocalLines(a);
  const sungB = vocalLines(b);
  const ending = endingProfile(a);
  const songBars = phraseGrid(a, true);
  const barsB = phraseGrid(b);
  const opening = openingProfile(b, barsB?.bars ?? [], sungB);
  if (!ending || !opening) return { plan: null, candidateCount: 0, rejections: { silent: 1 } };

  const match = (barsA: PhraseGrid | null): PlanDiagnostics =>
    barsA && barsB
      ? planBeatMatched(a, b, ending, opening, barsA, barsB, sungA, sungB, position, mode)
      : { plan: null, candidateCount: 0, rejections: {} };
  let matched = match(songBars);
  // Without a usable line in that count, the ending is read on its own.
  if (!matched.plan && songBars?.counted) matched = match(phraseGrid(a));
  if (matched.plan) return matched;

  const plan = smartRingOut(a, b, ending, opening, position, sungA, sungB, mode);
  return { ...matched, plan };
}

export function planMixWithDiagnostics(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode = 'standard',
): PlanDiagnostics {
  if (mode === 'aggressive') {
    const whole = transition(a, b, position, mode);
    const onBeat = ({ plan }: PlanDiagnostics) => plan && plan.style !== 'smart_ring_out';
    // A shorter mix on the beat still comes before a ring-out.
    const short = onBeat(whole) ? whole : transition(a, b, position, 'standard');
    const res = onBeat(short) ? short : whole;
    return {
      ...res,
      plan: res.plan ?? quietBlend(a, b, position) ?? fallbackBlend(a, b, position),
    };
  }
  const res = transition(a, b, position, mode);
  return {
    plan: res.plan ?? quietBlend(a, b, position),
    candidateCount: res.candidateCount,
    rejections: res.rejections,
  };
}

export function planMix(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode = 'standard',
): MixPlan | null {
  return planMixWithDiagnostics(a, b, position, mode).plan;
}

/** WinRT renders Atmos itself, with native-speed playback and whole-track gains. */
export function planSpatialMix(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode,
) {
  const quiet = quietBlend(a, b, position);
  if (quiet) {
    const { a_start, b_entry, duration, band_knots } = quiet;
    return { a_start, b_entry, duration, fade_in: band_knots[1]![0] };
  }
  const plan = fallbackBlend(a, b, position);
  if (!plan) return null;
  if (mode !== 'aggressive' && !allows(a, b, plan, vocalLines(a), vocalLines(b), mode).ok)
    return null;
  const { a_start, b_entry, duration } = plan;
  return { a_start, b_entry, duration, fade_in: 0 };
}
