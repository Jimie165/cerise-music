import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { useLibraryStore } from '@/store/useLibraryStore';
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
  const { t } = useTranslation();
  const isRadio = useLibraryStore((state) =>
    Boolean(state.queueContext?.radio || state.queueContext?.station),
  );
  return (
    <div className="flex flex-col gap-[calc(0.75rem+var(--np-fit)*0.176)] [--np-play-button-size:min(3.5rem,calc(2.75rem+var(--np-fit)*0.294))]">
      {/* Fade each control at its own blend boundary so it can still blend with the player backdrop. */}
      {/* 隐藏时下沉：进度条 60px、播放按钮 48px（底部按钮行 36px 见布局）。translate 放在自带混合的
          元素上，不改变它们与背景的混合关系。 */}
      <div
        data-glass-fade-item
        className="relative z-30 translate-y-[calc(var(--np-controls-shift,0)*60px)] mix-blend-plus-lighter"
      >
        <NowPlayingProgress
          metadata={metadata}
          onChange={handleSeekChange}
          onMouseDown={handleSeekStart}
          onMouseUp={handleSeekEnd}
          variant="narrow"
        />
      </div>

      <div className="flex items-center justify-between w-full [&>button]:opacity-(--glass-fade) [&>button]:translate-y-[calc(var(--np-controls-shift,0)*48px)]">
        {isRadio ? (
          <span aria-hidden="true" className="size-(--np-play-button-size) shrink-0" />
        ) : (
          <button
            onClick={toggleShuffle}
            aria-label={t('common.shuffle')}
            className={clsx(
              'relative z-30 size-[calc(var(--np-play-button-size)*0.496)] m-[calc(var(--np-play-button-size)*0.252)] shrink-0 flex items-center justify-center rounded-full text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
            )}
          >
            <NowPlayingToggleIcon selected={isShuffling} icon="shuffle" />
          </button>
        )}

        <NowPlayingSkipButton
          direction="previous"
          onClick={playPrev}
          className="relative z-30 shrink-0 ml-[calc(var(--np-play-button-size)*-0.0147)] mr-[calc(var(--np-play-button-size)*-0.0639)]"
        />

        <NowPlayingPlayPauseButton
          isPlaying={isPlaying}
          onClick={togglePlay}
          className="relative z-30 shrink-0 size-(--np-play-button-size) rounded-full"
          iconClassName="w-[75%] h-[75%]"
          playOffset={4}
        />

        <NowPlayingSkipButton
          direction="next"
          onClick={playNext}
          className="relative z-30 shrink-0 ml-[calc(var(--np-play-button-size)*-0.0639)] mr-[calc(var(--np-play-button-size)*-0.0147)]"
        />

        {isRadio ? (
          <span aria-hidden="true" className="size-(--np-play-button-size) shrink-0" />
        ) : (
          <button
            onClick={toggleRepeat}
            aria-label={t('common.repeat')}
            className={clsx(
              'z-30 size-[calc(var(--np-play-button-size)*0.496)] m-[calc(var(--np-play-button-size)*0.252)] shrink-0 flex items-center justify-center rounded-full relative text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
            )}
          >
            <NowPlayingToggleIcon
              selected={repeatMode !== 'off'}
              icon="repeat"
              repeatOne={repeatMode === 'one'}
            />
          </button>
        )}
      </div>
    </div>
  );
}
