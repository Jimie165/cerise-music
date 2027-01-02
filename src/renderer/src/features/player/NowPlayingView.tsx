import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import type { AppMenuCommand } from '@shared/desktop-api';

import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useTheme } from '@/hooks/useTheme';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';

import { PlayerBackground } from '@/features/player/now-playing/background/PlayerBackground';
import NowPlayingTopBar from '@/features/player/now-playing/toolbar/NowPlayingTopBar';
import {
  NowPlayingNarrowLayout,
  NowPlayingStandardLayout,
} from '@/features/player/now-playing/layouts/NowPlayingLayouts';
import { useNowPlayingPanels } from '@/features/player/now-playing/hooks/useNowPlayingPanels';
import { useCoverBackground } from '@/features/player/now-playing/hooks/useCoverBackground';
import { usePlayerFullscreen } from '@/features/player/hooks/usePlayerFullscreen';
import { useImmersivePlaybackControls } from '@/features/player/now-playing/hooks/useImmersivePlaybackControls';
import { useNarrowPanelControls } from '@/features/player/now-playing/hooks/useNarrowPanelControls';
import { usePulseLevel } from '@/features/player/now-playing/hooks/usePulseLevel';
import { getShortcut, hasOpenOverlay } from '@/utils/keyboardShortcuts';
import { isMac } from '@/utils/platform';
import { NARROW_CONTENT_WIDTH } from '@/utils/sidebarLayout';

export default function NowPlayingView({
  onClose,
  onOpened,
  onClosed,
  isOpen,
  isCovering,
  mainContentWidth,
}: {
  onClose: () => void;
  onOpened: () => void;
  onClosed: () => void;
  isOpen: boolean;
  isCovering: boolean;
  mainContentWidth: number;
}) {
  const metadata = usePlayerStore((state) => state.metadata);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isShuffling = usePlayerStore((state) => state.isShuffling);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const toggleRepeat = usePlayerStore((state) => state.toggleRepeat);
  const volume = usePlayerStore((state) => state.volume);
  const isQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const isLyricsOpen = usePlayerStore((state) => state.isLyricsOpen);
  const lyricsDocument = usePlayerStore((state) => state.lyricsDocument);
  const lyricsStatus = usePlayerStore((state) => state.lyricsStatus);
  const lyricsPath = usePlayerStore((state) => state.lyricsPath);
  const setPlaybackTime = usePlayerStore((state) => state.setPlaybackTime);
  const requestLyricsForPath = usePlayerStore((state) => state.requestLyricsForPath);

  const toggleFavorite = useLibraryStore((state) => state.toggleFavorite);
  const { playNext, playPrev, seek, setVolume, togglePlayback, toggleShuffle } =
    usePlaybackActions();
  const { playerEffectMode, reactiveBackgroundEnabled } = useTheme();
  const pulseRef = usePulseLevel(
    isOpen && isPlaying && playerEffectMode === 'animation' && reactiveBackgroundEnabled,
  );

  const [marqueeResetToken, setMarqueeResetToken] = useState(0);
  const isNarrowLayout = mainContentWidth < NARROW_CONTENT_WIDTH;
  // 歌词按钮保持选中时，切到无歌词歌曲只隐藏面板，切回有歌词歌曲后自动展开。
  const isLyricsPanelOpen = isLyricsOpen && lyricsStatus !== 'empty' && lyricsStatus !== 'error';
  const isNarrowPanelLayout = isNarrowLayout && (isQueueOpen || isLyricsPanelOpen);
  const coverScale = isPlaying ? 1 : isNarrowLayout ? 0.85 : 0.73;
  // Load on first open, then reuse the paused renderer instead of recreating WebGL on every open.
  const [resourcesMounted, setResourcesMounted] = useState(false);
  if (isOpen && !resourcesMounted) setResourcesMounted(true);
  const visibleMetadata = resourcesMounted ? metadata : null;
  const artwork = useCoverBackground(visibleMetadata, isOpen);
  const coverRef = useRef<HTMLDivElement>(null);
  const coverShellRef = useRef<HTMLDivElement>(null);
  const controlsRef = useRef<HTMLDivElement>(null);

  const {
    narrowControlsVisible,
    narrowControlsRef,
    revealNarrowControls,
    handleNarrowPanelScroll,
    handleNarrowActivity,
    handleNarrowPointerMove,
    handleNarrowControlsPointerEnter,
    handleNarrowControlsPointerMove,
    handleNarrowControlsPointerLeave,
    handleNarrowControlsFocus,
    handleNarrowControlsBlur,
  } = useNarrowPanelControls({
    isOpen,
    isNarrowPanelLayout,
    isQueueOpen,
    isLyricsOpen: isLyricsPanelOpen,
  });
  const handleBeforeNarrowClose = useCallback(() => {
    revealNarrowControls(false);
  }, [revealNarrowControls]);

  const {
    queueMounted,
    queueScrollToTopSignal,
    lyricsMounted,
    panelFlipTarget,
    isPanelFlipping,
    handleToggleQueue,
    handleToggleLyrics,
  } = useNowPlayingPanels({
    isOpen,
    isQueueOpen,
    isLyricsOpen,
    isLyricsPanelOpen,
    isNarrowLayout,
    onBeforeNarrowClose: handleBeforeNarrowClose,
  });

  // The main process keeps these messages for its crash log.
  useEffect(() => {
    const { gpuLyricsEnabled, lyricFloatMode, lyricLineBlendEnabled } = useThemeStore.getState();
    const state = {
      isOpen,
      isLyricsPanelOpen,
      isQueueOpen,
      isPlaying,
      isNarrowLayout,
      playerEffectMode,
      gpuLyricsEnabled,
      lyricFloatMode,
      lyricLineBlendEnabled,
      lyricsStatus,
      path: metadata?.path,
    };
    console.debug('[now-playing]', JSON.stringify(state));
  }, [
    isOpen,
    isLyricsPanelOpen,
    isQueueOpen,
    isPlaying,
    isNarrowLayout,
    playerEffectMode,
    lyricsStatus,
    metadata?.path,
  ]);

  const { handleSeekChange, handleSeekStart, handleSeekEnd, handleVolumeChange } =
    useImmersivePlaybackControls({
      setVolume,
      setPlaybackTime,
      seek,
      onNarrowActivity: handleNarrowActivity,
    });

  const { isFullscreen, toggleFullscreen } = usePlayerFullscreen(isOpen);
  // 从主界面按全屏快捷键时，等播放页完全展开再进入全屏。
  const fullscreenAfterOpenRef = useRef(false);
  const handleShortcut = useEffectEvent((event: KeyboardEvent) => {
    const actions: Record<string, (() => void) | false> = {
      F11: () => {
        if (!isOpen) {
          fullscreenAfterOpenRef.current = true;
          window.dispatchEvent(new Event('open-fullscreen-player'));
        } else if (fullscreenAfterOpenRef.current) {
          fullscreenAfterOpenRef.current = false;
        } else {
          void toggleFullscreen();
        }
      },
      // 与歌词按钮相同：没有歌词时只能取消选中。
      'Ctrl+Shift+L':
        isOpen &&
        (isLyricsOpen || (lyricsStatus !== 'empty' && lyricsStatus !== 'error')) &&
        handleToggleLyrics,
      'Ctrl+Shift+U': isOpen && handleToggleQueue,
    };
    const action = actions[getShortcut(event) ?? ''];
    if (!action || hasOpenOverlay()) return;
    event.preventDefault();
    event.stopPropagation();
    if (!event.repeat) action();
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => handleShortcut(event);
    window.addEventListener('keydown', listener, { capture: true });
    return () => window.removeEventListener('keydown', listener, { capture: true });
  }, []);
  const handleMenuCommand = useEffectEvent((command: AppMenuCommand) => {
    if (!isOpen || hasOpenOverlay()) return;
    if (command === 'toggle-queue') handleToggleQueue();
    if (command === 'toggle-lyrics') handleToggleLyrics();
  });
  useEffect(() => (isMac ? window.cerise.menu.onCommand(handleMenuCommand) : undefined), []);
  const handlePlayPrev = useCallback(() => {
    void playPrev(usePlayerStore.getState().currentTime);
  }, [playPrev]);

  useEffect(() => {
    if (!isOpen) return;
    const frame = requestAnimationFrame(() => setMarqueeResetToken((v) => v + 1));
    return () => cancelAnimationFrame(frame);
  }, [isOpen]);

  useEffect(() => {
    if (metadata?.path && metadata.path !== lyricsPath) {
      void requestLyricsForPath(metadata.path).catch(console.error);
    }
    if (!metadata?.path && lyricsPath !== null) {
      void requestLyricsForPath(undefined).catch(console.error);
    }
  }, [metadata?.path, lyricsPath, requestLyricsForPath]);

  // 在绘制前同步控件宽度，宽窄切换和缩放窗口时进度条始终与封面对齐。
  useLayoutEffect(() => {
    const coverShell = coverShellRef.current;
    const controls = controlsRef.current;
    if (!isOpen || isNarrowLayout || !coverShell || !controls) return;

    const updateWidth = () => {
      controls.style.width = `${coverShell.getBoundingClientRect().width}px`;
    };
    updateWidth();
    const observer = new ResizeObserver(updateWidth);
    observer.observe(coverShell);
    return () => observer.disconnect();
  }, [isOpen, isNarrowLayout]);

  const layoutProps = {
    metadata: visibleMetadata,
    artwork,
    playVideo: isOpen,
    coverScale,
    isPlaying,
    isShuffling,
    toggleShuffle,
    playPrev: handlePlayPrev,
    togglePlay: () => void togglePlayback(),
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
    isLyricsOpen: isLyricsPanelOpen,
    isLyricsSelected: isLyricsOpen,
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
  };

  return (
    <motion.div
      // 关闭时仍在窗口下方，Tab 选中其中的按钮会把它滚进画面。
      inert={!isOpen}
      initial={{ y: '100%' }}
      animate={{
        y: isOpen ? 0 : '100%',
        pointerEvents: isOpen ? 'auto' : 'none',
      }}
      transition={{ duration: 0.29, ease: [0.42, 0, 0.58, 1] }}
      onAnimationComplete={() => {
        if (isOpen) onOpened();
        else onClosed();
        if (isOpen && fullscreenAfterOpenRef.current) void toggleFullscreen();
        fullscreenAfterOpenRef.current = false;
      }}
      style={{ willChange: isOpen ? 'transform' : 'auto', backfaceVisibility: 'hidden' }}
      className="absolute inset-0 z-200 flex flex-col overflow-clip bg-neutral-900"
      onPointerDown={handleNarrowPointerMove}
      data-now-playing-root
      data-narrow={isNarrowLayout ? '' : undefined}
      onPointerMove={handleNarrowPointerMove}
      onPointerUp={handleNarrowPointerMove}
      onPointerCancel={handleNarrowPointerMove}
    >
      <PlayerBackground
        src={artwork.src}
        active={isOpen}
        releaseBuffer={!isCovering}
        variant={playerEffectMode === 'animation' ? 'fluid' : 'rotating-artwork'}
        pulseRef={pulseRef}
      />

      <NowPlayingTopBar
        isOpen={isOpen}
        isFullscreen={isFullscreen}
        volume={volume}
        onVolumeChange={handleVolumeChange}
        compactVolume={isNarrowLayout}
        controlsVisible={narrowControlsVisible}
        onClose={onClose}
        toggleFullscreen={() => {
          void toggleFullscreen().catch(console.error);
        }}
      />

      <div
        className={
          isNarrowLayout
            ? 'relative flex-1 min-h-0 w-full'
            : 'absolute inset-0 w-full overflow-hidden'
        }
      >
        {isNarrowLayout ? (
          <NowPlayingNarrowLayout
            {...layoutProps}
            narrowControlsVisible={narrowControlsVisible}
            narrowControlsRef={narrowControlsRef}
            handleNarrowPanelScroll={handleNarrowPanelScroll}
            handleNarrowControlsPointerEnter={handleNarrowControlsPointerEnter}
            handleNarrowControlsPointerMove={handleNarrowControlsPointerMove}
            handleNarrowControlsPointerLeave={handleNarrowControlsPointerLeave}
            handleNarrowControlsFocus={handleNarrowControlsFocus}
            handleNarrowControlsBlur={handleNarrowControlsBlur}
          />
        ) : (
          <NowPlayingStandardLayout
            {...layoutProps}
            coverRef={coverRef}
            coverShellRef={coverShellRef}
            controlsRef={controlsRef}
          />
        )}
      </div>
    </motion.div>
  );
}
