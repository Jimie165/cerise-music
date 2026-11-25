import MusicSlider from '@/components/common/MusicSlider';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { SongMetadata } from '@/types';
import { formatTime } from '@/utils/time';
import OnlineAudioQuality from '@/features/online-music/OnlineAudioQuality';
import { usePlaybackLoadingVisible } from '@/features/player/controls/usePlaybackLoadingVisible';

interface NowPlayingProgressProps {
  metadata: SongMetadata | null;
  onChange: (value: number) => void;
  onMouseDown: () => void;
  onMouseUp: () => void;
  variant: 'standard' | 'narrow';
}

/** 将高频播放进度更新限制在进度条子树内。 */
export default function NowPlayingProgress({
  metadata,
  onChange,
  onMouseDown,
  onMouseUp,
  variant,
}: NowPlayingProgressProps) {
  const currentTime = usePlayerStore((state) => state.currentTime);
  const transitioning = usePlayerStore((state) => state.autoMixEnabled && state.mixing);
  const loading = usePlaybackLoadingVisible();
  const isNarrow = variant === 'narrow';
  const elapsed = formatTime(currentTime);
  const remaining = `-${formatTime(Math.max(0, Math.floor(metadata?.duration || 0) - Math.floor(currentTime)))}`;

  return (
    <div
      className={
        isNarrow
          ? 'np-progress flex flex-col gap-1.5'
          : 'np-progress flex flex-col gap-[calc(var(--np-control-base)*0.013)]'
      }
    >
      <MusicSlider
        value={currentTime}
        min={0}
        max={metadata?.duration || 0}
        disabled={!metadata}
        dimWhenDisabled={false}
        loading={loading}
        glow={transitioning}
        onChange={onChange}
        onMouseDown={onMouseDown}
        onMouseUp={onMouseUp}
        trackHeightClass={
          loading
            ? isNarrow
              ? 'h-[3px]'
              : 'h-[clamp(2px,0.5vmin,4px)]'
            : isNarrow
              ? 'h-[6px]'
              : 'h-(--np-progress-active-height) [clip-path:var(--np-progress-clip-rest)]'
        }
        // 悬停或按住：加粗（标准布局约为常态的 2.4 倍）。
        hoverHeightClass={
          isNarrow
            ? 'group-hover:h-[8px]'
            : 'group-hover:[clip-path:var(--np-progress-clip-active)]'
        }
        activeHeightClass={
          isNarrow
            ? 'group-active:h-[10px]'
            : 'group-active:[clip-path:var(--np-progress-clip-active)]'
        }
        // 整条进度条以 plus-lighter 叠加背景；已播放部分合成后约 44% 白，保留背景色调，悬停时变为纯白。
        fillColor="bg-white/30"
        // 标准布局下按住时的横向外扩与回弹动画见 NowPlayingLayouts.css。
        className="mix-blend-plus-lighter"
      />
      {/* 各元素自身混合并各自位移（见 NowPlayingLayouts.css）。行上不能有位移或混合：
          行一旦成为层叠上下文，子元素的 plus-lighter 就只与空白的行混合，而非播放器背景。 */}
      <div
        className={`grid grid-cols-[1fr_auto_1fr] items-center font-medium select-none ${
          // 标准布局：行高与字号随控制区等比缩放。
          isNarrow
            ? 'min-h-5 text-[max(1.2vh,0.8em)]'
            : 'h-[calc(var(--np-control-base)*0.04)] text-[max(10px,calc(var(--np-control-base)*0.032))]'
        }`}
      >
        <span
          className={`np-progress-time np-progress-time-start col-start-1 row-start-1 text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          {elapsed}
        </span>
        {/* 悬停时淡入的正常混合白字：plus-lighter 的纯白字边缘会叠加溢出到 255，抗锯齿过渡被截断而显出锯齿；
            正常混合下边缘与背景平滑过渡，常态的 plus-lighter 底字仍在下方透出色调。 */}
        <span
          aria-hidden="true"
          className="np-progress-time-overlay np-progress-time-start col-start-1 row-start-1 text-white opacity-0"
        >
          {elapsed}
        </span>
        {/* 音质徽标与“过渡”叠放在同一格内交叉淡化，切换时不挤动两侧时间 */}
        <span
          aria-hidden={transitioning}
          className={`np-progress-shift col-start-2 row-start-1 justify-self-center mix-blend-plus-lighter transition-[opacity,filter] duration-500 ease-out ${transitioning ? 'opacity-0 blur-[2px]' : 'opacity-100 blur-[0px]'}`}
        >
          <OnlineAudioQuality path={metadata?.path} variant="badge" />
        </span>
        <span
          aria-hidden={!transitioning}
          className={`np-progress-shift relative col-start-2 row-start-1 justify-self-center text-white mix-blend-plus-lighter transition-[opacity,filter] duration-500 ease-out ${transitioning ? 'opacity-100 blur-[0px]' : 'opacity-0 blur-[2px]'}`}
        >
          <span className="opacity-45">过渡</span>
          <span aria-hidden="true" data-active={transitioning} className="smart-mix-shine">
            过渡
          </span>
        </span>
        <span
          className={`np-progress-time np-progress-time-end col-start-3 row-start-1 text-right text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          {remaining}
        </span>
        <span
          aria-hidden="true"
          className="np-progress-time-overlay np-progress-time-end col-start-3 row-start-1 text-right text-white opacity-0"
        >
          {remaining}
        </span>
      </div>
    </div>
  );
}
