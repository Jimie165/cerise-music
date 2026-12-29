import { useLayoutEffect, useRef, type RefObject } from 'react';
import { cubicBezier, motion, useMotionValue } from 'framer-motion';
import { interludeNextLineFocusLeadMs } from '@/features/player/lyrics/constants';
import { useLyricsFrameTaskRegistry } from '@/features/player/lyrics/lyricsFrameScheduler';
import { useThemeStore } from '@/store/useThemeStore';

const dotIndexes = [0, 1, 2];

// 呼吸取整数个周期，周期尽量接近 4.5s；退场放大比周期终点早 100ms 开始，
// 最后一次最小值停顿因此略短。
const BREATH_CYCLE_TARGET_MS = 4500;
const BREATH_EXIT_LEAD_MS = 100;
const BREATH_SCALE_CENTER = 0.91;
const BREATH_SCALE_AMPLITUDE = 0.13;
const EXIT_SCALE_MAX = BREATH_SCALE_CENTER + BREATH_SCALE_AMPLITUDE;
const FORCED_EXIT_DURATION_MS = 250;
// 点出现后 670ms 到退场放大前 150ms 三等分，每个点在自己的整段窗口内线性变白。
// 歌词混合模式下面板整体以 plus-lighter 叠加到背景上，未变白亮度按叠加量取值。
const WHITENING_START_DELAY_MS = 670;
const WHITENING_END_LEAD_MS = 150;
const DOT_RESTING_OPACITY = 0.15;
const DOT_RESTING_OPACITY_BLENDED = 0.1;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const clamp01 = (value: number) => clamp(value, 0, 1);

// 短加速、长减速：极值处速度连续归零，长尾自然形成停顿感。
const breathEasing = cubicBezier(0.1, 0, 0.35, 1);

interface InterludeDotsMotion {
  enterFadeMs: number;
  enterStaggerMs: number;
  enterEasing: (progress: number) => number;
  /** 退场先放大，再边收缩边淡出。 */
  exitGrowthMs: number;
  exitGrowthEasing: (progress: number) => number;
  exitFadeMs: number;
  exitShrinkMs: number;
  exitShrinkRatio: number;
  exitCollapseEasing: (progress: number) => number;
  transformOrigin: string;
}

// 淡出先于收缩结束，圆点还没缩成小点就已消失。
const animationDotsMotion: InterludeDotsMotion = {
  enterFadeMs: 800,
  enterStaggerMs: 60,
  enterEasing: (progress) => progress,
  exitGrowthMs: 1000,
  exitGrowthEasing: cubicBezier(0.16, 0, 0.25, 1),
  exitFadeMs: 300,
  exitShrinkMs: 500,
  exitShrinkRatio: 1 / 6,
  exitCollapseEasing: cubicBezier(0.42, 0, 1, 1),
  transformOrigin: 'center',
};
// 以左侧为原点缩放，收缩和淡出集中在最后一瞬。
const performanceDotsMotion: InterludeDotsMotion = {
  enterFadeMs: 750,
  enterStaggerMs: 50,
  enterEasing: (progress) => progress * progress,
  exitGrowthMs: 750,
  exitGrowthEasing: cubicBezier(0.25, 0.1, 0.25, 1),
  exitFadeMs: 250,
  exitShrinkMs: 250,
  exitShrinkRatio: 0.5 / 1.2,
  exitCollapseEasing: cubicBezier(0.25, 0, 1, 0.2),
  transformOrigin: 'left center',
};

interface InterludeItemProps {
  isActive: boolean;
  forceExiting: boolean;
  forceExitKey: number;
  playbackSyncKey: number;
  syncRevision: number;
  suppressDots: boolean;
  currentMs: number;
  preciseMsRef: RefObject<number>;
  isPlaying?: boolean;
  animatedMotion?: boolean;
  startMs: number;
  dotsStartMs: number;
  endMs: number;
}

export default function InterludeItem({
  isActive,
  forceExiting,
  forceExitKey,
  playbackSyncKey,
  syncRevision,
  suppressDots,
  currentMs,
  preciseMsRef,
  isPlaying,
  animatedMotion = false,
  startMs,
  dotsStartMs,
  endMs,
}: InterludeItemProps) {
  const frameRegistry = useLyricsFrameTaskRegistry();
  const dotsMotion = animatedMotion ? animationDotsMotion : performanceDotsMotion;
  const lyricLineBlendEnabled = useThemeStore((state) => state.lyricLineBlendEnabled);
  const dotsContainerRef = useRef<HTMLSpanElement | null>(null);
  const dotRefs = useRef<Array<HTMLSpanElement | null>>([]);
  const previousSyncRevisionRef = useRef(syncRevision);
  const entryRef = useRef<{
    startedAt: number;
    startMs: number;
    playbackSyncKey: number;
  } | null>(null);
  const animationEndMs = Math.max(startMs, endMs - interludeNextLineFocusLeadMs);
  const isWithinAnimationWindow = currentMs >= startMs && currentMs < animationEndMs;
  const canAnimateDots = !suppressDots && isWithinAnimationWindow && currentMs >= dotsStartMs;
  const shouldKeepContainer = !suppressDots && (isWithinAnimationWindow || forceExiting);
  const targetOpacity = shouldKeepContainer && !forceExiting ? 1 : 0;
  const opacity = useMotionValue(targetOpacity);

  useLayoutEffect(() => {
    const didSync = previousSyncRevisionRef.current !== syncRevision;
    previousSyncRevisionRef.current = syncRevision;
    if (didSync && canAnimateDots && targetOpacity === 1) opacity.jump(1);
    const container = dotsContainerRef.current;
    if (!container) return;

    if (!canAnimateDots) {
      entryRef.current = null;
      if (!forceExiting) {
        container.style.transform = 'scale(0)';
        dotRefs.current.forEach((dot) => {
          if (dot) dot.style.opacity = '0';
        });
      }
      return;
    }

    if (
      didSync ||
      !entryRef.current ||
      entryRef.current.startMs !== startMs ||
      entryRef.current.playbackSyncKey !== playbackSyncKey
    ) {
      // 重新显示间奏时，已播放的入场部分无需重播。
      const elapsed = Math.max(0, preciseMsRef.current - dotsStartMs);
      entryRef.current = { startedAt: performance.now() - elapsed, startMs, playbackSyncKey };
    }
    const entryStartedAt = entryRef.current.startedAt;
    const interludeDurationMs = Math.max(1, animationEndMs - startMs);
    const exitStartDurationMs = Math.max(
      0,
      interludeDurationMs - dotsMotion.exitFadeMs - dotsMotion.exitGrowthMs,
    );
    // 退场放大从最小值处开始，因此周期终点对齐到退场起点之后。
    const breathSpanMs = exitStartDurationMs + BREATH_EXIT_LEAD_MS;
    const breathCycleMs =
      breathSpanMs / Math.max(1, Math.round(breathSpanMs / BREATH_CYCLE_TARGET_MS));

    const getBreathScale = (durationMs: number) => {
      const cycleProgress = (durationMs / breathCycleMs) % 1;
      const easedHalfProgress = breathEasing((cycleProgress * 2) % 1);
      const signedProgress =
        cycleProgress < 0.5 ? 2 * easedHalfProgress - 1 : 1 - 2 * easedHalfProgress;

      return BREATH_SCALE_CENTER + BREATH_SCALE_AMPLITUDE * signedProgress;
    };
    const whiteningStartDurationMs = dotsStartMs - startMs + WHITENING_START_DELAY_MS;
    const whiteningWindowMs =
      Math.max(1, exitStartDurationMs - WHITENING_END_LEAD_MS - whiteningStartDurationMs) /
      dotIndexes.length;
    const restingOpacity = lyricLineBlendEnabled
      ? DOT_RESTING_OPACITY_BLENDED
      : DOT_RESTING_OPACITY;
    const exitStartScale = getBreathScale(exitStartDurationMs);
    const exitScaleDistance = EXIT_SCALE_MAX - exitStartScale;
    const enterTotalMs =
      dotsMotion.enterFadeMs + dotsMotion.enterStaggerMs * (dotIndexes.length - 1);
    let frame: number | null = null;

    const tick = () => {
      const preciseMs = clamp(preciseMsRef.current, startMs, animationEndMs);
      const currentDurationMs = preciseMs - startMs;
      const remainingMs = animationEndMs - preciseMs;
      let scale = getBreathScale(currentDurationMs);
      const entryElapsedMs = performance.now() - entryStartedAt;
      let exitOpacity = 1;

      if (currentDurationMs >= exitStartDurationMs) {
        const exitElapsedMs = currentDurationMs - exitStartDurationMs;

        const exitProgress = clamp01(exitElapsedMs / dotsMotion.exitGrowthMs);
        const easedExitProgress = dotsMotion.exitGrowthEasing(exitProgress);

        scale = exitStartScale + exitScaleDistance * easedExitProgress;
      }

      if (remainingMs < dotsMotion.exitFadeMs) {
        const collapseElapsedMs = dotsMotion.exitFadeMs - remainingMs;
        const shrinkProgress = dotsMotion.exitCollapseEasing(
          collapseElapsedMs / dotsMotion.exitShrinkMs,
        );

        scale *= 1 - (1 - dotsMotion.exitShrinkRatio) * shrinkProgress;
        exitOpacity = 1 - dotsMotion.exitCollapseEasing(collapseElapsedMs / dotsMotion.exitFadeMs);
      }

      container.style.transform = `scale(${scale})`;

      dotIndexes.forEach((dotIndex) => {
        const dot = dotRefs.current[dotIndex];
        if (!dot) return;

        const dotWhiteningProgress = clamp01(
          (currentDurationMs - whiteningStartDurationMs - dotIndex * whiteningWindowMs) /
            whiteningWindowMs,
        );
        const dotOpacity = restingOpacity + dotWhiteningProgress * (1 - restingOpacity);
        const entryOpacity = dotsMotion.enterEasing(
          clamp01((entryElapsedMs - dotIndex * dotsMotion.enterStaggerMs) / dotsMotion.enterFadeMs),
        );
        dot.style.opacity = `${exitOpacity * dotOpacity * entryOpacity}`;
      });

      if (!frameRegistry || (isPlaying === false && entryElapsedMs < enterTotalMs)) {
        frame = requestAnimationFrame(tick);
      }
    };

    let unsubscribe: (() => void) | undefined;
    tick();
    if (frameRegistry && isPlaying !== false) {
      unsubscribe = frameRegistry.subscribe(() => tick());
    }
    return () => {
      unsubscribe?.();
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [
    animationEndMs,
    canAnimateDots,
    dotsMotion,
    dotsStartMs,
    forceExiting,
    playbackSyncKey,
    syncRevision,
    preciseMsRef,
    startMs,
    frameRegistry,
    isPlaying,
    lyricLineBlendEnabled,
    opacity,
    targetOpacity,
  ]);

  return (
    <div
      className="px-[clamp(1.2rem,2.2vw,2rem)] flex items-center overflow-hidden"
      aria-hidden={!isActive && !forceExiting}
      style={{
        height: 'clamp(2.8rem,6.8vmin,4.5rem)',
      }}
    >
      <motion.span
        data-force-exit-key={forceExitKey}
        className="origin-left"
        aria-hidden
        initial={false}
        style={{ opacity }}
        animate={{ opacity: targetOpacity }}
        transition={{
          duration: FORCED_EXIT_DURATION_MS / 1000,
          ease: 'easeOut',
        }}
      >
        {/* Dots and gap scale with the lyric font size (gap : diameter = 0.6 : 1),
            so the spacing stays proportional at every window size. */}
        <span
          ref={dotsContainerRef}
          className="flex items-center gap-[0.18em] text-(length:--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))"
          style={{ transformOrigin: dotsMotion.transformOrigin }}
        >
          {dotIndexes.map((dotIndex) => (
            <span
              key={dotIndex}
              ref={(node) => {
                dotRefs.current[dotIndex] = node;
              }}
              className="block size-[0.3em] rounded-full bg-white"
              style={{ opacity: 0 }}
            />
          ))}
        </span>
      </motion.span>
    </div>
  );
}
