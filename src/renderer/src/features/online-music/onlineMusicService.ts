import { activityRecorder } from '@/services/activityService';
import type { CatalogResults } from '@shared/music-catalog';
import { invokeLocal } from '@/services/localService';
import type {
  MusicProvider,
  OnlineAccount,
  OnlineAudioDetails,
  OnlineLogin,
  OnlinePage,
  OnlinePlaylist,
  OnlineQuality,
  OnlineTrack,
} from '@/features/online-music/types';
import type { PlaybackSnapshot, RecentItem, SongMetadata } from '@/types';

export interface OnlineLyricsOverride {
  lyrics_text: string | null;
  lyrics_offset_ms: number;
}

async function catalog<K extends keyof CatalogResults>(
  kind: K,
  provider: MusicProvider,
  id: string,
  page: number,
): Promise<CatalogResults[K]> {
  const record = await activityRecorder();
  const result = await window.cerise.online.catalog(kind, provider, id, page);
  const data = result as unknown as Record<string, unknown>;
  const { items, tracks, songs, ...entity } = data;
  const request = crypto.randomUUID();
  const save = async () => {
    await record('catalog', { request, kind, provider, id, page, entity });
    for (const group of [items, tracks, songs])
      if (Array.isArray(group))
        for (const item of group)
          await record('catalog', { request, kind, provider, id, page, item });
  };
  void save().catch((error) => console.error('Failed to retain catalog metadata', error));
  return result;
}
export const onlineMusicService = {
  dailySongs: (provider: MusicProvider) =>
    window.cerise.online.catalog('dailySongs', provider, '', 1),
  personalFm: (provider: MusicProvider, station = '') =>
    window.cerise.online.catalog('personalFm', provider, station, 1),
  stationPreview: (provider: MusicProvider, station: string) =>
    window.cerise.online.catalog('stationPreview', provider, station, 1),
  radioNext: (provider: MusicProvider, station: string) =>
    window.cerise.online.catalog('radioNext', provider, station, 1),
  recommendedCollections: (provider: MusicProvider) =>
    window.cerise.online.catalog('recommendedCollections', provider, '', 1),
  newReleases: (provider: MusicProvider) =>
    window.cerise.online.catalog('newReleases', provider, '', 1),
  homeRecommendations: (provider: MusicProvider) =>
    window.cerise.online.catalog('homeRecommendations', provider, '', 1),
  followedArtists: (provider: MusicProvider) =>
    window.cerise.online.catalog('followedArtists', provider, '', 1),
  similarSongs: (provider: MusicProvider, id: string) =>
    window.cerise.online.catalog('similarSongs', provider, id, 1),
  similarArtists: (provider: MusicProvider, id: string) =>
    window.cerise.online.catalog('similarArtists', provider, id, 1),
  similarPlaylists: (provider: MusicProvider, id: string) =>
    window.cerise.online.catalog('similarPlaylists', provider, id, 1),
  album: (provider: MusicProvider, id: string, page = 1) => catalog('album', provider, id, page),
  artist: (provider: MusicProvider, id: string, page = 1) => catalog('artist', provider, id, page),
  artistSongs: (provider: MusicProvider, id: string, page = 1) =>
    catalog('artistSongs', provider, id, page),
  artistAlbums: (provider: MusicProvider, id: string, page = 1) =>
    catalog('artistAlbums', provider, id, page),
  prefetch: (
    track: OnlineTrack | null,
    quality: OnlineQuality,
    autoSwitchSource = false,
    preferDolbyAtmos = false,
  ): Promise<boolean> =>
    window.cerise.online.prefetch(track, quality, autoSwitchSource, preferDolbyAtmos),

  audioDetails: (
    track: OnlineTrack,
    quality: OnlineQuality,
    preferDolbyAtmos: boolean,
  ): Promise<OnlineAudioDetails> =>
    invokeLocal('audio.details', { track, quality, preferDolbyAtmos }),
  switchQuality: (
    track: OnlineTrack,
    quality: OnlineQuality,
    session: number,
    preferDolbyAtmos?: boolean,
  ): Promise<PlaybackSnapshot | null> =>
    invokeLocal('audio.online', {
      track,
      quality,
      ...(preferDolbyAtmos !== undefined && { preferDolbyAtmos, switchDolby: true }),
      session,
      preserveState: true,
      metadata: onlineTrackMetadata(track),
    }),
  lyricsOverride: (path: string): Promise<OnlineLyricsOverride | null> =>
    invokeLocal('onlineLyrics.get', { path }),
  /** A null override restores platform lyrics; an empty string deliberately clears them. */
  saveLyrics: (path: string, lyrics: string | null, offsetMs: number): Promise<void> =>
    invokeLocal('onlineLyrics.save', { path, lyrics, offset_ms: offsetMs }),

  accounts: (): Promise<OnlineAccount[]> => window.cerise.online.accounts(),
  login: (provider: MusicProvider, web = false): Promise<OnlineLogin> =>
    window.cerise.online.login(provider, web),
  checkLogin: (provider: MusicProvider, key: string): Promise<string> =>
    window.cerise.online.checkLogin(provider, key),
  cancelLogin: (provider: MusicProvider, key?: string): Promise<void> =>
    window.cerise.online.cancelLogin(provider, key),
  disconnect: (provider: MusicProvider): Promise<void> => window.cerise.online.disconnect(provider),
  search: (provider: MusicProvider, value: string, page: number) =>
    catalog('search', provider, value, page),
  searchArtists: (provider: MusicProvider, value: string, page: number) =>
    catalog('searchArtists', provider, value, page),
  searchAlbums: (provider: MusicProvider, value: string, page: number) =>
    catalog('searchAlbums', provider, value, page),
  searchPlaylists: (provider: MusicProvider, value: string, page = 1) =>
    catalog('searchPlaylists', provider, value, page),
  tracks: (provider: MusicProvider, value: string, page: number) =>
    catalog('tracks', provider, value, page),
  playlists: (provider: MusicProvider, page: number) => catalog('playlists', provider, '', page),
};

export function onlineTrackMetadata(track: OnlineTrack): SongMetadata {
  return {
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: track.duration,
    path: `online://${track.provider}/${track.id}`,
    cover_path: track.cover || null,
    lyrics_offset_ms: 0,
    online: track,
    track_number: track.track_number,
    disc_number: track.disc_number,
  };
}

/** Recent entries that need online music: platform songs and platform playlists. */
export function isOnlineRecentItem(item: RecentItem): boolean {
  return (
    item.online !== undefined ||
    !!item.songs?.some((song) => song.online) ||
    /^online(-(album|artist|playlist))?:\/\//.test(item.path)
  );
}

export function onlinePlaylistItem(
  provider: MusicProvider,
  playlist: Omit<OnlinePlaylist, 'owned'>,
): RecentItem {
  const id = `online-playlist://${provider}/${encodeURIComponent(playlist.id)}`;
  return {
    id,
    path: id,
    type: 'playlist',
    title: playlist.name,
    description: '',
    songCount: playlist.count,
    cover_path: playlist.cover,
    lastPlayed: Date.now(),
  };
}

export function onlineTrackItem(track: OnlineTrack): RecentItem {
  const path = `online://${track.provider}/${track.id}`;
  return {
    id: path,
    path,
    type: 'file',
    title: track.title,
    description: track.artist,
    artist: track.artist,
    album: track.album,
    cover_path: track.cover || null,
    lastPlayed: Date.now(),
    online: track,
  };
}

export async function findOnlinePlaylist(
  provider: MusicProvider,
  id: string,
  isCurrent: () => boolean,
): Promise<OnlinePlaylist | null> {
  for (let page = 1; isCurrent(); page++) {
    const result = await onlineMusicService.playlists(provider, page);
    if (!isCurrent()) return null;
    const playlist = result.items.find((item) => item.id === id);
    if (playlist) return playlist;
    if (!result.has_more || !result.items.length) return null;
  }
  return null;
}

export async function fetchAllPlaylistTracks(
  provider: MusicProvider,
  id: string,
  isCurrent: () => boolean = () => true,
  expectedCount?: number,
): Promise<OnlineTrack[]> {
  if (!isCurrent()) throw new Error('歌单读取已取消');
  const tracks = await window.cerise.online.allTracks(provider, id, expectedCount);
  if (!isCurrent()) throw new Error('歌单读取已取消');
  return tracks;
}

export async function fetchAllArtistSongs(
  provider: MusicProvider,
  id: string,
  loaded?: OnlinePage<OnlineTrack> & { page: number },
  isCurrent: () => boolean = () => true,
): Promise<OnlineTrack[]> {
  const tracks = new Map<string, OnlineTrack>();
  let page = loaded?.page ?? 1;
  let result = loaded ?? (await onlineMusicService.artistSongs(provider, id, page));
  while (isCurrent()) {
    for (const track of result.items) {
      if (!tracks.has(track.id)) tracks.set(track.id, track);
    }
    if (!result.has_more) return [...tracks.values()];
    if (!result.items.length) throw new Error('艺人歌曲读取不完整，请重试');
    result = await onlineMusicService.artistSongs(provider, id, ++page);
  }
  throw new Error('艺人歌曲读取已取消');
}

export function playlistQueueFromSelection(
  loaded: SongMetadata[],
  index: number,
  tracks: (OnlineTrack | SongMetadata)[],
): { songs: SongMetadata[]; startIndex: number } {
  const selected = loaded[index];
  if (!selected?.path) throw new Error('所选歌曲不存在，请刷新歌单');
  let occurrence = loaded.slice(0, index).filter((song) => song.path === selected.path).length;
  const songs = tracks.map((t) => ('provider' in t ? onlineTrackMetadata(t) : t));
  const startIndex = songs.findIndex((song) => song.path === selected.path && occurrence-- === 0);
  if (startIndex < 0) throw new Error('歌单内容已变化，请刷新后重试');
  return { songs, startIndex };
}
