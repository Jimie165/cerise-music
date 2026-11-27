import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import clsx from 'clsx';
import SharedCover from '@/components/common/SharedCover';
import CoverImage from '@/components/common/CoverImage';
import { useVideoCover } from '@/features/player/now-playing/hooks/useVideoCover';
import {
  readVideoBottomColor,
  readVideoCoverCrop,
  type VideoCoverCrop,
} from '@/features/player/now-playing/layouts/videoCoverCrop';
import type { SongMetadata } from '@/types';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { NARROW_CONTENT_WIDTH } from '@/utils/sidebarLayout';
import { useNavigationStore } from '@/store/useNavigationStore';

const coverFade = {
  hidden: { '--album-cover-opacity': 0 },
  visible: { '--album-cover-opacity': 1 },
};

interface AlbumDetailHeaderProps {
  name: string;
  artist: ReactNode;
  cover?: string | null;
  coverPreview?: string;
  song?: SongMetadata;
  metadata: ReactNode;
  actions: ReactNode;
  transitionSource?: CoverTransitionSource;
  /** 按 song 播放动态封面；省略时只显示静态封面。 */
  playVideo?: boolean;
  /** 竖版封面铺满页面时报告其底部渐隐处的颜色，页面配色随之变化；其余时候为 null。 */
  onBackdropColor?: (color: number | null) => void;
}

export default function AlbumDetailHeader({
  name,
  artist,
  cover,
  coverPreview,
  song,
  metadata,
  actions,
  transitionSource,
  playVideo = false,
  onBackdropColor,
}: AlbumDetailHeaderProps) {
  const reducedMotion = useReducedMotion();
  const [loadedCover, setLoadedCover] = useState<{ path: string; src: string } | null>(null);
  const [displayedCover, setDisplayedCover] = useState(loadedCover);
  const coverPath = cover || song?.cover_path;
  const decodedCover = loadedCover?.path === coverPath ? loadedCover : null;
  const initialCover =
    coverPreview ??
    (transitionSource?.images?.length === 1 ? transitionSource.images[0].src : undefined);
  const previousCover =
    !decodedCover || decodedCover !== displayedCover
      ? (displayedCover?.src ?? initialCover)
      : undefined;
  const coverEntering = useNavigationStore(
    ({ coverTransition }) =>
      coverTransition?.flight?.direction === 'enter' &&
      coverTransition.coverId === transitionSource?.coverId &&
      !coverTransition.flight.handedOff,
  );
  const containerRef = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState<boolean>();
  useLayoutEffect(() => {
    // 滚动内容层左右内边距即侧栏与队列占位，其内容宽度就是正在播放界面所用的内容区宽度。
    const content = containerRef.current?.closest<HTMLElement>(
      '[data-scroll-viewport] > .relative',
    );
    const viewport = content?.parentElement;
    if (!content || !viewport || !playVideo) return;
    // 与正在播放界面一致：内容区进入窄布局且窗口竖长时用竖版封面。
    const measure = () => {
      const style = getComputedStyle(content);
      const width =
        content.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      setNarrow(width < NARROW_CONTENT_WIDTH && window.innerHeight > window.innerWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(content);
    observer.observe(viewport);
    return () => observer.disconnect();
  }, [playVideo]);
  // 首次测量前不请求，避免先按方形下载一次。
  const videoSrc = useVideoCover(
    song ?? null,
    playVideo && narrow !== undefined,
    narrow ? 'portrait' : 'square',
  );
  const [loaded, setLoaded] = useState<{
    src: string;
    crop: VideoCoverCrop | null;
    bottomColor: number | null;
  } | null>(null);
  const ready = videoSrc !== null && loaded?.src === videoSrc;
  // 与正在播放界面一致：竖屏时不论视频形状都铺满顶部，网易云的方形视频按高度铺满、裁掉两侧。
  const tall = narrow && ready;
  const crop = tall ? loaded.crop : null;
  const backdropColor = tall ? loaded.bottomColor : null;
  useEffect(() => onBackdropColor?.(backdropColor), [backdropColor, onBackdropColor]);

  const videoRef = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    if (!playVideo) {
      video.pause();
      return;
    }
    void video.play().catch(() => {
      if (video.error) setLoaded(null);
    });
  }, [videoSrc, playVideo, tall]);

  const video = videoSrc && (
    <video
      key={videoSrc}
      ref={videoRef}
      // 裁切色带和取底部颜色都要读取像素，需要跨源许可。
      crossOrigin={song?.online ? 'anonymous' : undefined}
      src={videoSrc}
      muted
      loop
      playsInline
      preload="auto"
      aria-hidden="true"
      className={clsx(
        'absolute transition-opacity duration-200 ease-out',
        crop
          ? // 高度封顶时确保裁切画面铺满宽度。
            'left-1/2 w-auto min-w-full max-w-none object-cover -translate-x-1/2'
          : clsx('inset-0 h-full w-full object-cover', tall && 'object-top'),
        !ready && 'opacity-0',
      )}
      // QQ 竖版视频把方形封面夹在上下两条纯色带之间，裁掉色带后按高度铺满。
      style={
        crop
          ? {
              height: `${100 / (1 - crop.top - crop.bottom)}%`,
              top: `${(-100 * crop.top) / (1 - crop.top - crop.bottom)}%`,
            }
          : undefined
      }
      onLoadedData={(event) => {
        const element = event.currentTarget;
        if (element.videoWidth === 0) return;
        setLoaded({
          src: videoSrc,
          crop: readVideoCoverCrop(element),
          bottomColor: readVideoBottomColor(element),
        });
      }}
      onError={() => setLoaded(null)}
    />
  );

  return (
    <div ref={containerRef} className="@container">
      <header
        className={clsx(
          'flex flex-col items-center text-center @min-[720px]:flex-row @min-[720px]:items-stretch @min-[720px]:text-left gap-5 @min-[720px]:gap-7 mb-7 pt-6 relative z-10',
          tall && 'album-video-hero',
        )}
      >
        {tall ? (
          <div aria-hidden="true" className="album-video-hero-backdrop">
            {cover && (
              <CoverImage
                src={cover}
                thumbnail={false}
                className="absolute inset-0 h-full w-full object-cover"
              />
            )}
            {video}
          </div>
        ) : (
          <SharedCover
            source={transitionSource}
            className="w-67.5 max-w-full aspect-square rounded-cover-lg shadow-[0_10px_20px_rgba(0,0,0,0.2)] ring-1 ring-black/8 dark:ring-white/8 bg-surface-container overflow-hidden shrink-0 relative z-10"
          >
            {previousCover && (
              <img src={previousCover} alt="" className="absolute inset-0 size-full object-cover" />
            )}
            <motion.div
              key={coverPath}
              className={clsx(
                'absolute inset-0 [&>img]:opacity-(--album-cover-opacity)',
                previousCover && '[&>div]:opacity-0',
              )}
              initial={false}
              animate={decodedCover && !coverEntering ? 'visible' : 'hidden'}
              variants={coverFade}
              transition={{ duration: reducedMotion ? 0 : 0.2, ease: 'easeOut' }}
              onAnimationComplete={(phase) => {
                if (phase === 'visible' && decodedCover) setDisplayedCover(decodedCover);
              }}
            >
              <CoverImage
                song={song}
                src={cover}
                thumbnail={768}
                className="absolute inset-0 w-full h-full object-cover"
                iconClassName="text-7xl opacity-40"
                onImageLoad={
                  coverPath && !decodedCover
                    ? (image) => {
                        const src = image.currentSrc;
                        void image.decode().then(
                          () => {
                            if (image.isConnected && image.currentSrc === src)
                              setLoadedCover({ path: coverPath, src });
                          },
                          () => {
                            // A failed decode leaves the already visible image in place.
                          },
                        );
                      }
                    : undefined
                }
              />
            </motion.div>
            {video}
          </SharedCover>
        )}
        <div className="flex w-full flex-col gap-4 min-w-0 flex-1 @min-[720px]:min-h-67.5 @min-[720px]:justify-between @min-[720px]:gap-0 @min-[720px]:w-auto">
          <div className="flex flex-1 flex-col justify-center">
            <h1 className="text-[22px] leading-6.5 @min-[720px]:text-[26px] @min-[720px]:leading-7.5 font-bold text-on-surface wrap-break-words tracking-[-0.015em]">
              {name}
            </h1>
            <div className="text-[22px] leading-6.5 @min-[720px]:text-[26px] @min-[720px]:leading-7.5 font-normal text-primary wrap-break-words [&_button:hover]:underline [&_a:hover]:underline">
              {artist}
            </div>
            <div className="mt-1.5 text-[12px] font-semibold uppercase tracking-[0.02em] text-on-surface-variant flex flex-wrap items-center justify-center @min-[720px]:justify-start gap-1.5">
              {metadata}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-center @min-[720px]:justify-start gap-2.5 @min-[720px]:pt-4 w-full [&>.ml-auto]:ml-0 @min-[720px]:[&>.ml-auto]:ml-auto">
            {actions}
          </div>
        </div>
      </header>
    </div>
  );
}
