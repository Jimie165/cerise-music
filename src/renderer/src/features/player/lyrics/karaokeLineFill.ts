import type { LyricsWord } from '@/types';
import type { FlatCharItem } from '@/features/player/lyrics/lyricCharSplitting';

type IndexedCharItem = { item: FlatCharItem; flatIndex: number };

type WordFillPlan = {
  startMs: number;
  durationMs: number;
  startPx: number;
  endPx: number;
  chainIndex: number;
  collapsedStartPx: number;
  fontSizePx: number;
  solidFeatherPercent: number;
};

// Padding of `.karaoke-text-word-float .karaoke-word-motion`, the word-group mask box.
const wordMaskPaddingEm = 0.5;
const fillFeatherEm = 0.75;

type FillTimelineSegment = {
  startMs: number;
  endMs: number;
  startPx: number;
  endPx: number;
};

export function createLineFill(
  wordGroups: IndexedCharItem[][],
  charElements: Array<HTMLSpanElement | null>,
  words: LyricsWord[],
  lineEndMs: number | null,
  solidWordElements?: Array<HTMLSpanElement | null>,
) {
  let lineWidth = 0;
  // Word-group masks share one line-wide gradient; keep `fillFeatherEm` in
  // sync with the gradient width in `.karaoke-text-word-float .karaoke-word-motion`.
  let wordFeatherPx = 0;
  // Each glyph's left edge on the line and its advance to the next glyph, kerning included.
  const charLeftPx: number[] = [];
  const charAdvancePx: number[] = [];
  const plans: Array<WordFillPlan | null> = wordGroups.map((group, wordIndex) => {
    const voiced = group.filter(({ item }) => !/^\s+$/.test(item.char));
    const firstElement = charElements[group[0].flatIndex];
    if (!firstElement) return null;
    const fontSize = parseFloat(getComputedStyle(firstElement).fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 0) return null;
    if (wordFeatherPx === 0) wordFeatherPx = fontSize * fillFeatherEm;
    let width = 0;
    group.forEach(({ flatIndex }) => {
      const element = charElements[flatIndex];
      if (!element) return;
      const maskWidth = element.offsetWidth;
      if (maskWidth <= 0) return;
      const glyphWidth = Math.max(1, maskWidth - fontSize * 0.1 * 2);
      const kerning = (parseFloat(element.style.getPropertyValue('--kk')) || 0) * fontSize;
      const advance = Math.max(1, glyphWidth + kerning);
      charLeftPx[flatIndex] = lineWidth + width;
      charAdvancePx[flatIndex] = advance;
      width += advance;
    });
    lineWidth += width;
    if (voiced.length === 0) return null;
    const first = voiced[0].flatIndex;
    const last = voiced[voiced.length - 1].flatIndex;
    const word = words[wordIndex];
    if (!charAdvancePx[first] || !charAdvancePx[last] || !word) return null;
    const parsedEndMs =
      word.end_time_ms !== undefined
        ? word.end_time_ms
        : wordIndex + 1 < words.length
          ? words[wordIndex + 1].start_time_ms
          : (lineEndMs ?? word.start_time_ms + 600);
    const nextWordStartMs = words[wordIndex + 1]?.start_time_ms;
    const fillEndMs =
      nextWordStartMs !== undefined && nextWordStartMs >= word.start_time_ms
        ? Math.min(parsedEndMs, nextWordStartMs)
        : parsedEndMs;
    const sourceDurationMs = Math.max(1, fillEndMs - word.start_time_ms);
    const parsedSourceDurationMs = Math.max(1, parsedEndMs - word.start_time_ms);
    const parsedDurationMs =
      wordIndex === words.length - 1 && word.end_time_ms === undefined
        ? Math.min(800, Math.max(80, parsedSourceDurationMs))
        : Math.max(80, parsedSourceDurationMs);
    const firstItem = voiced[0].item;
    const wordElement = solidWordElements?.[group[0].flatIndex];
    // The gradient must clear the padded mask box. Use a lower bound on its
    // content width because offsetWidth rounds to whole pixels.
    const contentWidth = wordElement ? wordElement.offsetWidth - fontSize - 1 : 0;
    const compressedSpanMs = Math.max(
      1,
      voiced[voiced.length - 1].item.nextStart - firstItem.time_ms,
    );
    return {
      startMs: firstItem.time_ms,
      durationMs: Math.max(
        1,
        (Math.min(sourceDurationMs, parsedDurationMs) * compressedSpanMs) / parsedDurationMs,
      ),
      startPx: charLeftPx[first],
      endPx: charLeftPx[last] + charAdvancePx[last],
      chainIndex: -1,
      collapsedStartPx: 0,
      fontSizePx: fontSize,
      solidFeatherPercent:
        contentWidth > 0
          ? (100 * (wordMaskPaddingEm + fillFeatherEm / 2) * fontSize) / contentWidth
          : Infinity,
    };
  });
  // Back-to-back words share one head travelling in coordinates without
  // inter-word spaces, so the gradient spills across their boundary. A pause
  // ends the chain: its last word fills completely, mask padding included,
  // and the next word's head enters only shortly before it starts. Rolls
  // run at the word's own speed and take at most 150ms.
  const chains: FillTimelineSegment[][] = [];
  const voicedPlans = plans.filter((plan): plan is WordFillPlan => plan !== null);
  let collapsedPx = 0;
  voicedPlans.forEach((plan, planIndex) => {
    const previous = voicedPlans[planIndex - 1];
    const next = voicedPlans[planIndex + 1];
    const startsChain = !previous || plan.startMs - previous.startMs - previous.durationMs > 1;
    const endsChain = !next || next.startMs - plan.startMs - plan.durationMs > 1;
    plan.collapsedStartPx = collapsedPx;
    collapsedPx += plan.endPx - plan.startPx;
    if (startsChain) chains.push([]);
    plan.chainIndex = chains.length - 1;
    const chain = chains[plan.chainIndex];
    const startPx = plan.collapsedStartPx;
    const endMs = plan.startMs + plan.durationMs;
    const speedPxPerMs = Math.max((collapsedPx - startPx) / plan.durationMs, 1e-3);
    if (startsChain) {
      const leadPx = wordFeatherPx / 2 + 1;
      chain.push({
        startMs: plan.startMs - Math.min(150, leadPx / speedPxPerMs),
        endMs: plan.startMs,
        startPx: startPx - leadPx,
        endPx: startPx,
      });
    }
    const wordEndPx = collapsedPx + (endsChain ? wordFeatherPx / 2 : 0);
    chain.push({ startMs: plan.startMs, endMs, startPx, endPx: wordEndPx });
    if (endsChain) {
      const tailPx = plan.fontSizePx * wordMaskPaddingEm + 1;
      chain.push({
        startMs: endMs,
        endMs: endMs + Math.min(150, tailPx / speedPxPerMs),
        startPx: wordEndPx,
        endPx: wordEndPx + tailPx,
      });
    }
  });

  const headAt = (segments: FillTimelineSegment[], timeMs: number) => {
    if (solidWordElements) {
      // Outside the roll-in and roll-out the whole chain has one brightness.
      if (timeMs < segments[0].startMs) return -Infinity;
      if (timeMs >= segments[segments.length - 1].endMs) return Infinity;
    }
    let headPx = segments[0]?.startPx ?? 0;
    for (const segment of segments) {
      if (timeMs < segment.startMs) break;
      const progress = Math.min(
        1,
        Math.max(0, (timeMs - segment.startMs) / (segment.endMs - segment.startMs)),
      );
      headPx = segment.startPx + (segment.endPx - segment.startPx) * progress;
    }
    return headPx;
  };

  const chainHeadsPx = chains.map((chain) => chain[0]?.startPx ?? 0);
  return {
    update(timeMs: number) {
      chains.forEach((chain, index) => {
        chainHeadsPx[index] = headAt(chain, timeMs);
      });
    },
    getWordFillStop(wordIndex: number): number | null {
      const group = wordGroups[wordIndex];
      const plan = plans[wordIndex];
      if (!group?.length || !plan) return null;
      const first = group[0].flatIndex;
      const last = group[group.length - 1].flatIndex;
      if (charAdvancePx[first] === undefined || charAdvancePx[last] === undefined) return null;
      const width = charLeftPx[last] + charAdvancePx[last] - charLeftPx[first];
      // Gradient centre relative to the group's content box. Clamp once the
      // gradient has fully left the mask box (padding included) so groups away
      // from the head keep a stable value and are not rewritten every frame.
      const reachPx = wordFeatherPx / 2 + plan.fontSizePx * wordMaskPaddingEm + 1;
      const headPx = chainHeadsPx[plan.chainIndex];
      const localPx = headPx - plan.collapsedStartPx + plan.startPx - charLeftPx[first];
      const stop = (localPx / Math.max(1, width)) * 100;
      if (stop <= -plan.solidFeatherPercent) return -Infinity;
      if (stop >= 100 + plan.solidFeatherPercent) return Infinity;
      return (Math.min(width + reachPx, Math.max(-reachPx, localPx)) / Math.max(1, width)) * 100;
    },
  };
}
