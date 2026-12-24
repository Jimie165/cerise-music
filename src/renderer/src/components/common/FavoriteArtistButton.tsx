import { useTranslation } from 'react-i18next';
import { twMerge } from 'tailwind-merge';
import { circleButtonClassName, circleButtonShadow } from '@/components/common/circleButton';
import StarIcon from '@/components/common/StarIcon';
import CustomTooltip from '@/components/common/CustomTooltip';
import { artistNameKey } from '@/features/library/utils/grouping';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { FavoriteArtist } from '@/types';

export default function FavoriteArtistButton({
  artist,
  className,
  fillStarOnly = false,
}: {
  artist: FavoriteArtist;
  /** Size of the button. */
  className: string;
  fillStarOnly?: boolean;
}) {
  const { t } = useTranslation();
  const isFavorite = useLibraryStore((state) =>
    state.favoriteArtists.has(artistNameKey(artist.name)),
  );
  const toggleFavoriteArtist = useLibraryStore((state) => state.toggleFavoriteArtist);
  const label = isFavorite ? t('common.undoFavorite') : t('common.favorite');
  return (
    <CustomTooltip text={label}>
      <button
        type="button"
        aria-label={t(isFavorite ? 'shelf.undoFavoriteArtist' : 'shelf.favoriteArtist', {
          name: artist.name,
        })}
        onClick={() => void toggleFavoriteArtist(artist)}
        className={twMerge(
          isFavorite && !fillStarOnly
            ? [
                circleButtonShadow,
                'flex items-center justify-center rounded-full bg-primary text-on-primary transition-opacity hover:opacity-90',
              ]
            : circleButtonClassName,
          'shrink-0 active:scale-100',
          className,
        )}
      >
        <StarIcon selected={isFavorite} />
      </button>
    </CustomTooltip>
  );
}
