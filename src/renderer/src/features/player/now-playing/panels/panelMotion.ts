import type { TargetAndTransition, Transition } from 'framer-motion';
import type { SidePanel } from '@/features/player/now-playing/shared/types';

type PanelVariant = 'side' | 'narrow';

// 接近临界阻尼：面板就位时不回弹。
const REVEAL_SPRING = { type: 'spring', stiffness: 170, damping: 26 } as const;
// 与窄窗口封面放大的弹簧一致，收起时面板被封面同步向下压走。
const NARROW_PUSH_SPRING = { type: 'spring', stiffness: 260, damping: 32 } as const;

/** 打开面板前的起点：宽窗口从右侧淡入，窄窗口从下方升起。 */
const REVEAL_FROM: Record<PanelVariant, { x: number; y: number; filter: string }> = {
  side: { x: 24, y: 0, filter: 'none' },
  narrow: { x: 0, y: 40, filter: 'none' },
};

export const PANEL_INITIAL: Record<PanelVariant, TargetAndTransition> = {
  side: { opacity: 0, ...REVEAL_FROM.side },
  narrow: { opacity: 0, ...REVEAL_FROM.narrow },
};

const HIDE: Record<PanelVariant, TargetAndTransition> = {
  // 宽窗口：向右滑出并快速淡出，封面随后回到中间。
  side: {
    opacity: 0,
    x: 32,
    transition: { duration: 0.22, ease: 'easeOut' },
    transitionEnd: REVEAL_FROM.side,
  },
  // 窄窗口：封面放大时把面板向下压出，同时淡出。
  narrow: {
    opacity: 0,
    y: 160,
    transition: { y: NARROW_PUSH_SPRING, opacity: { duration: 0.25, ease: 'easeOut' } },
    transitionEnd: REVEAL_FROM.narrow,
  },
};

// 带有单独设置的属性不会继承顶层的 delay，必须写进每个属性的过渡里。
function revealTransition(axis: 'x' | 'y', delay: number): Transition {
  return {
    [axis]: { ...REVEAL_SPRING, delay },
    opacity: { duration: 0.35, ease: 'easeOut', delay },
  };
}

const REVEAL_TRANSITION: Record<PanelVariant, Transition> = {
  // 等侧栏宽度过渡和封面移到左侧后再出现。
  side: revealTransition('x', 0.15),
  // 等封面缩小到左上角后再出现。
  narrow: revealTransition('y', 0.1),
};

export interface PanelFlipIn {
  /** 切换进入前的起始位移与模糊。 */
  y: number;
  blur: number;
  transition: Transition;
}

/**
 * 歌词与队列共用的显隐动画。打开/收起按窗口布局使用不同的方向；两者互相切换时，
 * 旧面板原地快速淡出，新面板先瞬间就位到起点（不可见）再按各自的方式进入。
 * 收起结束后面板复位到打开的起点，下次打开不受收起方向影响。
 */
export function getPanelMotion(
  panel: SidePanel,
  variant: PanelVariant,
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
        x: 0,
        y: 0,
        filter: 'blur(0px)',
        transitionEnd: { filter: 'none' },
        transition: isFlipTarget ? flipIn.transition : REVEAL_TRANSITION[variant],
      },
    };
  }
  if (isFlipTarget) {
    return {
      isVisible,
      animate: {
        opacity: 0,
        x: 0,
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
  return { isVisible, animate: HIDE[variant] };
}
