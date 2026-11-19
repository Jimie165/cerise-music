import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import type { MusicProvider, OnlineArtist } from '@/features/online-music/types';
import '@/features/search/SearchResults.css';

interface OnlineArtistCardProps {
  artist: OnlineArtist;
  provider: MusicProvider;
  onInteract?: () => void;
}

export function ArtistArtwork({ artist, onOpen }: { artist: OnlineArtist; onOpen: () => void }) {
  return (
    <SharedCover data-shelf-cover className="search-portrait">
      <CoverImage src={artist.cover} fallback="artist" className="absolute inset-0 size-full" />
      <button
        type="button"
        aria-label={`前往艺人 ${artist.name}`}
        onClick={onOpen}
        className="absolute inset-0 rounded-full"
      />
    </SharedCover>
  );
}

export default function OnlineArtistCard({ artist, provider, onInteract }: OnlineArtistCardProps) {
  const open = () => {
    onInteract?.();
    openOnlineDetail('artist', { provider, id: artist.id, name: artist.name });
  };
  return (
    <article data-history-target={`${provider}:artist:${artist.id}`} className="search-artist">
      <ArtistArtwork artist={artist} onOpen={open} />
      <button type="button" className="search-artist-name" onClick={open}>
        {artist.name}
      </button>
    </article>
  );
}
