import type { LyricsWord } from '@/types';
import type { FlatCharItem } from '@/features/player/lyrics/lyricCharSplitting';

type IndexedCharItem = { item: FlatCharItem; flatIndex: number };

export type LineFillCharRuntime = {
  longToneAmount: number;
  fillLeftPx: number;
  /** Advance to the next character, kerning included. */
  fillWidthPx: number;
  /** The glyph box without kerning, which can extend past the advance. */
  fillGlyphWidthPx: number;
  fillMaskWidthPx: number;
  fillPaddingPx: number;
  fillFeatherPx: number;
};

type WordFillPlan = {
  startMs: number;
  durationMs: number;
  startPx: number;
  endPx: number;
  glyphEndPx: number;
  featherPx: number;
  bridgeFromPrevious: boolean;
  bridgeToNext: boolean;
  chainIndex: number;
  collapsedStartPx: number;
  fontSizePx: number;
  voiced: IndexedCharItem[];
};

// Padding of `.karaoke-text-word-float .karaoke-word-motion`, the word-group mask box.
const wordMaskPaddingEm = 0.5;

type FillTimelineSegment = {
  startMs: number;
  endMs: number;
  startPx: number;
  endPx: number;
};

export function createLineFill(
  wordGroups: IndexedCharItem[][],
  charElements: Array<HTMLSpanElement | null>,
  charRuntimes: Array<LineFillCharRuntime | undefined>,
  words: LyricsWord[],
  lineEndMs: number | null,
  wordFloat = false,
) {
  let lineWidth = 0;
  // Word-group masks share one line-wide gradient; keep in sync with the
  // 0.5em gradient width in `.karaoke-text-word-float .karaoke-word-motion`.
  let wordFeatherPx = 0;
  // --kfe only feeds the ::before mask gradient, so it never changes the font size or widths read
  // below. Writing it after all reads keeps each write from forcing a style recalc on the next read.
  const featherWrites: Array<[HTMLSpanElement, string]> = [];
  const plans: Array<WordFillPlan | null> = wordGroups.map((group, wordIndex) => {
    const voiced = group.filter(({ item }) => !/^\s+$/.test(item.char));
    const firstElement = charElements[group[0].flatIndex];
    if (!firstElement) return null;
    const fontSize = parseFloat(getComputedStyle(firstElement).fontSize);
    if (!Number.isFinite(fontSize) || fontSize <= 0) return null;
    if (wordFeatherPx === 0) wordFeatherPx = fontSize * 0.5;
    let width = 0;
    group.forEach(({ flatIndex }) => {
      const element = charElements[flatIndex];
      const runtime = charRuntimes[flatIndex];
      if (!element || !runtime) return;
      const maskWidth = element.offsetWidth;
      if (maskWidth <= 0) return;
      const padding = fontSize * 0.1;
      const glyphWidth = Math.max(1, maskWidth - padding * 2);
      const kerning = (parseFloat(element.style.getPropertyValue('--kk')) || 0) * fontSize;
      const advance = Math.max(1, glyphWidth + kerning);
      runtime.fillLeftPx = lineWidth + width;
      runtime.fillWidthPx = advance;
      runtime.fillGlyphWidthPx = glyphWidth;
      runtime.fillMaskWidthPx = maskWidth;
      runtime.fillPaddingPx = padding;
      const featherPx = fontSize * (0.16 + runtime.longToneAmount * 0.1);
      runtime.fillFeatherPx = featherPx;
      featherWrites.push([element, String((featherPx / maskWidth) * 100)]);
      width += advance;
    });
    lineWidth += width;
    if (voiced.length === 0) return null;
    const first = voiced[0];
    const last = voiced[voiced.length - 1];
    const firstRuntime = charRuntimes[first.flatIndex];
    const lastRuntime = charRuntimes[last.flatIndex];
    const word = words[wordIndex];
    if (!firstRuntime?.fillWidthPx || !lastRuntime?.fillWidthPx || !word) return null;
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
    const compressedSpanMs = Math.max(1, last.item.nextStart - first.item.time_ms);
    return {
      startMs: first.item.time_ms,
      durationMs: Math.max(
        1,
        (Math.min(sourceDurationMs, parsedDurationMs) * compressedSpanMs) / parsedDurationMs,
      ),
      startPx: firstRuntime.fillLeftPx,
      endPx: lastRuntime.fillLeftPx + lastRuntime.fillWidthPx,
      glyphEndPx: lastRuntime.fillLeftPx + lastRuntime.fillGlyphWidthPx,
      featherPx: firstRuntime.fillFeatherPx,
      bridgeFromPrevious: false,
      bridgeToNext: false,
      chainIndex: -1,
      collapsedStartPx: 0,
      fontSizePx: fontSize,
      voiced,
    };
  });
  for (const [element, feather] of featherWrites) element.style.setProperty('--kfe', feather);
  for (let index = 0; index < plans.length - 1; index++) {
    const current = plans[index];
    const next = plans[index + 1];
    if (!current || !next) continue;
    const gapMs = next.startMs - current.startMs - current.durationMs;
    if (gapMs >= 0 && gapMs <= 1) {
      current.bridgeToNext = true;
      next.bridgeFromPrevious = true;
    }
  }
  let chainIndex = -1;
  const timeline: FillTimelineSegment[] = [];
  const chains: FillTimelineSegment[][] = [];
  if (wordFloat) {
    // Back-to-back words share one head travelling in coordinates without
    // inter-word spaces, so the gradient spills across their boundary. A pause
    // ends the chain: its last word fills completely, mask padding included,
    // and the next word's head enters only shortly before it starts. Rolls
    // run at the word's own speed and take at most 150ms.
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
  } else {
    plans.forEach((plan) => {
      if (!plan) return;
      if (!plan.bridgeFromPrevious) chainIndex++;
      plan.chainIndex = chainIndex;
      const segmentDurationMs = plan.durationMs / plan.voiced.length;
      plan.voiced.forEach(({ flatIndex }, index) => {
        const runtime = charRuntimes[flatIndex];
        if (!runtime) return;
        // Within a run the head moves on to the next character's position; where the fill pauses it
        // ends past the last glyph, which negative kerning can leave beyond its advance.
        const pausesAfter = index === plan.voiced.length - 1 && !plan.bridgeToNext;
        timeline.push({
          startMs: plan.startMs + index * segmentDurationMs,
          endMs: plan.startMs + (index + 1) * segmentDurationMs,
          startPx: runtime.fillLeftPx,
          endPx: pausesAfter
            ? runtime.fillLeftPx + runtime.fillGlyphWidthPx + plan.featherPx
            : runtime.fillLeftPx + runtime.fillWidthPx,
        });
      });
    });
  }

  const headAt = (segments: FillTimelineSegment[], timeMs: number) => {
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

  let currentWordIndex = -1;
  let currentTimeMs = -Infinity;
  let currentHeadPx = timeline[0]?.startPx ?? 0;
  const chainHeadsPx = chains.map((chain) => chain[0]?.startPx ?? 0);
  return {
    update(timeMs: number) {
      currentTimeMs = timeMs;
      if (wordFloat) {
        chains.forEach((chain, index) => {
          chainHeadsPx[index] = headAt(chain, timeMs);
        });
        return;
      }
      currentWordIndex = -1;
      plans.forEach((plan, wordIndex) => {
        if (plan && timeMs >= plan.startMs) currentWordIndex = wordIndex;
      });
      currentHeadPx = headAt(timeline, timeMs);
    },
    getWordFillStop(wordIndex: number): number | null {
      const group = wordGroups[wordIndex];
      const plan = plans[wordIndex];
      if (!group?.length || !plan) return null;
      const first = charRuntimes[group[0].flatIndex];
      const last = charRuntimes[group[group.length - 1].flatIndex];
      if (!first || !last) return null;
      const width = last.fillLeftPx + last.fillWidthPx - first.fillLeftPx;
      // Gradient centre relative to the group's content box. Clamp once the
      // gradient has fully left the mask box (padding included) so groups away
      // from the head keep a stable value and are not rewritten every frame.
      const reachPx = wordFeatherPx / 2 + plan.fontSizePx * wordMaskPaddingEm + 1;
      const headPx = chainHeadsPx[plan.chainIndex];
      const localPx = Math.min(
        width + reachPx,
        Math.max(-reachPx, headPx - plan.collapsedStartPx + plan.startPx - first.fillLeftPx),
      );
      return (localPx / Math.max(1, width)) * 100;
    },
    getFillStop(wordIndex: number, runtime: LineFillCharRuntime): number | null {
      const plan = plans[wordIndex];
      if (!plan) return null;
      // Keep the entire feather outside words that have not started, even within a shared chain.
      if (currentTimeMs <= plan.startMs) {
        return (-(runtime.fillFeatherPx + 1) / runtime.fillMaskWidthPx) * 100;
      }
      const currentPlan = plans[currentWordIndex];
      const headPx =
        currentPlan && plan.chainIndex === currentPlan.chainIndex
          ? currentHeadPx
          : wordIndex < currentWordIndex
            ? plan.glyphEndPx + plan.featherPx
            : plan.startPx - plan.featherPx - 1;
      return (
        ((headPx - runtime.fillLeftPx + runtime.fillPaddingPx) / runtime.fillMaskWidthPx) * 100
      );
    },
  };
}
