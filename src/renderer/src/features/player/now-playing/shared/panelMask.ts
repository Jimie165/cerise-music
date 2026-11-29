import { createContext, useCallback, useContext, type CSSProperties, type RefObject } from 'react';
import type { MotionValue } from 'framer-motion';

export const sidePanelBottomMaskStyle: CSSProperties = {
  maskImage: 'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  WebkitMaskImage:
    'linear-gradient(to bottom, black calc(100% - 6rem), transparent calc(100% - 2rem))',
  // 遮罩不影响命中测试，裁掉完全透明区域，避免点击隐藏内容。
  clipPath: 'inset(0 0 min(2rem, 100%) 0)',
};

// 竖屏面板底部遮罩由控件本身带出：遮罩上沿跟随控件最上一行（进度条，隐藏时下沉 60px）移动，
// 控件下方内容的透明度随控件淡入而降低。--np-controls-lift 与 --np-controls-reveal 由
// useNarrowControlsMaskRef 逐帧同步为控件的位移（0 显示、1 隐藏）与淡入进度。
const controlsLift = 'var(--np-controls-lift) * 60px';
// 控件下方内容的透明度：控件淡入约 1/8 时已完全遮住，淡出到最后 1/8 才露出，避免歌词与半透明控件重叠。
const underControlsOpacity = 'max(0, 1 - var(--np-controls-reveal) * 8)';
const underControls = `rgba(0, 0, 0, ${underControlsOpacity})`;

/** 控件上沿处的渐隐色标；其后的色标为控件下方的内容，透明度用 underControlsAlpha 表示。 */
export const narrowControlsCoverStops = `black calc(100% - var(--np-controls-fade) + ${controlsLift}), ${underControls} calc(100% - var(--np-controls-clip) + ${controlsLift})`;

export const underControlsAlpha = (alpha: number) =>
  `rgba(0, 0, 0, calc(${underControlsOpacity} * ${alpha}))`;

const narrowControlsBottomFade = `${narrowControlsCoverStops}, ${underControls} calc(100% - 1.5rem), transparent 100%`;

export const narrowLyricsMaskImage = `linear-gradient(to bottom, transparent 0px, black clamp(1rem, calc(4vh - 0.25rem), 2rem), ${narrowControlsBottomFade})`;

export const narrowQueueMaskImage = `linear-gradient(to bottom, black 0%, ${narrowControlsBottomFade})`;

// 控件完全显示后才裁掉其下方区域（阻止点击看不见的行）；过渡中下方内容仍半透明可见。
export const narrowControlsClipPath = `inset(0 0 min(calc((var(--np-controls-clip) - ${controlsLift}) * round(down, var(--np-controls-reveal), 1)), 100%) 0)`;

export interface NarrowControlsMotion {
  shift: MotionValue<number>;
  fade: MotionValue<number>;
}

export const NarrowControlsMotionContext = createContext<NarrowControlsMotion | null>(null);

/** 遮罩元素的 ref：把控件动画值写到元素自身（非继承的注册属性），不触发渲染和子树样式重算。 */
export function useNarrowControlsMaskRef<T extends HTMLElement>(ref: RefObject<T | null>) {
  const motion = useContext(NarrowControlsMotionContext);
  return useCallback(
    (element: T | null) => {
      ref.current = element;
      if (!element || !motion) return;
      const setLift = (value: number) =>
        element.style.setProperty('--np-controls-lift', String(value));
      const setReveal = (value: number) =>
        element.style.setProperty('--np-controls-reveal', String(value));
      setLift(motion.shift.get());
      setReveal(motion.fade.get());
      const offLift = motion.shift.on('change', setLift);
      const offReveal = motion.fade.on('change', setReveal);
      return () => {
        offLift();
        offReveal();
        ref.current = null;
      };
    },
    [motion, ref],
  );
}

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
