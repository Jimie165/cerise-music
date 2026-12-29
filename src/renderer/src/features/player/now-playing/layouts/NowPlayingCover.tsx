import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import CoverImage from '@/components/common/CoverImage';
import type { SongMetadata } from '@/types';
import type { CoverArtwork } from '@/features/player/now-playing/hooks/useCoverBackground';
import {
  readVideoCoverCrop,
  type VideoCoverCrop,
} from '@/features/player/now-playing/layouts/videoCoverCrop';
import i18n from '@/i18n/index';

const COVER_SPRING = { type: 'spring', stiffness: 200, damping: 24, mass: 1 } as const;
// 播放放大带约 11% 过冲，暂停缩小为临界阻尼无回弹。
const COVER_GROW_SPRING = { type: 'spring', stiffness: 144, damping: 13.6, mass: 1 } as const;
const COVER_SHRINK_SPRING = { type: 'spring', stiffness: 185, damping: 27.2, mass: 1 } as const;
// 接近临界阻尼，缩放过程不回弹。
const FRAME_SPRING = { type: 'spring', stiffness: 260, damping: 32, mass: 1 } as const;
// 智能混音：背景先换色，约 0.45s 后新封面再用约 2s 缓入缓出叠化盖住旧封面。
const SMART_MIX_COVER_FADE = { delay: 0.45, duration: 2, ease: 'easeInOut' } as const;
const VIDEO_BLEED = 2;
const VIDEO_FADE_MS = 200;
// 沉浸式封面底部渐隐的起点（占封面高度的比例）。
const IMMERSIVE_FADE_START = 0.64;

export interface NowPlayingCoverFrame {
  x: number;
  y: number;
  size: number;
  compact: boolean;
  immersive?: { x: number; y: number; width: number; height: number };
}

export function NowPlayingCover({
  metadata,
  artwork,
  coverScale,
  isPlaying,
  videoSrc,
  playVideo,
  frame,
  coverRef,
}: {
  metadata: SongMetadata | null;
  artwork: CoverArtwork;
  coverScale: number;
  isPlaying: boolean;
  videoSrc: string | null;
  playVideo: boolean;
  /** 窄窗口布局计算出的封面位置与尺寸；省略时填满父级。 */
  frame?: NowPlayingCoverFrame;
  coverRef?: RefObject<HTMLDivElement | null>;
}) {
  const compact = frame?.compact ?? false;
  const videoRef = useRef<HTMLVideoElement>(null);
  const [videoStatus, setVideoStatus] = useState<{
    src: string;
    width: number;
    height: number;
    crop: VideoCoverCrop | null;
  } | null>(null);
  if (videoStatus && videoStatus.src !== videoSrc) setVideoStatus(null);
  const showVideo = videoStatus?.src === videoSrc;
  const immersive = showVideo ? frame?.immersive : undefined;
  const qqVideo = metadata?.online?.provider === 'qq';
  const pictureRef = useRef<HTMLDivElement>(null);
  const crop = immersive ? videoStatus?.crop : null;
  const immersed = immersive !== undefined;
  // 视频元素保持原始尺寸，只用 transform 铺满封面：视频画面由独立的合成表面提交，
  // 一旦元素尺寸变化，新尺寸的帧要晚几帧才到，期间旧帧按旧尺寸绘制会在四周露出空缺。
  useLayoutEffect(() => {
    const picture = pictureRef.current;
    const video = videoRef.current;
    if (!picture || !video || !videoStatus || videoStatus.src !== videoSrc) return;
    const { width, height } = videoStatus;
    const top = crop?.top ?? 0;
    const pictureHeight = height * (1 - top - (crop?.bottom ?? 0));
    const fit = () => {
      const boxWidth = picture.clientWidth;
      const boxHeight = picture.clientHeight;
      // 缩放后的视频边缘落在小数像素上会被抗锯齿成半透明，再加上视频自带的编码边，
      // 四周各多铺 VIDEO_BLEED 像素交给裁切，避免露出下面的底色。
      const scale = Math.max(
        (boxWidth + 2 * VIDEO_BLEED) / width,
        (boxHeight + 2 * VIDEO_BLEED) / pictureHeight,
      );
      const x = (boxWidth - width * scale) / 2;
      const shown = pictureHeight * scale;
      // 沉浸式下尽量露出顶部，但画面中心（主体）不低于渐隐起点；窗口不够高时改裁顶部。
      const pictureTop = immersed
        ? Math.max(
            boxHeight + VIDEO_BLEED - shown,
            Math.min(-VIDEO_BLEED, boxHeight * IMMERSIVE_FADE_START - shown / 2),
          )
        : (boxHeight - shown) / 2;
      const y = pictureTop - top * height * scale;
      video.style.transform = `translate(${x}px, ${y}px) scale(${scale})`;
    };
    fit();
    // ResizeObserver 在布局之后、绘制之前回调，变换与封面尺寸在同一帧生效。
    const observer = new ResizeObserver(fit);
    observer.observe(picture);
    return () => observer.disconnect();
  }, [videoStatus, videoSrc, crop, immersed]);
  // 窄窗口展开面板后紧凑封面只显示静态图，视频淡出并暂停。
  const videoActive = playVideo && !compact;
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (videoActive) {
      void video.play().catch(() => {
        if (video.error) setVideoStatus(null);
      });
      return () => video.pause();
    }
    video.pause();
    if (!compact) return;
    // 淡出完成后再回到开头，收起面板时视频从头播放。
    const timer = setTimeout(() => {
      video.currentTime = 0;
    }, VIDEO_FADE_MS);
    return () => clearTimeout(timer);
  }, [videoSrc, videoActive, compact]);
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
      animate={
        immersive ?? (frame && { x: frame.x, y: frame.y, width: frame.size, height: frame.size })
      }
      style={
        immersive && {
          maskImage: `linear-gradient(#000 ${IMMERSIVE_FADE_START * 100}%, transparent 100%)`,
        }
      }
      transition={frame ? (frameAnimating ? FRAME_SPRING : { duration: 0 }) : COVER_SPRING}
      onAnimationComplete={() => setFrameAnimating(false)}
    >
      <motion.div
        ref={pictureRef}
        className={clsx(
          'relative w-full h-full overflow-hidden bg-white/5',
          !frame && 'rounded-cover-lg',
        )}
        initial={frame ? false : undefined}
        animate={{
          scale: immersive ? 1 : coverScale,
          ...(frame && { borderRadius: immersive ? 0 : compact ? 6.5 : 10 }),
          boxShadow: immersive
            ? 'none'
            : compact
              ? isPlaying
                ? '0 10px 20px -5px rgba(0, 0, 0, 0.4)'
                : '0 4px 10px -3px rgba(0, 0, 0, 0.2)'
              : isPlaying
                ? '0 20px 40px -8px rgba(0, 0, 0, 0.5)'
                : '0 10px 20px -5px rgba(0, 0, 0, 0.3)',
        }}
        transition={{
          ...COVER_SPRING,
          scale: isPlaying ? COVER_GROW_SPRING : COVER_SHRINK_SPRING,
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
                alt={previous ? '' : metadata?.title || i18n.t('artwork.title')}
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
            thumbnail={false}
            className="w-full h-full object-cover"
            iconClassName={compact ? 'text-white/20 text-4xl' : 'text-white/20 text-9xl'}
          />
        )}
        {videoSrc && (
          <video
            key={videoSrc}
            ref={videoRef}
            crossOrigin={qqVideo ? 'anonymous' : undefined}
            src={videoSrc}
            muted
            loop
            playsInline
            preload="auto"
            aria-hidden="true"
            className={
              showVideo
                ? clsx('absolute left-0 top-0 max-w-none origin-top-left', compact && 'opacity-0')
                : 'absolute inset-0 h-full w-full object-cover opacity-0'
            }
            style={
              showVideo
                ? {
                    width: videoStatus.width,
                    height: videoStatus.height,
                    transition: `opacity ${VIDEO_FADE_MS}ms ease-out`,
                  }
                : undefined
            }
            onLoadedData={(event) => {
              const video = event.currentTarget;
              if (video.videoWidth > 0) {
                setVideoStatus({
                  src: videoSrc,
                  width: video.videoWidth,
                  height: video.videoHeight,
                  crop: qqVideo ? readVideoCoverCrop(video) : null,
                });
              }
            }}
            onError={() => setVideoStatus(null)}
          />
        )}
      </motion.div>
    </motion.div>
  );
}
