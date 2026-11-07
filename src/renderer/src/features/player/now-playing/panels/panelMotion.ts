import type { TargetAndTransition, Transition } from 'framer-motion';
import type { SidePanel } from '@/features/player/now-playing/shared/types';

const REVEAL_SPRING = { type: 'spring', stiffness: 90, damping: 14, mass: 0.8 } as const;

export interface PanelFlipIn {
  /** 切换进入前的起始位移与模糊。 */
  y: number;
  blur: number;
  transition: Transition;
}

/**
 * 歌词与队列共用的显隐动画。打开/关闭面板沿用整体上浮；两者互相切换时，
 * 旧面板原地快速淡出，新面板先瞬间就位到起点（不可见）再按各自的方式进入。
 */
export function getPanelMotion(
  panel: SidePanel,
  isOpen: boolean,
  panelFlipTarget: SidePanel | null,
  isPanelFlipping: boolean,
  flipIn: PanelFlipIn,
): { isVisible: boolean; animate: TargetAndTransition } {
  const isFlipTarget = panelFlipTarget === panel;
  const isFlippingOut = panelFlipTarget !== null && !isFlipTarget && isPanelFlipping;
  const isVisible = isOpen && !isFlippingOut;

  if (isVisible) {
    return {
      isVisible,
      animate: {
        opacity: 1,
        scale: 1,
        y: 0,
        filter: 'blur(0px)',
        transitionEnd: { filter: 'none' },
        transition: isFlipTarget
          ? flipIn.transition
          : {
              y: REVEAL_SPRING,
              scale: REVEAL_SPRING,
              opacity: { duration: 0.35, ease: 'easeOut' },
              delay: 0.22,
            },
      },
    };
  }
  if (isFlipTarget) {
    return {
      isVisible,
      animate: {
        opacity: 0,
        scale: 1,
        y: flipIn.y,
        filter: `blur(${flipIn.blur}px)`,
        transition: { duration: 0 },
      },
    };
  }
  if (isFlippingOut) {
    return {
      isVisible,
      animate: { opacity: 0, transition: { opacity: { duration: 0.15, ease: 'easeOut' } } },
    };
  }
  return {
    isVisible,
    animate: { opacity: 0, scale: 0.94, y: 40, transition: { duration: 0.35, ease: 'easeOut' } },
  };
}
