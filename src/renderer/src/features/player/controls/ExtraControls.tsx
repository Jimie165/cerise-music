import MoreIcon from '@/components/common/MoreIcon';
import { useState, useRef, useEffect } from 'react';
import {
  IoVolumeHigh,
  IoVolumeLow,
  IoVolumeMedium,
  IoVolumeOff,
  IoInformationCircleOutline,
  IoListOutline,
} from 'react-icons/io5';
import clsx from 'clsx';
import { usePlayerStore } from '@/store/usePlayerStore';
import VolumePopup from '@/components/common/VolumePopup';
import CustomTooltip from '@/components/common/CustomTooltip';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';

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
  const volume = usePlayerStore((s) => s.volume);
  const [localVolume, setLocalVolume] = useState(volume);
  const [showVolumePopup, setShowVolumePopup] = useState(false);
  const [showCompactMenu, setShowCompactMenu] = useState(false);

  // 当全局 volume 因为其他原因本身发生改变（比如松开手保存后，或初始化时），同步给外部按钮显示
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 外部全局音量变化时同步本地滑块显示值
    setLocalVolume(volume);
  }, [volume]);

  const volumeRef = useRef<HTMLDivElement>(null);
  const compactRef = useRef<HTMLDivElement>(null);

  const closeCompactMenu = () => {
    setShowCompactMenu(false);
    setShowVolumePopup(false);
  };

  const toggleCompactMenu = () => {
    setShowCompactMenu((value) => {
      if (value) {
        setShowVolumePopup(false);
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

      if (volumeRef.current && !volumeRef.current.contains(event.target as Node)) {
        setShowVolumePopup(false);
      }
      if (compactRef.current && !compactRef.current.contains(event.target as Node)) {
        setShowCompactMenu(false);
      }
    }
    document.addEventListener('pointerdown', handleClickOutside);
    return () => document.removeEventListener('pointerdown', handleClickOutside);
  }, []);

  const utilityButtonClass =
    'grid h-7 w-6 place-items-center rounded-[4px] text-on-surface-variant transition-colors hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary';
  const volumeIconClass = 'text-[18px]';
  const queueButton = (
    <CustomTooltip text="播放队列">
      <button
        onClick={() => {
          onToggleQueue();
          setShowVolumePopup(false);
          setShowCompactMenu(false);
        }}
        aria-label="播放队列"
        aria-expanded={isQueueOpen}
        aria-controls="content-play-queue"
        className={clsx(utilityButtonClass, isQueueOpen && 'text-primary hover:text-primary')}
      >
        <IoListOutline className="text-[18px]" />
      </button>
    </CustomTooltip>
  );
  const controls = (
    <>
      {canShowQueue && queueButton}

      <div className="relative" ref={volumeRef}>
        <VolumePopup show={showVolumePopup} onChange={setLocalVolume} />
        <CustomTooltip text={`音量: ${localVolume}%`} disabled={showVolumePopup}>
          <button
            onClick={() => {
              setShowVolumePopup((value) => !value);
              if (mode === 'full') setShowCompactMenu(false);
            }}
            aria-label="音量"
            className={clsx(
              utilityButtonClass,
              showVolumePopup && 'text-primary hover:text-primary',
            )}
          >
            {(() => {
              if (localVolume === 0) return <IoVolumeOff className={volumeIconClass} />;
              if (localVolume <= 33) return <IoVolumeLow className={volumeIconClass} />;
              if (localVolume <= 66) return <IoVolumeMedium className={volumeIconClass} />;
              return <IoVolumeHigh className={volumeIconClass} />;
            })()}
          </button>
        </CustomTooltip>
      </div>

      <CustomTooltip text="属性">
        <button
          onClick={() => {
            onInfoClick();
            closeCompactMenu();
          }}
          aria-label="属性"
          className={utilityButtonClass}
        >
          <IoInformationCircleOutline className="text-[18px]" />
        </button>
      </CustomTooltip>
    </>
  );

  return (
    <div className="relative flex min-w-0 items-center justify-end gap-2" ref={compactRef}>
      <div className={clsx('items-center justify-end gap-2', mode === 'full' ? 'flex' : 'hidden')}>
        {controls}
      </div>

      <div className={clsx(mode === 'compact' ? 'block' : 'hidden')}>
        <CustomTooltip text="更多" disabled={showCompactMenu}>
          <button
            onClick={toggleCompactMenu}
            aria-label="更多"
            className={clsx(utilityButtonClass, showCompactMenu && 'text-on-surface')}
          >
            <MoreIcon />
          </button>
        </CustomTooltip>
      </div>

      {showCompactMenu && (
        <div className="content-player-shell isolate absolute right-0 bottom-10 z-30 flex items-center gap-2 rounded-full px-3 py-1.5">
          <LiquidGlassSurface radius={Infinity} refraction={18} bezel={0.9} />
          {controls}
        </div>
      )}
    </div>
  );
}
