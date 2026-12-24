import { useTranslation } from 'react-i18next';
import { useState, useRef, useEffect } from 'react';
import type React from 'react';
import { flushSync } from 'react-dom';
import { IoInformationCircleOutline } from 'react-icons/io5';
import clsx from 'clsx';
import { usePlayerStore } from '@/store/usePlayerStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import VolumeIcon from '@/components/common/VolumeIcon';
import MoreIcon from '@/components/common/MoreIcon';
import VolumeSlider from '@/components/common/VolumeSlider';
import CustomTooltip from '@/components/common/CustomTooltip';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { NowPlayingGlyph } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';

interface ExtraControlsProps {
  onInfoClick: () => void;
  mode: 'full' | 'compact' | 'mini';
  isQueueOpen: boolean;
  canShowQueue: boolean;
  onToggleQueue: () => void;
}

export default function ExtraControls({
  onInfoClick,
  mode,
  isQueueOpen,
  canShowQueue,
  onToggleQueue,
}: ExtraControlsProps) {
  const { t } = useTranslation();
  const volume = usePlayerStore((s) => s.volume);
  const { setVolume: commitVolume } = usePlaybackActions();
  const [localVolume, setLocalVolume] = useState(volume);
  const [volumeOpen, setVolumeOpen] = useState(false);
  const [showCompactMenu, setShowCompactMenu] = useState(false);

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
  const compactRef = useRef<HTMLDivElement>(null);

  // 窗口变宽回到完整播放栏时，按钮回到栏内，收起悬浮菜单。
  const [prevMode, setPrevMode] = useState(mode);
  if (mode !== prevMode) {
    setPrevMode(mode);
    setShowCompactMenu(false);
    setVolumeOpen(false);
  }

  const closeCompactMenu = () => {
    setShowCompactMenu(false);
    setVolumeOpen(false);
  };

  const toggleCompactMenu = () => {
    setShowCompactMenu((value) => {
      if (value) {
        setVolumeOpen(false);
      }
      return !value;
    });
  };

  // 点击外部关闭逻辑 (合并处理)
  useEffect(() => {
    function handleClickOutside(event: PointerEvent) {
      // Ignore clicks inside Headless UI menus (Portals)
      const target = event.target as Element;
      if (
        target &&
        target.closest &&
        (target.closest('[role="menu"]') ||
          target.closest('[role="dialog"]') ||
          target.closest('[data-menu-portal="true"]'))
      ) {
        return;
      }

      if (!target.closest('[data-volume-group]')) {
        setVolumeOpen(false);
      }
      if (compactRef.current && !compactRef.current.contains(event.target as Node)) {
        setShowCompactMenu(false);
      }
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
    if (mode === 'full') setShowCompactMenu(false);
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
    'grid h-7 w-6 place-items-center rounded-[4px] text-on-surface/88 transition-[color,scale,opacity] hover:text-on-surface active:scale-90 focus-visible:outline-2 focus-visible:outline-primary';
  const volumeIconClass = 'text-[18px]';
  // 音量条展开时覆盖其左侧的按钮，这些按钮淡出并让出指针。
  const coveredButtonClass = volumeOpen && 'pointer-events-none opacity-0';
  const queueButton = (
    <CustomTooltip text={t('common.queue')}>
      <button
        onClick={() => {
          onToggleQueue();
          setVolumeOpen(false);
          setShowCompactMenu(false);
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
        <NowPlayingGlyph icon="queue" className="text-[21px]" />
      </button>
    </CustomTooltip>
  );
  const controls = (
    <div
      data-volume-group
      className="relative flex items-center gap-2"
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
            ? '-left-2.5 [transition:opacity_150ms_ease-out,left_300ms_var(--spring-bar-in)]'
            : 'left-[calc(50%-3px)] opacity-0 [transition:opacity_150ms_ease-out,left_250ms_ease-out]',
        )}
      />
      {/* 音量条与左侧按钮叠在同一格内，宽度取这些按钮所占的宽度；按钮不足时仅在展开期间撑开，
          收起时外框贴合剩余图标。 */}
      <div
        className={clsx(
          'relative grid items-center transition-[min-width] duration-250 *:col-start-1 *:row-start-1',
          volumeOpen ? 'min-w-14' : 'min-w-0',
        )}
      >
        <div className="flex items-center justify-end gap-2">
          <CustomTooltip text={t('menu.properties')}>
            <button
              onClick={() => {
                onInfoClick();
                closeCompactMenu();
              }}
              aria-label={t('menu.properties')}
              className={clsx(utilityButtonClass, coveredButtonClass)}
            >
              <IoInformationCircleOutline className="text-[18px]" />
            </button>
          </CustomTooltip>
          {canShowQueue && queueButton}
        </div>
        <VolumeSlider
          open={volumeOpen}
          onChange={setLocalVolume}
          onKeyDown={handleVolumeKeyDown}
          onDraggingChange={(dragging) => {
            volumeDragging.current = dragging;
          }}
        />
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

  return (
    <div className="relative flex min-w-0 items-center justify-end gap-2" ref={compactRef}>
      <div className={clsx('items-center justify-end gap-2', mode === 'full' ? 'flex' : 'hidden')}>
        {controls}
      </div>

      <div className={clsx(mode === 'compact' ? 'block' : 'hidden')}>
        <CustomTooltip text={t('player.more')} disabled={showCompactMenu}>
          <button
            onClick={toggleCompactMenu}
            aria-label={t('player.more')}
            className={clsx(utilityButtonClass, showCompactMenu && 'text-on-surface')}
          >
            <MoreIcon />
          </button>
        </CustomTooltip>
      </div>

      {/* 常驻挂载以便过渡：材质与内容分别淡入淡出，外层只做位移，保持背景采样根节点稳定。 */}
      {mode === 'compact' && (
        <div
          inert={!showCompactMenu}
          className={clsx(
            'content-player-shell isolate absolute right-0 bottom-10 z-30 rounded-full px-3 py-1.5',
            showCompactMenu
              ? 'visible translate-y-0 [transition:translate_180ms_ease-out,visibility_0s]'
              : 'invisible translate-y-2 pointer-events-none [transition:translate_180ms_ease-in,visibility_0s_180ms]',
          )}
        >
          <LiquidGlassSurface
            visible={showCompactMenu}
            radius={Infinity}
            refraction={18}
            bezel={0.9}
          />
          <div
            className={clsx(
              'flex items-center gap-2 transition-opacity duration-180',
              showCompactMenu ? 'opacity-100' : 'opacity-0',
            )}
          >
            {controls}
          </div>
        </div>
      )}
    </div>
  );
}
