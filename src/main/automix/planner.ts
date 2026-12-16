import type { AutoMixMode } from '@shared/automix.js';
import {
  bandGains,
  buildExchange,
  buildEightBarFilter,
  buildFilterSweep,
  buildPopDelay,
  buildPopReverb,
  buildProgressiveFilter,
  buildSmartRingOut,
  buildUnsyncedSweep,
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
  beats: Beat[];
  downbeats: Beat[];
  anchors: { time: number; novelty: number }[];
  rms: number[];
  low_rms: number[];
  chroma: number[][];
  pulse: number[];
  vocal_ratio: number[];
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
const VOICE = 0.15;
const SILENT_VOICE = 0.08;
const MIN_LINE = 0.3;
const MAX_LEAD_ERROR_MS = 15;
const MIN_EXCHANGE_PULSE = 0.38;
const MAX_TAIL = 3.5;

const POLICIES = {
  conservative: {
    skippedVoice: 0,
    maskedVoice: 0.5,
    overlapVoice: 0,
    stretch: 0.1,
    wideStretch: 0.1,
    tempoGap: 0.18,
    levelRatio: 8,
    cut: 8,
    gridError: 15,
    steadySweep: true,
    tempoMultiples: [1] as readonly number[],
  },
  standard: {
    skippedVoice: 0.5,
    maskedVoice: 2,
    overlapVoice: 1,
    stretch: 0.18,
    wideStretch: MAX_STRETCH,
    tempoGap: Infinity,
    levelRatio: 16,
    cut: Infinity,
    gridError: Infinity,
    steadySweep: false,
    tempoMultiples: [1, 2, 0.5] as readonly number[],
  },
  aggressive: {
    skippedVoice: Infinity,
    maskedVoice: Infinity,
    overlapVoice: Infinity,
    stretch: 0.22,
    wideStretch: MAX_STRETCH,
    tempoGap: Infinity,
    levelRatio: 16,
    cut: Infinity,
    gridError: Infinity,
    steadySweep: false,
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

function cleanDownbeats(track: TrackAnalysis): Beat[] {
  const raw = track.downbeats.filter((b) => b.probability >= 0.5);
  if (raw.length < 2) return raw;
  const gaps = raw
    .slice(1)
    .map((b, i) => b.time - raw[i]!.time)
    .filter((g) => g >= 0.8 && g <= 4.8)
    .sort((x, y) => x - y);
  const medianBar = gaps[gaps.length >> 1] ?? 2.0;
  const result: Beat[] = [];
  for (const beat of raw) {
    const prev = result.at(-1);
    if (prev && beat.time - prev.time < 0.65 * medianBar) {
      if (beat.probability > prev.probability) result[result.length - 1] = beat;
    } else {
      result.push(beat);
    }
  }
  return result;
}

function regress(points: { n: number; time: number }[]) {
  const meanN = points.reduce((sum, p) => sum + p.n, 0) / points.length;
  const meanT = points.reduce((sum, p) => sum + p.time, 0) / points.length;
  let num = 0;
  let den = 0;
  for (const p of points) {
    num += (p.n - meanN) * (p.time - meanT);
    den += (p.n - meanN) ** 2;
  }
  const period = num / den;
  return { period, origin: meanT - meanN * period };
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
  let points = [{ n: 0, time: trusted[0]!.time, probability: trusted[0]!.probability }];
  for (const beat of trusted.slice(1)) {
    const last = points.at(-1)!;
    const step = Math.round((beat.time - last.time) / estimate);
    if (step >= 1 && Math.abs(beat.time - last.time - step * estimate) <= estimate / 4)
      points.push({ n: last.n + step, time: beat.time, probability: beat.probability });
  }
  let grid = regress(points);
  points = points.filter((p) => Math.abs(p.time - (grid.origin + p.n * grid.period)) <= 0.04);
  if (points.length < 8) return null;
  grid = regress(points);
  const errors = points.map((p) => Math.abs(p.time - (grid.origin + p.n * grid.period)));
  if (
    grid.period < 0.25 ||
    grid.period > 1.2 ||
    Math.abs(grid.origin - start) > 0.06 ||
    Math.max(...errors) > 0.04 ||
    points.length / (points.at(-1)!.n + 1) < 0.75 ||
    end - points.at(-1)!.time > 2 * grid.period ||
    points.reduce((sum, p) => sum + p.probability, 0) / points.length < 0.75
  )
    return null;
  return {
    ...grid,
    error: Math.sqrt(errors.reduce((sum, e) => sum + e * e, 0) / errors.length),
  };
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
  isNaturalFade: boolean;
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

  // Detect true natural fade-out over last 6..10s before audibleEnd.
  const tailBins = Math.min(lastIdx + 1, 80);
  const tailSlice = a.rms.slice(lastIdx + 1 - tailBins, lastIdx + 1);
  const slope = linearSlopeDbPerSec(tailSlice, silence);
  const endMean =
    tailSlice.slice(-Math.min(20, tailSlice.length)).reduce((s, v) => s + v, 0) /
    Math.min(20, tailSlice.length);
  const bodySlice = a.rms.slice(Math.max(0, lastIdx + 1 - 140), Math.max(0, lastIdx + 1 - 60));
  const bodyMean = bodySlice.length
    ? bodySlice.reduce((s, v) => s + v, 0) / bodySlice.length
    : loud;
  const isNaturalFade =
    audibleEnd - fadeStart >= 4.0 &&
    tailBins >= 40 &&
    slope <= -1.0 &&
    endMean <= bodyMean * 10 ** (-6 / 20);

  return { loud, loudLow, audibleEnd, isNaturalFade, fadeStart };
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
  barsB: readonly Beat[],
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

interface OutgoingCandidate {
  reverbOnly: boolean;
  start: number;
  crossEnd: number;
  tailEnd: number;
  bars: number;
  isPostVocal: boolean;
  anchorNovelty: number;
}

// Downbeat detections can disappear or double in the outro. Count measured beat
// intervals back from the exit, including gaps, and let fit() verify the result.
function phraseStarts(track: TrackAnalysis, downbeats: readonly Beat[]) {
  const beats = track.beats.filter((beat) => beat.probability >= 0.5);
  const period = beatPeriod(track, track.start, track.end);
  const bar = percentile(
    downbeats.slice(1).map((b, i) => b.time - downbeats[i]!.time),
    0.5,
  );
  const meter = period && bar ? Math.round(bar / period) : 4;
  return (end: number, bars: number): number | null => {
    if (!period || meter < 2) return null;
    let i = beats.findLastIndex((beat) => beat.time <= end + 0.04);
    if (i < 0 || Math.abs(beats[i]!.time - end) > 0.04) return null;
    let remaining = bars * meter;
    while (remaining > 0 && i > 0) {
      const gap = beats[i]!.time - beats[i - 1]!.time;
      remaining -= Math.round(gap / period);
      i--;
    }
    return remaining === 0 ? beats[i]!.time : null;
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
): boolean {
  const bodyMed = medianLevel(a, startTime, endTime, 'rms');
  const tailMed = medianLevel(a, Math.max(startTime, endTime - 1.5), endTime, 'rms');
  const finalMed = medianLevel(a, Math.max(startTime, endTime - 0.5), endTime, 'rms');
  if (
    bodyMed < ending.loud * 10 ** (-18 / 20) ||
    tailMed < ending.loud * 10 ** (-14 / 20) ||
    finalMed < ending.loud * 10 ** (-16 / 20)
  )
    return false;
  // Reject phantom downbeats sitting in already-stopped decay after the backing dropped out.
  const bodyLow = medianLevel(a, startTime, endTime, 'low_rms');
  const finalLow = medianLevel(a, Math.max(startTime, endTime - 0.5), endTime, 'low_rms');
  if (finalMed < bodyMed * 10 ** (-8 / 20) && bodyLow > 0 && finalLow < bodyLow * 0.15)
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
  barsA: readonly Beat[],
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
  if (!hitBeat || hitBeat.time > a.valid_end) return null;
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

function outgoingCandidates(
  a: TrackAnalysis,
  ending: EndingProfile,
  barsA: readonly Beat[],
  sungA: readonly boolean[],
  position: number,
  shortIntro: boolean,
): OutgoingCandidate[] {
  const out: OutgoingCandidate[] = [];
  const phraseStart = phraseStarts(a, barsA);
  const minStart = Math.max(a.start, position + 4);
  const lastVoice = lastVocalEnd(a, sungA);
  const maxNovelty = a.anchors.reduce((m, x) => Math.max(m, x.novelty), 0);

  // Anchor 4-bar phrase phase on strongest structural anchor in last 35s, or last downbeat.
  const recentAnchors = a.anchors.filter(
    (anc) =>
      anc.time >= Math.max(a.start + 4, ending.audibleEnd - 35) && anc.time <= ending.audibleEnd,
  );
  const phaseTime = recentAnchors.length
    ? recentAnchors.reduce((best, x) => (x.novelty > best.novelty ? x : best)).time
    : (barsA.findLast((db) => db.time <= ending.audibleEnd + 0.1)?.time ?? ending.audibleEnd);
  let phaseIdx = 0;
  let bestDist = Infinity;
  for (let i = 0; i < barsA.length; i++) {
    const d = Math.abs(barsA[i]!.time - phaseTime);
    if (d < bestDist) {
      bestDist = d;
      phaseIdx = i;
    }
  }
  const phraseMod = ((phaseIdx % 4) + 4) % 4;

  const anchorAt = (t: number) =>
    a.anchors.reduce(
      (best, anc) => (Math.abs(anc.time - t) <= 0.35 ? Math.max(best, anc.novelty) : best),
      0,
    );

  const minCandTime = Math.max(a.start + 4, ending.audibleEnd - 40);
  const maxCandTime = ending.audibleEnd + 0.2;

  const reverbEnds = new Set<number>();
  for (let endIdx = 0; endIdx < barsA.length; endIdx++) {
    const endTime = barsA[endIdx]!.time;
    if (endTime < minCandTime || endTime > maxCandTime) continue;
    const nov = anchorAt(endTime);
    const onPhrase = endIdx % 4 === phraseMod;
    const strongAnchor = maxNovelty > 0 && nov >= 0.45 * maxNovelty;
    const postVocal =
      lastVoice !== null && endTime >= lastVoice - 0.15 && endTime <= lastVoice + 2.5;
    const regular = onPhrase || strongAnchor || postVocal;
    // A reverb send can carry the last two bars past the phrase boundary.
    // Re-evaluate the whole window here, including its actual exit and loudness.
    if (regular && barsA[endIdx + 2]) {
      const later = barsA[endIdx + 2]!.time;
      if (phraseStart(later, 2) === endTime) reverbEnds.add(later);
    }
    const lengths = regular ? [8, 4, 16] : reverbEnds.has(endTime) ? [4] : [];
    if (shortIntro && ending.audibleEnd - endTime <= MAX_TAIL) lengths.push(2);

    const keepLine =
      lastVoice !== null &&
      lastVoice > endTime &&
      ending.audibleEnd > endTime &&
      ending.audibleEnd - endTime <= MAX_TAIL;
    for (const bars of lengths) {
      const startTime = phraseStart(endTime, bars);
      if (startTime === null || startTime < minStart) continue;
      if (!passesOutgoingLoudnessGate(a, startTime, endTime, ending)) continue;
      out.push({
        reverbOnly: !regular && bars === 4,
        start: startTime,
        crossEnd: endTime,
        tailEnd: keepLine
          ? ending.audibleEnd
          : bars === 8
            ? phraseTailEnd(a, endTime, ending)
            : endTime,
        bars,
        isPostVocal: Boolean(postVocal),
        anchorNovelty: nov,
      });
    }
  }

  const sectionEnd = effectiveSectionEnd(a, ending, barsA);
  if (sectionEnd !== null && sectionEnd >= minCandTime && sectionEnd <= maxCandTime) {
    const postVocal =
      lastVoice !== null && sectionEnd >= lastVoice - 0.15 && sectionEnd <= lastVoice + 2.5;
    const nov = anchorAt(sectionEnd);
    const tailEnd = phraseTailEnd(a, sectionEnd, ending);
    for (const bars of shortIntro ? [8, 4, 2] : [8, 4]) {
      const startTime = phraseStart(sectionEnd, bars);
      if (startTime === null || startTime < minStart) continue;
      if (!passesOutgoingLoudnessGate(a, startTime, sectionEnd, ending)) continue;
      out.push({
        reverbOnly: false,
        start: startTime,
        crossEnd: sectionEnd,
        tailEnd: bars === 8 ? tailEnd : sectionEnd,
        bars,
        isPostVocal: Boolean(postVocal),
        anchorNovelty: nov,
      });
    }
  }

  return out;
}

interface IncomingCandidate {
  delayOnly: boolean;
  start: number;
  end: number;
  bars: number;
  multiple: number;
  hitsFirstVocal: boolean;
  isDrop: boolean;
  anchorNovelty: number;
}

function incomingCandidates(
  b: TrackAnalysis,
  opening: OpeningProfile,
  barsB: readonly Beat[],
  multiples: readonly number[],
): IncomingCandidate[] {
  if (barsB.length < 3) return [];
  const barGaps = barsB
    .slice(1)
    .map((db, i) => db.time - barsB[i]!.time)
    .filter((g) => g >= 0.8 && g <= 4.8)
    .sort((x, y) => x - y);
  const medianBar = barGaps[barGaps.length >> 1] ?? 2.0;
  const grooveIdx = Math.max(
    0,
    barsB.findIndex((db) => db.time >= opening.grooveStart - 0.05),
  );
  const minEnd = opening.grooveStart + 2 * medianBar - 0.1;
  const maxEnd = Math.min(b.end - 4, 42);

  const selectedEndIdx = new Set<number>();
  const vocalEndIdx = new Set<number>();
  const dropEndIdx = new Set<number>();

  // 1. Downbeat nearest firstVocal
  if (opening.firstVocal !== null) {
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < barsB.length; i++) {
      const diff = barsB[i]!.time - opening.firstVocal;
      if (diff >= -0.5 && diff <= 0.3 && Math.abs(diff) < bestDiff && barsB[i]!.time <= maxEnd) {
        bestDiff = Math.abs(diff);
        bestIdx = i;
      }
    }
    if (bestIdx >= 0 && barsB[bestIdx]!.time >= minEnd) {
      selectedEndIdx.add(bestIdx);
      vocalEndIdx.add(bestIdx);
    }
  }

  // 2. Low-end step-up drops
  for (let i = 1; i < barsB.length; i++) {
    const t = barsB[i]!.time;
    if (t < minEnd || t > maxEnd) continue;
    const before = medianLevel(b, t - medianBar, t, 'low_rms');
    const after = medianLevel(b, t, t + medianBar, 'low_rms');
    if (after >= 0.5 * opening.loudLow && after / Math.max(before, 1e-4) >= 1.8) {
      selectedEndIdx.add(i);
      dropEndIdx.add(i);
    }
  }

  // 3. Top 4 structural anchors
  const rankedAnchors = b.anchors
    .filter((anc) => anc.time >= minEnd && anc.time <= maxEnd)
    .toSorted((x, y) => y.novelty - x.novelty)
    .slice(0, 4);
  for (const anc of rankedAnchors) {
    let bestIdx = -1;
    let bestDiff = Infinity;
    for (let i = 0; i < barsB.length; i++) {
      const d = Math.abs(barsB[i]!.time - anc.time);
      if (d < 0.35 && d < bestDiff) {
        bestDiff = d;
        bestIdx = i;
      }
    }
    if (bestIdx >= 0) selectedEndIdx.add(bestIdx);
  }

  // 4. Steady phrase downbeats at grooveStart + 4, 8, 12, 16 bars
  for (const offset of [4, 8, 12, 16]) {
    const idx = grooveIdx + offset;
    if (idx < barsB.length && barsB[idx]!.time >= minEnd && barsB[idx]!.time <= maxEnd) {
      selectedEndIdx.add(idx);
    }
  }

  const anchorAt = (t: number) =>
    b.anchors.reduce(
      (best, anc) => (Math.abs(anc.time - t) <= 0.35 ? Math.max(best, anc.novelty) : best),
      0,
    );

  const out: IncomingCandidate[] = [];
  const phraseStart = phraseStarts(b, barsB);
  const ends = new Map([...selectedEndIdx].map((idx) => [idx, [8, 4, 16]]));
  // Delay can leave one more bar of space before the first repeat.
  for (const idx of selectedEndIdx) {
    const next = barsB[idx + 1];
    if (
      next &&
      next.time <= maxEnd &&
      !ends.has(idx + 1) &&
      phraseStart(next.time, 1) === barsB[idx]!.time
    )
      ends.set(idx + 1, [4]);
  }
  // Leave one instrumental bar for the filter to open. An immediate vocal
  // is better served by a native-speed ring-out or a short blend.
  const first = barsB.findIndex((db) => db.time >= opening.audibleStart - 0.15);
  const shortEnd = first + 2;
  const landing = barsB[shortEnd]?.time;
  if (
    first >= 0 &&
    landing !== undefined &&
    landing <= maxEnd &&
    opening.firstVocal !== null &&
    Math.abs(opening.firstVocal - landing) <= medianBar
  ) {
    ends.set(shortEnd, [...(ends.get(shortEnd) ?? []), 2]);
  }
  for (const [endIdx, lengths] of ends) {
    const endTime = barsB[endIdx]!.time;
    for (const bars of lengths) {
      for (const multiple of multiples) {
        if (bars === 2 && multiple !== 1) continue;
        const startTime = phraseStart(endTime, bars * multiple);
        if (startTime === null || startTime < opening.audibleStart - 0.25) continue;
        if (bars === 2 && startTime !== barsB[first]!.time) continue;
        out.push({
          delayOnly: bars === 4 && !selectedEndIdx.has(endIdx),
          start: startTime,
          end: endTime,
          bars,
          multiple,
          hitsFirstVocal: vocalEndIdx.has(endIdx),
          isDrop: dropEndIdx.has(endIdx),
          anchorNovelty: anchorAt(endTime),
        });
      }
    }
  }
  return out;
}

function harmonicCompatibility(
  a: TrackAnalysis,
  aFrom: number,
  aTo: number,
  b: TrackAnalysis,
  bFrom: number,
  bTo: number,
): number {
  const meanChroma = (t: TrackAnalysis, from: number, to: number) => {
    const vec = new Array<number>(12).fill(0);
    if (!t.chroma.length) return vec;
    // Native analysis emits one chroma row per second relative to the window start.
    const lo = clamp(Math.floor(from - t.start), 0, t.chroma.length - 1);
    const hi = clamp(Math.ceil(to - t.start), lo + 1, t.chroma.length);
    for (let i = lo; i < hi; i++) {
      const row = t.chroma[i]!;
      for (let c = 0; c < 12; c++) vec[c]! += row[c]!;
    }
    const norm = Math.hypot(...vec);
    return norm > 1e-9 ? vec.map((v) => v / norm) : vec;
  };
  const ca = meanChroma(a, aFrom, aTo);
  const cb = meanChroma(b, bFrom, bTo);
  let dot = 0;
  let clash = 0;
  for (let c = 0; c < 12; c++) {
    dot += ca[c]! * cb[c]!;
    clash += ca[c]! * (cb[(c + 1) % 12]! + cb[(c + 11) % 12]!);
  }
  return clamp(dot - 0.35 * clash, 0, 1);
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

type BeatStyle = Exclude<MixStyle, 'smart_ring_out' | 'sweep' | 'quiet_blend' | 'blend'>;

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
  } else if (style === 'long_filter' || style === 'filter_expansion') {
    start = cross * 0.25;
    end = cross * 0.75;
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

function dryExit(plan: MixPlan): number {
  return plan.echo_out?.cut ?? plan.reverb_out?.dry_cut ?? plan.duration;
}

// Count the backing music lost after the dry cut, not the duration of the effect.
// Allow one beat for a closing accent. Sustained bass or pulse makes a lost beat
// worth roughly the same as the planner's four-bar alignment bonus.
function tailPenalty(a: TrackAnalysis, ending: EndingProfile, plan: MixPlan, beat: number) {
  const cut = sourceAt(plan.clock_a, dryExit(plan));
  let lost = 0;
  for (let t = cut; t < ending.audibleEnd; t += 0.1) {
    const level = clamp(envelope(a, 'rms', t) / ending.loud, 0, 1);
    const bass = clamp(envelope(a, 'low_rms', t) / ending.loudLow, 0, 1);
    const backing = Math.max(bass, clamp(envelope(a, 'pulse', t), 0, 1));
    lost += Math.min(0.1, ending.audibleEnd - t) * level ** 2 * (0.5 + 0.5 * backing);
  }
  return 10 * Math.max(0, lost / beat - 1);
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
  const skipped =
    sungSeconds(a, sungA, planEndA, endA) + sungSeconds(b, sungB, startB, plan.b_entry);
  if (skipped > limits.skippedVoice) return { ok: false, reason: 'skipped_voice' };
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
  return { ok: true };
}

function beatPeriod(track: TrackAnalysis, from: number, to: number): number | null {
  const beats = track.beats.filter(
    ({ time, probability }) => probability >= 0.5 && time >= from && time <= to,
  );
  const gaps = beats
    .slice(1)
    .map((beat, i) => beat.time - beats[i]!.time)
    .filter((gap) => gap >= 0.25 && gap <= 1.2)
    .sort((x, y) => x - y);
  return gaps.length >= 8 ? gaps[gaps.length >> 1]! : null;
}

function steadySweep(a: TrackAnalysis, b: TrackAnalysis, plan: MixPlan): boolean {
  const pulse = (track: TrackAnalysis, from: number, to: number) => {
    const values = track.pulse
      .slice(Math.max(0, Math.floor((from - track.start) * 10)), Math.ceil((to - track.start) * 10))
      .toSorted((x, y) => x - y);
    return values[values.length >> 1] ?? 0;
  };
  const steady = (track: TrackAnalysis, from: number, to: number) => {
    const beats = track.beats.filter(
      ({ time, probability }) =>
        time >= from && time <= Math.min(to, track.valid_end) && probability >= 0.5,
    );
    return beats.length >= 8 && fit(track, beats[0]!.time, beats.at(-1)!.time) !== null;
  };
  const endA = plan.clock_a.at(-1)![1];
  const endB = plan.clock_b.at(-1)![1];
  return (
    pulse(a, plan.a_start, endA) >= 0.25 &&
    pulse(b, plan.b_entry, endB) >= 0.25 &&
    steady(a, plan.a_start, endA) &&
    steady(b, plan.b_entry, endB)
  );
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
    announce: Math.min(handover, dur * 0.35),
    clock_a: [
      [0, aStart],
      [dur, ending.audibleEnd],
    ],
    clock_b: [
      [0, bEntry],
      [dur, bEntry + dur],
    ],
    incoming_gain: computeIncomingGain(a, aStart, ending.audibleEnd, b, bEntry, bEntry + dur),
    grid_error_ms: 0,
    lead_beat: false,
    lead_body: false,
    band_knots: styled.band_knots,
    filter_knots: styled.filter_knots,
    ...(styled.reverb_out ? { reverb_out: styled.reverb_out } : {}),
  };
  return allows(a, b, plan, sungA, sungB, mode).ok ? plan : null;
}

function unsyncedSweep(
  a: TrackAnalysis,
  b: TrackAnalysis,
  ending: EndingProfile,
  opening: OpeningProfile,
  barsA: readonly Beat[],
  position: number,
  sungA: readonly boolean[],
  sungB: readonly boolean[],
  mode: AutoMixMode,
): MixPlan | null {
  const eligibleBars = barsA.filter((db) => db.time <= ending.audibleEnd - 0.5);
  const exit = eligibleBars.at(-1)?.time ?? ending.audibleEnd;
  const gaps = eligibleBars.slice(1).map((db, i) => db.time - eligibleBars[i]!.time);
  const bar = gaps.toSorted((x, y) => x - y)[gaps.length >> 1] ?? 2.0;
  const count = clamp(Math.round(14.0 / bar), 4, 10);
  const from = eligibleBars.at(-1 - count)?.time ?? exit - 14;
  const dur = clamp(exit - from, 10, 18);
  const aStart = exit - dur;
  const bEntry = opening.audibleStart;
  if (aStart < Math.max(a.start, position + 4) || bEntry + dur > b.end) return null;

  const styled = buildUnsyncedSweep(dur);
  const plan: MixPlan = {
    style: styled.style,
    a_start: aStart,
    b_entry: bEntry,
    duration: dur,
    handover: dur - 1,
    announce: dur * 0.3,
    clock_a: [
      [0, aStart],
      [dur, exit],
    ],
    clock_b: [
      [0, bEntry],
      [dur, bEntry + dur],
    ],
    incoming_gain: computeIncomingGain(a, aStart, exit, b, bEntry, bEntry + dur),
    grid_error_ms: 0,
    lead_beat: false,
    lead_body: false,
    band_knots: styled.band_knots,
    filter_knots: styled.filter_knots,
  };
  if (POLICIES[mode].steadySweep && !steadySweep(a, b, plan)) return null;
  if (
    medianLevel(a, aStart, exit, 'pulse') < 0.2 &&
    medianLevel(b, bEntry, bEntry + dur, 'pulse') < 0.2
  )
    return null;
  const pa = beatPeriod(a, aStart, exit);
  const pb = beatPeriod(b, bEntry, bEntry + dur);
  if (pa && pb) {
    const ok = POLICIES[mode].tempoMultiples.some((m) => {
      const r = pa / (pb * m);
      return Math.max(Math.abs(r - 1), Math.abs(1 / r - 1)) <= POLICIES[mode].tempoGap + 1e-6;
    });
    if (!ok) return null;
  }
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
    const opening = openingProfile(b, cleanDownbeats(b), sungB);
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

function simpleBlend(a: TrackAnalysis, b: TrackAnalysis, position: number): MixPlan | null {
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
  const natural = clamp((last + 1 - fade) / 10, 1, 12);
  const aStart = Math.max(end - natural, a.start, position + 4);
  const duration = end - aStart;
  if (duration < 1 || bStart + duration > b.end) return null;
  return {
    style: 'blend',
    a_start: aStart,
    b_entry: bStart,
    duration,
    handover: duration * 0.25,
    announce: duration * 0.25,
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
    case 'smart_ring_out': {
      const start = envelope(a, 'rms', plan.a_start);
      const end = envelope(a, 'rms', sourceAt(clock_a, duration - 0.1));
      return 8 * clamp(1 - end / Math.max(start, 1e-4), 0, 1) - 4 * vocalFraction(0, handover);
    }
    case 'sweep':
      return 4 * (1 - harmonic) + 3 * (1 - Math.abs(pulseA - pulseB));
    case 'quiet_blend':
    case 'blend':
      // Safety fallbacks only enter after musical candidates are exhausted.
      return 0;
  }
}

function planBeatMatched(
  a: TrackAnalysis,
  b: TrackAnalysis,
  ending: EndingProfile,
  opening: OpeningProfile,
  barsA: readonly Beat[],
  barsB: readonly Beat[],
  sungA: readonly boolean[],
  sungB: readonly boolean[],
  position: number,
  mode: AutoMixMode,
): { plan: MixPlan | null; candidateCount: number; rejections: Record<string, number> } {
  const limits = POLICIES[mode];
  const rejections: Record<string, number> = {};
  const reject = (reason: string) => {
    rejections[reason] = (rejections[reason] ?? 0) + 1;
  };

  const inCands = incomingCandidates(b, opening, barsB, limits.tempoMultiples).map((ic) => ({
    ...ic,
    grid: fit(b, ic.start, ic.end),
  }));
  const shortIntro = inCands.some((ic) => ic.bars === 2 && ic.grid);
  const outCands = outgoingCandidates(a, ending, barsA, sungA, position, shortIntro);
  const natural = quietBlend(a, b, position);
  let candidateCount = 0;
  let bestScore = -Infinity;
  let bestPlan: MixPlan | null = null;

  for (const oc of outCands) {
    const gridA = fit(a, oc.start, oc.crossEnd);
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
      if (oc.reverbOnly && ic.delayOnly) continue;
      if (oc.tailEnd > oc.crossEnd && (ic.bars === 16 || oc.reverbOnly || ic.delayOnly)) continue;
      const gridB = ic.grid;
      if (!gridB) continue;
      candidateCount++;

      const stretch = (gridB.period * ic.multiple) / gridA.period;
      const stretchDiff = Math.max(Math.abs(stretch - 1), Math.abs(1 / stretch - 1));
      const maxAllow =
        ic.bars === 16
          ? limits.wideStretch
          : ic.bars === 4
            ? Math.min(limits.stretch + 0.04, MAX_STRETCH)
            : Math.min(limits.stretch, 0.16);
      if (stretchDiff > maxAllow) {
        reject('tempo_mismatch');
        continue;
      }

      const startA = gridA.origin;
      const startB = Math.max(0, gridB.origin);
      const outBeats = (oc.crossEnd - startA) / gridA.period;
      const inBeats = (ic.end - startB) / (gridB.period * ic.multiple);
      if (Math.abs(outBeats - inBeats) > 0.35) {
        reject('beat_count_mismatch');
        continue;
      }
      const cross = oc.crossEnd - startA;
      // The search downbeat can differ slightly from the fitted grid. Score the
      // exact span played by buildBeatClocks, reserving the tail separately.
      const crossEndB = startB + stretch * cross;
      const hasTail = oc.tailEnd > oc.crossEnd + 0.01;
      const span = hasTail ? oc.tailEnd - startA : cross;
      if (startB + stretch * span > b.end) {
        reject('b_too_short');
        continue;
      }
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
      const harmonic = harmonicCompatibility(a, startA, oc.crossEnd, b, startB, crossEndB);
      const incGain = computeIncomingGain(a, startA, oc.crossEnd, b, startB, crossEndB);
      const leadingVocal = sungSeconds(b, sungB, b.start, startB - 4 * gridB.period) >= MIN_LINE;
      const entryVoice = sungSeconds(b, sungB, startB, startB + 4 * gridB.period);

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
        ic.bars >= 4 &&
        (hasTail || ic.bars === 8) &&
        medianLevel(b, startB, crossEndB, 'pulse') >= MIN_EXCHANGE_PULSE
      ) {
        stylesToTry.push('exchange');
      }
      if (hasTail && ic.bars !== 8) {
        stylesToTry.push('filter_sweep');
      } else if (ic.bars === 16) {
        stylesToTry.push('long_filter');
      } else if (ic.bars === 8) {
        if (harmonic >= 0.65) stylesToTry.push('filter_expansion');
        stylesToTry.push('filter_sweep');
      } else {
        if (!ic.delayOnly) stylesToTry.push('pop_reverb');
        if (!oc.reverbOnly) stylesToTry.push('pop_delay');
        if (
          !oc.reverbOnly &&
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
      for (const style of stylesToTry) {
        const { start, end, lead, minimum } = tempoGlide(style, cross, gridA.period, stretchDiff);
        let glide = ramp(start, end, lead);
        let cost = vocalCost(glide);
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
        const { clockA, clockB, crossOutTime, duration } = buildBeatClocks(
          startA,
          oc.crossEnd,
          oc.tailEnd,
          startB,
          stretch,
          glide,
          sharedBars,
        );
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
            handover = duration * 0.75;
            styled = buildFilterSweep(duration, { activeStart: 0.25, activeEnd: 0.75 });
            break;
          case 'filter_expansion':
            if (sungSeconds(a, sungA, startA + cross * 0.5, oc.crossEnd) >= 0.3) continue;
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
        const announce = Math.max(0.1, Math.min(handover - 0.05, handover - 2 * gridB.period));
        const candidatePlan: MixPlan = {
          style: styled.style,
          a_start: startA,
          b_entry: startB,
          duration,
          handover,
          announce,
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
        );
        if (!check.ok) {
          reject(check.reason ?? 'disallowed');
          continue;
        }

        let score = 0;
        if (ic.hitsFirstVocal) score += 35;
        if (ic.isDrop) score += 22;
        if (oc.isPostVocal) score += 15;
        if (ic.bars === 8) score += 14;
        else if (ic.bars === 4) {
          const shortVocalIntro =
            opening.firstVocal !== null && opening.firstVocal - opening.audibleStart <= 10;
          score += shortVocalIntro ? 14 : 10;
        } else if (ic.bars === 16) score += 10;
        score -= 35 * stretchDiff;
        score -= 10 * cost;
        score += 12 * harmonic;
        score += styleScore(candidatePlan, a, b, sungB, harmonic, crossOutTime);
        if (leadingVocal) score -= 4;
        if (style === 'filter_sweep' || style === 'long_filter' || style === 'filter_expansion') {
          score -= (4 * entryVoice) / (4 * gridB.period);
        }
        if (style === 'filter_expansion') {
          // Compare the two parts at matching beat phases until the bass swap ends.
          let overlap = 0;
          const beats = Math.round(outBeats * 0.75);
          for (let k = 0; k < beats; k++) {
            const t = (cross * 0.75 * (k + 0.5)) / beats;
            overlap += Math.min(
              melodicActivity(a, sungA, startA + t, ending.loud),
              melodicActivity(b, sungB, startB + t * stretch, opening.loud),
            );
          }
          score -= (8 * overlap) / beats;
        }
        score += 12 * (oc.crossEnd / Math.max(1, a.end));
        score -= 8 * Math.min(1, Math.max(0, startB - opening.audibleStart) / 20);
        score += Math.min(10, (oc.anchorNovelty + ic.anchorNovelty) * 3);

        if (natural) {
          const penalty = tailPenalty(a, ending, candidatePlan, gridA.period);
          score -= penalty;
          const earlyDryCut = dryExit(candidatePlan) < duration - 1e-6;
          // Preserving a sustained ending is worth the same as a post-vocal cue;
          // never let an early 40ms dry cut chop off >= 2.5 beats of full-energy backing.
          if ((earlyDryCut && penalty >= 15) || (penalty > 0 && score <= 15)) {
            reject('tail_loss');
            bestPlan ??= natural;
            continue;
          }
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

function transition(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode,
): { plan: MixPlan | null; candidateCount: number; rejections: Record<string, number> } {
  const sungA = vocalLines(a);
  const sungB = vocalLines(b);
  const ending = endingProfile(a);
  const opening = openingProfile(b, cleanDownbeats(b), sungB);
  if (!ending || !opening) return { plan: null, candidateCount: 0, rejections: { silent: 1 } };

  const barsA = cleanDownbeats(a);
  const barsB = cleanDownbeats(b);

  if (ending.isNaturalFade) {
    const ring = smartRingOut(a, b, ending, opening, position, sungA, sungB, mode);
    if (ring) return { plan: ring, candidateCount: 1, rejections: {} };
  }

  const matched = planBeatMatched(
    a,
    b,
    ending,
    opening,
    barsA,
    barsB,
    sungA,
    sungB,
    position,
    mode,
  );
  if (matched.plan) return matched;

  const ring = smartRingOut(a, b, ending, opening, position, sungA, sungB, mode);
  const swept = unsyncedSweep(a, b, ending, opening, barsA, position, sungA, sungB, mode);
  let plan = ring ?? swept;
  if (ring && swept) {
    const harmonic = harmonicCompatibility(
      a,
      swept.a_start,
      swept.clock_a.at(-1)![1],
      b,
      swept.b_entry,
      swept.clock_b.at(-1)![1],
    );
    if (styleScore(swept, a, b, sungB, harmonic) > styleScore(ring, a, b, sungB, harmonic))
      plan = swept;
  }
  return { ...matched, plan };
}

export function planMixWithDiagnostics(
  a: TrackAnalysis,
  b: TrackAnalysis,
  position: number,
  mode: AutoMixMode = 'standard',
): PlanDiagnostics {
  if (mode === 'aggressive') {
    const std = transition(a, b, position, 'standard');
    if (std.plan) return std;
    const agg = transition(a, b, position, 'aggressive');
    if (agg.plan) return agg;
    return {
      plan: quietBlend(a, b, position) ?? simpleBlend(a, b, position),
      candidateCount: agg.candidateCount,
      rejections: agg.rejections,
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
  const plan = simpleBlend(a, b, position);
  if (!plan) return null;
  if (mode !== 'aggressive' && !allows(a, b, plan, vocalLines(a), vocalLines(b), mode).ok)
    return null;
  const { a_start, b_entry, duration } = plan;
  return { a_start, b_entry, duration, fade_in: 0 };
}
