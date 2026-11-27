import type { ReactNode } from 'react';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import SectionChevron from '@/components/common/SectionChevron';
import '@/components/common/MoreByArtistShelf.css';

/** The shelf shows at most this many albums; the heading opens the artist's full list. */
export const MORE_BY_ARTIST_LIMIT = 15;

export default function MoreByArtistShelf({
  artist,
  onOpenAll,
  children,
}: {
  artist: string;
  /** Links the heading to the full list; omitted when the shelf already shows every album. */
  onOpenAll?: () => void;
  children: ReactNode;
}) {
  const label = `更多${artist}的作品`;
  return (
    <section className="more-by-artist">
      <h2>
        {onOpenAll ? (
          <button type="button" onClick={onOpenAll}>
            <span>{label}</span>
            <SectionChevron />
          </button>
        ) : (
          <span>{label}</span>
        )}
      </h2>
      <HorizontalShelf label={label} className="album-shelf" alignToCover>
        {children}
      </HorizontalShelf>
    </section>
  );
}
