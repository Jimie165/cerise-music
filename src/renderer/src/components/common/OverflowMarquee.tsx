import { useLayoutEffect, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import clsx from 'clsx';

interface OverflowMarqueeProps {
  children: ReactNode;
  duplicateContent?: ReactNode;
  className?: string;
  contentClassName?: string;
  gapPx?: number;
  startDelaySec?: number;
  resetToken?: string | number;
  behavior?: 'loop' | 'hover-once' | 'auto-then-hover';
  /** 左侧渐隐区伸出容器左边缘的宽度（CSS 长度），需不超过与左侧相邻元素的间距。 */
  leadingFade?: string;
  smoothFade?: boolean;
}

export default function OverflowMarquee({
  children,
  duplicateContent,
  className,
  contentClassName,
  gapPx = 32,
  startDelaySec = 2,
  resetToken,
  behavior = 'auto-then-hover',
  smoothFade = false,
  leadingFade = smoothFade ? '1.3em' : '0.6em',
}: OverflowMarqueeProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const measureRef = useRef<HTMLDivElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);
  const lastAutoMetricsRef = useRef('');
  const [metrics, setMetrics] = useState({
    overflow: false,
    distance: 0,
    duration: 0,
    containerWidth: 0,
  });
  const [phase, setPhase] = useState<
    'idle' | 'initial-delay' | 'hover-delay' | 'animating' | 'finished'
  >('idle');
  const [animationKey, setAnimationKey] = useState(0);
  const [autoRequestKey, setAutoRequestKey] = useState(0);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const measure = measureRef.current;
    if (!container || !measure) return;

    const update = () => {
      const contentWidth = measure.scrollWidth;
      const containerWidth = container.clientWidth;
      // 降低阈值为 2px，因为哪怕只超出一两个字符，也会发生视觉截断
      const overflow = contentWidth - containerWidth > 2;
      const distance = overflow ? contentWidth + gapPx : 0;
      const duration = overflow ? Math.max(10, distance / 28) : 0;
      setMetrics((prev) => {
        if (
          prev.overflow === overflow &&
          prev.distance === distance &&
          prev.duration === duration &&
          prev.containerWidth === containerWidth
        ) {
          return prev;
        }
        return { overflow, distance, duration, containerWidth };
      });
    };

    update();

    const resizeObserver = new ResizeObserver(update);
    resizeObserver.observe(container);
    resizeObserver.observe(measure);

    return () => {
      resizeObserver.disconnect();
    };
    // The observer covers other content changes. Measuring on every render would force a
    // synchronous restyle of the page behind the player whenever its shell re-renders.
  }, [resetToken, gapPx]);

  useLayoutEffect(() => {
    let frame: number | null = null;

    if (behavior === 'auto-then-hover') {
      frame = requestAnimationFrame(() => {
        setPhase('initial-delay');
        setAutoRequestKey((v) => v + 1);
      });
    } else {
      frame = requestAnimationFrame(() => setPhase('idle'));
    }
    if (hoverTimerRef.current !== null) {
      window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }

    return () => {
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [resetToken, behavior]);

  useLayoutEffect(() => {
    if (!metrics.overflow) {
      lastAutoMetricsRef.current = '';
      return;
    }

    if (behavior !== 'auto-then-hover') return;

    const metricsKey = `${metrics.containerWidth}:${metrics.distance}:${metrics.duration}`;
    if (lastAutoMetricsRef.current === metricsKey) return;

    lastAutoMetricsRef.current = metricsKey;
    if (phase !== 'animating') {
      const frame = requestAnimationFrame(() => {
        setPhase('initial-delay');
        setAutoRequestKey((v) => v + 1);
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [
    behavior,
    metrics.containerWidth,
    metrics.distance,
    metrics.duration,
    metrics.overflow,
    phase,
  ]);

  useLayoutEffect(() => {
    if (!metrics.overflow) return;

    if (phase === 'initial-delay') {
      const timer = window.setTimeout(() => {
        setAnimationKey((v) => v + 1);
        setPhase('animating');
      }, startDelaySec * 1000);
      return () => window.clearTimeout(timer);
    }

    if (phase === 'hover-delay') {
      const timer = window.setTimeout(() => {
        setAnimationKey((v) => v + 1);
        setPhase('animating');
      }, startDelaySec * 1000);
      return () => window.clearTimeout(timer);
    }
  }, [autoRequestKey, phase, metrics.overflow, startDelaySec]);

  const marqueeStyle = metrics.overflow
    ? ({
        ['--marquee-distance' as string]: `${metrics.distance}px`,
        ['--marquee-duration' as string]: `${metrics.duration}s`,
        ['--marquee-gap' as string]: `${gapPx}px`,
        ['--marquee-delay' as string]: '0s',
        animationIterationCount: behavior === 'loop' ? 'infinite' : 1,
      } as CSSProperties)
    : undefined;

  // 左侧渐隐区伸出到对齐线之外：静止时文字仍与周围内容左对齐，滚动时文字越过对齐线后才渐隐，
  // 遮罩位置固定不随滚动状态切换。
  const fadeMask = smoothFade
    ? `linear-gradient(to right,
        transparent, #00000014 calc(${leadingFade} * 0.2),
        #00000052 calc(${leadingFade} * 0.4), #000000ad calc(${leadingFade} * 0.6),
        #000000eb calc(${leadingFade} * 0.8), black ${leadingFade},
        black calc(100% - 1.15em), #000000eb calc(100% - 0.92em),
        #000000ad calc(100% - 0.69em), #00000052 calc(100% - 0.46em),
        #00000014 calc(100% - 0.23em), transparent)`
    : `linear-gradient(to right, transparent 0, black ${leadingFade}, black calc(100% - 18px), transparent 100%)`;
  const containerMaskStyle: CSSProperties = {
    marginLeft: `calc(-1 * ${leadingFade})`,
    paddingLeft: leadingFade,
    ...(metrics.overflow && { maskImage: fadeMask, WebkitMaskImage: fadeMask }),
  };

  const shouldAnimate = metrics.overflow && (behavior === 'loop' || phase === 'animating');
  const shouldShowDuplicate = metrics.overflow && (behavior === 'loop' || phase === 'animating');
  const repeatedContent = duplicateContent ?? children;

  const startHoverAnimation = () => {
    if (!metrics.overflow || behavior === 'loop') return;
    if (phase === 'animating' || phase === 'initial-delay' || phase === 'hover-delay') return;

    if (behavior === 'auto-then-hover' || behavior === 'hover-once') {
      setPhase('hover-delay');
    }
  };

  const stopHoverAnimation = () => {
    if (phase === 'hover-delay') {
      setPhase('idle');
    }
  };

  return (
    <div
      ref={containerRef}
      // flow-root 阻止内层负外边距穿透折叠，调用方的外边距保持原样。
      className={clsx('flow-root min-w-0 transition-all', className)}
      onMouseEnter={startHoverAnimation}
      onMouseLeave={stopHoverAnimation}
    >
      {/* 上下内边距给下行字形和悬停下划线留出裁剪/遮罩空间，负外边距抵消其布局高度。 */}
      <div className="relative my-[-0.15em] overflow-hidden py-[0.15em]" style={containerMaskStyle}>
        <div
          ref={measureRef}
          aria-hidden="true"
          className={clsx(
            'pointer-events-none invisible absolute left-0 top-0 w-max min-w-0',
            contentClassName,
          )}
        >
          {children}
        </div>
        <div
          key={animationKey}
          style={marqueeStyle}
          className={clsx('flex w-max', shouldAnimate && 'marquee-loop')}
          onAnimationEnd={() => {
            if (behavior === 'hover-once' || behavior === 'auto-then-hover') {
              setPhase('finished');
            }
          }}
        >
          <div
            className={clsx('min-w-0', shouldAnimate && 'inline-flex shrink-0', contentClassName)}
          >
            {children}
          </div>
          {shouldShowDuplicate && (
            <div
              aria-hidden="true"
              className={clsx('inline-flex shrink-0', contentClassName)}
              style={{ paddingLeft: gapPx }}
            >
              {repeatedContent}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
