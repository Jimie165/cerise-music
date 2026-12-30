import { useTranslation } from 'react-i18next';
import { useState, useRef, useEffect } from 'react';
import type React from 'react';
import { flushSync } from 'react-dom';
import clsx from 'clsx';
import { usePlayerStore } from '@/store/usePlayerStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import VolumeIcon from '@/components/common/VolumeIcon';
import MoreIcon from '@/components/common/MoreIcon';
import VolumeSlider from '@/components/common/VolumeSlider';
import CustomTooltip from '@/components/common/CustomTooltip';
import { NowPlayingGlyph } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { PlayerMenuButton } from '@/features/player/now-playing/controls/PlayerMenuButton';
import type { SongMetadata } from '@/types';

interface ExtraControlsProps {
  metadata: SongMetadata | null;
  isQueueOpen: boolean;
  canShowQueue: boolean;
  onToggleQueue: () => void;
}

export default function ExtraControls({
  metadata,
  isQueueOpen,
  canShowQueue,
  onToggleQueue,
}: ExtraControlsProps) {
  const { t } = useTranslation();
  const volume = usePlayerStore((s) => s.volume);
  const { setVolume: commitVolume } = usePlaybackActions();
  const [localVolume, setLocalVolume] = useState(volume);
  const [volumeOpen, setVolumeOpen] = useState(false);

  const lastAudibleVolume = useRef(volume > 0 ? volume : 100);

  // 当全局 volume 因为其他原因本身发生改变（比如松开手保存后，或初始化时），同步给外部按钮显示
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部全局音量变化时同步本地滑块显示值
    setLocalVolume(volume);
    if (volume > 0) lastAudibleVolume.current = volume;
  }, [volume]);

  // 静音即把音量设为 0，恢复时回到静音前的音量。
  const toggleMute = () => {
    const next = localVolume > 0 ? 0 : lastAudibleVolume.current;
    setLocalVolume(next);
    void commitVolume(next);
  };

  const volumeCloseTimer = useRef<number | undefined>(undefined);
  const volumeDragging = useRef(false);

  useEffect(() => {
    function handleClickOutside(event: PointerEvent) {
      if (!(event.target as Element).closest('[data-volume-group]')) setVolumeOpen(false);
    }
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  useEffect(() => () => window.clearTimeout(volumeCloseTimer.current), []);

  const cancelVolumeClose = () => window.clearTimeout(volumeCloseTimer.current);

  // 指针离开后稍作停留再收起，划过边界或拖动时越界都不会立刻消失。
  const scheduleVolumeClose = () => {
    cancelVolumeClose();
    if (volumeDragging.current) return;
    volumeCloseTimer.current = window.setTimeout(() => setVolumeOpen(false), 400);
  };

  const openVolume = () => {
    cancelVolumeClose();
    setVolumeOpen(true);
  };

  const handleVolumeButtonClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    // 展开后再次点击图标切换静音。
    if (volumeOpen) {
      toggleMute();
      return;
    }
    flushSync(openVolume);
    // 键盘展开时把焦点交给音量条。
    if (event.detail !== 0) return;
    event.currentTarget
      .closest('[data-volume-group]')
      ?.querySelector<HTMLInputElement>('input[type="range"]')
      ?.focus();
  };

  const handleVolumeKeyDown = (event: React.KeyboardEvent<HTMLElement>) => {
    if (event.key !== 'Escape' || !volumeOpen) return;
    setVolumeOpen(false);
    event.currentTarget
      .closest('[data-volume-group]')
      ?.querySelector<HTMLButtonElement>('[data-volume-button]')
      ?.focus();
  };

  const utilityButtonClass =
    'grid size-7 place-items-center rounded-[4px] text-on-surface/88 transition-[color,scale,opacity] hover:text-on-surface active:scale-90 focus-visible:outline-2 focus-visible:outline-primary';
  const volumeIconClass = 'text-[22px]';
  // 音量条展开时覆盖其左侧的按钮，这些按钮淡出并让出指针。
  const coveredButtonClass = volumeOpen && 'pointer-events-none opacity-0';
  const queueButton = (
    <CustomTooltip text={t('common.queue')}>
      <button
        onClick={() => {
          onToggleQueue();
          setVolumeOpen(false);
        }}
        aria-label={t('common.queue')}
        aria-expanded={isQueueOpen}
        aria-controls="content-play-queue"
        className={clsx(
          utilityButtonClass,
          isQueueOpen && 'text-primary hover:text-primary',
          coveredButtonClass,
        )}
      >
        <NowPlayingGlyph icon="queue" className="text-[26px]" />
      </button>
    </CustomTooltip>
  );
  return (
    <div
      data-volume-group
      // 歌曲菜单向左伸进歌曲信息一栏，进度条从它下方穿过。
      className="relative -ml-11.5 flex items-center gap-2"
      onPointerEnter={cancelVolumeClose}
      onPointerLeave={scheduleVolumeClose}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setVolumeOpen(false);
      }}
    >
      {/* 药丸包住音量条与音量按钮，从按钮一侧弹簧展开：收起时左缘移到半宽处（展开宽度的一半）。
          展开用 left 而非 transform 缩放：每帧按像素重绘，动画中与结束时同样清晰，结束时不会跳动。 */}
      <div
        aria-hidden="true"
        className={clsx(
          'pointer-events-none absolute -inset-y-1.5 -right-1 rounded-full bg-(--player-pill) backdrop-blur-[60px] backdrop-saturate-200',
          volumeOpen
            ? '-left-0.5 [transition:opacity_150ms_ease-out,left_300ms_var(--spring-bar-in)]'
            : 'left-[calc(50%-3px)] opacity-0 [transition:opacity_150ms_ease-out,left_250ms_ease-out]',
        )}
      />
      {/* 音量条与左侧按钮叠在同一格内，宽度取这些按钮所占的宽度；按钮不足时仅在展开期间撑开，
          收起时外框贴合剩余图标。 */}
      <div
        className={clsx(
          'relative grid items-center transition-[min-width] duration-250 *:col-start-1 *:row-start-1',
          volumeOpen ? 'min-w-16' : 'min-w-0',
        )}
      >
        <div className="flex items-center justify-end gap-2">
          <div className={clsx('mr-2.5 size-7 transition-opacity', coveredButtonClass)}>
            <div className="player-song-menu [--info-clip-bottom:8px] [clip-path:inset(-8px)] transition-[opacity,filter,transform,clip-path] duration-450 ease-(--spring-info-out)">
              {metadata && (
                <PlayerMenuButton
                  metadata={metadata}
                  tooltipText={t('player.more')}
                  buttonClassName="group/player-menu size-7 rounded-[4px] text-on-surface/88! hover:text-on-surface! hover:opacity-100! focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <MoreIcon className="transition-[scale] group-active/player-menu:scale-90" />
                </PlayerMenuButton>
              )}
            </div>
          </div>
          {canShowQueue && queueButton}
        </div>
        {/* 音量条左侧让出一段，药丸不贴住音质标。 */}
        <div className={clsx('grid pl-2', !volumeOpen && 'pointer-events-none')}>
          <VolumeSlider
            open={volumeOpen}
            onChange={setLocalVolume}
            onKeyDown={handleVolumeKeyDown}
            onDraggingChange={(dragging) => {
              volumeDragging.current = dragging;
            }}
          />
        </div>
      </div>

      <CustomTooltip text={t('player.volumeLevel', { volume: localVolume })} disabled={volumeOpen}>
        <button
          data-volume-button
          onClick={handleVolumeButtonClick}
          onKeyDown={handleVolumeKeyDown}
          aria-label={
            volumeOpen
              ? localVolume > 0
                ? t('player.mute')
                : t('player.unmute')
              : t('common.volume')
          }
          aria-expanded={volumeOpen}
          className={clsx(utilityButtonClass, 'relative')}
        >
          <VolumeIcon volume={localVolume} className={volumeIconClass} />
        </button>
      </CustomTooltip>
    </div>
  );
}
