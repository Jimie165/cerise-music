import { getCoverTransitionSource } from '@/utils/viewTransition';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import type { SongMetadata } from '@/types';
import { useState } from 'react';
import toast from 'react-hot-toast';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { type PlayMode } from '@/features/online-music/OnlineRecommendations';
import { songMatchesAlbum } from '@/features/library/utils/grouping';
import { libraryService } from '@/services/libraryService';
import { useNavigationStore } from '@/store/useNavigationStore';
import { sortAlbumSongs } from '@/utils/songSort';
import type { Release } from '@/features/home/personalCatalog';

import { useCollectionActions } from '@/features/online-music/useRecommendationActions';
import { errorMessage } from '@/utils/errorMessage';

export function openPersonalAlbum(song: SongMetadata, element?: HTMLElement) {
  const { album: name, online } = song;
  const artist = song.album_artist || song.artist;
  const cover = song.cover_path || '';
  const source = online ? { provider: online.provider, id: online.album_id } : undefined;
  const transition = element && getCoverTransitionSource(element);
  const transitionSource = transition?.images?.length ? transition : undefined;
  if (source) openOnlineDetail('album', { ...source, name, artist, cover }, transitionSource);
  else
    useNavigationStore
      .getState()
      .push({ type: 'album_detail', data: { name, artist, cover }, transitionSource });
}

export function useAlbumActions() {
  const [busy, setBusy] = useState(false);
  const play = useCollectionActions();
  async function playAlbum(
    name: string,
    artist: string,
    source: { provider: Release['provider']; id: string } | undefined,
    mode: PlayMode = 'play',
  ) {
    if (busy) return;
    const origin = useNavigationStore.getState().activeOverlay;
    setBusy(true);
    try {
      const songs = source
        ? (await onlineMusicService.album(source.provider, source.id)).tracks.map(
            onlineTrackMetadata,
          )
        : (await libraryService.getLibrarySongs()).filter((s) => songMatchesAlbum(s, name, artist));
      if (useNavigationStore.getState().activeOverlay !== origin) return;
      if (!songs.length) throw new Error('NO_SONGS: 专辑暂无可用曲目');
      play(
        sortAlbumSongs(songs),
        {
          type: source ? 'online_album' : 'album_detail',
          name,
          id: source ? source.provider + '/' + source.id : name,
        },
        mode,
      );
    } catch (error) {
      toast.error(errorMessage(error, 'loadAlbum'));
    } finally {
      setBusy(false);
    }
  }
  return { busy, playAlbum };
}
