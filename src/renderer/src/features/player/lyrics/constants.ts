export const topInsetPx = 12;
export const sideLyricsFocusAlpha = 0.4;
export const manualResumeFollowDelayMs = 2000;
export const lineSeekSyncToleranceMs = 1000;
export const interludeThresholdMs = 7000;
export const interludeGapOpenDurationMs = 420;
export const interludeGapEase = [0.25, 1, 0.5, 1] as const;
export const interludeNextLineFocusLeadMs = 600;
export const interludeExitCollapseDelayMs = 250;
/** 间奏三点中心落在焦点下方的距离占 focusOffset 的比例。 */
export const interludeFocusOffsetRatio = 0.9;
export const nonInterludeNextLineFocusThresholdMs = 600;
export const nonInterludeNextLineFocusLeadMs = 800;
/** 动画模式换行最早提前量：慢弹簧需要约 1s 才能在下一行开唱前停稳。 */
export const tightHandoffLeadMs = 1050;
