import clsx from 'clsx';
import CoverImage from '@/components/common/CoverImage';
import { useArtistPhoto } from '@/features/library/useArtistPortraits';
import type { ArtistData } from '@/features/library/utils/grouping';
import type { CoverThumbnailSize } from '@shared/online-artwork';

/** The photo of an artist who is known online, otherwise the cover of one of their songs. */
export default function ArtistPortrait({
  artist,
  className,
  iconClassName,
  thumbnail,
}: {
  artist: Pick<ArtistData, 'name' | 'songs' | 'cover'>;
  /** Size and outline of the circle. */
  className: string;
  iconClassName?: string;
  thumbnail?: CoverThumbnailSize;
}) {
  const { name, songs, cover } = artist;
  const { ref, photo } = useArtistPhoto<HTMLSpanElement>(name, songs);

  return (
    <span
      ref={ref}
      className={clsx(
        'block shrink-0 overflow-hidden rounded-full bg-surface-container',
        className,
      )}
    >
      <CoverImage
        fallback="artist"
        song={songs[0]}
        src={photo || cover}
        className="size-full object-cover"
        iconClassName={iconClassName}
        thumbnail={thumbnail}
      />
    </span>
  );
}
