import { cubicBezier } from 'framer-motion';
import { interludeGapEase, interludeGapOpenDurationMs } from '@/features/player/lyrics/constants';

const smoothstep = (progress: number) => progress * progress * (3 - 2 * progress);
// 间奏开合时滚动与行位移同曲线同时长，叠加后仍是一段连续运动。
const interludeGapEasing = cubicBezier(...interludeGapEase);

// 同一目标的虚拟列表测量修正不得重新启动缓动，否则长距离滚动会反复减速。
export class PerformanceLyricsScroll {
  private frame: number | null = null;
  private motion: {
    element: HTMLElement;
    index: number;
    target: number;
    start: number;
    duration: number;
    easing: (progress: number) => number;
    progress: number;
  } | null = null;

  cancel() {
    if (this.frame !== null) cancelAnimationFrame(this.frame);
    this.frame = null;
    this.motion = null;
  }

  move(
    element: HTMLElement,
    index: number,
    target: number,
    smooth: boolean,
    interludeHandoff: boolean,
  ) {
    target = Math.max(
      0,
      Math.min(target, Math.max(0, element.scrollHeight - element.clientHeight)),
    );
    if (smooth && this.motion?.element === element && this.motion.index === index) {
      this.motion.target = target;
      return;
    }
    this.cancel();
    if (!smooth || Math.abs(target - element.scrollTop) < 0.5) {
      element.scrollTo({ top: target, behavior: 'instant' });
      return;
    }
    this.motion = {
      element,
      index,
      target,
      start: performance.now(),
      progress: 0,
      easing: interludeHandoff ? interludeGapEasing : smoothstep,
      duration: interludeHandoff
        ? interludeGapOpenDurationMs
        : Math.min(450, 360 + Math.abs(target - element.scrollTop) * 0.12),
    };
    this.frame = requestAnimationFrame(this.tick);
  }

  private tick = (now: number) => {
    this.frame = null;
    const motion = this.motion;
    if (!motion) return;
    const t = Math.min(1, Math.max(0, (now - motion.start) / motion.duration));
    const progress = motion.easing(t);
    // 从实际位置推进剩余距离，吸收列表的高度修正，不跳回旧起点。
    // 缓出曲线尾段浮点值可能提前到 1，此时直接补齐剩余距离。
    const fraction =
      motion.progress >= 1 ? 1 : (progress - motion.progress) / (1 - motion.progress);
    motion.element.scrollTo({
      top: motion.element.scrollTop + (motion.target - motion.element.scrollTop) * fraction,
      behavior: 'instant',
    });
    motion.progress = progress;
    if (t === 1) this.motion = null;
    else this.frame = requestAnimationFrame(this.tick);
  };
}
