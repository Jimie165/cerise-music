export type MusicProvider = 'netease' | 'qq' | 'kugou';
export type OnlineQuality = 'standard' | 'high' | 'lossless' | 'hires';

export interface OnlineTrack {
  provider: MusicProvider;
  id: string;
  media_id: string;
  album_id: string;
  artists?: OnlineArtistLink[];
  track_number?: number;
  disc_number?: number;
  title: string;
  aliases?: string[];
  subtitle?: string;
  artist: string;
  album: string;
  duration: number;
  cover: string;
}

export interface OnlineAudioDetails {
  source_provider: MusicProvider;
  source_path: string;
  size: number;
  duration: number;
  bitrate: number;
  sample_rate: number;
  channels: number;
  bit_depth: number | null;
  quality: string;
}

export interface OnlineArtistLink {
  id: string;
  name: string;
  aliases?: string[];
}
export interface OnlineArtist extends OnlineArtistLink {
  cover: string;
}
export type OnlineSearchSection = 'all' | 'top' | 'artists' | 'albums' | 'songs';
export interface OnlineAlbum {
  id: string;
  name: string;
  cover: string;
  artists: OnlineArtistLink[];
  release_date: string;
  company: string;
  description: string;
  kind: string;
  genre: string;
  language: string;
  count: number;
}
export interface OnlineAlbumDetail {
  album: OnlineAlbum;
  tracks: OnlineTrack[];
}
export interface OnlineArtistDetail {
  id: string;
  name: string;
  cover: string;
  description: string;
  songs: OnlineTrack[];
  songs_has_more: boolean;
}
export interface OnlineDetailTarget {
  provider: MusicProvider;
  id: string;
  name: string;
}

export interface OnlineAccount {
  expired?: boolean;
  provider: MusicProvider;
  connected: boolean;
  user_id: string;
  nickname: string;
}

export interface OnlinePlaylist {
  id: string;
  name: string;
  cover: string;
  count: number;
  owned: boolean;
}

export interface OnlinePage<T> {
  items: T[];
  has_more: boolean;
}
export interface OnlineLogin {
  key: string;
  image: string;
  expires_at: number;
  status: string;
  web: boolean;
}

export const musicProviders: { id: MusicProvider; name: string }[] = [
  { id: 'netease', name: '网易云音乐' },
  { id: 'qq', name: 'QQ 音乐' },
  { id: 'kugou', name: '酷狗音乐' },
];
export interface CatalogResults {
  search: OnlinePage<OnlineTrack>;
  searchArtists: OnlinePage<OnlineArtist>;
  searchAlbums: OnlinePage<OnlineAlbum>;
  playlists: OnlinePage<OnlinePlaylist>;
  tracks: OnlinePage<OnlineTrack>;
  album: OnlineAlbumDetail;
  artist: OnlineArtistDetail;
  artistSongs: OnlinePage<OnlineTrack>;
  artistAlbums: OnlinePage<OnlineAlbum>;
}
