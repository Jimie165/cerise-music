import type { LyricsWord } from '@/types';
import { tightHandoffLeadMs } from '@/features/player/lyrics/constants';

// 动画模式换行点取 max(行尾 - 400ms, 下一行起点 - 1050ms)，行尾填充压缩到该点结束。
const maxHandoffCutMs = 400;
const tailMinDurationRatio = 0.5;
const tailMaxWindowMs = 1000;
const tailMaxChars = 8;
const tailMinUsefulCutMs = 50;

export interface FlatCharItem {
  char: string;
  time_ms: number;
  durationMs: number;
  nextStart: number;
  groupStartMs: number;
  groupEndMs: number;
  groupDurationMs: number;
  wordIndex: number;
  charIndexInWord: number;
  activeCharIndexInWord: number;
  activeCharCountInWord: number;
}

export interface TightHandoffTimingOptions {
  enabled?: boolean;
  nextLineStartMs?: number | null;
  /** 按行间空隙决定换行提前量（性能模式）；缺省时使用上面的固定规则。 */
  getLeadMs?: (gapMs: number) => number;
}

export function parseLyricsWordsToChars(
  words: LyricsWord[],
  lineEndMs: number | null,
  options: TightHandoffTimingOptions = {},
): FlatCharItem[] {
  const result: FlatCharItem[] = [];
  const { enabled = true, nextLineStartMs = null, getLeadMs } = options;

  words.forEach((word, wordIndex) => {
    const nextStart = getWordNextStartMs(words, wordIndex, lineEndMs);
    const durationMs = getWordDurationMs(words, wordIndex, lineEndMs);

    const chars = Array.from(word.text);
    const nonSpaceChars = chars.filter((c) => !/\s/.test(c));
    const nonSpaceCount = nonSpaceChars.length;

    let activeCharIndex = 0;
    chars.forEach((char, charIndex) => {
      const isWhitespace = /^\s$/.test(char);
      let charStart: number;
      let charDuration: number;
      const activeCharIndexInWord = Math.max(0, activeCharIndex - (isWhitespace ? 1 : 0));

      if (nonSpaceCount === 0) {
        charDuration = durationMs / chars.length;
        charStart = word.start_time_ms + charIndex * charDuration;
      } else if (!isWhitespace) {
        charDuration = durationMs / nonSpaceCount;
        charStart = word.start_time_ms + activeCharIndex * charDuration;
        activeCharIndex++;
      } else {
        charDuration = 0;
        charStart = word.start_time_ms + activeCharIndex * (durationMs / nonSpaceCount);
      }

      result.push({
        char,
        time_ms: charStart,
        durationMs: Math.max(20, charDuration),
        nextStart: charStart + charDuration,
        groupStartMs: word.start_time_ms,
        groupEndMs: nextStart,
        groupDurationMs: durationMs,
        wordIndex,
        charIndexInWord: charIndex,
        activeCharIndexInWord,
        activeCharCountInWord: Math.max(1, nonSpaceCount),
      });
    });
  });

  return enabled ? compressTightHandoffTail(result, lineEndMs, nextLineStartMs, getLeadMs) : result;
}

const getWordNextStartMs = (words: LyricsWord[], wordIndex: number, lineEndMs: number | null) =>
  wordIndex + 1 < words.length
    ? words[wordIndex + 1].start_time_ms
    : (lineEndMs ?? words[wordIndex].start_time_ms + 600);

function getWordDurationMs(words: LyricsWord[], wordIndex: number, lineEndMs: number | null) {
  const word = words[wordIndex];
  const hasExplicitEnd = word.end_time_ms !== undefined;
  const calculatedDuration = Math.max(
    80,
    (word.end_time_ms ?? getWordNextStartMs(words, wordIndex, lineEndMs)) - word.start_time_ms,
  );
  return wordIndex + 1 === words.length && !hasExplicitEnd
    ? Math.min(800, calculatedDuration)
    : calculatedDuration;
}

// Characters that begin a sung syllable. Small kana, the long-vowel mark, punctuation and Latin
// letters do not, so they stay with the character before them.
const cjkSyllablePattern = /^[\p{Unified_Ideograph}\p{Script=Hiragana}\p{Script=Katakana}]$/u;
const smallKanaPattern = /^[ぁぃぅぇぉゃゅょゎゕゖァィゥェォャュョヮヵヶㇰ-ㇿ]$/u;
const startsCjkSyllable = (char: string) =>
  cjkSyllablePattern.test(char) && !smallKanaPattern.test(char);

/** Pieces of a word that each start at one CJK syllable, or null when it holds fewer than two. */
function splitCjkWord(word: LyricsWord, durationMs: number): LyricsWord[] | null {
  const chars = Array.from(word.text);
  const voicedCount = chars.filter((char) => !/\s/.test(char)).length;
  // Each voiced character owns durationMs / voicedCount, exactly as parseLyricsWordsToChars gives it.
  const pieces: Array<{ text: string; firstUnit: number; units: number }> = [];
  let prefix = '';
  let prefixUnits = 0;
  let unit = 0;
  for (const char of chars) {
    const voiced = !/\s/.test(char);
    if (startsCjkSyllable(char)) {
      pieces.push({ text: prefix + char, firstUnit: unit - prefixUnits, units: prefixUnits + 1 });
      prefix = '';
      prefixUnits = 0;
    } else if (pieces.length > 0) {
      const last = pieces[pieces.length - 1];
      last.text += char;
      if (voiced) last.units++;
    } else {
      prefix += char;
      if (voiced) prefixUnits++;
    }
    if (voiced) unit++;
  }
  if (pieces.length < 2) return null;
  const romanization = word.romanization?.trim();
  const syllables = romanization ? romanization.split(/\s+/) : null;
  if (syllables && syllables.length !== pieces.length) return null;
  const unitMs = durationMs / voicedCount;
  return pieces.map((piece, index) => ({
    text: piece.text,
    start_time_ms: word.start_time_ms + piece.firstUnit * unitMs,
    end_time_ms: word.start_time_ms + (piece.firstUnit + piece.units) * unitMs,
    ...(syllables ? { romanization: syllables[index] } : {}),
  }));
}

/**
 * Every CJK character is a sung syllable of its own. Giving each one its own word lets it float
 * when it is reached and judges its long-tone emphasis by its share of the syllable's time.
 * Punctuation and Latin letters stay with the CJK character before them, and every character
 * keeps its parsed share of time, so the fill head runs through the pieces as through the word.
 * Word romanization is handed out only when it has one space-separated syllable per piece.
 */
export function splitCjkWordsByChar(words: LyricsWord[], lineEndMs: number | null): LyricsWord[] {
  let changed = false;
  const result = words.flatMap((word, wordIndex) => {
    const pieces = splitCjkWord(word, getWordDurationMs(words, wordIndex, lineEndMs));
    if (!pieces) return [word];
    changed = true;
    return pieces;
  });
  return changed ? result : words;
}

export function getTightHandoffVisualEndMs(
  words: LyricsWord[] | null | undefined,
  lineEndMs: number | null,
  nextLineStartMs: number | null,
  enabled = true,
  getLeadMs?: (gapMs: number) => number,
) {
  if (!enabled || lineEndMs === null) return lineEndMs;
  const chars = parseLyricsWordsToChars(words ?? [], lineEndMs, { enabled: false });
  const plan = getTightHandoffCompressionPlan(chars, lineEndMs, nextLineStartMs, getLeadMs);
  if (plan) return plan.visualEndMs;
  if (!getLeadMs || nextLineStartMs === null || nextLineStartMs < lineEndMs) return lineEndMs;
  // 没有逐字时间，或最后一个字早已唱完：无需压缩，直接按提前量换行。
  const handoffMs = nextLineStartMs - getLeadMs(nextLineStartMs - lineEndMs);
  return Math.min(lineEndMs, Math.max(handoffMs, getSungEndMs(chars)));
}

const getSungEndMs = (chars: FlatCharItem[]) =>
  Math.max(...chars.map((charItem) => charItem.nextStart));

function compressTightHandoffTail(
  chars: FlatCharItem[],
  lineEndMs: number | null,
  nextLineStartMs: number | null,
  getLeadMs?: (gapMs: number) => number,
) {
  const plan = getTightHandoffCompressionPlan(chars, lineEndMs, nextLineStartMs, getLeadMs);
  if (!plan) return chars;

  const { compressionCutMs, tailIndices, tailDurationMs } = plan;
  const ratio = Math.max(
    tailMinDurationRatio,
    (tailDurationMs - compressionCutMs) / tailDurationMs,
  );
  const firstTailStartMs = chars[tailIndices[0]].time_ms;
  const tailIndexSet = new Set(tailIndices);
  let compressedCursorMs = firstTailStartMs;

  return chars.map((charItem, index) => {
    if (!tailIndexSet.has(index)) return charItem;

    const isDecoration = /^\s$/.test(charItem.char);
    const originalDurationMs = Math.max(20, charItem.durationMs);
    const compressedStartMs = firstTailStartMs + (charItem.time_ms - firstTailStartMs) * ratio;
    const compressedDurationMs = isDecoration
      ? Math.min(40, Math.max(20, originalDurationMs * ratio))
      : Math.max(20, originalDurationMs * ratio);
    const timeMs = isDecoration
      ? Math.max(
          firstTailStartMs,
          Math.min(compressedStartMs, compressedCursorMs - compressedDurationMs),
        )
      : Math.max(compressedCursorMs, compressedStartMs);
    const nextStart = isDecoration
      ? Math.min(plan.compressedEndMs, timeMs + compressedDurationMs)
      : timeMs + compressedDurationMs;
    if (!isDecoration) compressedCursorMs = nextStart;

    const groupStartOffsetMs = Math.max(0, charItem.groupStartMs - firstTailStartMs);
    const groupStartMs =
      charItem.groupStartMs >= firstTailStartMs
        ? firstTailStartMs + groupStartOffsetMs * ratio
        : charItem.groupStartMs;
    const groupDurationMs = Math.max(20, charItem.groupDurationMs * ratio);
    const groupEndMs = Math.min(
      plan.compressedEndMs,
      Math.max(nextStart, groupStartMs + groupDurationMs),
    );

    return {
      ...charItem,
      time_ms: timeMs,
      durationMs: Math.max(20, nextStart - timeMs),
      nextStart,
      groupStartMs,
      groupEndMs,
      groupDurationMs,
    };
  });
}

function getTightHandoffCompressionPlan(
  chars: FlatCharItem[],
  lineEndMs: number | null,
  nextLineStartMs: number | null,
  getLeadMs?: (gapMs: number) => number,
) {
  if (lineEndMs === null || nextLineStartMs === null || chars.length === 0) return null;

  // 重叠演唱不是换行交接，不能为了另一声部的起点压缩当前长音。
  if (nextLineStartMs < lineEndMs) return null;

  const handoffMs = getLeadMs
    ? nextLineStartMs - getLeadMs(nextLineStartMs - lineEndMs)
    : Math.max(lineEndMs - maxHandoffCutMs, nextLineStartMs - tightHandoffLeadMs);
  const requiredCutMs = lineEndMs - handoffMs;
  if (requiredCutMs <= 0) return null;
  if (getLeadMs && getSungEndMs(chars) <= handoffMs) return null;

  const tailIndices = getTightHandoffTailIndices(
    chars,
    lineEndMs,
    requiredCutMs,
    getLeadMs ? Infinity : tailMaxChars,
  );
  const tailDurationMs = getPlayableTailDurationMs(chars, tailIndices);
  if (tailDurationMs <= 0) return null;

  const maxCutMs = tailDurationMs * (1 - tailMinDurationRatio);
  const compressionCutMs = Math.min(requiredCutMs, maxCutMs);
  if (compressionCutMs < tailMinUsefulCutMs) return null;

  return {
    compressionCutMs,
    tailIndices,
    tailDurationMs,
    compressedEndMs: lineEndMs - compressionCutMs,
    visualEndMs: lineEndMs - compressionCutMs,
  };
}

function getTightHandoffTailIndices(
  chars: FlatCharItem[],
  lineEndMs: number,
  requiredCutMs: number,
  maxChars: number,
) {
  const result: number[] = [];
  const pendingTrailingSpaces: number[] = [];
  let voicedCharCount = 0;
  const tailWindowStartMs = lineEndMs - tailMaxWindowMs;

  for (let index = chars.length - 1; index >= 0; index--) {
    const charItem = chars[index];
    if (charItem.nextStart < tailWindowStartMs) break;

    const isWhitespace = /^\s$/.test(charItem.char);

    if (isWhitespace) {
      if (result.length > 0) {
        result.unshift(index);
      } else {
        pendingTrailingSpaces.unshift(index);
      }
      continue;
    }

    result.unshift(index);
    if (pendingTrailingSpaces.length > 0) {
      result.push(...pendingTrailingSpaces);
      pendingTrailingSpaces.length = 0;
    }
    voicedCharCount++;

    const tailDurationMs = getPlayableTailDurationMs(chars, result);
    const payableCutMs = tailDurationMs * (1 - tailMinDurationRatio);
    if (payableCutMs >= requiredCutMs || voicedCharCount >= maxChars) break;
  }

  return result;
}

function getPlayableTailDurationMs(chars: FlatCharItem[], tailIndices: number[]) {
  const voicedTail = tailIndices
    .map((index) => chars[index])
    .filter((charItem) => !/^\s$/.test(charItem.char));
  if (voicedTail.length === 0) return 0;

  const startMs = voicedTail[0].time_ms;
  const endMs = Math.max(...voicedTail.map((charItem) => charItem.nextStart));
  return Math.max(0, endMs - startMs);
}
