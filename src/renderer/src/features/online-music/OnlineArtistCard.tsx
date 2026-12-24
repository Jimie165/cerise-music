import type { Ref } from 'react';
import { useTranslation } from 'react-i18next';
import CoverImage from '@/components/common/CoverImage';
import ArtistPortrait from '@/components/common/ArtistPortrait';
import SharedCover from '@/components/common/SharedCover';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import type { MusicProvider, OnlineArtist } from '@/features/online-music/types';
import '@/features/search/SearchResults.css';

interface OnlineArtistCardProps {
  artist: OnlineArtist;
  provider: MusicProvider;
  onInteract?: () => void;
  framed?: boolean;
}

export function ArtistArtwork({
  artist,
  onOpen,
  framed = false,
}: {
  artist: OnlineArtist;
  onOpen: () => void;
  framed?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <SharedCover
      data-shelf-cover
      className={
        framed
          ? 'aspect-square w-full overflow-hidden rounded-cover bg-surface-container apple-lockup-shadow'
          : 'search-portrait'
      }
    >
      {framed ? (
        <ArtistPortrait src={artist.cover} />
      ) : (
        <CoverImage src={artist.cover} fallback="artist" className="absolute inset-0 size-full" />
      )}
      <button
        type="button"
        aria-label={t('library.goToArtist', { name: artist.name })}
        onClick={onOpen}
        className={`absolute inset-0 cursor-pointer ${framed ? 'rounded-cover' : 'rounded-full'}`}
      />
    </SharedCover>
  );
}

export default function OnlineArtistCard({
  artist,
  provider,
  onInteract,
  framed,
}: OnlineArtistCardProps) {
  const open = () => {
    onInteract?.();
    openOnlineDetail('artist', { provider, id: artist.id, name: artist.name });
  };
  return (
    <ArtistCard
      artist={artist}
      open={open}
      framed={framed}
      historyTarget={`${provider}:artist:${artist.id}`}
    />
  );
}
export function ArtistCard({
  ref,
  artist,
  open,
  framed,
  historyTarget,
}: {
  ref?: Ref<HTMLElement>;
  artist: OnlineArtist;
  open: () => void;
  framed?: boolean;
  historyTarget: string;
}) {
  return (
    <article ref={ref} data-history-target={historyTarget} className="search-artist">
      <ArtistArtwork artist={artist} onOpen={open} framed={framed} />
      <button type="button" className="search-artist-name cursor-pointer" onClick={open}>
        {artist.name}
      </button>
    </article>
  );
}
