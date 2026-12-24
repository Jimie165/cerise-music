import { useTranslation } from 'react-i18next';
import { useLibraryStore } from '@/store/useLibraryStore';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import StarIcon from '@/components/common/StarIcon';
import clsx from 'clsx';
import OverflowMarquee from '@/components/common/OverflowMarquee';
import { PlayerMenuWrapper } from '@/features/player/now-playing/controls/PlayerMenuButton';
import type { NowPlayingControlsSectionProps } from '@/features/player/now-playing/controls/NowPlayingControlTypes';
import { useNowPlayingNavigation } from '@/features/player/now-playing/controls/useNowPlayingNavigation';

export function NowPlayingNarrowHeader({
  metadata,
  marqueeResetToken,
  onClose,
  toggleFavorite,
  compact,
}: Pick<
  NowPlayingControlsSectionProps,
  'metadata' | 'marqueeResetToken' | 'onClose' | 'toggleFavorite'
> & { compact?: boolean }) {
  const { t } = useTranslation();
  const leadingFade = compact ? '12px' : 'min(1.3em, 4.4cqw)';
  const favorite = useLibraryStore((state) =>
    metadata && state.favoritesLoaded ? state.isFavorite(metadata) : Boolean(metadata?.is_favorite),
  );
  const { canNavigate, handleOpenArtist, handleOpenAlbum } = useNowPlayingNavigation({
    metadata,
    onClose,
  });

  return (
    <div className="flex items-center gap-[clamp(0.125rem,0.3vmin,0.25rem)] min-w-0 [--np-metadata-action-size:clamp(1.625rem,4.18vmin,2.475rem)]">
      <div className="flex flex-col min-w-0 flex-1 text-[calc(clamp(0.875rem,2.32vw,1.1875rem)*8/7)]">
        <OverflowMarquee
          resetToken={`narrow-title-${marqueeResetToken}-${metadata?.path || metadata?.title || 'empty'}`}
          smoothFade
          leadingFade={leadingFade}
          behavior="auto-then-hover"
          className="font-bold text-white leading-tight"
        >
          <h1 className="whitespace-nowrap">{metadata?.title || t('common.notPlaying')}</h1>
        </OverflowMarquee>
        <OverflowMarquee
          resetToken={`narrow-meta-${marqueeResetToken}-${metadata?.path || metadata?.artist || 'empty'}`}
          smoothFade
          leadingFade={leadingFade}
          behavior="auto-then-hover"
          className="mt-1 text-[calc(1em*13/15)] font-medium leading-tight text-white opacity-45 mix-blend-plus-lighter"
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

      <div className="flex items-center gap-2 shrink-0 mix-blend-plus-lighter">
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
          sizeClassName="size-[var(--np-metadata-action-size)]"
        />
      </div>
    </div>
  );
}
