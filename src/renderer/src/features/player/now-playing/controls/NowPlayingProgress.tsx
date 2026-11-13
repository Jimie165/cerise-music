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
  const loading = usePlaybackLoadingVisible();
  const isNarrow = variant === 'narrow';

  return (
    <div className="flex flex-col gap-1.5">
      <MusicSlider
        value={currentTime}
        min={0}
        max={metadata?.duration || 0}
        disabled={!metadata}
        dimWhenDisabled={false}
        loading={loading}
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
        className="mix-blend-plus-lighter"
      />
      <div className="grid min-h-5 grid-cols-[1fr_auto_1fr] items-center font-medium select-none text-[length:max(1.2vh,0.8em)]">
        <span
          className={`col-start-1 row-start-1 text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          {formatTime(currentTime)}
        </span>
        <OnlineAudioQuality
          path={metadata?.path}
          variant="badge"
          className="col-start-2 row-start-1 justify-self-center"
        />
        <span
          className={`col-start-3 row-start-1 text-right text-white mix-blend-plus-lighter ${isNarrow ? 'opacity-50' : 'opacity-40'}`}
        >
          -{formatTime(Math.max(0, Math.floor(metadata?.duration || 0) - Math.floor(currentTime)))}
        </span>
      </div>
    </div>
  );
}
