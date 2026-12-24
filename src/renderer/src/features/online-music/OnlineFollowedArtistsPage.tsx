import { useTranslation } from 'react-i18next';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import OnlineArtistCard from '@/features/online-music/OnlineArtistCard';
import type { MusicProvider, OnlineArtist } from '@/features/online-music/types';
import '@/features/online-music/OnlineDetailPage.css';

export default function OnlineFollowedArtistsPage({
  provider,
  artists,
}: {
  provider: MusicProvider;
  artists: OnlineArtist[];
}) {
  const { t } = useTranslation();
  return (
    <div className="online-detail">
      <DetailScrollHeader />
      <div className="online-detail-content even-inset pb-10">
        <header className="online-collection-heading">
          <h1>{t('online.favoriteArtists')}</h1>
        </header>
        <div className="content-grid-large-host">
          <div className="grid content-grid-large">
            {artists.map((artist) => (
              <OnlineArtistCard key={artist.id} artist={artist} provider={provider} framed />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
