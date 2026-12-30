import { useRef } from 'react';
import clsx from 'clsx';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { GlassBackdropContext, useBackdropLuminance } from '@/hooks/useBackdropLuminance';

// 引入子组件
import SongInfo from '@/features/player/controls/SongInfo';
import PlaybackControls from '@/features/player/controls/PlaybackControls';
import ExtraControls from '@/features/player/controls/ExtraControls';

// 引入 Common 组件
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';

interface PlayerControlProps {
  isRestoringPlayback: boolean;
  isSuspended: boolean;
  /** Now Playing still covers the page, so its pixels must not tint the bar. */
  isCovered: boolean;
  onToggleFullScreen: () => void;
  sidebarOffset: number;
  rightOffset: number;
  mode: 'full' | 'compact' | 'mini';
  isQueueOpen: boolean;
  canShowQueue: boolean;
  onToggleQueue: () => void;
}

export default function PlayerControl({
  isRestoringPlayback,
  isSuspended,
  isCovered,
  onToggleFullScreen,
  sidebarOffset,
  rightOffset,
  mode,
  isQueueOpen,
  canShowQueue,
  onToggleQueue,
}: PlayerControlProps) {
  const metadata = usePlayerStore((s) => s.metadata);
  const savedSong = useLibraryStore((state) =>
    isRestoringPlayback && !metadata ? state.playlist[state.currentSongIndex] : undefined,
  );
  const isMini = mode === 'mini';
  const shellRef = useRef<HTMLDivElement>(null);
  const backdrop = useBackdropLuminance(shellRef, !isCovered);

  return (
    <div
      className={clsx(
        'pointer-events-none fixed bottom-4 z-75 flex justify-center px-4 transition-[left,right] duration-300 ease-[cubic-bezier(0.2,0,0,1)]',
      )}
      style={{ left: sidebarOffset, right: rightOffset }}
    >
      <div
        ref={shellRef}
        data-glass-tone={backdrop?.appearance}
        className={clsx(
          'content-player-shell pointer-events-auto relative isolate grid w-full items-center gap-3 rounded-full',
          !isMini && 'h-14 max-w-170 grid-cols-[auto_minmax(0,1fr)_auto] gap-x-3.5 pr-3.25 pl-2',
          isMini && 'h-14 max-w-115 grid-cols-[minmax(0,1fr)_auto] pr-4 pl-[11px]',
        )}
      >
        <GlassBackdropContext.Provider value={backdrop}>
          <LiquidGlassSurface radius={Infinity} />
          <PlaybackControls mode={mode} isSuspended={isSuspended} />

          <div
            className={clsx(
              'relative z-10 row-start-1',
              // 右侧留给歌曲菜单按钮。
              isMini ? 'col-start-1' : 'col-start-2 pr-8',
            )}
          >
            <SongInfo
              metadata={metadata}
              restoringSong={savedSong?.path ? savedSong : undefined}
              onToggleFullScreen={onToggleFullScreen}
              isMini={isMini}
            />
          </div>

          <div className={clsx('relative z-10 col-start-3 row-start-1', isMini && 'hidden')}>
            <ExtraControls
              metadata={metadata}
              isQueueOpen={isQueueOpen}
              canShowQueue={canShowQueue}
              onToggleQueue={onToggleQueue}
            />
          </div>
        </GlassBackdropContext.Provider>
      </div>
    </div>
  );
}
