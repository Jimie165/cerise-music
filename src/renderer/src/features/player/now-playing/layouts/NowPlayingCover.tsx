import { useState, type RefObject } from 'react';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import CoverImage from '@/components/common/CoverImage';
import type { SongMetadata } from '@/types';
import type { CoverArtwork } from '@/features/player/now-playing/hooks/useCoverBackground';

const COVER_SPRING = { type: 'spring', stiffness: 200, damping: 24, mass: 1 } as const;
// 接近临界阻尼，缩放过程不回弹。
const FRAME_SPRING = { type: 'spring', stiffness: 260, damping: 32, mass: 1 } as const;
// 智能混音：背景先换色，约 0.45s 后新封面再用约 2s 缓入缓出叠化盖住旧封面。
const SMART_MIX_COVER_FADE = { delay: 0.45, duration: 2, ease: 'easeInOut' } as const;

export interface NowPlayingCoverFrame {
  x: number;
  y: number;
  size: number;
  compact: boolean;
}

export function NowPlayingCover({
  metadata,
  artwork,
  coverScale,
  isPlaying,
  frame,
  coverRef,
}: {
  metadata: SongMetadata | null;
  artwork: CoverArtwork;
  coverScale: number;
  isPlaying: boolean;
  /** 窄窗口布局计算出的封面位置与尺寸；省略时填满父级。 */
  frame?: NowPlayingCoverFrame;
  coverRef?: RefObject<HTMLDivElement | null>;
}) {
  const compact = frame?.compact ?? false;
  // 只有展开/收起面板时才用弹簧过渡，窗口缩放时封面直接跟随尺寸。
  const [lastCompact, setLastCompact] = useState(compact);
  const [frameAnimating, setFrameAnimating] = useState(false);
  if (lastCompact !== compact) {
    setLastCompact(compact);
    setFrameAnimating(true);
  }
  const [cover, setCover] = useState({ src: artwork.src, previous: null as string | null });
  if (cover.src !== artwork.src) {
    const base = cover.previous ?? cover.src;
    setCover({
      src: artwork.src,
      previous: artwork.crossfade && artwork.src && base !== artwork.src ? base : null,
    });
  }

  return (
    <motion.div
      ref={coverRef}
      layoutId={frame ? undefined : 'player-cover'}
      // 窄窗口下封面放大时盖在歌词/队列之上，面板从封面下方被压走。
      className={frame ? 'absolute left-0 top-0 z-20' : 'absolute inset-0'}
      initial={false}
      animate={frame && { x: frame.x, y: frame.y, width: frame.size, height: frame.size }}
      transition={frame ? (frameAnimating ? FRAME_SPRING : { duration: 0 }) : COVER_SPRING}
      onAnimationComplete={() => setFrameAnimating(false)}
    >
      <motion.div
        className={clsx(
          'relative w-full h-full overflow-hidden bg-white/5',
          !frame && 'rounded-[12px] md:rounded-[18px]',
        )}
        initial={frame ? false : undefined}
        animate={{
          scale: coverScale,
          ...(frame && { borderRadius: compact ? 8 : 14 }),
          boxShadow: compact
            ? isPlaying
              ? '0 10px 20px -5px rgba(0, 0, 0, 0.4)'
              : '0 4px 10px -3px rgba(0, 0, 0, 0.2)'
            : isPlaying
              ? '0 20px 40px -8px rgba(0, 0, 0, 0.5)'
              : '0 10px 20px -5px rgba(0, 0, 0, 0.3)',
        }}
        transition={{
          ...COVER_SPRING,
          borderRadius: FRAME_SPRING,
          boxShadow: FRAME_SPRING,
        }}
      >
        {cover.src ? (
          // 旧封面用同一个节点垫底，直到新封面完整盖住它。
          (cover.previous ? [cover.previous, cover.src] : [cover.src]).map((src) => {
            const previous = src === cover.previous;
            const fading = !previous && cover.previous !== null;
            return (
              <motion.img
                key={src}
                src={src}
                className="absolute inset-0 w-full h-full object-cover"
                alt={previous ? '' : metadata?.title || 'Cover'}
                aria-hidden={previous || undefined}
                initial={fading ? { opacity: 0 } : false}
                animate={{ opacity: 1 }}
                transition={SMART_MIX_COVER_FADE}
                onAnimationComplete={
                  fading
                    ? () =>
                        setCover((current) =>
                          current === cover ? { ...current, previous: null } : current,
                        )
                    : undefined
                }
              />
            );
          })
        ) : (
          <CoverImage
            song={metadata}
            className="w-full h-full object-cover"
            iconClassName={compact ? 'text-white/20 text-4xl' : 'text-white/20 text-9xl'}
          />
        )}
      </motion.div>
    </motion.div>
  );
}
