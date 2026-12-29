export const topInsetPx = 12;
export const sideLyricsFocusAlpha = 0.4;
/** 紧凑布局的焦点：当前句首行文字的基线停在歌词区域的这个高度，长句往下排。 */
export const narrowLyricsFocusAlpha = 0.12;
export const manualResumeFollowDelayMs = 2000;
export const lineSeekSyncToleranceMs = 1000;
export const interludeThresholdMs = 7000;
export const interludeGapEase = [0.25, 1, 0.5, 1] as const;
export const interludeNextLineFocusLeadMs = 600;
export const interludeExitCollapseDelayMs = 250;
/** 间奏三点中心落在焦点下方的距离占 focusOffset 的比例。 */
export const interludeFocusOffsetRatio = 0.9;
export const nonInterludeNextLineFocusThresholdMs = 600;
export const nonInterludeNextLineFocusLeadMs = 800;
/** 性能模式换行滑动的最长时间，也是换行的最早提前量，滑动因此在下一行开唱时停稳。 */
export const maxLineSlideMs = 750;
/**
 * 歌词亮度：未唱文字、译文和其他行的基础亮度相同，其他行再按距离减淡。
 * 普通叠加的白字比增亮混合暗，关闭混合时取更高的值。
 */
export const lyricAlphas = {
  blended: { resting: 0.18, sung: 0.85, backgroundSung: 0.35 },
  plain: { resting: 0.4, sung: 0.94, backgroundSung: 0.65 },
};
/** 行失活后变暗所需的时间；与 index.css 的 --lyric-fade-out 一致。 */
export const lineFadeOutMs = 350;
/** 行失活后上浮的字落回原位的时间，逐字层保留到此时；与 index.css 的 --lyric-lift-release 一致。 */
export const lineLiftReleaseMs = 1200;
/** 动画模式换行最早提前量：慢弹簧需要约 1s 才能在下一行开唱前停稳。 */
export const tightHandoffLeadMs = 1050;
