import { maxLineSlideMs, tightHandoffLeadMs } from '@/features/player/lyrics/constants';
import { getLineLeadMs, minLineSlideMs } from '@/features/player/lyrics/performanceLyricsScroll';

export interface LyricsTimingStrategy {
  compressTightHandoffTail: boolean;
  /** 按行间空隙决定换行提前量；缺省时使用词尾压缩的固定提前量。 */
  getHandoffLeadMs?: (gapMs: number) => number;
  focusNextLineByVisualEnd: boolean;
  nextLineFocusLeadMs: number;
  /** 逐字歌词行间有空隙时，下一行最早提前聚焦的时间；缺省同 nextLineFocusLeadMs。 */
  nextLineHandoffLeadMs?: number;
  enableLineLyricsEarlyFocus?: boolean;
}

export const performanceLyricsTimingStrategy: LyricsTimingStrategy = {
  compressTightHandoffTail: true,
  getHandoffLeadMs: getLineLeadMs,
  focusNextLineByVisualEnd: true,
  nextLineFocusLeadMs: minLineSlideMs,
  nextLineHandoffLeadMs: maxLineSlideMs,
  enableLineLyricsEarlyFocus: true,
};

export const animationLyricsTimingStrategy: LyricsTimingStrategy = {
  compressTightHandoffTail: true,
  focusNextLineByVisualEnd: true,
  nextLineFocusLeadMs: 600,
  nextLineHandoffLeadMs: tightHandoffLeadMs,
  enableLineLyricsEarlyFocus: true,
};
