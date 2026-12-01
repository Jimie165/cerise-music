import type { FlatCharItem } from '@/features/player/lyrics/lyricCharSplitting';
import { cjkLayoutCharPattern, type IndexedCharItem } from '@/features/player/lyrics/karaokeLayout';

export type KaraokeCharStyle = {
  transform: string;
  glowAlpha: number;
};

/** Timing and emphasis shared by every glyph of one sung word. */
export type KaraokeWordMotion = {
  startMs: number;
  durationMs: number;
  charCount: number;
  isLongTone: boolean;
  /** Whether character mode is selected. */
  charLift: boolean;
  /** Each glyph floats independently of the word container. */
  charOwnsLift: boolean;
  /** Glyphs carry a float or long-tone emphasis. */
  charTransform: boolean;
  scaleAmount: number;
  glowToneAmount: number;
  /** Per-word-group long-tone emphasis. */
  motionAmount: number;
  emphasisDurationMs: number;
  emphasisAttackMs: number;
  emphasisReleaseMs: number;
  liftAttackMs: number;
};

export type KaraokeCharRuntime = {
  item: FlatCharItem;
  word: KaraokeWordMotion;
  /** Per-character long tone: when this glyph's swell starts, rises to its peak and settles. */
  swellStartMs: number;
  swellRiseMs: number;
  swellFallMs: number;
  /** Per-word-group long tone: when this glyph's emphasis and lift begin after the word starts. */
  emphasisDelayMs: number;
  liftDelayMs: number;
  centerOffset: number;
};

export type WordMotionWindow = {
  startMs: number;
  endMs: number;
};

const animationHeadstartMs = 100;
const longToneThresholdMs = 1000;
export const syllableLiftEm = 0.078;
const wordEmphasisLiftEm = 0.08;
// Stagger long-tone glyphs across the word. More glyphs shorten the rise.
const swellOnsetSpan = 0.36;
const swellLeadMs = 60;
const swellRiseSpan = 2.49;
const swellRiseExponent = 1.11;
const swellMaxRise = 0.75;
const swellFallPerRise = 0.82;
const swellLiftPerAmount = 2.16;
// A critically damped spring starts ahead of the lyric and settles to within 0.1% by 2.2 s.
const liftSpringPerMs = 0.0043;
const liftLeadMs = animationHeadstartMs;
const liftSettleMs = 2200;
const wordFillLiftDelayMs = 100;
export const restingCharTransform = 'translateY(0em)';
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const liftSpring = (elapsedMs: number) => {
  if (elapsedMs <= 0) return 0;
  if (elapsedMs >= liftSettleMs) return 1;
  const x = elapsedMs * liftSpringPerMs;
  return 1 - (1 + x) * Math.exp(-x);
};
const easeOutSine = (value: number) => Math.sin((clamp01(value) * Math.PI) / 2);
const easeInOutSine = (value: number) => (1 - Math.cos(clamp01(value) * Math.PI)) / 2;
const evaluateCubicBezier = (value: number, x1: number, y1: number, x2: number, y2: number) => {
  const x = clamp01(value);
  let parameter = x;

  for (let iteration = 0; iteration < 5; iteration++) {
    const inverse = 1 - parameter;
    const sampledX =
      3 * inverse * inverse * parameter * x1 +
      3 * inverse * parameter * parameter * x2 +
      parameter * parameter * parameter;
    const derivative =
      3 * inverse * inverse * x1 +
      6 * inverse * parameter * (x2 - x1) +
      3 * parameter * parameter * (1 - x2);
    if (Math.abs(derivative) < 0.0001) break;
    parameter = clamp01(parameter - (sampledX - x) / derivative);
  }

  const inverse = 1 - parameter;
  return (
    3 * inverse * inverse * parameter * y1 +
    3 * inverse * parameter * parameter * y2 +
    parameter * parameter * parameter
  );
};
const getDurationEmphasisAmount = (durationMs: number, divisorMs: number) => {
  const ratio = durationMs / divisorMs;
  return ratio > 1 ? Math.sqrt(ratio) : Math.pow(ratio, 3);
};
const getEmphasisPulse = (elapsedMs: number, attackMs: number, releaseMs: number) =>
  elapsedMs < attackMs
    ? evaluateCubicBezier(elapsedMs / attackMs, 0.2, 0.4, 0.58, 1)
    : 1 - evaluateCubicBezier((elapsedMs - attackMs) / releaseMs, 0.25, 0, 0.3, 1);
const shouldEmphasize = (text: string, durationMs: number) => {
  if (durationMs < 1000) return false;
  if (cjkLayoutCharPattern.test(text)) return true;
  const length = Array.from(text).length;
  return length >= 2 && length <= 7;
};

export function prepareWordMotion(
  group: IndexedCharItem[],
  isLastWord: boolean,
  charLift: boolean,
): KaraokeWordMotion {
  const first = group[0].item;
  // Reuse the parsed timing, including any compressed handoff tail.
  const durationMs = Math.max(
    20,
    Math.max(...group.map(({ item }) => item.nextStart)) - first.time_ms,
  );
  const charCount = Math.max(1, first.activeCharCountInWord);
  const isLongTone = charLift
    ? shouldEmphasize(
        group
          .map(({ item }) => item.char)
          .join('')
          .trim(),
        durationMs,
      )
    : durationMs > longToneThresholdMs;
  const emphasisDurationMs = Math.max(1000, durationMs) * (isLastWord ? 1.2 : 1);
  const baseMotionAmount = Math.min(1.2, getDurationEmphasisAmount(emphasisDurationMs, 2000) * 0.6);
  // 同样时长下，字母越少的词每个字母鼓得越大。
  const motionAmount =
    charCount > 1 ? baseMotionAmount * Math.min(1.3, Math.sqrt(5 / charCount)) : baseMotionAmount;
  const emphasisAttackMs =
    charCount === 1
      ? emphasisDurationMs * 0.5
      : Math.min(durationMs, Math.max(800, (2 * durationMs) / Math.max(3, charCount)));
  const charOwnsLift = charLift || (isLongTone && charCount > 1);
  return {
    startMs: first.time_ms,
    durationMs,
    charCount,
    isLongTone,
    charLift,
    charOwnsLift,
    charTransform: charOwnsLift || isLongTone,
    scaleAmount: isLongTone ? Math.min(0.16, 0.175 * motionAmount) : 0,
    glowToneAmount: isLongTone
      ? Math.min(
          0.8,
          getDurationEmphasisAmount(Math.max(1000, durationMs), 3000) *
            0.5 *
            (isLastWord ? 1.5 : 1),
        )
      : 0,
    motionAmount,
    emphasisDurationMs,
    emphasisAttackMs,
    emphasisReleaseMs: charCount === 1 ? emphasisDurationMs * 0.7 : emphasisAttackMs + 1200,
    liftAttackMs:
      charCount === 1
        ? emphasisDurationMs * 0.5
        : Math.min(durationMs, Math.max(800, (2 * durationMs) / charCount)),
  };
}

export function prepareKaraokeCharRuntime(
  item: FlatCharItem,
  word: KaraokeWordMotion,
): KaraokeCharRuntime {
  const { charCount, durationMs } = word;
  const charIndex = Math.max(0, item.activeCharIndexInWord);
  const position = (charIndex + 0.5) / charCount;
  const riseMs =
    durationMs * Math.min(swellMaxRise, swellRiseSpan / Math.pow(charCount, swellRiseExponent));
  return {
    item,
    word,
    swellStartMs: word.startMs + durationMs * swellOnsetSpan * position - swellLeadMs,
    swellRiseMs: riseMs,
    swellFallMs: riseMs * swellFallPerRise,
    emphasisDelayMs: charCount > 1 ? (word.emphasisDurationMs / 2.5 / charCount) * charIndex : 0,
    liftDelayMs: wordFillLiftDelayMs + (durationMs / 2.5 / charCount) * charIndex,
    centerOffset: charCount / 2 - charIndex,
  };
}

/** The ordinary float, for a word container or for one glyph starting at `startMs`. */
export const getLiftTransform = (startMs: number, timeMs: number) =>
  `translateY(${(-liftSpring(timeMs - startMs + liftLeadMs) * syllableLiftEm).toFixed(6)}em)`;

/** The word container's transform; glyphs that own their float leave it at rest. */
export function getWordTransform(word: KaraokeWordMotion, timeMs: number) {
  if (word.charOwnsLift) return restingCharTransform;
  // A single-glyph long tone keeps the container's slow lift under its emphasis.
  if (word.isLongTone) {
    const progress = (timeMs - word.startMs) / Math.max(1000, word.durationMs);
    return `translateY(${(-easeOutSine(progress) * syllableLiftEm).toFixed(6)}em)`;
  }
  return getLiftTransform(word.startMs, timeMs);
}

export function getKaraokeCharStyle(
  runtime: KaraokeCharRuntime,
  timeMs: number,
  glowDisabled: boolean,
  output: KaraokeCharStyle,
): KaraokeCharStyle {
  const { word } = runtime;
  if (!word.isLongTone) {
    output.transform = getLiftTransform(runtime.item.time_ms, timeMs);
    output.glowAlpha = 0;
    return output;
  }
  if (word.charLift) {
    const elapsedMs = timeMs - runtime.swellStartMs;
    const rise = easeInOutSine(elapsedMs / runtime.swellRiseMs);
    const bump =
      elapsedMs <= runtime.swellRiseMs
        ? rise
        : 1 - easeInOutSine((elapsedMs - runtime.swellRiseMs) / runtime.swellFallMs);
    const lift = (rise + bump * swellLiftPerAmount * word.motionAmount) * syllableLiftEm;
    output.transform = `translateY(${(-lift).toFixed(6)}em) scale(${(1 + bump * word.scaleAmount).toFixed(4)})`;
    output.glowAlpha = glowDisabled ? 0 : bump * word.glowToneAmount;
    return output;
  }
  // Per-word-group long tone: a staggered lift under one emphasis pulse per glyph.
  const pulse = getEmphasisPulse(
    timeMs - word.startMs - runtime.emphasisDelayMs,
    word.emphasisAttackMs,
    word.emphasisReleaseMs,
  );
  const translateX = -pulse * 0.03 * word.motionAmount * runtime.centerOffset;
  // Sustained words distribute the same lift across their glyphs. Moving the
  // container as well would double the lift and hide the travelling wave.
  const lift =
    word.charCount > 1
      ? easeOutSine((timeMs - word.startMs - runtime.liftDelayMs) / word.liftAttackMs) *
        syllableLiftEm
      : 0;
  const translateY = -lift - pulse * wordEmphasisLiftEm * (word.scaleAmount / 0.16);
  output.transform = `translate3d(${translateX.toFixed(4)}em, ${translateY.toFixed(4)}em, 0) scale(${(1 + pulse * word.scaleAmount).toFixed(4)})`;
  // 辉光与缩放共用强调节奏，避免逐字填色把长音的辉光峰值推迟。
  output.glowAlpha = glowDisabled ? 0 : pulse * word.glowToneAmount;
  return output;
}

export function getWordMotionWindow(
  word: KaraokeWordMotion,
  runtimes: Array<KaraokeCharRuntime | undefined>,
): WordMotionWindow {
  let endMs = word.startMs + Math.max(liftSettleMs, word.durationMs);
  runtimes.forEach((runtime) => {
    if (!runtime) return;
    endMs = Math.max(
      endMs,
      !word.isLongTone
        ? runtime.item.time_ms + liftSettleMs
        : word.charLift
          ? runtime.swellStartMs + runtime.swellRiseMs + runtime.swellFallMs
          : word.startMs +
            Math.max(
              runtime.liftDelayMs + word.liftAttackMs,
              runtime.emphasisDelayMs + word.emphasisAttackMs + word.emphasisReleaseMs,
            ),
    );
  });
  return { startMs: word.startMs - animationHeadstartMs, endMs };
}

export const WORD_PHASE_FUTURE = 0;
export const WORD_PHASE_MOTION = 1;
export const WORD_PHASE_SETTLED = 2;

export const getWordMotionOrders = (wordMotionWindows: WordMotionWindow[]) => {
  const indices = Array.from({ length: wordMotionWindows.length }, (_, index) => index).filter(
    (index) => wordMotionWindows[index] !== undefined,
  );
  return {
    starts: [...indices].sort(
      (left, right) =>
        wordMotionWindows[left].startMs - wordMotionWindows[right].startMs || left - right,
    ),
    ends: [...indices].sort(
      (left, right) =>
        wordMotionWindows[left].endMs - wordMotionWindows[right].endMs || left - right,
    ),
  };
};
