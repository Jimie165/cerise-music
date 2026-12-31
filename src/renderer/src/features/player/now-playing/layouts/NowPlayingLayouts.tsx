import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FocusEvent,
  type RefObject,
} from 'react';
import clsx from 'clsx';
import { animate, motion, useMotionValue, type MotionStyle, type Transition } from 'framer-motion';
import type { CoverArtwork } from '@/features/player/now-playing/hooks/useCoverBackground';
import { useVideoCover } from '@/features/player/now-playing/hooks/useVideoCover';
import type { SongMetadata, LyricsDocument } from '@/types';
import NowPlayingControlsSection, {
  NowPlayingNarrowBottomControls,
  NowPlayingNarrowHeader,
} from '@/features/player/now-playing/controls/NowPlayingControlsSection';
import {
  NowPlayingCover,
  type NowPlayingCoverFrame,
} from '@/features/player/now-playing/layouts/NowPlayingCover';
import NowPlayingQueuePanel from '@/features/player/now-playing/panels/NowPlayingQueuePanel';
import NowPlayingPanelToggles from '@/features/player/now-playing/toolbar/NowPlayingPanelToggles';
import NowPlayingLyricsPanel from '@/features/player/now-playing/panels/NowPlayingLyricsPanel';
import type { SidePanel } from '@/features/player/now-playing/shared/types';
import {
  NarrowControlsMotionContext,
  type NarrowControlsMotion,
} from '@/features/player/now-playing/shared/panelMask';
import '@/features/player/now-playing/layouts/NowPlayingLayouts.css';

const NARROW_COMPACT_COVER_SIZE = 72;
// 紧凑封面行距顶栏按钮下沿 14px；布局从顶栏下方开始，因此减去顶栏高度。
const NARROW_COMPACT_TOP = 'calc(var(--np-top-capsule-bottom) + 14px - var(--np-top-bar-height))';
// 控件、标题、歌词与播放时的大封面都向内缩进到同一边缘。
const NARROW_PROGRESS_INSET = 0.044;
const NARROW_COVER_MAX_CQW = (1 - 2 * NARROW_PROGRESS_INSET) * 100;
const NARROW_GUTTER = 'clamp(1rem, 5vw, 2rem)';
const NARROW_PROGRESS_EDGE = `calc(${NARROW_GUTTER} + (100% - 2 * ${NARROW_GUTTER}) * ${NARROW_PROGRESS_INSET})`;
const narrowControlsReveal = {
  shift: { duration: 0.4, ease: [0.2, 0.73, 0.38, 1] },
  fade: { duration: 0.36, ease: [0.22, 0.61, 0.36, 1] },
} satisfies Record<keyof NarrowControlsMotion, Transition>;
const narrowControlsHide = {
  shift: { duration: 0.2, ease: [0.3, 0.24, 0.65, 0.92] },
  fade: { duration: 0.2, ease: [0.22, 0.61, 0.36, 1] },
} satisfies Record<keyof NarrowControlsMotion, Transition>;

interface BaseLayoutProps {
  metadata: SongMetadata | null;
  artwork: CoverArtwork;
  playVideo: boolean;
  coverScale: number;
  isPlaying: boolean;
  isShuffling: boolean;
  toggleShuffle: () => void;
  playPrev: () => void;
  togglePlay: () => void;
  playNext: () => void;
  toggleRepeat: () => void;
  repeatMode: 'off' | 'all' | 'one';
  handleSeekChange: (value: number) => void;
  handleSeekStart: () => void;
  handleSeekEnd: () => void;
  marqueeResetToken: number;
  onClose: () => void;
  toggleFavorite: (song: SongMetadata) => Promise<void>;
  isQueueOpen: boolean;
  isLyricsOpen: boolean;
  isLyricsSelected: boolean;
  queueMounted: boolean;
  lyricsMounted: boolean;
  panelFlipTarget: SidePanel | null;
  isPanelFlipping: boolean;
  queueScrollToTopSignal: number;
  lyricsDocument: LyricsDocument | null;
  lyricsPath: string | null;
  lyricsStatus: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  seek: (time: number) => void;
  handleToggleLyrics: () => void;
  handleToggleQueue: () => void;
}

export function NowPlayingNarrowLayout({
  metadata,
  artwork,
  playVideo,
  coverScale,
  isPlaying,
  isShuffling,
  toggleShuffle,
  playPrev,
  togglePlay,
  playNext,
  toggleRepeat,
  repeatMode,
  handleSeekChange,
  handleSeekStart,
  handleSeekEnd,
  marqueeResetToken,
  onClose,
  toggleFavorite,
  isQueueOpen,
  isLyricsOpen,
  isLyricsSelected,
  queueMounted,
  lyricsMounted,
  panelFlipTarget,
  isPanelFlipping,
  queueScrollToTopSignal,
  lyricsDocument,
  lyricsPath,
  lyricsStatus,
  seek,
  handleToggleLyrics,
  handleToggleQueue,
  narrowControlsVisible,
  narrowControlsRef,
  handleNarrowPanelScroll,
  handleNarrowControlsPointerEnter,
  handleNarrowControlsPointerMove,
  handleNarrowControlsPointerLeave,
  handleNarrowControlsFocus,
  handleNarrowControlsBlur,
}: BaseLayoutProps & {
  narrowControlsVisible: boolean;
  narrowControlsRef: RefObject<HTMLDivElement | null>;
  handleNarrowPanelScroll: (direction: 'up' | 'down', delta?: number) => void;
  handleNarrowControlsPointerEnter: () => void;
  handleNarrowControlsPointerMove: () => void;
  handleNarrowControlsPointerLeave: () => void;
  handleNarrowControlsFocus: (event: FocusEvent<HTMLDivElement>) => void;
  handleNarrowControlsBlur: (event: FocusEvent<HTMLDivElement>) => void;
}) {
  const isPanelOpen = isQueueOpen || isLyricsOpen;
  const coverAreaRef = useRef<HTMLDivElement>(null);
  const [coverArea, setCoverArea] = useState<{
    top: number;
    compactTop: number;
    width: number;
    height: number;
    layoutWidth: number;
    layoutTop: number;
    layoutHeight: number;
  }>();
  const rootRef = useRef<HTMLDivElement>(null);
  const compactHeaderRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const element = coverAreaRef.current;
    const root = rootRef.current;
    const compactHeader = compactHeaderRef.current;
    const layout = root?.parentElement;
    if (!element || !root || !compactHeader || !layout) return;
    const measure = () =>
      setCoverArea({
        top: element.offsetTop,
        compactTop: compactHeader.offsetTop,
        width: element.clientWidth,
        height: element.clientHeight,
        layoutWidth: root.clientWidth,
        layoutTop: layout.offsetTop,
        layoutHeight: root.clientHeight + layout.offsetTop,
      });
    // 首帧同步测量，避免切换到窄布局时封面晚一帧出现。
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    observer.observe(layout);
    return () => observer.disconnect();
  }, []);

  // 歌词与队列底部的遮罩从控件顶部开始；控件随窗口高度缩放，因此按实际高度同步。
  // offsetTop 不受控件隐藏时的位移影响。
  const panelViewportRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    const viewport = panelViewportRef.current;
    const controls = narrowControlsRef.current;
    if (!root || !viewport || !controls) return;
    const measure = () => {
      const clip = viewport.offsetTop + viewport.offsetHeight - controls.offsetTop + 14;
      root.style.setProperty('--np-controls-clip', `${clip}px`);
      root.style.setProperty('--np-controls-fade', `${clip + 56}px`);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(viewport);
    observer.observe(controls);
    return () => observer.disconnect();
  }, [narrowControlsRef]);

  // 控件位移与淡入用同一组动画值驱动控件和面板底部遮罩。
  const controlsShift = useMotionValue(narrowControlsVisible ? 0 : 1);
  const controlsFade = useMotionValue(narrowControlsVisible ? 1 : 0);
  const controlsMotion = useMemo(
    () => ({ shift: controlsShift, fade: controlsFade }),
    [controlsShift, controlsFade],
  );
  useEffect(() => {
    const transition = narrowControlsVisible ? narrowControlsReveal : narrowControlsHide;
    const shift = animate(controlsShift, narrowControlsVisible ? 0 : 1, transition.shift);
    const fade = animate(controlsFade, narrowControlsVisible ? 1 : 0, transition.fade);
    return () => {
      shift.stop();
      fade.stop();
    };
  }, [narrowControlsVisible, controlsShift, controlsFade]);

  // 窗口竖长时封面可展开为沉浸式，用竖版视频；展开面板后紧凑封面只显示静态图，不必换源。
  const immersiveCover = coverArea !== undefined && coverArea.layoutHeight > coverArea.layoutWidth;
  // 首次测量前不请求，避免先按方形下载一次。
  const videoSrc = useVideoCover(
    metadata,
    playVideo && coverArea !== undefined,
    immersiveCover ? 'portrait' : 'square',
  );
  let coverFrame: NowPlayingCoverFrame | undefined;
  if (coverArea) {
    const size = Math.min(coverArea.width * (1 - 2 * NARROW_PROGRESS_INSET), coverArea.height);
    coverFrame = isPanelOpen
      ? {
          x: coverArea.width * NARROW_PROGRESS_INSET,
          y: coverArea.compactTop,
          size: NARROW_COMPACT_COVER_SIZE,
          compact: true,
        }
      : {
          x: (coverArea.width - size) / 2,
          y: coverArea.top + (coverArea.height - size) / 2,
          size,
          compact: false,
          immersive: immersiveCover
            ? {
                x: (coverArea.width - coverArea.layoutWidth) / 2,
                y: -coverArea.layoutTop,
                width: coverArea.layoutWidth,
                height: coverArea.layoutTop + coverArea.top + coverArea.height + 20,
              }
            : undefined,
        };
  }

  const headerProps = { metadata, marqueeResetToken, onClose, toggleFavorite };

  // 布局包装层不建立独立堆叠上下文，让控制区直接与播放器背景混合。
  return (
    <div ref={rootRef} className="absolute inset-0">
      {/* 顶部留出紧凑封面行（封面高度 + 8px），左右与进度条对齐。 */}
      <div
        ref={panelViewportRef}
        data-narrow-panel-viewport
        className="absolute bottom-5"
        style={{
          top: `calc(${NARROW_COMPACT_TOP} + ${NARROW_COMPACT_COVER_SIZE + 8}px)`,
          left: NARROW_PROGRESS_EDGE,
          right: NARROW_PROGRESS_EDGE,
        }}
      >
        {/* 面板底部遮罩与控件共用同一组动画值，遮罩由控件的出现和消失带出。 */}
        <NarrowControlsMotionContext value={controlsMotion}>
          <NowPlayingQueuePanel
            variant="narrow"
            isQueueOpen={isQueueOpen}
            queueMounted={queueMounted}
            panelFlipTarget={panelFlipTarget}
            isPanelFlipping={isPanelFlipping}
            onClose={onClose}
            queueScrollToTopSignal={queueScrollToTopSignal}
            onUserScrollDirection={handleNarrowPanelScroll}
            narrowControlsVisible={narrowControlsVisible}
          />

          <NowPlayingLyricsPanel
            variant="narrow"
            isLyricsOpen={isLyricsOpen}
            isPlayerOpen={playVideo}
            lyricsMounted={lyricsMounted}
            panelFlipTarget={panelFlipTarget}
            isPanelFlipping={isPanelFlipping}
            lyricsDocument={lyricsDocument}
            lyricsPath={lyricsPath}
            lyricsStatus={lyricsStatus}
            onSeek={seek}
            onUserScrollDirection={handleNarrowPanelScroll}
            narrowControlsVisible={narrowControlsVisible}
          />
        </NarrowControlsMotionContext>
      </div>

      <div
        className="pointer-events-none absolute inset-0 flex flex-col px-[clamp(1rem,5vw,2rem)]"
        style={
          {
            paddingBottom: 'calc(clamp(1rem, 5vw, 2rem) - 12px)',
            containerType: 'size',
            // 封面达到最大尺寸后剩余的高度（0–68px），用于等量压缩控件与标题间距；耗尽后才缩小封面。
            // 245px / 68px 为最小 / 可压缩部分的控件与标题高度。
            '--np-fit': `clamp(0px, 100cqh - ${NARROW_COVER_MAX_CQW}cqw - 245px, 68px)`,
            // 进度条按住时粗细（常态 6px）与外扩，与标准布局同比例；滑块根节点保持 16px，不改动控件间距。
            '--np-progress-active-height': '14px',
            '--np-progress-drop': '4px',
            // 轨道宽 NARROW_COVER_MAX_CQW cqw，两侧时间随 1.05 倍缩放外扩其 2.5%。
            '--np-progress-grow': `calc(${NARROW_COVER_MAX_CQW}cqw * 0.025)`,
          } as CSSProperties
        }
      >
        <div className="relative flex flex-1 min-h-0 flex-col pt-1">
          <div ref={coverAreaRef} className="flex-1 min-h-0" />
          {coverFrame && (
            <NowPlayingCover
              metadata={metadata}
              artwork={artwork}
              coverScale={coverScale}
              isPlaying={isPlaying}
              videoSrc={videoSrc}
              playVideo={playVideo}
              frame={coverFrame}
            />
          )}

          <motion.div
            className={clsx(
              'shrink-0 px-[4.4cqw] mt-[calc(0.75rem+var(--np-fit)*0.118)] mb-[calc(0.5rem+var(--np-fit)*0.118)]',
              !isPanelOpen && 'pointer-events-auto',
            )}
            initial={false}
            animate={{ opacity: isPanelOpen ? 0 : 1 }}
            transition={
              isPanelOpen
                ? { duration: 0.12, ease: 'easeOut' }
                : { duration: 0.25, delay: 0.22, ease: 'easeOut' }
            }
            aria-hidden={isPanelOpen}
            inert={isPanelOpen}
          >
            <NowPlayingNarrowHeader {...headerProps} />
          </motion.div>

          <motion.div
            ref={compactHeaderRef}
            className={clsx(
              'absolute right-[4.4cqw] flex items-center',
              isPanelOpen && 'pointer-events-auto',
            )}
            style={{
              top: NARROW_COMPACT_TOP,
              left: `calc(4.4cqw + ${NARROW_COMPACT_COVER_SIZE + 12}px)`,
              height: NARROW_COMPACT_COVER_SIZE,
            }}
            initial={false}
            animate={{ opacity: isPanelOpen ? 1 : 0 }}
            transition={
              isPanelOpen
                ? { duration: 0.25, delay: 0.2, ease: 'easeOut' }
                : { duration: 0.12, ease: 'easeOut' }
            }
            aria-hidden={!isPanelOpen}
            inert={!isPanelOpen}
          >
            <div className="min-w-0 flex-1">
              <NowPlayingNarrowHeader {...headerProps} compact />
            </div>
          </motion.div>
        </div>

        <div ref={narrowControlsRef} className="relative shrink-0">
          <motion.div
            className="relative flex flex-col px-[4.4cqw] gap-[calc(0.5rem+var(--np-fit)*0.118)]"
            onPointerEnter={handleNarrowControlsPointerEnter}
            onPointerMove={handleNarrowControlsPointerMove}
            onPointerLeave={handleNarrowControlsPointerLeave}
            onFocus={handleNarrowControlsFocus}
            onBlur={handleNarrowControlsBlur}
            // 用 --glass-fade 逐层淡化而非整体 opacity，否则胶囊的玻璃在过渡中会失去背景变黑。
            data-glass-fade-group
            // --np-controls-shift：0 显示、1 隐藏，各行按它分别下沉，越靠上的行位移越大，出现和消失时
            // 行间距随之张合。位移放在各行自带混合的元素上用 translate 完成：整组 transform 会把加亮混合
            // 隔在新的堆叠上下文中；而用 top 移动只能按整像素落位，减速尾段各行逐像素错开跳动。
            style={
              {
                '--glass-fade': controlsMotion.fade,
                '--np-controls-shift': controlsMotion.shift,
                pointerEvents: narrowControlsVisible ? 'auto' : 'none',
              } as MotionStyle
            }
          >
            {/* 覆盖控件间的空隙，阻止点击穿透；单独分层以保留控件与背景的混合。 */}
            <div aria-hidden="true" className="absolute inset-0 z-20" />
            <NowPlayingNarrowBottomControls
              metadata={metadata}
              handleSeekChange={handleSeekChange}
              handleSeekStart={handleSeekStart}
              handleSeekEnd={handleSeekEnd}
              isShuffling={isShuffling}
              toggleShuffle={toggleShuffle}
              playPrev={playPrev}
              togglePlay={togglePlay}
              isPlaying={isPlaying}
              playNext={playNext}
              toggleRepeat={toggleRepeat}
              repeatMode={repeatMode}
            />
            <div className="relative z-30 flex items-center justify-end mt-2 translate-y-[calc(var(--np-controls-shift,0)*36px)]">
              <NowPlayingPanelToggles
                className="relative"
                isLyricsOpen={isLyricsSelected}
                isQueueOpen={isQueueOpen}
                hasLyrics={
                  (lyricsStatus !== 'empty' && lyricsStatus !== 'error') || isLyricsSelected
                }
                lyricsDocument={lyricsDocument}
                onToggleLyrics={handleToggleLyrics}
                onToggleQueue={handleToggleQueue}
              />
            </div>
          </motion.div>
        </div>
      </div>
    </div>
  );
}

export function NowPlayingStandardLayout({
  metadata,
  artwork,
  playVideo,
  coverScale,
  isPlaying,
  isShuffling,
  toggleShuffle,
  playPrev,
  togglePlay,
  playNext,
  toggleRepeat,
  repeatMode,
  handleSeekChange,
  handleSeekStart,
  handleSeekEnd,
  marqueeResetToken,
  onClose,
  toggleFavorite,
  isQueueOpen,
  isLyricsOpen,
  isLyricsSelected,
  queueMounted,
  lyricsMounted,
  panelFlipTarget,
  isPanelFlipping,
  queueScrollToTopSignal,
  lyricsDocument,
  lyricsPath,
  lyricsStatus,
  seek,
  handleToggleLyrics,
  handleToggleQueue,
  coverRef,
  coverShellRef,
  controlsRef,
}: BaseLayoutProps & {
  coverRef: RefObject<HTMLDivElement | null>;
  coverShellRef: RefObject<HTMLDivElement | null>;
  controlsRef: RefObject<HTMLDivElement | null>;
}) {
  const videoSrc = useVideoCover(metadata, playVideo, 'square');
  // 布局包装层不建立独立堆叠上下文，让控制区直接与播放器背景混合。
  return (
    <div className="now-playing-standard-layout absolute inset-0 flex w-full min-h-0 px-[clamp(1rem,3vw,2rem)] py-(--np-top-bar-height)">
      <div
        className={clsx(
          'relative flex flex-col items-center justify-center mr-auto',
          'transition-[width,padding-left,padding-right] duration-500 ease-[0.32,0.72,0,1]',
          isQueueOpen || isLyricsOpen
            ? 'w-[49%] pr-[clamp(0.5rem,1.5vw,1rem)]'
            : 'w-full px-[clamp(1rem,4vw,3rem)]',
        )}
      >
        <div className="grid w-full h-full max-w-(--np-cover-size) grid-rows-[minmax(0,var(--np-cover-size))_auto] content-center justify-items-center gap-[calc(var(--np-control-base)*0.047)] mx-auto">
          <div className="min-h-0 flex items-center justify-center w-full h-full @container-size">
            <div ref={coverShellRef} className="relative size-[min(100cqw,100cqh)] shrink-0">
              <NowPlayingCover
                metadata={metadata}
                artwork={artwork}
                coverScale={coverScale}
                isPlaying={isPlaying}
                videoSrc={videoSrc}
                playVideo={playVideo}
                coverRef={coverRef}
              />
            </div>
          </div>

          <NowPlayingControlsSection
            controlsRef={controlsRef}
            metadata={metadata}
            marqueeResetToken={marqueeResetToken}
            onClose={onClose}
            toggleFavorite={toggleFavorite}
            handleSeekChange={handleSeekChange}
            handleSeekStart={handleSeekStart}
            handleSeekEnd={handleSeekEnd}
            isShuffling={isShuffling}
            toggleShuffle={toggleShuffle}
            playPrev={playPrev}
            togglePlay={togglePlay}
            isPlaying={isPlaying}
            playNext={playNext}
            toggleRepeat={toggleRepeat}
            repeatMode={repeatMode}
          />
        </div>
      </div>

      <NowPlayingQueuePanel
        isQueueOpen={isQueueOpen}
        queueMounted={queueMounted}
        panelFlipTarget={panelFlipTarget}
        isPanelFlipping={isPanelFlipping}
        onClose={onClose}
        queueScrollToTopSignal={queueScrollToTopSignal}
      />

      <NowPlayingLyricsPanel
        coverShellRef={coverShellRef}
        isLyricsOpen={isLyricsOpen}
        isPlayerOpen={playVideo}
        lyricsMounted={lyricsMounted}
        panelFlipTarget={panelFlipTarget}
        isPanelFlipping={isPanelFlipping}
        lyricsDocument={lyricsDocument}
        lyricsPath={lyricsPath}
        lyricsStatus={lyricsStatus}
        onSeek={seek}
      />

      <NowPlayingPanelToggles
        className="absolute right-[calc(var(--np-toggle)*0.5)] bottom-[calc(var(--np-toggle)*0.6)] z-30"
        isLyricsOpen={isLyricsSelected}
        isQueueOpen={isQueueOpen}
        hasLyrics={(lyricsStatus !== 'empty' && lyricsStatus !== 'error') || isLyricsSelected}
        lyricsDocument={lyricsDocument}
        onToggleLyrics={handleToggleLyrics}
        onToggleQueue={handleToggleQueue}
      />
    </div>
  );
}
