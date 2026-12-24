import { useTranslation } from 'react-i18next';
import { useId, useRef, useState } from 'react';
import '@/components/common/ShelfItems.css';
import { toast } from 'react-hot-toast';
import CoverImage from '@/components/common/CoverImage';
import SharedCover from '@/components/common/SharedCover';
import CardPlayButton from '@/components/common/CardPlayButton';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { sortAlbumSongs } from '@/utils/songSort';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { openOnlineAlbum } from '@/features/online-music/onlineNavigation';
import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import type { MusicProvider, OnlineAlbum } from '@/features/online-music/types';
import { errorMessage } from '@/utils/errorMessage';

export function OnlineAlbumCover({
  album,
  provider,
  compact = false,
  onInteract,
}: {
  album: OnlineAlbum;
  provider: MusicProvider;
  compact?: boolean;
  onInteract?: () => void;
}) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);

  const { playList, shufflePlay } = usePlaybackActions();
  const open = (element?: HTMLElement) => {
    onInteract?.();
    openOnlineAlbum(provider, album, element);
  };
  const play = async (action: 'play' | 'shuffle' | 'queue' | 'add' = 'play') => {
    if (busy) return;
    onInteract?.();
    setBusy(true);
    const origin = useNavigationStore.getState().activeOverlay;
    try {
      const detail = await onlineMusicService.album(provider, album.id);
      if (useNavigationStore.getState().activeOverlay !== origin) return;
      const songs = sortAlbumSongs(detail.tracks.map(onlineTrackMetadata));
      if (!songs.length) throw new Error('NO_SONGS: 专辑暂无可用曲目');
      const context = { type: 'online_album', name: album.name, id: `${provider}/${album.id}` };
      if (action === 'add') {
        useAddToPlaylistStore.getState().open(songs, { fromPlaylist: true });
      } else if (action === 'queue') {
        useLibraryStore.getState().addMultipleToNext(songs, true, context);
        toast.success(t('menu.addedToQueue'));
      } else if (action === 'shuffle') {
        await shufflePlay({ songs, context });
      } else {
        await playList({ songs, context });
      }
    } catch (error) {
      toast.error(errorMessage(error, 'load'));
    } finally {
      setBusy(false);
    }
  };
  return <AlbumCover album={album} openAlbum={open} play={play} busy={busy} compact={compact} />;
}
export function AlbumCover({
  album,
  openAlbum,
  play,
  busy,
  compact = false,
}: {
  album: Pick<OnlineAlbum, 'name' | 'cover'>;
  openAlbum: (element?: HTMLElement) => void;
  play: (mode?: 'play' | 'shuffle' | 'queue' | 'add') => Promise<void>;
  busy: boolean;
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const layoutId = useId();
  const coverButtonRef = useRef<HTMLButtonElement>(null);
  const open = () => openAlbum(coverButtonRef.current ?? undefined);
  return (
    <SharedCover
      data-shelf-cover
      layoutId={layoutId}
      aria-busy={compact ? busy : undefined}
      className="group/cover aspect-square w-full rounded-cover shadow-sm bg-neutral-200 dark:bg-neutral-800 overflow-hidden relative border border-black/5 dark:border-white/5"
    >
      <CoverImage
        src={album.cover}
        className="absolute inset-0 w-full h-full"
        iconClassName="text-6xl opacity-50"
      />
      <button
        ref={coverButtonRef}
        type="button"
        aria-label={t('library.goToAlbum', { name: album.name })}
        className="absolute inset-0 cursor-pointer focus-visible:outline-primary focus-visible:outline-offset-[-3px]"
        onClick={open}
      />
      {compact ? (
        <CardPlayButton variant="compact" onClick={() => void play()} />
      ) : (
        <>
          <div className="absolute inset-0 pointer-events-none bg-black/20 opacity-0 group-hover/cover:opacity-100 group-focus-within/cover:opacity-100 transition-opacity" />
          <div
            className="cover-reveal [--cover-reveal-dim:transparent] group-hover/cover:reveal-cover-actions group-focus-within/cover:reveal-cover-actions"
            aria-busy={busy}
          >
            <CardPlayButton
              variant="cover"
              className="bottom-(--cover-button-inset,0.75rem) left-(--cover-button-inset,0.75rem)"
              onClick={() => void play()}
            />
            <MusicContextMenu
              className="absolute bottom-(--cover-button-inset,0.75rem) right-(--cover-button-inset,0.75rem)"
              variant="cover"
              tooltipText={t('player.more')}
              type="album"
              hideSelect
              onPlay={() => {
                void play();
              }}
              onShuffle={() => {
                void play('shuffle');
              }}
              onAddToQueue={() => {
                void play('queue');
              }}
              onAddToPlaylist={() => {
                void play('add');
              }}
              onShowAlbum={open}
            />
          </div>
        </>
      )}
    </SharedCover>
  );
}

export default function OnlineAlbumCard({
  album,
  provider,
  showArtists = false,
  onInteract,
}: {
  album: OnlineAlbum;
  provider: MusicProvider;
  showArtists?: boolean;
  onInteract?: () => void;
}) {
  const date = /^\d{11,}$/.test(album.release_date)
    ? new Date(Number(album.release_date)).getFullYear().toString()
    : album.release_date.slice(0, 4);
  return (
    <article
      data-history-target={`${provider}:album:${album.id}`}
      data-music-context-target
      className="album-card"
    >
      <OnlineAlbumCover album={album} provider={provider} onInteract={onInteract} />
      <button
        type="button"
        onClick={(event) => {
          onInteract?.();
          openOnlineAlbum(provider, album, event.currentTarget.closest('article') ?? undefined);
        }}
        className="album-card-name cursor-pointer"
      >
        {album.name}
      </button>
      <span className={showArtists ? 'detail-secondary album-card-artists' : 'detail-secondary'}>
        {showArtists ? <OnlineArtistLinks artists={album.artists} provider={provider} /> : date}
      </span>
    </article>
  );
}
