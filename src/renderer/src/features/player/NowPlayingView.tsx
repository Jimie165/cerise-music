import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';

import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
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
import { NARROW_CONTENT_WIDTH } from '@/utils/sidebarLayout';

export default function NowPlayingView({
  onClose,
  onOpened,
  onClosed,
  isOpen,
  mainContentWidth,
}: {
  onClose: () => void;
  onOpened: () => void;
  onClosed: () => void;
  isOpen: boolean;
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
  const push = useNavigationStore((state) => state.push);
  const { playNext, playPrev, seek, setVolume, togglePlayback, toggleShuffle } =
    usePlaybackActions();
  const { playerEffectMode, reactiveBackgroundEnabled } = useTheme();
  const pulseRef = usePulseLevel(
    isOpen && isPlaying && playerEffectMode === 'animation' && reactiveBackgroundEnabled,
  );

  const [marqueeResetToken, setMarqueeResetToken] = useState(0);
  const isNarrowLayout = mainContentWidth < NARROW_CONTENT_WIDTH;
  const isNarrowPanelLayout = isNarrowLayout && (isQueueOpen || isLyricsOpen);
  const coverScale = isPlaying ? 1 : 0.85;
  // Load on first open, then reuse the paused renderer instead of recreating WebGL on every open.
  const [resourcesMounted, setResourcesMounted] = useState(false);
  if (isOpen && !resourcesMounted) setResourcesMounted(true);
  const visibleMetadata = resourcesMounted ? metadata : null;
  const bgImageSrc = useCoverBackground(visibleMetadata);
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
  } = useNarrowPanelControls({
    isOpen,
    isNarrowPanelLayout,
    isQueueOpen,
    isLyricsOpen,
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
    lyricsStatus,
    isNarrowLayout,
    onBeforeNarrowClose: handleBeforeNarrowClose,
  });

  const {
    displayVolume,
    handleSeekChange,
    handleSeekStart,
    handleSeekEnd,
    handleVolumeChange,
    handleVolumeSeekStart,
    handleVolumeSeekEnd,
  } = useImmersivePlaybackControls({
    volume,
    setVolume,
    setPlaybackTime,
    seek,
    onNarrowActivity: handleNarrowActivity,
  });

  const { isFullscreen, toggleFullscreen } = usePlayerFullscreen(isOpen);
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
    bgImageSrc,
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
    localVolume: displayVolume,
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
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: '100%' }}
      animate={{
        opacity: isOpen ? 1 : 0,
        y: isOpen ? 0 : '100%',
        pointerEvents: isOpen ? 'auto' : 'none',
      }}
      transition={{ duration: 0.4, ease: [0.32, 0.72, 0, 1] }}
      onAnimationComplete={() => {
        if (isOpen) onOpened();
        else onClosed();
      }}
      style={{ willChange: isOpen ? 'transform, opacity' : 'auto', backfaceVisibility: 'hidden' }}
      className="absolute inset-0 z-200 flex flex-col overflow-hidden bg-neutral-900"
      onPointerDown={handleNarrowPointerMove}
      data-now-playing-root
      onPointerMove={handleNarrowPointerMove}
      onPointerUp={handleNarrowPointerMove}
      onPointerCancel={handleNarrowPointerMove}
    >
      <PlayerBackground
        src={bgImageSrc}
        active={isOpen}
        variant={playerEffectMode === 'animation' ? 'fluid' : 'isolation'}
        pulseRef={pulseRef}
      />

      <NowPlayingTopBar
        isFullscreen={isFullscreen}
        onClose={onClose}
        toggleFullscreen={() => {
          void toggleFullscreen().catch(console.error);
        }}
      />

      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        {isNarrowLayout ? (
          <NowPlayingNarrowLayout
            {...layoutProps}
            narrowControlsVisible={narrowControlsVisible}
            narrowControlsRef={narrowControlsRef}
            handleNarrowPanelScroll={handleNarrowPanelScroll}
            handleNarrowControlsPointerEnter={handleNarrowControlsPointerEnter}
            handleNarrowControlsPointerMove={handleNarrowControlsPointerMove}
            handleNarrowControlsPointerLeave={handleNarrowControlsPointerLeave}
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
