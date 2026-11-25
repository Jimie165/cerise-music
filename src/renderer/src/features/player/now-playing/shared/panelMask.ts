import type { CSSProperties } from 'react';

export const sidePanelBottomMaskStyle: CSSProperties = {
  maskImage: 'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  WebkitMaskImage:
    'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  // 遮罩不影响命中测试，裁掉完全透明区域，避免点击隐藏内容。
  clipPath: 'inset(0 0 min(2rem, 100%) 0)',
};

// 顶部渐隐区间：窗口高度 8% 以上完全透明，线性渐显到 14% 完全不透明。
// 面板上沿是顶栏音量条下沿，故两个位置都换算为相对面板上沿的距离。
const sideLyricsTopFadeStart = 'calc(8vh - var(--np-top-capsule-bottom))';
const sideLyricsTopFadeEnd = 'calc(14vh - var(--np-top-capsule-bottom))';
const sideLyricsMask = `linear-gradient(to bottom, transparent ${sideLyricsTopFadeStart}, black ${sideLyricsTopFadeEnd}, black calc(100% - 6rem), transparent calc(100% - 2rem))`;

export const sideLyricsPanelMaskStyle: CSSProperties = {
  ...sidePanelBottomMaskStyle,
  maskImage: sideLyricsMask,
  WebkitMaskImage: sideLyricsMask,
  // 裁掉完全透明的顶部区域，避免点击到看不见的歌词。
  clipPath: `inset(max(0px, ${sideLyricsTopFadeStart}) 0 min(2rem, 50%) 0)`,
};
