import type { FlatCharItem } from '@/features/player/lyrics/lyricCharSplitting';
import type { IndexedCharItem } from '@/features/player/lyrics/karaokeLayout';
import type { LyricFloatAmplitude } from '@/store/useThemeStore';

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
  /** Each glyph floats on its own; otherwise the word container carries them. */
  charOwnsLift: boolean;
  /** Long-tone emphasis, from 0 at the threshold to 1. */
  strength: number;
  /** Spring shared by a long tone's rise, fall and glow. */
  swellSpringPerMs: number;
  /** How long after its onset a glyph falls back. */
  swellFallDelayMs: number;
};

export type KaraokeCharRuntime = {
  item: FlatCharItem;
  word: KaraokeWordMotion;
  /** When the glyph's long-tone emphasis begins. */
  swellStartMs: number;
  /** Sideways offset at full emphasis, away from the word's centre. */
  swellSpreadEm: number;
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
  low: 'min(2.25px, 0.08em)',
  medium: 'min(4px, 0.09em)',
  // Leave room for the scaled glyph inside the word mask's 0.5em padding.
  high: 'min(6px, 0.12em)',
} satisfies Record<LyricFloatAmplitude, string>;
// Words with more glyphs than this swell only when sung slowly enough for the last glyph to peak
// before the word ends.
const swellShortWordGlyphs = 7;
const swellMinLongWordGlyphMs = 180;
const swellFullStrengthMs = 2000;
const swellMaxSpringMs = 3000;
/** Each glyph follows the previous one after this share of the time per glyph. */
const swellStagger = 0.4;
const swellMaxGlyphMs = 1000;
/**
 * Longest wait before a glyph falls back, as a share of its word, so short words let go before the
 * next one. The last word of a line has none to make way for and holds on, but a single glyph,
 * which would wait for twice its length, lets go about when it has been sung.
 */
const swellMaxHold = 0.5;
const swellLastGlyphHold = 0.8;
const swellScale = 0.14;
/** Extra rise of a glyph's centre, most of it from growing upwards from the glyph's foot. */
const swellLiftEm = 0.126;
const swellSpreadPerGlyphEm = 0.04;
const swellGlowAlpha = 0.4;
const glowFallSpringPerMs = Math.sqrt(14) / 1000;
// Matches Spring(duration: 1.6, bounce: 0), settling to within 0.1% by ~2.4 s.
const liftSpringPerMs = (2 * Math.PI) / 1600;
const liftSettleSpring = 9.46;
const liftSettleMs = liftSettleSpring / liftSpringPerMs;
export const restingCharTransform = 'translateY(0em)';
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
  const lastWordHold = charCount === 1 ? swellLastGlyphHold : Infinity;
  const isLongTone =
    durationMs > longToneThresholdMs &&
    (charCount <= swellShortWordGlyphs || durationMs / charCount >= swellMinLongWordGlyphMs);
  return {
    startMs: first.time_ms,
    durationMs,
    charCount,
    isLongTone,
    charOwnsLift: charLift || isLongTone,
    strength: isLongTone
      ? (Math.min(durationMs, swellFullStrengthMs) - longToneThresholdMs) /
        (swellFullStrengthMs - longToneThresholdMs)
      : 0,
    swellSpringPerMs: (2 * Math.PI) / Math.min(durationMs, swellMaxSpringMs),
    swellFallDelayMs:
      durationMs * Math.min(2 / charCount, isLastWord ? lastWordHold : swellMaxHold),
  };
}

export function prepareKaraokeCharRuntime(
  item: FlatCharItem,
  word: KaraokeWordMotion,
): KaraokeCharRuntime {
  const { charCount, durationMs, startMs, strength } = word;
  const charIndex = Math.max(0, item.activeCharIndexInWord);
  return {
    item,
    word,
    swellStartMs:
      startMs + (charIndex + 1) * swellStagger * Math.min(durationMs / charCount, swellMaxGlyphMs),
    swellSpreadEm: strength * swellSpreadPerGlyphEm * (charIndex - (charCount - 1) / 2),
  };
}

/** The word container's transform; glyphs that own their float leave it at rest. */
export function getWordTransform(word: KaraokeWordMotion, timeMs: number, lift: string) {
  if (word.charOwnsLift) return restingCharTransform;
  return getLiftTransform(criticalSpring((timeMs - word.startMs) * liftSpringPerMs), lift);
}

export function getKaraokeCharStyle(
  runtime: KaraokeCharRuntime,
  timeMs: number,
  glowDisabled: boolean,
  lift: string,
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
  // The glyph rises to its enlarged place, then the same spring takes it back to the plain lift.
  const { strength, swellSpringPerMs } = word;
  const elapsedMs = timeMs - runtime.swellStartMs;
  const rise = criticalSpring(elapsedMs * swellSpringPerMs);
  const pulse = rise - criticalSpring((elapsedMs - word.swellFallDelayMs) * swellSpringPerMs);
  const translateX = (pulse * runtime.swellSpreadEm).toFixed(4);
  const swellLift = (pulse * strength * swellLiftEm).toFixed(4);
  const scale = (1 + pulse * strength * swellScale).toFixed(4);
  output.transform = `translate(${translateX}em, calc(${liftOffset(rise, lift)} - ${swellLift}em)) scale(${scale})`;
  // The word glows as a whole until it has been sung.
  const wordElapsedMs = timeMs - word.startMs;
  output.glowAlpha = glowDisabled
    ? 0
    : swellGlowAlpha *
      strength *
      criticalSpring(Math.min(wordElapsedMs, word.durationMs) * swellSpringPerMs) *
      (1 - criticalSpring((wordElapsedMs - word.durationMs) * glowFallSpringPerMs));
  return output;
}

export function getWordMotionWindow(
  word: KaraokeWordMotion,
  runtimes: Array<KaraokeCharRuntime | undefined>,
): WordMotionWindow {
  let endMs = word.startMs + Math.max(liftSettleMs, word.durationMs);
  if (word.isLongTone) endMs += liftSettleSpring / glowFallSpringPerMs;
  runtimes.forEach((runtime) => {
    if (!runtime) return;
    endMs = Math.max(
      endMs,
      word.isLongTone
        ? runtime.swellStartMs + word.swellFallDelayMs + liftSettleSpring / word.swellSpringPerMs
        : runtime.item.time_ms + liftSettleMs,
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
