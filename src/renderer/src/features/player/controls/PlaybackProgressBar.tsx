import type React from 'react';
import clsx from 'clsx';
import { formatTime } from '@/utils/time';
import type { SongMetadata } from '@/types';
import { useRangePointerDrag } from '@/hooks/useRangePointerDrag';
import PlaybackLoadingIndicator from '@/features/player/controls/PlaybackLoadingIndicator';
import { usePlaybackLoadingVisible } from '@/features/player/controls/usePlaybackLoadingVisible';

interface PlaybackProgressBarProps {
  mode: 'full' | 'compact' | 'mini';
  isMini: boolean;
  metadata: SongMetadata | null;
  currentTime: number;
  displayCurrentTime: number;
  remainingTime: number;
  progressPercent: number;
  isDragging: boolean;
  handleSeekStart: () => void;
  handleSeekChange: (event: React.ChangeEvent<HTMLInputElement>) => void;
  handleSeekEnd: (event: React.MouseEvent<HTMLInputElement>) => void;
}

export function PlaybackProgressBar({
  isMini,
  metadata,
  currentTime,
  displayCurrentTime,
  remainingTime,
  progressPercent,
  isDragging,
  handleSeekStart,
  handleSeekChange,
  handleSeekEnd,
}: PlaybackProgressBarProps) {
  const pointerDrag = useRangePointerDrag(handleSeekStart, handleSeekEnd);
  const loading = usePlaybackLoadingVisible();
  return (
    <div
      className={clsx(
        'player-progress relative z-20 col-start-2 col-end-3 row-start-1 -mb-1 flex self-end',
        isMini && 'hidden',
      )}
      data-dragging={isDragging || undefined}
    >
      <div className="playback-progress-interactive group relative flex h-5 flex-1 items-center">
        <span className="pointer-events-none absolute bottom-full left-0 mb-2 text-[13px] font-semibold tabular-nums leading-none text-on-surface opacity-0 transition-opacity duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in) group-hover:opacity-100">
          {formatTime(displayCurrentTime)}
        </span>
        <span className="pointer-events-none absolute bottom-full right-0 mb-2 text-[13px] font-semibold tabular-nums leading-none text-on-surface opacity-0 transition-opacity duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in) group-hover:opacity-100">
          -{formatTime(remainingTime)}
        </span>
        <div className="player-progress-bar absolute inset-x-0 top-1/2 transition-transform duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in) group-hover:-translate-y-1.5">
          {/* 轨道固定 8px 高，静止时用 clip-path 只露出中间 2px。clip-path 可按小数像素平滑过渡
              且不触发布局；改 height 只能整像素跳变并逐帧重排，悬停变粗会抽帧。 */}
          <div
            className={clsx(
              'pointer-events-none absolute inset-x-0 top-0 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-(--player-track) transition-[clip-path] duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in)',
              isDragging
                ? '[clip-path:inset(0_round_4px)]'
                : '[clip-path:inset(3px_0_round_1px)] group-hover:[clip-path:inset(0_round_4px)]',
            )}
          >
            {loading && <PlaybackLoadingIndicator className="text-(--player-fill)" />}
            {/* 填充由轨道裁切，两端圆角由轨道提供 */}
            <div
              className={clsx(
                'absolute inset-y-0 left-0 bg-(--player-fill)',
                loading && 'playback-progress-loading-fill',
              )}
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
        {metadata && (
          <input
            type="range"
            min="0"
            max={metadata?.duration || 100}
            value={currentTime}
            {...pointerDrag}
            onChange={handleSeekChange}
            aria-label="播放进度"
            className="absolute inset-0 z-20 w-full h-full opacity-0 cursor-pointer touch-none disabled:cursor-default"
          />
        )}
      </div>
    </div>
  );
}
