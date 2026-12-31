import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
  const pointerDrag = useRangePointerDrag(handleSeekStart, handleSeekEnd);
  const loading = usePlaybackLoadingVisible();
  const springIn = 'duration-240 ease-(--spring-bar-in)';
  const springOut =
    'duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in)';
  return (
    <div
      className={clsx(
        'player-progress relative z-20 col-start-2 col-end-3 row-start-1 -mb-1.25 flex self-end',
        isMini && 'hidden',
      )}
      data-dragging={isDragging || undefined}
    >
      <div className="playback-progress-interactive focus-ring-within group relative flex h-5 flex-1 items-center rounded-full -outline-offset-4">
        {/* 悬停上移、按住时向两端拉伸 1%，两侧时间随两端外移。位移用 top/left/right 而非 transform：
            每帧按像素重绘，不经合成层缩放取样，动画中与结束时都同样清晰，结束时不会跳动。 */}
        <span
          className={clsx(
            'player-progress-time-start pointer-events-none absolute bottom-full mb-px text-[11px] font-semibold tabular-nums leading-none text-on-surface transition-[opacity,left]',
            isDragging
              ? `left-[-1%] opacity-100 ${springIn}`
              : `left-0 opacity-0 group-hover:opacity-100 ${springOut}`,
          )}
        >
          {formatTime(displayCurrentTime)}
        </span>
        <span
          className={clsx(
            'player-progress-time-end pointer-events-none absolute bottom-full mb-px text-[11px] font-semibold tabular-nums leading-none text-on-surface transition-[opacity,right]',
            isDragging
              ? `right-[-1%] opacity-100 ${springIn}`
              : `right-0 opacity-0 group-hover:opacity-100 ${springOut}`,
          )}
        >
          -{formatTime(remainingTime)}
        </span>
        <div
          className={clsx(
            'player-progress-bar absolute transition-[top,left,right]',
            isDragging
              ? `inset-x-[-1%] top-[calc(50%-5px)] ${springIn}`
              : `inset-x-0 top-1/2 group-hover:top-[calc(50%-5px)] ${springOut}`,
          )}
        >
          {/* 轨道固定 8px 高，用 clip-path 露出中间部分：静止 2px、悬停 6px、按住 7px。clip-path
              可按小数像素平滑过渡且不触发布局；改 height 只能整像素跳变并逐帧重排，悬停变粗会抽帧。 */}
          <div
            className={clsx(
              'player-track-clip pointer-events-none absolute inset-x-0 top-0 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-(--player-track) duration-650 ease-(--spring-bar-out) group-hover:duration-240 group-hover:ease-(--spring-bar-in)',
              isDragging
                ? '[--player-track-inset:0.5px]'
                : '[--player-track-inset:3px] group-hover:[--player-track-inset:1px]',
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
            aria-label={t('player.progress')}
            className={clsx(
              'absolute inset-y-0 z-20 touch-none opacity-0 transition-[left,right]',
              isDragging
                ? `inset-x-[-1%] ${springIn}`
                : 'inset-x-0 duration-650 ease-(--spring-bar-out)',
            )}
          />
        )}
      </div>
    </div>
  );
}
