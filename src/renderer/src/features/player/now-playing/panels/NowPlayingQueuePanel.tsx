import { sidePanelBottomMaskStyle } from '@/features/player/now-playing/shared/panelMask';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import NowPlayingQueue from '@/features/player/NowPlayingQueue';
import {
  getPanelMotion,
  PANEL_INITIAL,
  type PanelFlipIn,
} from '@/features/player/now-playing/panels/panelMotion';

// 从歌词切换过来时：模糊中略微上浮淡入。
const keepMainThreadAnimation = () => {};

const QUEUE_FLIP_IN: PanelFlipIn = {
  y: 16,
  blur: 10,
  transition: { duration: 0.35, ease: [0.25, 1, 0.5, 1], delay: 0.1 },
};

interface NowPlayingQueuePanelProps {
  variant?: 'side' | 'narrow';
  isQueueOpen: boolean;
  queueMounted: boolean;
  panelFlipTarget: 'queue' | 'lyrics' | null;
  isPanelFlipping: boolean;
  onClose: () => void;
  queueScrollToTopSignal: number;
  onUserScrollDirection?: (direction: 'up' | 'down', delta?: number) => void;
  narrowControlsVisible?: boolean;
}

export default function NowPlayingQueuePanel({
  variant = 'side',
  isQueueOpen,
  queueMounted,
  panelFlipTarget,
  isPanelFlipping,
  onClose,
  queueScrollToTopSignal,
  onUserScrollDirection,
  narrowControlsVisible = true,
}: NowPlayingQueuePanelProps) {
  const { isVisible, animate } = getPanelMotion(
    'queue',
    variant,
    isQueueOpen,
    panelFlipTarget,
    isPanelFlipping,
    QUEUE_FLIP_IN,
  );

  return (
    <div
      style={variant === 'side' ? sidePanelBottomMaskStyle : undefined}
      className={clsx(
        variant === 'side'
          ? 'absolute top-(--np-top-bar-height) bottom-[5%] right-0 w-[56%] flex flex-col z-10 overflow-hidden justify-center pl-[clamp(1rem,3vw,2.25rem)] pr-[clamp(1rem,3vw,2rem)]'
          : 'absolute inset-0 w-full h-full flex flex-col z-10 overflow-hidden',
        isQueueOpen ? 'pointer-events-auto' : 'pointer-events-none',
      )}
    >
      <div className="relative flex-1 overflow-hidden">
        <motion.div
          className={clsx(
            'absolute inset-0 origin-center transform-gpu',
            !isVisible && 'pointer-events-none',
          )}
          initial={PANEL_INITIAL[variant]}
          animate={animate}
          // 提供 onUpdate 让 framer-motion 在主线程逐帧写入样式，而不是交给 WAAPI 在合成线程推进；
          // 否则队列来源文字的混合层（QueueSourceLabel）读到的总是上一帧的位置，看起来像挂了弹簧。
          onUpdate={keepMainThreadAnimation}
        >
          {queueMounted && (
            <NowPlayingQueue
              onNavigate={onClose}
              scrollToTopSignal={queueScrollToTopSignal}
              isOpen={isQueueOpen}
              onUserScrollDirection={onUserScrollDirection}
              variant={variant}
              narrowControlsVisible={narrowControlsVisible}
            />
          )}
        </motion.div>
      </div>
    </div>
  );
}
