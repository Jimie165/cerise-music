import type { MusicProvider, OnlineArtistLink } from '@/features/online-music/types';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';

export default function OnlineArtistLinks({
  artists,
  provider,
  onNavigate,
  linkClassName = 'hover:text-primary',
}: {
  artists: OnlineArtistLink[];
  provider: MusicProvider;
  onNavigate?: () => void;
  linkClassName?: string;
}) {
  return (
    <>
      {artists.map((artist, index) => (
        <span key={`${artist.id}:${artist.name}:${index}`}>
          {index > 0 && <span> / </span>}
          {!artist.id ? (
            <span>{artist.name}</span>
          ) : (
            <button
              data-history-target={`${provider}:artist:${artist.id}`}
              type="button"
              className={`cursor-pointer transition-colors focus-visible:outline-primary ${linkClassName}`}
              onDoubleClick={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                openOnlineDetail('artist', { provider, ...artist });
                onNavigate?.();
              }}
            >
              {artist.name}
            </button>
          )}
        </span>
      ))}
    </>
  );
}
