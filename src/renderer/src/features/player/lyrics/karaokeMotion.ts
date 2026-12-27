import type { FlatCharItem } from '@/features/player/lyrics/lyricCharSplitting';
import { cjkLayoutCharPattern, type IndexedCharItem } from '@/features/player/lyrics/karaokeLayout';
import type { LyricFloatAmplitude } from '@/store/useThemeStore';

export type KaraokeCharStyle = {
  transform: string;
  glowAlpha: number;
};

export type LyricFloatLift = {
  base: string;
  maxSwellEm: number;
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
  /** Onset and rise time of the glyph's long-tone emphasis. */
  swellStartMs: number;
  swellRiseMs: number;
  /** Peak overshoot as a multiple of the base lift. */
  swellBump: number;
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
// A fixed float distance looks the same at every window size; the em cap keeps small text from
// jumping further than its size suits.
export const lyricFloatLifts = {
  low: { base: 'min(2.25px, 0.08em)', maxSwellEm: 0.18 },
  medium: { base: 'min(4px, 0.09em)', maxSwellEm: 0.24 },
  // Leave room for the scaled glyph inside the word mask's 0.5em padding.
  high: { base: 'min(6px, 0.12em)', maxSwellEm: 0.3 },
} satisfies Record<LyricFloatAmplitude, LyricFloatLift>;
/** Extra lift of a per-word-group long tone at full emphasis, as a multiple of the base lift. */
const wordEmphasisLift = 1.03;
// Words with more glyphs than this swell only when sung slowly enough for the last glyph to peak
// before the word ends.
const swellShortWordGlyphs = 7;
const swellMinLongWordGlyphMs = 180;
// Stagger each glyph's rise and cap its speed. After the peak, the glyph settles at the base lift.
const swellOnsetSpan = 0.44;
const swellMinOnsetSpanMs = 600;
const swellMaxOnsetSpanRatio = 0.65;
const swellRiseSpan = 2.49;
const swellRiseExponent = 1.11;
const swellMaxRise = 0.72;
const swellMinRiseMs = 850;
const swellFallSpringPerMs = (2 * Math.PI) / 2500;
const swellSpreadEm = 0.03;
const swellBumpScale = 2.4;
const swellBumpRampMs = 850;
const swellBumpGlyphExponent = 0.85;
const swellMaxFloatsPerMs = 0.0045;
// Matches Spring(duration: 1.6, bounce: 0), settling to within 0.1% by ~2.4 s.
const liftSpringPerMs = (2 * Math.PI) / 1600;
const liftSettleSpring = 9.46;
const liftSettleMs = liftSettleSpring / liftSpringPerMs;
const swellFallSettleMs = liftSettleSpring / swellFallSpringPerMs;
const wordFillLiftDelayMs = 100;
export const restingCharTransform = 'translateY(0em)';
const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const criticalSpring = (x: number) => {
  if (x <= 0) return 0;
  if (x >= liftSettleSpring) return 1;
  return 1 - (1 + x) * Math.exp(-x);
};
/**
 * Upward offset of `units` base lifts, `lift` being the CSS length of one. Steps of 1/200 lift, at
 * most 0.03px, let the spring's long tail repeat its value instead of restyling glyphs every frame.
 */
const liftOffset = (units: number, lift: string) =>
  `calc(${Math.round(-units * 200) / 200} * ${lift})`;
const getLiftTransform = (progress: number, lift: string) =>
  `translateY(${liftOffset(progress, lift)})`;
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
  const isCjk =
    charLift &&
    cjkLayoutCharPattern.test(
      group
        .map(({ item }) => item.char)
        .join('')
        .trim(),
    );
  const isLongTone = !charLift
    ? durationMs > longToneThresholdMs
    : isCjk
      ? durationMs >= longToneThresholdMs
      : charCount >= 2 &&
        durationMs > longToneThresholdMs &&
        (charCount <= swellShortWordGlyphs || durationMs / charCount >= swellMinLongWordGlyphMs);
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
  const position = charCount > 1 ? charIndex / charCount : 0;
  const sustainMs = Math.max(0, durationMs - longToneThresholdMs);
  // Saturate the extra lift above the long-tone threshold and damp it more strongly on longer words.
  const swellBump =
    swellBumpScale *
    (1 - Math.exp(-sustainMs / swellBumpRampMs)) *
    Math.pow(3 / Math.max(3, charCount), swellBumpGlyphExponent);
  const onsetSpanMs = Math.min(
    durationMs * swellMaxOnsetSpanRatio,
    Math.max(durationMs * swellOnsetSpan, swellMinOnsetSpanMs),
  );
  const riseMs = Math.max(
    swellMinRiseMs,
    durationMs * Math.min(swellMaxRise, swellRiseSpan / Math.pow(charCount, swellRiseExponent)),
    ((1 + swellBump) * Math.PI) / 2 / swellMaxFloatsPerMs,
  );
  return {
    item,
    word,
    swellStartMs: word.startMs + onsetSpanMs * position,
    swellRiseMs: riseMs,
    swellBump,
    emphasisDelayMs: charCount > 1 ? (word.emphasisDurationMs / 2.5 / charCount) * charIndex : 0,
    liftDelayMs: wordFillLiftDelayMs + (durationMs / 2.5 / charCount) * charIndex,
    centerOffset: charCount / 2 - charIndex,
  };
}

/** The word container's transform; glyphs that own their float leave it at rest. */
export function getWordTransform(word: KaraokeWordMotion, timeMs: number, lift: string) {
  if (word.charOwnsLift) return restingCharTransform;
  // A single-glyph long tone keeps the container's slow lift under its emphasis.
  if (word.isLongTone) {
    const progress = (timeMs - word.startMs) / Math.max(1000, word.durationMs);
    return getLiftTransform(easeOutSine(progress), lift);
  }
  return getLiftTransform(criticalSpring((timeMs - word.startMs) * liftSpringPerMs), lift);
}

export function getKaraokeCharStyle(
  runtime: KaraokeCharRuntime,
  timeMs: number,
  glowDisabled: boolean,
  { base: lift, maxSwellEm }: LyricFloatLift,
  output: KaraokeCharStyle,
): KaraokeCharStyle {
  const { word } = runtime;
  if (!word.isLongTone) {
    output.transform = getLiftTransform(
      criticalSpring((timeMs - runtime.item.time_ms) * liftSpringPerMs),
      lift,
    );
    output.glowAlpha = 0;
    return output;
  }
  if (word.charLift) {
    const elapsedMs = timeMs - runtime.swellStartMs;
    const pulse =
      elapsedMs <= runtime.swellRiseMs
        ? easeInOutSine(elapsedMs / runtime.swellRiseMs)
        : 1 - criticalSpring((elapsedMs - runtime.swellRiseMs) * swellFallSpringPerMs);
    const peakLift = `min(calc(${1 + runtime.swellBump} * ${lift}), ${maxSwellEm}em)`;
    const returnWeight = elapsedMs <= runtime.swellRiseMs ? 0 : 1 - pulse;
    const translateY = `calc(${(-returnWeight).toFixed(6)} * ${lift} - ${pulse.toFixed(6)} * ${peakLift})`;
    const spread = -pulse * swellSpreadEm * word.motionAmount * runtime.centerOffset;
    output.transform = `translate(${spread.toFixed(4)}em, ${translateY}) scale(${(1 + pulse * word.scaleAmount).toFixed(4)})`;
    output.glowAlpha = glowDisabled ? 0 : pulse * word.glowToneAmount;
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
  const float =
    word.charCount > 1
      ? easeOutSine((timeMs - word.startMs - runtime.liftDelayMs) / word.liftAttackMs)
      : 0;
  const lifts = float + pulse * wordEmphasisLift * (word.scaleAmount / 0.16);
  output.transform = `translate3d(${translateX.toFixed(4)}em, ${liftOffset(lifts, lift)}, 0) scale(${(1 + pulse * word.scaleAmount).toFixed(4)})`;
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
          ? runtime.swellStartMs + runtime.swellRiseMs + swellFallSettleMs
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
