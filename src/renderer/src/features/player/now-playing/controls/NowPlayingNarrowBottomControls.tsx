import clsx from 'clsx';
import {
  NowPlayingPlayPauseButton,
  NowPlayingSkipButton,
} from '@/features/player/now-playing/controls/NowPlayingTransportButtons';
import NowPlayingToggleIcon from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';
import NowPlayingProgress from '@/features/player/now-playing/controls/NowPlayingProgress';

export function NowPlayingNarrowBottomControls({
  metadata,
  handleSeekChange,
  handleSeekStart,
  handleSeekEnd,
  isShuffling,
  toggleShuffle,
  playPrev,
  togglePlay,
  isPlaying,
  playNext,
  toggleRepeat,
  repeatMode,
}: Pick<
  NowPlayingControlsSectionProps,
  | 'metadata'
  | 'handleSeekChange'
  | 'handleSeekStart'
  | 'handleSeekEnd'
  | 'isShuffling'
  | 'toggleShuffle'
  | 'playPrev'
  | 'togglePlay'
  | 'isPlaying'
  | 'playNext'
  | 'toggleRepeat'
  | 'repeatMode'
>) {
  return (
    <div
      data-glass-fade-item
      className="flex flex-col gap-[calc(0.75rem_+_var(--np-fit)_*_0.176)] [--np-play-button-size:min(3.5rem,calc(2.75rem+var(--np-fit)*0.294))]"
    >
      {/* z-30 makes this its own blend group, so the group itself must blend with the background. */}
      <div className="relative z-30 mix-blend-plus-lighter">
        <NowPlayingProgress
          metadata={metadata}
          onChange={handleSeekChange}
          onMouseDown={handleSeekStart}
          onMouseUp={handleSeekEnd}
          variant="narrow"
        />
      </div>

      <div className="flex items-center justify-between w-full">
        <button
          onClick={toggleShuffle}
          className={clsx(
            'relative z-30 size-[var(--np-play-button-size)] shrink-0 flex items-center justify-center rounded-lg transition-opacity text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
          )}
        >
          <NowPlayingToggleIcon selected={isShuffling} icon="shuffle" />
        </button>

        <NowPlayingSkipButton
          direction="previous"
          onClick={playPrev}
          className="relative z-30 size-[calc(var(--np-play-button-size)*0.115/0.14)] shrink-0"
          iconClassName="w-[75%] h-[75%]"
        />

        <NowPlayingPlayPauseButton
          isPlaying={isPlaying}
          onClick={togglePlay}
          className="relative z-30 shrink-0 size-[var(--np-play-button-size)] rounded-full"
          iconClassName="w-[75%] h-[75%]"
          playIconClassName="ml-[6%]"
        />

        <NowPlayingSkipButton
          direction="next"
          onClick={playNext}
          className="relative z-30 size-[calc(var(--np-play-button-size)*0.115/0.14)] shrink-0"
          iconClassName="w-[75%] h-[75%]"
        />

        <button
          onClick={toggleRepeat}
          className={clsx(
            'z-30 size-[var(--np-play-button-size)] shrink-0 flex items-center justify-center rounded-lg transition-opacity relative text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
          )}
        >
          <NowPlayingToggleIcon
            selected={repeatMode !== 'off'}
            icon="repeat"
            repeatOne={repeatMode === 'one'}
          />
        </button>
      </div>
    </div>
  );
}
