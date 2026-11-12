import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import clsx from 'clsx';
import { motion } from 'framer-motion';
import type { SongMetadata, LyricsDocument } from '@/types';
import type { ViewState } from '@/store/useNavigationStore';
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

const NARROW_COMPACT_COVER_SIZE = 56;
// 控件、标题、歌词与播放时的大封面都向内缩进到同一边缘。
const NARROW_PROGRESS_INSET = 0.044;
const NARROW_COVER_MAX_CQW = (1 - 2 * NARROW_PROGRESS_INSET) * 100;
const NARROW_GUTTER = 'clamp(1rem, 5vw, 2rem)';
// 宽布局播放控件按窗口尺寸估算的封面宽度缩放，不读取封面实际尺寸：封面高度受控件高度影响，
// 两者互相依赖会让控件在缩放窗口时持续变化。估算值取打开面板时的左栏内宽、扣除控件后的剩余高度
// 与 400px 上限中的最小值；不随面板开关变化，避免切换面板时控件跳变。
const CONTROL_BASE = 'min(41vw - 42px, 75.2vh - 235px, 400px)';
const NARROW_PROGRESS_EDGE = `calc(${NARROW_GUTTER} + (100% - 2 * ${NARROW_GUTTER}) * ${NARROW_PROGRESS_INSET})`;

interface BaseLayoutProps {
  metadata: SongMetadata | null;
  bgImageSrc: string | null;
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
  localVolume: number;
  handleVolumeChange: (value: number) => void;
  handleVolumeSeekStart: () => void;
  handleVolumeSeekEnd: () => void;
  marqueeResetToken: number;
  onClose: () => void;
  push: (entry: ViewState) => void;
  toggleFavorite: (song: SongMetadata) => Promise<void>;
  isQueueOpen: boolean;
  isLyricsOpen: boolean;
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
  bgImageSrc,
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
  localVolume,
  handleVolumeChange,
  handleVolumeSeekStart,
  handleVolumeSeekEnd,
  marqueeResetToken,
  onClose,
  push,
  toggleFavorite,
  isQueueOpen,
  isLyricsOpen,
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
}: BaseLayoutProps & {
  narrowControlsVisible: boolean;
  narrowControlsRef: RefObject<HTMLDivElement | null>;
  handleNarrowPanelScroll: (direction: 'up' | 'down', delta?: number) => void;
  handleNarrowControlsPointerEnter: () => void;
  handleNarrowControlsPointerMove: () => void;
  handleNarrowControlsPointerLeave: () => void;
}) {
  const isPanelOpen = isQueueOpen || isLyricsOpen;
  const coverAreaRef = useRef<HTMLDivElement>(null);
  const [coverArea, setCoverArea] = useState<{ top: number; width: number; height: number }>();

  useLayoutEffect(() => {
    const element = coverAreaRef.current;
    if (!element) return;
    const measure = () =>
      setCoverArea({
        top: element.offsetTop,
        width: element.clientWidth,
        height: element.clientHeight,
      });
    // 首帧同步测量，避免切换到窄布局时封面晚一帧出现。
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // 歌词与队列底部的遮罩从控件顶部开始；控件随窗口高度缩放，因此按实际高度同步。
  // offsetTop 不受控件隐藏时的位移影响。
  const rootRef = useRef<HTMLDivElement>(null);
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

  let coverFrame: NowPlayingCoverFrame | undefined;
  if (coverArea) {
    const size = Math.min(coverArea.width * (1 - 2 * NARROW_PROGRESS_INSET), coverArea.height);
    coverFrame = isPanelOpen
      ? {
          x: coverArea.width * NARROW_PROGRESS_INSET,
          y: coverArea.top,
          size: NARROW_COMPACT_COVER_SIZE,
          compact: true,
        }
      : {
          x: (coverArea.width - size) / 2,
          y: coverArea.top + (coverArea.height - size) / 2,
          size,
          compact: false,
        };
  }

  const headerProps = { metadata, marqueeResetToken, onClose, push, toggleFavorite };

  // 布局包装层不建立独立堆叠上下文，让控制区直接与播放器背景混合。
  return (
    <div ref={rootRef} className="absolute inset-0">
      {/* 顶部与紧凑封面行（pt-1 + 56px + 8px）对齐，左右与进度条对齐。 */}
      <div
        ref={panelViewportRef}
        data-narrow-panel-viewport
        className="absolute top-[68px] bottom-5"
        style={{ left: NARROW_PROGRESS_EDGE, right: NARROW_PROGRESS_EDGE }}
      >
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
          } as CSSProperties
        }
      >
        <div className="relative flex flex-1 min-h-0 flex-col pt-1">
          <div ref={coverAreaRef} className="flex-1 min-h-0" />
          {coverFrame && (
            <NowPlayingCover
              metadata={metadata}
              bgImageSrc={bgImageSrc}
              coverScale={coverScale}
              isPlaying={isPlaying}
              frame={coverFrame}
            />
          )}

          <motion.div
            className={clsx(
              'shrink-0 px-[4.4cqw] mt-[calc(0.75rem_+_var(--np-fit)_*_0.118)] mb-[calc(0.5rem_+_var(--np-fit)_*_0.118)]',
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
            className={clsx(
              'absolute top-1 left-[calc(4.4cqw_+_68px)] right-[4.4cqw] h-14 flex items-center',
              isPanelOpen && 'pointer-events-auto',
            )}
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
              <NowPlayingNarrowHeader {...headerProps} />
            </div>
          </motion.div>
        </div>

        <motion.div
          ref={narrowControlsRef}
          className="relative shrink-0 flex flex-col px-[4.4cqw] gap-[calc(0.5rem_+_var(--np-fit)_*_0.118)]"
          onPointerEnter={handleNarrowControlsPointerEnter}
          onPointerMove={handleNarrowControlsPointerMove}
          onPointerLeave={handleNarrowControlsPointerLeave}
          // 用 --glass-fade 逐层淡化而非整体 opacity，否则胶囊的玻璃在过渡中会失去背景变黑。
          data-glass-fade-group
          initial={false}
          animate={{
            '--glass-fade': narrowControlsVisible ? 1 : 0,
            y: narrowControlsVisible ? 0 : 28,
            pointerEvents: narrowControlsVisible ? 'auto' : 'none',
          }}
          transition={{ duration: 0.22, ease: 'easeOut' }}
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
            localVolume={localVolume}
            handleVolumeChange={handleVolumeChange}
            handleVolumeSeekStart={handleVolumeSeekStart}
            handleVolumeSeekEnd={handleVolumeSeekEnd}
          />
          <div className="relative z-30 flex items-center justify-end mt-2">
            <NowPlayingPanelToggles
              className="relative"
              isLyricsOpen={isLyricsOpen}
              isQueueOpen={isQueueOpen}
              hasLyrics={(lyricsStatus !== 'empty' && lyricsStatus !== 'error') || isLyricsOpen}
              lyricsDocument={lyricsDocument}
              onToggleLyrics={handleToggleLyrics}
              onToggleQueue={handleToggleQueue}
            />
          </div>
        </motion.div>
      </div>
    </div>
  );
}

export function NowPlayingStandardLayout({
  metadata,
  bgImageSrc,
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
  localVolume,
  handleVolumeChange,
  handleVolumeSeekStart,
  handleVolumeSeekEnd,
  marqueeResetToken,
  onClose,
  push,
  toggleFavorite,
  isQueueOpen,
  isLyricsOpen,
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
  // 布局包装层不建立独立堆叠上下文，让控制区直接与播放器背景混合。
  return (
    <div className="absolute inset-0 flex w-full min-h-0 px-[clamp(1rem,3vw,2rem)] pb-[clamp(3.5rem,6vw,5rem)]">
      <div
        style={{ '--np-control-base': CONTROL_BASE } as CSSProperties}
        className={clsx(
          'relative flex flex-col items-center justify-center mr-auto',
          'transition-[width,padding-left,padding-right] duration-500 ease-[0.32,0.72,0,1]',
          isQueueOpen || isLyricsOpen
            ? 'w-[41%] pr-[clamp(0.5rem,1.5vw,1rem)]'
            : 'w-full px-[clamp(1rem,4vw,3rem)]',
        )}
      >
        <div className="w-full h-full max-w-125 flex flex-col gap-8 justify-center items-center mx-auto">
          <div className="flex-1 min-h-0 flex items-center justify-center w-full">
            <div
              ref={coverShellRef}
              className="relative aspect-square h-auto w-auto max-h-full max-w-full shrink-0"
            >
              <img
                src="data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSIxMDAwIiBoZWlnaHQ9IjEwMDAiPjwvc3ZnPg=="
                alt=""
                className="invisible block h-auto w-auto max-w-full max-h-full pointer-events-none"
              />
              <NowPlayingCover
                metadata={metadata}
                bgImageSrc={bgImageSrc}
                coverScale={coverScale}
                isPlaying={isPlaying}
                coverRef={coverRef}
              />
            </div>
          </div>

          <NowPlayingControlsSection
            controlsRef={controlsRef}
            metadata={metadata}
            marqueeResetToken={marqueeResetToken}
            onClose={onClose}
            push={push}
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
            localVolume={localVolume}
            handleVolumeChange={handleVolumeChange}
            handleVolumeSeekStart={handleVolumeSeekStart}
            handleVolumeSeekEnd={handleVolumeSeekEnd}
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
        isLyricsOpen={isLyricsOpen}
        isQueueOpen={isQueueOpen}
        hasLyrics={(lyricsStatus !== 'empty' && lyricsStatus !== 'error') || isLyricsOpen}
        lyricsDocument={lyricsDocument}
        onToggleLyrics={handleToggleLyrics}
        onToggleQueue={handleToggleQueue}
      />
    </div>
  );
}
