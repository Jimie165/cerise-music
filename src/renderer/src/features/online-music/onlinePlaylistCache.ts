import {
  fetchAllPlaylistTracks,
  onlineMusicService,
} from '@/features/online-music/onlineMusicService';
import type {
  MusicProvider,
  OnlinePage,
  OnlinePlaylist,
  OnlineTrack,
} from '@/features/online-music/types';
import { useLibraryStore } from '@/store/useLibraryStore';

export type OnlinePlaylistTracks = {
  tracks: OnlineTrack[];
  complete: boolean;
  first: Promise<OnlinePage<OnlineTrack>>;
  all: Promise<OnlineTrack[]>;
};

// Shared by the playlist grid (quick play) and the playlist detail overlay,
// so opening a playlist after previewing it doesn't refetch every page.
const cache = new Map<string, OnlinePlaylistTracks>();
const listeners = new Set<() => void>();

export function subscribeOnlinePlaylistTracks(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function onlinePlaylistTrackCount(provider: MusicProvider, id: string) {
  const entry = cache.get(`${provider}/${id}`);
  return entry?.complete ? entry.tracks.length : undefined;
}

export function loadOnlinePlaylistTracks(
  provider: MusicProvider,
  playlist: Pick<OnlinePlaylist, 'id' | 'count'>,
  refresh = false,
): OnlinePlaylistTracks {
  const key = `${provider}/${playlist.id}`;
  const cached = cache.get(key);
  if (cached && !refresh) return cached;
  const first = onlineMusicService.tracks(provider, playlist.id, 1);
  const entry: OnlinePlaylistTracks = {
    tracks: [],
    complete: false,
    first,
    all: first
      .then(async (result) => {
        entry.tracks = result.items;
        const tracks = result.has_more
          ? await fetchAllPlaylistTracks(
              provider,
              playlist.id,
              () => cache.get(key) === entry,
              playlist.count,
            )
          : result.items;
        entry.tracks = tracks;
        entry.complete = true;
        if (cache.get(key) === entry) listeners.forEach((listener) => listener());
        useLibraryStore
          .getState()
          .updateRecentItemDescription(
            `online-playlist://${provider}/${encodeURIComponent(playlist.id)}`,
            `${tracks.length} 首歌曲`,
          );
        return tracks;
      })
      .catch((error) => {
        if (cache.get(key) === entry) cache.delete(key);
        throw error;
      }),
  };
  cache.set(key, entry);
  void entry.all.catch(() => {});
  return entry;
}

export function clearOnlinePlaylistCache(provider: MusicProvider) {
  for (const key of cache.keys()) if (key.startsWith(`${provider}/`)) cache.delete(key);
  listeners.forEach((listener) => listener());
}
