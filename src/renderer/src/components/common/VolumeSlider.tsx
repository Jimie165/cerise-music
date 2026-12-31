import { useTranslation } from 'react-i18next';
import type React from 'react';
import { useState } from 'react';
import clsx from 'clsx';
import { usePlayerStore } from '@/store/usePlayerStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useRangePointerDrag } from '@/hooks/useRangePointerDrag';

interface VolumeSliderProps {
  open: boolean;
  onChange?: (volume: number) => void;
  onDraggingChange?: (dragging: boolean) => void;
  onKeyDown?: (event: React.KeyboardEvent<HTMLInputElement>) => void;
}

/** 播放栏内联音量条，随音量药丸展开淡入。 */
export default function VolumeSlider({
  open,
  onChange,
  onDraggingChange,
  onKeyDown,
}: VolumeSliderProps) {
  const { t } = useTranslation();
  const volume = usePlayerStore((s) => s.volume);
  const { setVolume: commitVolume } = usePlaybackActions();
  const [localVolume, setLocalVolume] = useState(volume);
  const [isDragging, setIsDragging] = useState(false);

  const displayVolume = isDragging ? localVolume : volume;

  const handleVolumeChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = Number(e.target.value);
    setLocalVolume(val);
    // 拖动时直接改变底层音量，给予实时听觉反馈
    void commitVolume(val);
    onChange?.(val);
  };

  const pointerDrag = useRangePointerDrag(
    () => {
      setLocalVolume(volume);
      setIsDragging(true);
      onDraggingChange?.(true);
    },
    (event) => {
      setIsDragging(false);
      onDraggingChange?.(false);
      void commitVolume(Number(event.currentTarget.value));
    },
  );

  return (
    <div
      inert={!open}
      className={clsx(
        // 随药丸从音量按钮一侧弹出：宽度由一半弹簧展开，轨道与填充按百分比随之伸展。
        'relative h-7 justify-self-end will-change-[opacity]',
        open
          ? 'w-full [transition:opacity_150ms_ease-out,width_300ms_var(--spring-bar-in)]'
          : 'pointer-events-none w-1/2 opacity-0 [transition:opacity_150ms_ease-out,width_250ms_ease-out]',
      )}
    >
      {/* 按住拖动时轨道加粗并向两端各拉伸 2.5%；透明 range 在同一层内同步拉伸，指针下的取值与填充端点一致。
          拉伸用 left/right 而非 transform：每帧按像素重绘，动画中与结束时同样清晰，结束时不会跳动。 */}
      <div
        className={clsx(
          'focus-ring-within absolute inset-y-0 rounded-full transition-[left,right]',
          isDragging
            ? 'inset-x-[-2.5%] duration-240 ease-(--spring-bar-in)'
            : 'inset-x-0 duration-650 ease-(--spring-bar-out)',
        )}
      >
        {/* 轨道固定 8px，clip-path 露出中间部分：常态 6px、静音 4px、按住 8px；过渡不触发布局。
            点击静音或恢复时填充平滑收放，拖动时直接跟手。 */}
        <div
          className={clsx(
            'player-track-clip pointer-events-none absolute inset-x-0 top-1/2 h-2 -translate-y-1/2 overflow-hidden rounded-full bg-(--player-track)',
            isDragging
              ? '[--player-track-inset:0px] duration-240 ease-(--spring-bar-in)'
              : clsx(
                  'duration-650 ease-(--spring-bar-out)',
                  displayVolume === 0 ? '[--player-track-inset:2px]' : '[--player-track-inset:1px]',
                ),
          )}
        >
          <div
            className={clsx(
              'absolute inset-y-0 left-0 bg-(--player-fill)',
              !isDragging && 'transition-[width] duration-150 ease-out',
            )}
            style={{ width: `${displayVolume}%` }}
          />
        </div>
        <input
          type="range"
          min="0"
          max="100"
          value={displayVolume}
          aria-label={t('common.volume')}
          {...pointerDrag}
          onChange={handleVolumeChange}
          onKeyDown={onKeyDown}
          className="absolute inset-0 z-20 h-full w-full touch-none appearance-none opacity-0 [&::-webkit-slider-thumb]:h-px [&::-webkit-slider-thumb]:w-0 [&::-webkit-slider-thumb]:appearance-none"
        />
      </div>
    </div>
  );
}
