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

const buttonClass =
  'grid shrink-0 place-items-center rounded-full transition-[color,scale] active:scale-90 focus-visible:outline-2 focus-visible:outline-primary';
const toggleClass = (active: boolean, disabled = false) =>
  clsx(
    buttonClass,
    'size-7 text-[22px]',
    disabled
      ? 'cursor-not-allowed text-on-surface/25 active:scale-100'
      : active
        ? 'text-primary'
        : 'text-on-surface-variant hover:text-on-surface',
  );
const skipClass = (large: boolean) =>
  clsx(
    buttonClass,
    large ? 'size-8 text-[26px]' : 'size-7 text-[21px]',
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
  return (
    <div
      className={clsx(
        'relative z-10 row-start-1 flex min-w-0 items-center gap-1',
        isMini ? 'col-start-2 justify-end' : 'col-start-1 justify-center',
      )}
    >
      <div className={clsx(isMini && 'hidden')}>
        <CustomTooltip text={isRadio ? '电台不支持随机播放' : '随机播放'}>
          <button
            onClick={isRadio ? undefined : handleBtnShuffle}
            disabled={isRadio}
            aria-label="随机播放"
            aria-pressed={!isRadio && isShuffling}
            className={toggleClass(!isRadio && isShuffling, isRadio)}
          >
            <NowPlayingGlyph icon="shuffle" />
          </button>
        </CustomTooltip>
      </div>

      <CustomTooltip text="上一首">
        <button
          onClick={handlePrev}
          aria-label="上一首"
          className={clsx(skipClass(false), isMini && 'hidden')}
        >
          <NowPlayingTransportIcon icon="previous" className="size-[1em]" />
        </button>
      </CustomTooltip>

      <CustomTooltip text={!metadata ? '没有歌曲' : isPlaying ? '暂停' : '播放'}>
        <button
          onClick={metadata ? togglePlay : undefined}
          disabled={!metadata}
          aria-label={isPlaying ? '暂停' : '播放'}
          className={clsx(
            buttonClass,
            isMini ? 'size-8 text-[30px]' : 'size-7 text-[26px]',
            metadata
              ? 'cursor-pointer text-on-surface hover:scale-105'
              : 'cursor-not-allowed text-on-surface/25',
          )}
        >
          <NowPlayingTransportIcon icon={isPlaying ? 'pause' : 'play'} className="size-[1em]" />
        </button>
      </CustomTooltip>

      <CustomTooltip text="下一首">
        <button onClick={handleNext} aria-label="下一首" className={skipClass(isMini)}>
          <NowPlayingTransportIcon icon="next" className="size-[1em]" />
        </button>
      </CustomTooltip>

      <div className={clsx(isMini && 'hidden')}>
        <CustomTooltip
          text={
            isRadio
              ? '电台不支持重复播放'
              : repeatMode === 'off'
                ? '重复播放已关闭'
                : repeatMode === 'all'
                  ? '重复播放全部'
                  : '单曲循环'
          }
        >
          <button
            onClick={isRadio ? undefined : handleBtnRepeat}
            disabled={isRadio}
            aria-label="重复播放"
            className={toggleClass(!isRadio && repeatMode !== 'off', isRadio)}
          >
            <NowPlayingGlyph icon="repeat" repeatOne={!isRadio && repeatMode === 'one'} />
          </button>
        </CustomTooltip>
      </div>
    </div>
  );
}
