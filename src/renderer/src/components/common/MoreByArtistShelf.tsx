import { useTranslation } from 'react-i18next';
import type { ReactNode } from 'react';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import SectionTitleButton from '@/components/common/SectionTitleButton';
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
  const { t } = useTranslation();
  const label = t('shelf.moreByArtist', { artist });
  return (
    <section className="more-by-artist">
      <h2>
        {onOpenAll ? (
          <SectionTitleButton onClick={onOpenAll}>{label}</SectionTitleButton>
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
