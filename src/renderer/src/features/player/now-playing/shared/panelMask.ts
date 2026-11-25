import type { CSSProperties } from 'react';

export const sidePanelBottomMaskStyle: CSSProperties = {
  maskImage: 'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  WebkitMaskImage:
    'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  // 遮罩不影响命中测试，裁掉完全透明区域，避免点击隐藏内容。
  clipPath: 'inset(0 0 min(2rem, 100%) 0)',
};

// 顶部渐隐区间：窗口高度 8%~14%，换算为相对顶栏音量条下沿（面板上沿）的距离。
const toPanelY = (windowRatio: number) => `calc(${windowRatio}vh - var(--np-top-capsule-bottom))`;
const sideLyricsTopFadeStart = toPanelY(8);
const sideLyricsTopFadeEnd = toPanelY(14);
// 底部渐隐随右下角按钮（距底 1.8x~3.3x 按钮尺寸），换算为相对面板下沿（距底 5vh）的距离。
const sideLyricsBottomClear = 'calc(var(--np-panel-toggle-size) * 1.8 - 5vh)';
const sideLyricsBottomFadeEnd = `calc(100% - ${sideLyricsBottomClear})`;
const sideLyricsBottomFadeStart = 'calc(100% - (var(--np-panel-toggle-size) * 3.3 - 5vh))';
const sideLyricsMask = `linear-gradient(to bottom, transparent ${sideLyricsTopFadeStart}, black ${sideLyricsTopFadeEnd}, black ${sideLyricsBottomFadeStart}, transparent ${sideLyricsBottomFadeEnd})`;

export const sideLyricsPanelMaskStyle: CSSProperties = {
  maskImage: sideLyricsMask,
  WebkitMaskImage: sideLyricsMask,
  // 裁掉上下完全透明的区域，避免点击到看不见的歌词。
  clipPath: `inset(max(0px, ${sideLyricsTopFadeStart}) 0 max(0px, ${sideLyricsBottomClear}) 0)`,
};
