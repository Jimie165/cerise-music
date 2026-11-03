import clsx from 'clsx';
import { IoPlayForward, IoPlayBack, IoPause, IoPlay, IoRepeat, IoShuffle } from 'react-icons/io5';
import CustomTooltip from '@/components/common/CustomTooltip';
import type { SongMetadata } from '@/types';

interface PlaybackControlButtonsProps {
  isMini: boolean;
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
const toggleClass = (active: boolean) =>
  clsx(
    buttonClass,
    'size-7 text-[17px]',
    active ? 'text-primary' : 'text-on-surface-variant hover:text-on-surface',
  );
const skipClass = (large: boolean) =>
  clsx(
    buttonClass,
    large ? 'size-8 text-[26px]' : 'size-7 text-[21px]',
    'text-on-surface/88 hover:text-on-surface',
  );

export function PlaybackControlButtons({
  isMini,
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
        <CustomTooltip text={'随机播放'}>
          <button
            onClick={handleBtnShuffle}
            aria-label="随机播放"
            aria-pressed={isShuffling}
            className={toggleClass(isShuffling)}
          >
            <IoShuffle />
          </button>
        </CustomTooltip>
      </div>

      <CustomTooltip text="上一首">
        <button
          onClick={handlePrev}
          aria-label="上一首"
          className={clsx(skipClass(false), isMini && 'hidden')}
        >
          <IoPlayBack />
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
          {isPlaying ? <IoPause /> : <IoPlay />}
        </button>
      </CustomTooltip>

      <CustomTooltip text="下一首">
        <button onClick={handleNext} aria-label="下一首" className={skipClass(isMini)}>
          <IoPlayForward />
        </button>
      </CustomTooltip>

      <div className={clsx(isMini && 'hidden')}>
        <CustomTooltip
          text={
            repeatMode === 'off'
              ? '重复播放已关闭'
              : repeatMode === 'all'
                ? '重复播放全部'
                : '单曲循环'
          }
        >
          <button
            onClick={handleBtnRepeat}
            aria-label="重复播放"
            className={toggleClass(repeatMode !== 'off')}
          >
            {repeatMode === 'one' ? (
              <svg
                stroke="currentColor"
                fill="currentColor"
                strokeWidth="0"
                viewBox="0 0 24 24"
                height="1em"
                width="1em"
                xmlns="http://www.w3.org/2000/svg"
              >
                <path d="M7 7h5v3l4-4-4-4v3H5v6h2V7zm10 10H7v-3l-4 4 4 4v-3h12v-6h-2v4zm1.7-14.5h1.8v7h-1.8V4.1l-1.5 1V3.6l1.5-1.1z" />
              </svg>
            ) : (
              <IoRepeat />
            )}
          </button>
        </CustomTooltip>
      </div>
    </div>
  );
}
