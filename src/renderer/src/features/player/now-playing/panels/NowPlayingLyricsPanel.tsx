import { sideLyricsPanelMaskStyle } from '@/features/player/now-playing/shared/panelMask';
import clsx from 'clsx';
import type { RefObject } from 'react';
import { motion } from 'framer-motion';
import { useTheme } from '@/hooks/useTheme';
import AnimatedLyricsPanel from '@/features/player/lyrics/AnimatedLyricsPanel';
import LyricsPanel from '@/features/player/lyrics/LyricsPanel';
import PlainLyricsPanel from '@/features/player/lyrics/PlainLyricsPanel';
import type { LyricsDocument } from '@/types';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { LyricsPanelProps } from '@/features/player/lyrics/types';
import { usePanelMotion, type PanelFlipIn } from '@/features/player/now-playing/panels/panelMotion';

// 从队列切换过来时：歌词从下方滚动上来并淡入。
const LYRICS_FLIP_IN: PanelFlipIn = {
  y: 160,
  blur: 4,
  transition: {
    // 起点是瞬间跳过去的，不能继承这次跳变的速度。
    y: { type: 'spring', stiffness: 110, damping: 21, velocity: 0, delay: 0.1 },
    opacity: { duration: 0.35, ease: 'easeOut', delay: 0.1 },
    filter: { duration: 0.35, ease: 'easeOut', delay: 0.1 },
  },
};

interface NowPlayingLyricsPanelProps {
  variant?: 'side' | 'narrow';
  coverShellRef?: RefObject<HTMLDivElement | null>;
  isLyricsOpen: boolean;
  isPlayerOpen: boolean;
  lyricsMounted: boolean;
  panelFlipTarget: 'queue' | 'lyrics' | null;
  isPanelFlipping: boolean;
  lyricsDocument: LyricsDocument | null;
  lyricsPath: string | null;
  lyricsStatus: 'idle' | 'loading' | 'ready' | 'empty' | 'error';
  onSeek: (time: number) => void;
  onUserScrollDirection?: (direction: 'up' | 'down', delta?: number) => void;
  narrowControlsVisible?: boolean;
}

export default function NowPlayingLyricsPanel({
  variant = 'side',
  coverShellRef,
  isLyricsOpen,
  isPlayerOpen,
  lyricsMounted,
  panelFlipTarget,
  isPanelFlipping,
  lyricsDocument,
  lyricsPath,
  lyricsStatus,
  onSeek,
  onUserScrollDirection,
  narrowControlsVisible = true,
}: NowPlayingLyricsPanelProps) {
  const { playerEffectMode, lyricLineBlendEnabled } = useTheme();
  const hasTimestamps = (lyricsDocument?.timing_mode ?? 'none') !== 'none';
  const blendLyrics = lyricLineBlendEnabled && hasTimestamps;
  const { isVisible, motionProps } = usePanelMotion(
    'lyrics',
    variant,
    isLyricsOpen,
    panelFlipTarget,
    isPanelFlipping,
    LYRICS_FLIP_IN,
  );

  return (
    <div
      style={variant === 'side' ? sideLyricsPanelMaskStyle : undefined}
      data-lyrics-panel
      aria-busy={lyricsStatus === 'loading'}
      className={clsx(
        variant === 'side'
          ? 'absolute top-(--np-top-capsule-bottom) bottom-[5%] right-0 w-(--np-side-panel-width) flex flex-col overflow-hidden justify-center pl-[clamp(1rem,3vw,2.25rem)] pr-[clamp(1rem,3vw,2rem)]'
          : // 抵消歌词行的左右内边距，使歌词栏与进度条等宽，悬停背景延伸到页边距中。
            'absolute inset-y-0 -left-[clamp(1.2rem,2.2vw,2rem)] -right-[clamp(1.7rem,3vw,2.9rem)] flex flex-col overflow-hidden',
        blendLyrics && variant === 'side' && 'isolate mix-blend-plus-lighter',
        !blendLyrics && 'z-10',
        isLyricsOpen ? 'pointer-events-auto' : 'pointer-events-none',
      )}
    >
      <div className="relative flex-1 overflow-hidden">
        <motion.div
          className={clsx(
            'absolute inset-0 origin-center',
            // 宽布局的遮罩会隔离内部混合，统一由遮罩层与播放器背景混合。
            blendLyrics && 'isolate',
            blendLyrics && variant === 'narrow' && 'mix-blend-plus-lighter',
            !blendLyrics && 'transform-gpu',
            !isVisible && 'pointer-events-none',
          )}
          {...motionProps}
        >
          {lyricsMounted &&
            lyricsStatus === 'ready' &&
            !!lyricsDocument?.lines.length &&
            (!hasTimestamps ? (
              <PlainLyricsPanel
                coverShellRef={coverShellRef}
                lyricsDocument={lyricsDocument}
                status={lyricsStatus}
                variant={variant}
                narrowControlsVisible={narrowControlsVisible}
              />
            ) : playerEffectMode === 'animation' ? (
              <AnimatedLyricsPanel
                key={`animated-${lyricsPath ?? 'empty'}`}
                isOpen={isLyricsOpen}
                syncOnReveal={isLyricsOpen && isPlayerOpen}
                lyricsDocument={lyricsDocument}
                status={lyricsStatus}
                playerEffectMode={playerEffectMode}
                currentTime={usePlayerStore.getState().currentTime}
                onSeek={onSeek}
                onUserScrollDirection={onUserScrollDirection}
                variant={variant}
                narrowControlsVisible={narrowControlsVisible}
              />
            ) : (
              <SyncedPerformanceLyricsPanel
                key={`virtual-${lyricsPath ?? 'empty'}`}
                isOpen={isLyricsOpen}
                syncOnReveal={isLyricsOpen && isPlayerOpen}
                lyricsDocument={lyricsDocument}
                status={lyricsStatus}
                playerEffectMode={playerEffectMode}
                onSeek={onSeek}
                onUserScrollDirection={onUserScrollDirection}
                variant={variant}
                narrowControlsVisible={narrowControlsVisible}
              />
            ))}
        </motion.div>
      </div>
    </div>
  );
}

function SyncedPerformanceLyricsPanel(props: Omit<LyricsPanelProps, 'currentTime'>) {
  const currentTime = usePlayerStore((state) => state.currentTime);
  return <LyricsPanel {...props} currentTime={currentTime} />;
}
