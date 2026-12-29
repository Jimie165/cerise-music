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

interface NowPlayingTopBarProps {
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

// 与右下角歌词/队列胶囊同尺寸：--np-toggle 为胶囊高度，内边距、间距和按钮直径按其等比计算。
const toggleSizeStyle = { '--np-toggle': 'var(--np-panel-toggle-size)' } as CSSProperties;

function GlassCapsule({ className, children, ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      {...props}
      data-tauri-drag-region="false"
      className={clsx('relative isolate flex h-(--np-toggle) items-center rounded-full', className)}
    >
      <LiquidGlassSurface tone={nowPlayingGlassTone} />
      {children}
    </div>
  );
}

export default function NowPlayingTopBar({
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
  // 只由按钮所在位置唤出：两侧之间的拖动区域不触发，拖动窗口时不会带出按钮。
  const revealProps = {
    onPointerEnter: () => {
      window.clearTimeout(leaveTimerRef.current);
      setPointerInside(true);
    },
    onPointerLeave: () => {
      leaveTimerRef.current = window.setTimeout(() => setPointerInside(false), POINTER_LEAVE_DELAY);
    },
    onFocus: (event: FocusEvent<HTMLDivElement>) =>
      setKeyboardFocused(event.target.matches(':focus-visible')),
    onBlur: () => setKeyboardFocused(false),
  };

  const buttonClass =
    'flex size-[calc(var(--np-toggle)*0.833)] items-center justify-center rounded-full text-white/90 transition-colors hover:bg-white/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70';
  const volumeIconClass =
    'flex size-(--np-toggle) shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-white/70';
  const volumeIcon = (
    <VolumeIcon volume={volume} className="text-[calc(var(--np-toggle)*0.55)] text-white/90" />
  );
  return (
    <div
      // 与底部控件相同，用 --glass-fade 逐层淡化，避免玻璃在过渡中失去背景变黑。
      data-glass-fade-group
      style={
        {
          ...toggleSizeStyle,
          '--glass-fade': visible ? 1 : 0,
          transition: `--glass-fade ${visible ? 360 : 200}ms cubic-bezier(0.22, 0.61, 0.36, 1)`,
        } as CSSProperties
      }
      className="relative z-50 flex h-(--np-top-bar-height) w-full shrink-0 items-start justify-between px-4 pt-(--np-top-capsule-top)"
    >
      {!isFullscreen && (
        <div data-tauri-drag-region aria-hidden="true" className="absolute inset-0" />
      )}
      <GlassCapsule
        {...revealProps}
        className="gap-[calc(var(--np-toggle)*0.05)] px-[calc(var(--np-toggle)*0.083)]"
      >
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
        {/* 收起时宽度归零，滑块向右侧图标收拢；拖动期间暂停自动收起。 */}
        <div
          inert={!volumeOpen}
          aria-hidden={!volumeOpen}
          className={clsx(
            'flex justify-end',
            // 只在收起和过渡时裁剪；展开后放开，让滑块按下放大时能伸出轨道末端。
            (!volumeOpen || volumeMorphing) && 'overflow-hidden',
            volumeMorphing && 'transition-[width,opacity] duration-300 ease-out',
            volumeOpen ? 'w-[calc(var(--np-toggle)*0.616+8rem)] opacity-100' : 'w-0 opacity-0',
          )}
          onTransitionEnd={endVolumeMorph}
          onTransitionCancel={endVolumeMorph}
          onPointerDown={() => window.clearTimeout(collapseTimerRef.current)}
          onPointerUp={() => compactVolume && scheduleCollapse()}
          onPointerCancel={() => compactVolume && scheduleCollapse()}
        >
          <div
            data-glass-fade-item
            className="flex shrink-0 items-center pl-[calc(var(--np-toggle)*0.4)] pr-[calc(var(--np-toggle)*0.216)]"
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
            />
          </div>
        </div>
        {/* 图标占满胶囊高度的圆：窄窗口收起时与右下角翻译按钮同形，悬停整圆提亮。 */}
        {compactVolume ? (
          <button
            data-glass-fade-item
            onClick={() => morphVolume(!volumeExpanded)}
            aria-label={t('common.volume')}
            aria-expanded={volumeExpanded}
            className={clsx(volumeIconClass, 'transition-colors hover:bg-white/10')}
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
