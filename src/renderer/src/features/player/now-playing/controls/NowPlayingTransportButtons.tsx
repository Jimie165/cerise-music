import clsx from 'clsx';
import { AnimatePresence, motion, useAnimate, useReducedMotion } from 'framer-motion';
import { transportIcons } from '@/features/player/now-playing/controls/transportIconPaths';

// 播放/暂停：旧图标先缩小淡出，新图标随后放大并带轻微回弹。
const GLYPH_EXIT = { duration: 0.07, ease: 'easeIn' } as const;
const GLYPH_ENTER_DELAY = 0.06;
const GLYPH_ENTER = {
  scale: { type: 'spring', stiffness: 316, damping: 23, delay: GLYPH_ENTER_DELAY },
  opacity: { duration: 0.2, ease: 'easeOut', delay: GLYPH_ENTER_DELAY },
} as const;
// 切歌：整体前移一格并伴随缩放脉冲，前方三角形缩没淡出，新三角形自后方渐显补位。
const SKIP_SHIFT = { duration: 0.22, ease: [0.2, 0.55, 0.45, 1] as const };
const SKIP_FRONT_OUT = { duration: 0.1, ease: 'easeOut' as const };
const SKIP_INCOMING_IN = { duration: 0.19, ease: 'linear' as const };
const SKIP_PULSE = { duration: 0.45, times: [0, 0.33, 0.8, 1] };
// 三角形宽度（viewBox 单位），前移一格的距离。
const SKIP_STEP = 40;

const svgCenterOrigin = { transformBox: 'fill-box', transformOrigin: 'center' } as const;
const svgViewBoxCenterOrigin = { transformBox: 'view-box', transformOrigin: 'center' } as const;

/** 播控按钮悬停/按压圆形高亮；className 用于按图标视觉重心微调圆心。 */
function PressHighlight({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'pointer-events-none absolute left-1/2 top-1/2 size-[calc(var(--np-play-button-size)*0.9)] -translate-x-1/2 -translate-y-1/2 rounded-full bg-white/15 opacity-0 transition-opacity delay-60 duration-330 ease-out group-hover/transport:opacity-100 group-hover/transport:delay-0 group-hover/transport:duration-150 group-active/transport:opacity-100 group-active/transport:delay-0 group-active/transport:duration-0',
        className,
      )}
    />
  );
}

// 定位（relative/absolute）由调用方提供，按压高亮相对按钮居中。
const transportButtonClass = 'group/transport flex items-center justify-center text-white';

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
  /** 播放三角形的视觉居中偏移（占图标宽度的百分比）。 */
  playOffset: number;
}) {
  const reduceMotion = useReducedMotion();
  const icon = isPlaying ? 'pause' : 'play';
  const artwork = transportIcons[icon];
  return (
    <button
      onClick={onClick}
      aria-label={isPlaying ? '暂停' : '播放'}
      className={clsx(transportButtonClass, className)}
    >
      <PressHighlight />
      {/* 按压缩放与播放/暂停切换均在 SVG 内部 <g> 上完成，不触发 HTML 合成层升降级：
          既避免常驻合成层在窗口缩放后被重采样发糊，也避免退出合成层时按整像素重新取整导致图标跳动。 */}
      <svg
        viewBox="0 0 100 100"
        fill="currentColor"
        className={clsx('relative overflow-visible', iconClassName)}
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
    </button>
  );
}

export function NowPlayingSkipButton({
  direction,
  onClick,
  className,
  iconClassName,
}: {
  direction: 'previous' | 'next';
  onClick: () => void;
  className: string;
  iconClassName: string;
}) {
  const reduceMotion = useReducedMotion();
  const [scope, animate] = useAnimate<SVGSVGElement>();
  const { viewBox, paths } = transportIcons[direction];
  const [back, front] = paths;
  const step = direction === 'next' ? SKIP_STEP : -SKIP_STEP;

  const playShift = async () => {
    // 缩放整个 svg（按其盒子中心）：组内含后方隐藏的新三角形，按组包围盒缩放会偏心。
    // 用原生 Web Animations：framer-motion 会给 svg 永久加 will-change，常驻合成层在小数像素处发糊。
    scope.current.animate(
      [
        { scale: '1' },
        { scale: '0.85', offset: SKIP_PULSE.times[1] },
        { scale: '1.05', offset: SKIP_PULSE.times[2] },
        { scale: '1' },
      ],
      { duration: SKIP_PULSE.duration * 1000, easing: 'ease-in-out' },
    );
    await Promise.all([
      animate('[data-skip-track]', { x: [0, step] }, SKIP_SHIFT),
      animate('[data-skip-front]', { scale: [1, 0], opacity: [1, 0] }, SKIP_FRONT_OUT),
      animate('[data-skip-incoming]', { scale: [0, 1], opacity: [0, 1] }, SKIP_INCOMING_IN),
    ]);
    // 前移一格后的画面与初始状态一致，瞬间复位以便下次再播放。
    void animate('[data-skip-track]', { x: 0 }, { duration: 0 });
    void animate('[data-skip-front]', { scale: 1, opacity: 1 }, { duration: 0 });
    void animate('[data-skip-incoming]', { scale: 0, opacity: 0 }, { duration: 0 });
  };

  return (
    <button
      onClick={() => {
        onClick();
        if (!reduceMotion) void playShift();
      }}
      aria-label={direction === 'next' ? '下一首' : '上一首'}
      className={clsx(transportButtonClass, className)}
    >
      {/* 双三角形视觉重心偏向底边一侧，高亮圆心朝后方微调 3%。 */}
      <PressHighlight className={direction === 'next' ? 'ml-[-3%]' : 'ml-[3%]'} />
      <svg
        ref={scope}
        viewBox={viewBox}
        fill="currentColor"
        className={clsx('relative overflow-visible', iconClassName)}
        aria-hidden="true"
      >
        {/* 整组前移一格；新三角形放在后方三角形再往后一格处，随整组移入。 */}
        <motion.g data-skip-track>
          <g transform={`translate(${-step} 0)`}>
            <motion.path
              data-skip-incoming
              d={back}
              style={{ ...svgCenterOrigin, scale: 0, opacity: 0 }}
            />
          </g>
          <path d={back} />
          <motion.path data-skip-front d={front} style={svgCenterOrigin} />
        </motion.g>
      </svg>
    </button>
  );
}
