import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { useImperativeHandle, useLayoutEffect, useRef } from 'react';
import { transportIcons } from '@/features/player/now-playing/controls/transportIconPaths';
import { useThemeStore } from '@/store/useThemeStore';

// 播放/暂停：旧图标先缩小淡出，新图标随后放大并带轻微回弹。
const GLYPH_EXIT = { duration: 0.07, ease: 'easeIn' } as const;
const GLYPH_ENTER_DELAY = 0.06;
const GLYPH_ENTER = {
  scale: { type: 'spring', stiffness: 316, damping: 23, delay: GLYPH_ENTER_DELAY },
  opacity: { duration: 0.2, ease: 'easeOut', delay: GLYPH_ENTER_DELAY },
} as const;
// 切歌：整体前移一格并伴随缩放脉冲，前方三角形缩没淡出，新三角形自后方渐显补位。
// 各层均为 HTML 元素并只动 translate/scale/opacity，由合成线程驱动，切歌时主线程繁忙也不掉帧；
// 动画结束即撤销合成层，不常驻（常驻合成层在小数像素处发糊）。
const SKIP_SHIFT = { duration: 220, easing: 'cubic-bezier(0.2, 0.55, 0.45, 1)' };
const SKIP_FRONT_OUT = { duration: 100, easing: 'ease-out' };
const SKIP_INCOMING_IN = { duration: 190, easing: 'linear' };
const SKIP_PULSE = { duration: 450, easing: 'ease-in-out' };
// 三角形宽度（viewBox 单位），前移一格的距离。
const SKIP_STEP = 40;

const svgViewBoxCenterOrigin = { transformBox: 'view-box', transformOrigin: 'center' } as const;

/** 播控按钮悬停/按压圆形高亮。 */
function PressHighlight() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute left-1/2 top-1/2 size-[calc(var(--np-play-button-size)*0.9)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/15 opacity-0 transition-opacity delay-60 duration-330 ease-out group-hover/transport:opacity-100 group-hover/transport:delay-0 group-hover/transport:duration-150 group-active/transport:opacity-100 group-active/transport:delay-0 group-active/transport:duration-0"
    />
  );
}

// 定位（relative/absolute）由调用方提供，按压高亮相对按钮居中。
const transportButtonClass = 'group/transport flex items-center justify-center text-white';

/** 播放/暂停图标，切换时带动画；放在 group/transport 按钮内时随按压缩小。 */
export function PlayPauseGlyph({
  isPlaying,
  className,
  playOffset = 0,
}: {
  isPlaying: boolean;
  className: string;
  /** 播放三角形的视觉居中偏移（占图标宽度的百分比）。 */
  playOffset?: number;
}) {
  const reduceMotion = useThemeStore((state) => state.reducedMotion);
  const icon = isPlaying ? 'pause' : 'play';
  const artwork = transportIcons[icon];
  // 按压缩放与播放/暂停切换均在 SVG 内部 <g> 上完成，不触发 HTML 合成层升降级：
  // 既避免常驻合成层在窗口缩放后被重采样发糊，也避免退出合成层时按整像素重新取整导致图标跳动。
  return (
    <svg
      viewBox="0 0 100 100"
      fill="currentColor"
      className={clsx('relative overflow-visible', className)}
      aria-hidden="true"
    >
      <g
        className="transition-transform duration-150 ease-out group-active/transport:scale-[0.86]"
        style={svgViewBoxCenterOrigin}
      >
        <AnimatePresence initial={false}>
          <motion.g
            key={icon}
            style={{ ...svgViewBoxCenterOrigin, willChange: 'auto' }}
            initial={reduceMotion ? false : { scale: 0.3, opacity: 0 }}
            animate={{ scale: 1, opacity: 1, transition: GLYPH_ENTER }}
            exit={{
              scale: 0.3,
              opacity: 0,
              transition: reduceMotion ? { duration: 0 } : GLYPH_EXIT,
            }}
          >
            <svg
              x={icon === 'play' ? playOffset : 0}
              y={0}
              width={100}
              height={100}
              viewBox={artwork.viewBox}
              className="overflow-visible"
            >
              {artwork.paths.map((d) => (
                <path key={d} d={d} />
              ))}
            </svg>
          </motion.g>
        </AnimatePresence>
      </g>
    </svg>
  );
}

export function NowPlayingPlayPauseButton({
  isPlaying,
  onClick,
  className,
  iconClassName,
  playOffset,
}: {
  isPlaying: boolean;
  onClick: () => void;
  className: string;
  iconClassName: string;
  playOffset: number;
}) {
  const { t } = useTranslation();
  return (
    <button
      onClick={onClick}
      aria-label={isPlaying ? t('common.pause') : t('common.play')}
      className={clsx(transportButtonClass, className)}
    >
      <PressHighlight />
      <PlayPauseGlyph isPlaying={isPlaying} playOffset={playOffset} className={iconClassName} />
    </button>
  );
}

export interface SkipGlyphHandle {
  playShift: () => void;
}

/** 切歌图标，由所在按钮在点击时触发前移动画。 */
export function SkipGlyph({
  direction,
  className,
  ref,
}: {
  direction: 'previous' | 'next';
  className: string;
  ref: React.Ref<SkipGlyphHandle>;
}) {
  const reduceMotion = useThemeStore((state) => state.reducedMotion);
  const iconRef = useRef<HTMLSpanElement>(null);
  const trackRef = useRef<HTMLSpanElement>(null);
  const backRef = useRef<HTMLSpanElement>(null);
  const frontRef = useRef<HTMLSpanElement>(null);
  const incomingRef = useRef<HTMLSpanElement>(null);
  const { viewBox, paths } = transportIcons[direction];
  const [back, front] = paths;
  // 每层都铺满图标盒子，前移一格换算为盒子宽度的百分比。
  const stepPercent =
    ((direction === 'next' ? SKIP_STEP : -SKIP_STEP) / Number(viewBox.split(' ')[2])) * 100;

  // HTML 层没有 fill-box，按各自三角形的包围盒中心设置缩放原点；新三角形与后方三角形同形，
  // 先按后方三角形中心缩放再整体后移一格，等价于按自身中心缩放。
  useLayoutEffect(() => {
    for (const layer of [backRef.current, frontRef.current, incomingRef.current]) {
      if (!layer) continue;
      const svg = layer.querySelector('svg');
      const path = layer.querySelector('path');
      if (!svg || !path) continue;
      const box = path.getBBox();
      const view = svg.viewBox.baseVal;
      const x = ((box.x + box.width / 2 - view.x) / view.width) * 100;
      const y = ((box.y + box.height / 2 - view.y) / view.height) * 100;
      layer.style.transformOrigin = `${x}% ${y}%`;
    }
  }, [direction]);

  const playShift = () => {
    if (reduceMotion) return;
    // 连点时先撤销上一轮保持的终值，从初始状态重新开始。
    for (const element of [trackRef.current, frontRef.current, incomingRef.current]) {
      element?.getAnimations().forEach((animation) => animation.cancel());
    }
    // 缩放整个图标（按其盒子中心）：其中含后方隐藏的新三角形，按三角形包围盒缩放会偏心。
    iconRef.current?.animate(
      [
        { scale: '1' },
        { scale: '0.85', offset: 0.33 },
        { scale: '1.05', offset: 0.8 },
        { scale: '1' },
      ],
      SKIP_PULSE,
    );
    // 三段时长不同，各自保持终值，全部结束后再一起撤销：前移一格后的画面与初始状态一致。
    const shift = [
      trackRef.current?.animate(
        { translate: ['0 0', `${stepPercent}% 0`] },
        {
          ...SKIP_SHIFT,
          fill: 'forwards',
        },
      ),
      frontRef.current?.animate(
        { scale: ['1', '0'], opacity: [1, 0] },
        {
          ...SKIP_FRONT_OUT,
          fill: 'forwards',
        },
      ),
      incomingRef.current?.animate(
        { scale: ['0', '1'], opacity: [0, 1] },
        {
          ...SKIP_INCOMING_IN,
          fill: 'forwards',
        },
      ),
    ].filter((animation) => animation !== undefined);
    void Promise.all(shift.map((animation) => animation.finished)).then(
      () => shift.forEach((animation) => animation.cancel()),
      // 连点时被新一轮动画取消，由新一轮负责复位。
      () => {},
    );
  };

  const layer = (
    ref: React.RefObject<HTMLSpanElement | null>,
    d: string,
    style?: React.CSSProperties,
  ) => (
    <span ref={ref} className="absolute inset-0" style={style}>
      <svg viewBox={viewBox} fill="currentColor" className="size-full overflow-visible">
        <path d={d} />
      </svg>
    </span>
  );

  useImperativeHandle(ref, () => ({ playShift }));

  return (
    <span
      ref={iconRef}
      aria-hidden="true"
      className={clsx('pointer-events-none relative', className)}
    >
      {/* 整组前移一格；新三角形放在后方三角形再往后一格处，随整组移入。 */}
      <span ref={trackRef} className="absolute inset-0">
        {layer(incomingRef, back, { translate: `${-stepPercent}% 0`, scale: '0', opacity: 0 })}
        {layer(backRef, back)}
        {layer(frontRef, front)}
      </span>
    </span>
  );
}

export function NowPlayingSkipButton({
  direction,
  onClick,
  className,
}: {
  direction: 'previous' | 'next';
  onClick: () => void;
  className: string;
}) {
  const glyphRef = useRef<SkipGlyphHandle>(null);
  const { t } = useTranslation();
  return (
    <button
      onClick={() => {
        // 先提交动画再触发切歌，避免切歌的同步工作推迟动画起始帧。
        glyphRef.current?.playShift();
        onClick();
      }}
      aria-label={direction === 'next' ? t('common.next') : t('common.previous')}
      className={clsx(
        transportButtonClass,
        'size-[calc(var(--np-play-button-size)*0.9)] rounded-full',
        className,
      )}
    >
      <PressHighlight />
      {/* 按钮与高亮圆重合。双三角形视觉重心偏向底边一侧，圆心相对图标朝后方偏移，由调用方的外边距抵消。 */}
      <SkipGlyph
        ref={glyphRef}
        direction={direction}
        className={clsx('size-[68.45%]', direction === 'next' ? 'left-[2.74%]' : 'left-[-2.74%]')}
      />
    </button>
  );
}
