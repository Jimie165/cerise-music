import { useTranslation } from 'react-i18next';
import { useLibraryStore } from '@/store/useLibraryStore';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import StarIcon from '@/components/common/StarIcon';
import clsx from 'clsx';
import {
  NowPlayingPlayPauseButton,
  NowPlayingSkipButton,
} from '@/features/player/now-playing/controls/NowPlayingTransportButtons';
import NowPlayingToggleIcon from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { PlayerMenuWrapper } from '@/features/player/now-playing/controls/PlayerMenuButton';
import OverflowMarquee from '@/components/common/OverflowMarquee';
import type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';
import { useNowPlayingNavigation } from '@/features/player/now-playing/controls/useNowPlayingNavigation';
import NowPlayingProgress from '@/features/player/now-playing/controls/NowPlayingProgress';

export type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';
export { NowPlayingNarrowHeader } from '@/features/player/now-playing/controls/NowPlayingNarrowHeader';
export { NowPlayingNarrowBottomControls } from '@/features/player/now-playing/controls/NowPlayingNarrowBottomControls';

export default function NowPlayingControlsSection({
  controlsRef,
  metadata,
  marqueeResetToken,
  onClose,
  toggleFavorite,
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
}: NowPlayingControlsSectionProps) {
  const { t } = useTranslation();
  const favorite = useLibraryStore((state) =>
    metadata && state.favoritesLoaded ? state.isFavorite(metadata) : Boolean(metadata?.is_favorite),
  );
  const isRadio = useLibraryStore((state) =>
    Boolean(state.queueContext?.radio || state.queueContext?.station),
  );
  const { canNavigate, handleOpenArtist, handleOpenAlbum } = useNowPlayingNavigation({
    metadata,
    onClose,
  });

  return (
    <div
      ref={controlsRef}
      className="flex flex-col gap-[calc(var(--np-control-base)*0.017)] shrink-0 transition-[width] duration-0 ease-linear [--np-play-button-size:calc(var(--np-control-base)*0.14)] [--np-mode-icon-size:calc(var(--np-control-base)*0.045)]"
      style={{ width: '100%' }}
    >
      {/* 歌名、艺人、操作按钮及纵向间距随控制区宽度缩放，仅在极小窗口保底。 */}
      <div className="flex items-center justify-between mt-[calc(var(--np-control-base)*0.017)]">
        <div className="flex flex-col min-w-0 flex-1 pr-[clamp(0.125rem,0.3vmin,0.25rem)]">
          <OverflowMarquee
            resetToken={`title-${marqueeResetToken}-${metadata?.path || metadata?.title || 'empty'}`}
            smoothFade
            behavior="auto-then-hover"
            className="text-[max(0.8125rem,calc(var(--np-control-base)*0.05))] font-bold text-white leading-tight"
          >
            <h1 className="whitespace-nowrap">{metadata?.title || t('common.notPlaying')}</h1>
          </OverflowMarquee>
          <OverflowMarquee
            resetToken={`meta-${marqueeResetToken}-${metadata?.path || metadata?.artist || 'empty'}`}
            smoothFade
            behavior="auto-then-hover"
            className="mt-[calc(var(--np-control-base)*0.009)] text-[max(0.75rem,calc(var(--np-control-base)*0.045))] font-medium leading-tight text-white opacity-45 mix-blend-plus-lighter"
            contentClassName="flex w-max items-center gap-1 whitespace-nowrap"
          >
            <span
              onClick={(e) => {
                e.stopPropagation();
                if (!metadata?.online?.artists?.length) handleOpenArtist();
              }}
              className={clsx(
                'transition-colors',
                canNavigate && !metadata?.online?.artists?.length
                  ? 'hover:underline hover:opacity-75 active:opacity-50 cursor-pointer'
                  : 'cursor-default',
              )}
              role="presentation"
            >
              {metadata?.online?.artists?.length ? (
                <OnlineArtistLinks
                  artists={metadata.online.artists}
                  provider={metadata.online.provider}
                  onNavigate={onClose}
                  linkClassName="hover:underline hover:opacity-75 active:opacity-50"
                />
              ) : (
                metadata?.artist || t('common.unknownArtist')
              )}
            </span>
            {metadata?.album && (
              <>
                <span>—</span>
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    handleOpenAlbum();
                  }}
                  className={clsx(
                    'transition-colors',
                    canNavigate
                      ? 'hover:underline hover:opacity-75 active:opacity-50 cursor-pointer'
                      : 'cursor-default',
                  )}
                  role="presentation"
                >
                  {metadata.album}
                </span>
              </>
            )}
          </OverflowMarquee>
        </div>
        <div className="flex items-center gap-[calc(var(--np-control-base)*0.025)] shrink-0 mix-blend-plus-lighter">
          <button
            onClick={() => {
              if (metadata && (typeof metadata.id === 'number' || Boolean(metadata.online))) {
                void toggleFavorite(metadata).catch(console.error);
              }
            }}
            aria-label={favorite ? t('common.undoFavorite') : t('common.favorite')}
            aria-pressed={favorite}
            disabled={!metadata || (typeof metadata.id !== 'number' && !metadata.online)}
            className={clsx(
              'size-(--np-metadata-action-size) shrink-0 rounded-full flex items-center justify-center text-white',
              metadata && (typeof metadata.id === 'number' || Boolean(metadata.online))
                ? 'group/favorite cursor-pointer'
                : 'opacity-30 cursor-default',
            )}
          >
            <StarIcon selected={favorite} cutout />
          </button>

          <PlayerMenuWrapper
            metadata={metadata}
            onClose={onClose}
            sizeClassName="size-(--np-metadata-action-size)"
          />
        </div>
      </div>

      <div className="mt-[calc(var(--np-control-base)*0.017)]">
        <NowPlayingProgress
          metadata={metadata}
          onChange={handleSeekChange}
          onMouseDown={handleSeekStart}
          onMouseUp={handleSeekEnd}
          variant="standard"
        />
      </div>

      {/* 横向各按钮中心位于控制区宽度的 3.7% / 29.4% / 50% / 70.6% / 96.3%；
          纵向行中心距进度条中心 0.196 倍控制区宽度。上边距由此反推：
          0.196W − 半行高 0.07W − 控制区间距 0.017W − 时间行 0.04W − 时间行间距 0.013W − 滑块根节点半高。 */}
      <div className="relative w-full h-(--np-play-button-size) mt-[calc(var(--np-control-base)*0.056-var(--np-progress-active-height)/2)]">
        {!isRadio && (
          <button
            onClick={toggleShuffle}
            aria-label={t('common.shuffle')}
            className={clsx(
              'absolute top-1/2 left-[3.7%] ml-[calc(-0.07*var(--np-control-base))] mt-[calc(-0.07*var(--np-control-base))] size-[calc(var(--np-control-base)*0.14)] flex items-center justify-center rounded-lg transition-opacity text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
            )}
          >
            <NowPlayingToggleIcon selected={isShuffling} icon="shuffle" />
          </button>
        )}

        <NowPlayingSkipButton
          direction="previous"
          onClick={playPrev}
          className="absolute top-1/2 left-[29.4%] ml-[calc(-0.0575*var(--np-control-base))] mt-[calc(-0.0575*var(--np-control-base))] size-[calc(var(--np-control-base)*0.115)]"
          iconClassName="w-[75%] h-[75%]"
        />

        <NowPlayingPlayPauseButton
          isPlaying={isPlaying}
          onClick={togglePlay}
          className="absolute top-1/2 left-1/2 -ml-[calc(var(--np-play-button-size)/2)] -mt-[calc(var(--np-play-button-size)/2)] size-(--np-play-button-size) rounded-full"
          iconClassName="w-[75%] h-[75%]"
          playOffset={2.67}
        />

        <NowPlayingSkipButton
          direction="next"
          onClick={playNext}
          className="absolute top-1/2 left-[70.6%] ml-[calc(-0.0575*var(--np-control-base))] mt-[calc(-0.0575*var(--np-control-base))] size-[calc(var(--np-control-base)*0.115)]"
          iconClassName="w-[75%] h-[75%]"
        />

        {!isRadio && (
          <button
            onClick={toggleRepeat}
            aria-label={t('common.repeat')}
            className={clsx(
              'absolute top-1/2 left-[96.3%] ml-[calc(-0.07*var(--np-control-base))] mt-[calc(-0.07*var(--np-control-base))] size-[calc(var(--np-control-base)*0.14)] flex items-center justify-center rounded-lg transition-opacity text-white mix-blend-plus-lighter group/toggle [&:hover>svg[data-selected=false]]:opacity-60',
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
