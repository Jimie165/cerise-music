import clsx from 'clsx';
import { IoStar, IoStarOutline } from 'react-icons/io5';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import { artistNameKey } from '@/features/library/utils/grouping';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { FavoriteArtist } from '@/types';

export default function FavoriteArtistButton({
  artist,
  className,
}: {
  artist: FavoriteArtist;
  /** Size of the button and its icon. */
  className: string;
}) {
  const isFavorite = useLibraryStore((state) =>
    state.favoriteArtists.has(artistNameKey(artist.name)),
  );
  const toggleFavoriteArtist = useLibraryStore((state) => state.toggleFavoriteArtist);
  const label = isFavorite ? '取消喜爱' : '喜爱';
  return (
    <CustomTooltip text={label}>
      <button
        type="button"
        aria-label={`${label}艺人 ${artist.name}`}
        onClick={() => void toggleFavoriteArtist(artist)}
        className={clsx(
          isFavorite
            ? 'flex items-center justify-center rounded-full bg-primary text-on-primary transition-[opacity,scale] hover:opacity-90 active:scale-95'
            : circleButtonClassName,
          className,
        )}
      >
        {isFavorite ? <IoStar /> : <IoStarOutline />}
      </button>
    </CustomTooltip>
  );
}
