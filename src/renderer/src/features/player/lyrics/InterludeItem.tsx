import { useLayoutEffect, useRef, type RefObject } from 'react';
import { cubicBezier, motion, useMotionValue } from 'framer-motion';
import {
  interludeGapOpenDurationMs,
  interludeNextLineFocusLeadMs,
} from '@/features/player/lyrics/constants';
import { useLyricsFrameTaskRegistry } from '@/features/player/lyrics/lyricsFrameScheduler';
import { useThemeStore } from '@/store/useThemeStore';

const dotIndexes = [0, 1, 2];

// 呼吸取整数个周期，周期尽量接近 4.5s；退场放大比周期终点早 100ms 开始，
// 最后一次最小值停顿因此略短。
const BREATH_CYCLE_TARGET_MS = 4500;
const BREATH_EXIT_LEAD_MS = 100;
const BREATH_SCALE_CENTER = 0.91;
const BREATH_SCALE_AMPLITUDE = 0.13;
// 退场：放大时持续减速，速度在收缩前才趋近 0，随后收缩消失。
const EXIT_GROWTH_DURATION_MS = 1000;
const EXIT_COLLAPSE_MS = 250;
const EXIT_SCALE_MAX = BREATH_SCALE_CENTER + BREATH_SCALE_AMPLITUDE;
const FORCED_EXIT_DURATION_MS = 250;
const ENTER_FADE_MS = 180;
const DOT_ENTER_FADE_MS = 550;
const DOT_ENTER_STAGGER_MS = 80;
const ENTER_TOTAL_MS = DOT_ENTER_FADE_MS + DOT_ENTER_STAGGER_MS * 2;
// 点出现后 670ms 到退场放大前 150ms 三等分，每个点在自己的整段窗口内线性变白。
// 歌词混合模式下面板整体以 plus-lighter 叠加到背景上，未变白亮度按叠加量取值。
const WHITENING_START_DELAY_MS = 670;
const WHITENING_END_LEAD_MS = 150;
const DOT_RESTING_OPACITY = 0.15;
const DOT_RESTING_OPACITY_BLENDED = 0.1;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const clamp01 = (value: number) => clamp(value, 0, 1);

const enterFadeEasing = cubicBezier(0.59, 0.02, 0.07, 1);

// 短加速、长减速：极值处速度连续归零，长尾自然形成停顿感。
const breathEasing = cubicBezier(0.1, 0, 0.35, 1);
const exitGrowthEasing = cubicBezier(0.16, 0, 0.25, 1);
const easeInCubic = (value: number) => value ** 3;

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
  startMs: number;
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
  startMs,
  endMs,
}: InterludeItemProps) {
  const frameRegistry = useLyricsFrameTaskRegistry();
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
  const canAnimateDots =
    !suppressDots && isWithinAnimationWindow && currentMs >= startMs + interludeGapOpenDurationMs;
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
      const elapsed = Math.max(0, preciseMsRef.current - startMs - interludeGapOpenDurationMs);
      entryRef.current = { startedAt: performance.now() - elapsed, startMs, playbackSyncKey };
    }
    const entryStartedAt = entryRef.current.startedAt;
    const interludeDurationMs = Math.max(1, animationEndMs - startMs);
    const exitStartDurationMs = Math.max(
      0,
      interludeDurationMs - EXIT_COLLAPSE_MS - EXIT_GROWTH_DURATION_MS,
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
    const whiteningStartDurationMs = interludeGapOpenDurationMs + WHITENING_START_DELAY_MS;
    const whiteningWindowMs =
      Math.max(1, exitStartDurationMs - WHITENING_END_LEAD_MS - whiteningStartDurationMs) /
      dotIndexes.length;
    const restingOpacity = lyricLineBlendEnabled
      ? DOT_RESTING_OPACITY_BLENDED
      : DOT_RESTING_OPACITY;
    const exitStartScale = getBreathScale(exitStartDurationMs);
    const exitScaleDistance = EXIT_SCALE_MAX - exitStartScale;
    let frame: number | null = null;

    const tick = () => {
      const preciseMs = clamp(preciseMsRef.current, startMs, animationEndMs);
      const currentDurationMs = preciseMs - startMs;
      const remainingMs = animationEndMs - preciseMs;
      let scale = getBreathScale(currentDurationMs);
      const entryElapsedMs = performance.now() - entryStartedAt;
      let globalOpacity = enterFadeEasing(clamp01(entryElapsedMs / ENTER_FADE_MS));

      if (currentDurationMs >= exitStartDurationMs) {
        const exitElapsedMs = currentDurationMs - exitStartDurationMs;

        const exitProgress = clamp01(exitElapsedMs / EXIT_GROWTH_DURATION_MS);
        const easedExitProgress = exitGrowthEasing(exitProgress);

        scale = exitStartScale + exitScaleDistance * easedExitProgress;
      }

      if (remainingMs < EXIT_COLLAPSE_MS) {
        const collapseProgress = clamp01(1 - remainingMs / EXIT_COLLAPSE_MS);

        scale *= 1 - easeInCubic(collapseProgress);
        globalOpacity *= 1 - collapseProgress;
      }

      container.style.transform = `scale(${Math.max(0, scale)})`;

      dotIndexes.forEach((dotIndex) => {
        const dot = dotRefs.current[dotIndex];
        if (!dot) return;

        const dotWhiteningProgress = clamp01(
          (currentDurationMs - whiteningStartDurationMs - dotIndex * whiteningWindowMs) /
            whiteningWindowMs,
        );
        const dotOpacity = restingOpacity + dotWhiteningProgress * (1 - restingOpacity);
        const entryProgress = clamp01(
          (entryElapsedMs - dotIndex * DOT_ENTER_STAGGER_MS) / DOT_ENTER_FADE_MS,
        );
        const entryOpacity = entryProgress ** 2;
        dot.style.opacity = `${clamp01(globalOpacity * dotOpacity * entryOpacity)}`;
      });

      if (!frameRegistry || (isPlaying === false && entryElapsedMs < ENTER_TOTAL_MS)) {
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
          className="flex items-center gap-[0.18em] origin-center text-(length:--np-lyric-font-size,clamp(1.76rem,4.73vmin,3.26rem))"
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
