import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import CustomTooltip from '@/components/common/CustomTooltip';
import { NowPlayingGlyph } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import NowPlayingTransportIcon from '@/features/player/now-playing/controls/NowPlayingTransportIcon';
import type { SongMetadata } from '@/types';

interface PlaybackControlButtonsProps {
  isMini: boolean;
  isRadio?: boolean;
  metadata: SongMetadata | null;
  isPlaying: boolean;
  isShuffling: boolean;
  repeatMode: 'off' | 'all' | 'one';
  togglePlay: () => void;
  handlePrev: () => void;
  handleNext: () => void;
  handleBtnShuffle: () => void;
  handleBtnRepeat: () => void;
}

// The square icon must not widen the round button's clickable area.
const buttonClass =
  '[&>svg]:pointer-events-none grid shrink-0 place-items-center rounded-full transition-[color,scale] active:scale-90 focus-visible:outline-2 focus-visible:outline-primary';
const toggleClass = (active: boolean, disabled = false) =>
  clsx(
    buttonClass,
    'm-0.75 size-5.5 text-[20px]',
    disabled
      ? 'text-on-surface/25 active:scale-100'
      : active
        ? 'text-primary'
        : 'text-on-surface/45 hover:text-on-surface',
  );
const skipClass = (large: boolean) =>
  clsx(
    buttonClass,
    large ? 'size-8 text-[26px]' : 'm-0.75 size-5.5 text-[21px]',
    'text-on-surface/88 hover:text-on-surface',
  );

export function PlaybackControlButtons({
  isMini,
  isRadio = false,
  metadata,
  isPlaying,
  isShuffling,
  repeatMode,
  togglePlay,
  handlePrev,
  handleNext,
  handleBtnShuffle,
  handleBtnRepeat,
}: PlaybackControlButtonsProps) {
  const { t } = useTranslation();
  return (
    <div
      className={clsx(
        'relative z-10 row-start-1 flex min-w-0 items-center',
        isMini ? 'col-start-2 justify-end gap-1' : 'col-start-1 -mr-1.25 justify-center gap-px',
      )}
    >
      <div className={clsx(isMini && 'hidden')}>
        <CustomTooltip text={isRadio ? t('player.shuffleUnavailable') : t('common.shuffle')}>
          <button
            onClick={isRadio ? undefined : handleBtnShuffle}
            disabled={isRadio}
            aria-label={t('common.shuffle')}
            aria-pressed={!isRadio && isShuffling}
            className={toggleClass(!isRadio && isShuffling, isRadio)}
          >
            <NowPlayingGlyph icon="shuffle" />
          </button>
        </CustomTooltip>
      </div>

      <CustomTooltip text={t('common.previous')}>
        <button
          onClick={handlePrev}
          aria-label={t('common.previous')}
          className={clsx(skipClass(false), isMini && 'hidden')}
        >
          <NowPlayingTransportIcon icon="previous" className="size-[1em]" />
        </button>
      </CustomTooltip>

      <CustomTooltip
        text={!metadata ? t('player.noSong') : isPlaying ? t('common.pause') : t('common.play')}
      >
        <button
          onClick={metadata ? togglePlay : undefined}
          disabled={!metadata}
          aria-label={isPlaying ? t('common.pause') : t('common.play')}
          className={clsx(
            buttonClass,
            'size-8',
            isMini ? 'text-[30px]' : 'text-[25.5px]',
            metadata ? 'text-on-surface hover:scale-105' : 'text-on-surface/25',
          )}
        >
          <NowPlayingTransportIcon icon={isPlaying ? 'pause' : 'play'} className="size-[1em]" />
        </button>
      </CustomTooltip>

      <CustomTooltip text={t('common.next')}>
        <button onClick={handleNext} aria-label={t('common.next')} className={skipClass(isMini)}>
          <NowPlayingTransportIcon icon="next" className="size-[1em]" />
        </button>
      </CustomTooltip>

      <div className={clsx(isMini && 'hidden')}>
        <CustomTooltip
          text={
            isRadio
              ? t('player.repeatUnavailable')
              : repeatMode === 'off'
                ? t('player.repeatOff')
                : repeatMode === 'all'
                  ? t('player.repeatAll')
                  : t('player.repeatOne')
          }
        >
          <button
            onClick={isRadio ? undefined : handleBtnRepeat}
            disabled={isRadio}
            aria-label={t('common.repeat')}
            className={toggleClass(!isRadio && repeatMode !== 'off', isRadio)}
          >
            <NowPlayingGlyph icon="repeat" repeatOne={!isRadio && repeatMode === 'one'} />
          </button>
        </CustomTooltip>
      </div>
    </div>
  );
}
