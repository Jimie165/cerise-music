import type {
  MusicProvider,
  OnlineAccount,
  OnlineAlbum,
  OnlineAlbumDetail,
  OnlineArtist,
  OnlineArtistDetail,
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

const emptyPage = <T>(): OnlinePage<T> => ({
  items: [],
  has_more: false,
});

export const onlineMusicService = {
  album: (provider: MusicProvider, id: string): Promise<OnlineAlbumDetail> =>
    Promise.resolve({
      album: {
        id,
        name: '',
        cover: '',
        artists: [],
        release_date: '',
        company: provider,
        description: '',
        kind: '',
        genre: '',
        language: '',
        count: 0,
      },
      tracks: [],
    }),

  artist: (_provider: MusicProvider, id: string): Promise<OnlineArtistDetail> =>
    Promise.resolve({
      id,
      name: '',
      cover: '',
      description: '',
      songs: [],
      songs_has_more: false,
    }),

  artistSongs: (
    _provider: MusicProvider,
    _id: string,
    _page: number,
  ): Promise<OnlinePage<OnlineTrack>> => Promise.resolve(emptyPage()),

  artistAlbums: (
    _provider: MusicProvider,
    _id: string,
    _page: number,
  ): Promise<OnlinePage<OnlineAlbum>> => Promise.resolve(emptyPage()),

  prefetch: (_track: OnlineTrack | null, _quality: OnlineQuality): Promise<void> =>
    Promise.resolve(),

  audioDetails: (_track: OnlineTrack, quality: OnlineQuality): Promise<OnlineAudioDetails> =>
    Promise.resolve({
      size: 0,
      duration: 0,
      bitrate: 0,
      sample_rate: 44100,
      channels: 2,
      bit_depth: null,
      quality,
    }),

  switchQuality: (
    _track: OnlineTrack,
    _quality: OnlineQuality,
    _sessionId: number,
  ): Promise<PlaybackSnapshot | null> => Promise.resolve(null),

  lyricsOverride: (_path: string): Promise<OnlineLyricsOverride | null> => Promise.resolve(null),

  saveLyrics: (_path: string, _lyrics: string | null, _offsetMs: number): Promise<void> =>
    Promise.resolve(),

  accounts: (): Promise<OnlineAccount[]> => Promise.resolve([]),

  login: (_provider: MusicProvider, _web = false): Promise<OnlineLogin> =>
    Promise.reject(new Error('在线音乐后端接口尚未接入')),

  checkLogin: (_provider: MusicProvider, _key: string): Promise<string> =>
    Promise.resolve('waiting'),

  cancelLogin: (_provider: MusicProvider, _key?: string): Promise<void> => Promise.resolve(),

  disconnect: (_provider: MusicProvider): Promise<void> => Promise.resolve(),

  search: (
    _provider: MusicProvider,
    _query: string,
    _page: number,
  ): Promise<OnlinePage<OnlineTrack>> => Promise.resolve(emptyPage()),

  searchArtists: (
    _provider: MusicProvider,
    _query: string,
    _page: number,
  ): Promise<OnlinePage<OnlineArtist>> => Promise.resolve(emptyPage()),

  searchAlbums: (
    _provider: MusicProvider,
    _query: string,
    _page: number,
  ): Promise<OnlinePage<OnlineAlbum>> => Promise.resolve(emptyPage()),

  playlists: (_provider: MusicProvider, _page: number): Promise<OnlinePage<OnlinePlaylist>> =>
    Promise.resolve(emptyPage()),

  tracks: (
    _provider: MusicProvider,
    _id: string,
    _page: number,
  ): Promise<OnlinePage<OnlineTrack>> => Promise.resolve(emptyPage()),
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

export function onlinePlaylistItem(provider: MusicProvider, playlist: OnlinePlaylist): RecentItem {
  const id = `online-playlist://${provider}/${encodeURIComponent(playlist.id)}`;
  return {
    id,
    path: id,
    type: 'playlist',
    title: playlist.name,
    description: `${playlist.count} 首歌曲`,
    cover_path: playlist.cover,
    lastPlayed: 0,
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

export function fetchAllPlaylistTracks(
  _provider: MusicProvider,
  _id: string,
  isCurrent: () => boolean = () => true,
  _expectedCount?: number,
): Promise<OnlineTrack[]> {
  if (!isCurrent()) return Promise.reject(new Error('歌单读取已取消'));
  return Promise.resolve([]);
}

export function playlistQueueFromSelection(
  loaded: SongMetadata[],
  index: number,
  tracks: OnlineTrack[],
): { songs: SongMetadata[]; startIndex: number } {
  const selected = loaded[index];
  if (!selected?.path) throw new Error('所选歌曲不存在，请刷新歌单');
  let occurrence = loaded.slice(0, index).filter((song) => song.path === selected.path).length;
  const songs = tracks.map(onlineTrackMetadata);
  const startIndex = songs.findIndex((song) => song.path === selected.path && occurrence-- === 0);
  if (startIndex < 0) throw new Error('歌单内容已变化，请刷新后重试');
  return { songs, startIndex };
}
