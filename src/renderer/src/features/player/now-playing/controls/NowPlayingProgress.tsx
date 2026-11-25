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

  return (
    <div
      className={
        isNarrow
          ? 'flex flex-col gap-1.5'
          : 'flex flex-col gap-[calc(var(--np-control-base)*0.013)]'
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
              : 'h-[clamp(4px,1vmin,8px)]'
        }
        hoverHeightClass={
          isNarrow ? 'group-hover:h-[8px]' : 'group-hover:h-[clamp(7px,1.75vmin,14px)]'
        }
        activeHeightClass={
          isNarrow ? 'group-active:h-[10px]' : 'group-active:h-[clamp(8px,2vmin,16px)]'
        }
        // 整条进度条以 plus-lighter 叠加背景；已播放部分合成后约 44% 白，保留背景色调。
        fillColor="bg-white/30"
        className="mix-blend-plus-lighter"
      />
      <div className="grid min-h-5 grid-cols-[1fr_auto_1fr] items-center font-medium select-none text-[max(1.2vh,0.8em)]">
        <span
          className={`col-start-1 row-start-1 text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          {formatTime(currentTime)}
        </span>
        {/* 音质徽标与“过渡”叠放在同一格内交叉淡化，切换时不挤动两侧时间 */}
        <span
          aria-hidden={transitioning}
          className={`col-start-2 row-start-1 justify-self-center mix-blend-plus-lighter transition-[opacity,filter] duration-500 ease-out ${transitioning ? 'opacity-0 blur-[2px]' : 'opacity-100 blur-[0px]'}`}
        >
          <OnlineAudioQuality path={metadata?.path} variant="badge" />
        </span>
        <span
          aria-hidden={!transitioning}
          className={`relative col-start-2 row-start-1 justify-self-center text-white mix-blend-plus-lighter transition-[opacity,filter] duration-500 ease-out ${transitioning ? 'opacity-100 blur-[0px]' : 'opacity-0 blur-[2px]'}`}
        >
          <span className="opacity-45">过渡</span>
          <span aria-hidden="true" data-active={transitioning} className="smart-mix-shine">
            过渡
          </span>
        </span>
        <span
          className={`col-start-3 row-start-1 text-right text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          -{formatTime(Math.max(0, Math.floor(metadata?.duration || 0) - Math.floor(currentTime)))}
        </span>
      </div>
    </div>
  );
}
