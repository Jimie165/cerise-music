import type { CSSProperties } from 'react';

export const sidePanelBottomMaskStyle: CSSProperties = {
  maskImage: 'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  WebkitMaskImage:
    'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  // 遮罩不影响命中测试，裁掉完全透明区域，避免点击隐藏内容。
  clipPath: 'inset(0 0 min(2rem, 100%) 0)',
};

export const sideLyricsPanelMaskStyle: CSSProperties = {
  ...sidePanelBottomMaskStyle,
  maskImage:
    'linear-gradient(to bottom, transparent 2rem, black 8rem, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  WebkitMaskImage:
    'linear-gradient(to bottom, transparent 2rem, black 8rem, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  clipPath: 'inset(min(2rem, 50%) 0)',
};
