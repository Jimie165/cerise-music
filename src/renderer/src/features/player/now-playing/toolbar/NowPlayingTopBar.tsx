import { useTranslation } from 'react-i18next';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ComponentPropsWithoutRef,
  type CSSProperties,
  type FocusEvent,
  type TransitionEvent,
} from 'react';
import clsx from 'clsx';
import { FiMaximize2, FiMinimize2 } from 'react-icons/fi';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import SectionChevron from '@/components/common/SectionChevron';
import VolumeIcon from '@/components/common/VolumeIcon';
import { SettingsSlider } from '@/features/settings/components/SettingsControls';
import { nowPlayingGlassTone } from '@/features/player/now-playing/shared/glass';
import { isKeyboardFocused } from '@/utils/keyboardShortcuts';
import { isMac } from '@/utils/platform';
import { systemService } from '@/services/systemService';

interface NowPlayingTopBarProps {
  isOpen: boolean;
  isFullscreen: boolean;
  onClose: () => void;
  toggleFullscreen: () => void;
  volume: number;
  onVolumeChange: (value: number) => void;
  /** 窄窗口下音量收起为圆形按钮，点击展开，一段时间无操作后自动收起。 */
  compactVolume: boolean;
  /** 窄窗口打开歌词或队列后随底部控件隐藏；鼠标或键盘焦点在按钮上时仍单独显示。 */
  controlsVisible: boolean;
}

const VOLUME_COLLAPSE_DELAY = 3000;
const POINTER_LEAVE_DELAY = 300;

// 不随窗口缩放：胶囊 75×36 和 180×36，图标中心距 35。窄布局的胶囊更矮，内边距、间距和图标按高度
// 等比计算，音量条大小不变。滑块移到两端时各伸出轨道 6px。
const VOLUME_SLIDER_DIMENSIONS = { width: 108, trackHeight: 6, thumbWidth: 24, thumbHeight: 13 };

function GlassCapsule({ className, children, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      {...props}
      data-tauri-drag-region="false"
      className={clsx(
        'relative isolate flex h-(--np-top-capsule-height) items-center rounded-full',
        className,
      )}
    >
      <LiquidGlassSurface tone={nowPlayingGlassTone} />
      {children}
    </div>
  );
}

// 窄布局中按钮会隐藏，触发范围从胶囊向外扩到窗口边缘和下方封面行（间隔 14px），向内多出 32px。
function RevealArea({ className }: { className: string }) {
  return (
    <span
      aria-hidden="true"
      data-tauri-drag-region="false"
      className={clsx('absolute -top-(--np-top-capsule-top) -bottom-3.5 -z-10', className)}
    />
  );
}

export default function NowPlayingTopBar({
  isOpen,
  isFullscreen,
  onClose,
  toggleFullscreen,
  volume,
  onVolumeChange,
  compactVolume,
  controlsVisible,
}: NowPlayingTopBarProps) {
  const { t } = useTranslation();
  const [volumeExpanded, setVolumeExpanded] = useState(false);
  // 只有点击展开/自动收起时才过渡宽度。玻璃透镜贴图随尺寸逐帧重建，跨窄窗口断点缩放窗口时
  // 重建跟不上，旧的圆形贴图会被拉伸成扁椭圆，因此布局切换时直接跳到目标宽度。
  const [volumeMorphing, setVolumeMorphing] = useState(false);
  const collapseTimerRef = useRef<number | undefined>(undefined);
  const volumeOpen = !compactVolume || volumeExpanded;

  const morphVolume = useCallback((expanded: boolean) => {
    setVolumeMorphing(true);
    setVolumeExpanded(expanded);
  }, []);

  const scheduleCollapse = useCallback(() => {
    window.clearTimeout(collapseTimerRef.current);
    collapseTimerRef.current = window.setTimeout(() => morphVolume(false), VOLUME_COLLAPSE_DELAY);
  }, [morphVolume]);

  const endVolumeMorph = (event: TransitionEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget && event.propertyName === 'width') {
      setVolumeMorphing(false);
    }
  };

  useEffect(() => {
    if (compactVolume && volumeExpanded) scheduleCollapse();
    return () => window.clearTimeout(collapseTimerRef.current);
  }, [compactVolume, volumeExpanded, scheduleCollapse]);

  const [pointerInside, setPointerInside] = useState(false);
  const [keyboardFocused, setKeyboardFocused] = useState(false);
  const leaveTimerRef = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(leaveTimerRef.current), []);
  const visible =
    controlsVisible || pointerInside || keyboardFocused || (compactVolume && volumeExpanded);
  // macOS 的窗口按钮和胶囊一起隐藏；全屏时由系统管理。
  const windowButtonsHidden = isMac && isOpen && !isFullscreen && !visible;
  useEffect(() => {
    if (!windowButtonsHidden) return;
    void systemService.setWindowButtonsVisible(false).catch(console.error);
    return () => void systemService.setWindowButtonsVisible(true).catch(console.error);
  }, [windowButtonsHidden]);

  const hideAfterLeave = () => {
    const timer = window.setTimeout(() => {
      if (!isMac) {
        setPointerInside(false);
        return;
      }
      // 指针移到原生的窗口按钮上时网页也会收到离开事件，此时按钮要留着。
      void systemService
        .isPointerOverWindowButtons()
        .then((over) => {
          if (leaveTimerRef.current !== timer) return;
          if (over) hideAfterLeave();
          else setPointerInside(false);
        })
        .catch(console.error);
    }, POINTER_LEAVE_DELAY);
    leaveTimerRef.current = timer;
  };
  // 只由按钮及其周围唤出：两侧之间的拖动区域不触发，拖动窗口时不会带出按钮。
  const revealProps = {
    onPointerEnter: () => {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = undefined;
      setPointerInside(true);
    },
    onPointerLeave: hideAfterLeave,
    onFocus: (event: FocusEvent<HTMLDivElement>) =>
      setKeyboardFocused(isKeyboardFocused(event.target)),
    onBlur: () => setKeyboardFocused(false),
  };

  const buttonClass =
    'flex size-[calc(var(--np-top-capsule-height)*30/36)] items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70';
  const volumeIconClass = clsx(
    'flex h-full shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70',
    volumeOpen ? 'w-[calc(var(--np-top-capsule-height)*55/36)]' : 'w-(--np-top-capsule-height)',
  );
  const volumeIcon = (
    <VolumeIcon
      volume={volume}
      className="text-[calc(var(--np-top-capsule-height)*24/36)] text-white/90"
    />
  );
  return (
    <div
      // 与底部控件相同，用 --glass-fade 逐层淡化，避免玻璃在过渡中失去背景变黑。
      data-glass-fade-group
      style={
        {
          '--glass-fade': visible ? 1 : 0,
          transition: `--glass-fade ${visible ? 360 : 200}ms cubic-bezier(0.22, 0.61, 0.36, 1)`,
        } as CSSProperties
      }
      className={clsx(
        'relative z-50 flex h-(--np-top-bar-height) w-full shrink-0 items-start justify-between pr-4 pt-(--np-top-capsule-top)',
        // 让开 macOS 的窗口按钮；全屏时系统会隐藏它们。
        isMac && !isFullscreen ? 'pl-(--np-window-buttons-inset)' : 'pl-4',
      )}
    >
      {!isFullscreen && (
        <div data-tauri-drag-region aria-hidden="true" className="absolute inset-0" />
      )}
      <GlassCapsule
        {...revealProps}
        className="gap-[calc(var(--np-top-capsule-height)*5/36)] px-[calc(var(--np-top-capsule-height)*5/36)]"
      >
        {compactVolume && (
          <RevealArea
            className={clsx('-right-8', isMac ? '-left-(--np-window-buttons-inset)' : '-left-4')}
          />
        )}
        <button
          data-glass-fade-item
          onClick={onClose}
          aria-label={t('player.close')}
          className={buttonClass}
        >
          <SectionChevron className="h-[65%] rotate-90" />
        </button>
        <button
          data-glass-fade-item
          onClick={toggleFullscreen}
          aria-label={isFullscreen ? t('player.exitFullScreen') : t('player.enterFullScreen')}
          className={buttonClass}
        >
          {isFullscreen ? (
            <FiMinimize2 className="size-[52%] rotate-90" />
          ) : (
            <FiMaximize2 className="size-[52%] rotate-90" />
          )}
        </button>
      </GlassCapsule>
      <GlassCapsule {...revealProps}>
        {compactVolume && <RevealArea className="-right-4 -left-8" />}
        {/* 收起时宽度归零，滑块向右侧图标收拢；拖动期间暂停自动收起。 */}
        <div
          inert={!volumeOpen}
          aria-hidden={!volumeOpen}
          className={clsx(
            'flex justify-end',
            // 只在收起和过渡时裁剪；展开后放开，让滑块按下放大时能伸出轨道末端。
            (!volumeOpen || volumeMorphing) && 'overflow-hidden',
            volumeMorphing && 'transition-[width,opacity] duration-300 ease-out',
            volumeOpen
              ? 'w-[calc(var(--np-top-capsule-height)*17/36+108px)] opacity-100'
              : 'w-0 opacity-0',
          )}
          onTransitionEnd={endVolumeMorph}
          onTransitionCancel={endVolumeMorph}
          onPointerDown={() => window.clearTimeout(collapseTimerRef.current)}
          onPointerUp={() => compactVolume && scheduleCollapse()}
          onPointerCancel={() => compactVolume && scheduleCollapse()}
        >
          <div
            data-glass-fade-item
            className="flex shrink-0 items-center pr-[calc(var(--np-top-capsule-height)*2/36)] pl-[calc(var(--np-top-capsule-height)*15/36)]"
          >
            <SettingsSlider
              label={t('common.volume')}
              value={volume}
              min={0}
              max={100}
              onChange={(value) => {
                onVolumeChange(value);
                if (compactVolume) scheduleCollapse();
              }}
              trackClassName="bg-white/25"
              // 叠在 25% 白轨道上合成约 81% 白，透出胶囊背景色。
              fillClassName="bg-white/75"
              dimensions={VOLUME_SLIDER_DIMENSIONS}
            />
          </div>
        </div>
        {/* 窄窗口收起时图标区为圆形，与右下角翻译按钮同形；悬停时整块提亮。 */}
        {compactVolume ? (
          <button
            data-glass-fade-item
            onClick={() => morphVolume(!volumeExpanded)}
            aria-label={t('common.volume')}
            aria-expanded={volumeExpanded}
            className={clsx(
              volumeIconClass,
              'hover:bg-white/10',
              volumeMorphing
                ? 'transition-[width,background-color] duration-300 ease-out'
                : 'transition-colors',
            )}
          >
            {volumeIcon}
          </button>
        ) : (
          <span className={volumeIconClass}>{volumeIcon}</span>
        )}
      </GlassCapsule>
    </div>
  );
}
