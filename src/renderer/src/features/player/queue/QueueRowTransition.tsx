import { useState, type ReactNode } from 'react';
import { motion, type Transition } from 'framer-motion';

/** 新加入的行在此时间内首次渲染才播放进入动画，避免滚动到很久之前加入的行时重放。 */
export const QUEUE_ENTER_WINDOW_MS = 600;

/** 退出动画的总时长（淡出后收起高度）。 */
export const QUEUE_EXIT_MS = 350;

const EASE = [0.3, 0, 0, 1] as const;
// 虚拟列表需要非零行高才能在过渡期间正确计算可见范围。
const HIDDEN = { height: 1, opacity: 0 };
const SHOWN = { height: 'auto', opacity: 1 };
// 进入时先撑开空间再淡入；退出时先淡出再收起空间，后续行随高度变化平滑上移。
const ENTER_TRANSITION: Transition = {
  height: { duration: 0.3, ease: EASE },
  opacity: { duration: 0.2, delay: 0.1, ease: 'linear' },
};
const EXIT_TRANSITION: Transition = {
  height: { duration: 0.3, delay: 0.05, ease: EASE },
  opacity: { duration: 0.15, ease: 'linear' },
};

/**
 * 队列行的加入与移除过渡：高度展开或收起，同时淡入淡出。
 */
export default function QueueRowTransition({
  enteredAt,
  exiting = false,
  onExited,
  children,
}: {
  enteredAt?: number;
  exiting?: boolean;
  onExited?: () => void;
  children: ReactNode;
}) {
  const [entering] = useState(
    () => enteredAt !== undefined && performance.now() - enteredAt < QUEUE_ENTER_WINDOW_MS,
  );
  const [clipping, setClipping] = useState(entering);

  return (
    <motion.div
      initial={entering ? HIDDEN : false}
      animate={exiting ? HIDDEN : SHOWN}
      transition={exiting ? EXIT_TRANSITION : ENTER_TRANSITION}
      onAnimationComplete={() => (exiting ? onExited?.() : setClipping(false))}
      inert={exiting}
      // 静止时不裁剪，拖拽排序时相邻行的位移不能被截断。
      style={{ overflow: clipping || exiting ? 'hidden' : undefined }}
    >
      {children}
    </motion.div>
  );
}
