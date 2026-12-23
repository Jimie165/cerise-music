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
  // QQ's track-level playback gain (dB) and linear peak.
  volume?: { gain: number; peak: number };
}

/** Formats of the audio being played that need a translated name; player.cpp uses the same ids. */
export type AudioQualityId = 'hires' | 'lossless' | 'dolbyAtmos' | 'dolbyAudio' | 'unknown';

export interface OnlineAudioDetails {
  source_provider: MusicProvider;
  source_path: string;
  size: number;
  duration: number;
  bitrate: number;
  sample_rate: number;
  channels: number;
  bit_depth: number | null;
  /** An AudioQualityId, or display text such as "MP3 · 320 kbps". */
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
  /** Wide header photo; empty when the platform has none for this artist. */
  banner: string;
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
  revision?: string;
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
  personalSongGenres: string[];
  personalArtistCover: string;
  personalAlbumGenres: string[];
  dailySongs: OnlineTrack[];
  personalFm: OnlineTrack[];
  stationPreview: OnlineTrack[];
  radioNext: OnlineTrack[];
  recommendedCollections: OnlineRecommendationCollection[];
  newReleases: OnlineAlbum[];
  homeRecommendations: OnlineRecommendationSection[];
  followedArtists: OnlineArtist[];
  similarSongs: OnlineTrack[];
  similarArtists: OnlineArtist[];
  similarPlaylists: OnlinePlaylist[];
  search: OnlinePage<OnlineTrack>;
  searchArtists: OnlinePage<OnlineArtist>;
  searchAlbums: OnlinePage<OnlineAlbum>;
  searchPlaylists: OnlinePage<OnlinePlaylist>;
  playlists: OnlinePage<OnlinePlaylist>;
  tracks: OnlinePage<OnlineTrack>;
  album: OnlineAlbumDetail;
  artist: OnlineArtistDetail;
  artistSongs: OnlinePage<OnlineTrack>;
  artistAlbums: OnlinePage<OnlineAlbum>;
}
export type OnlineRecommendationCollection =
  | { kind: 'playlist'; playlist: OnlinePlaylist }
  | { kind: 'songs'; id: string; name: string; tracks: OnlineTrack[] };
export type OnlineRecommendationItem =
  | { kind: 'song'; track: OnlineTrack }
  | { kind: 'playlist'; playlist: OnlinePlaylist }
  | { kind: 'album'; album: OnlineAlbum };
export interface OnlineRecommendationSection {
  id: string;
  title: string;
  items: OnlineRecommendationItem[];
}
/** Radio modes each platform offers; an empty id is the platform's default personal FM. */
export const radioStations: Record<MusicProvider, { id: string; name: string }[]> = {
  // Names follow each platform's own wording for the stream behind it.
  netease: [
    // NetEase's personal FM, now called 私人漫游, and its "familiar" and "explore" modes.
    { id: '', name: '私人漫游' },
    { id: 'FAMILIAR', name: '熟悉漫游' },
    { id: 'EXPLORE', name: '探索漫游' },
  ],
  // QQ radio 99 is the personalised station QQ lists as 个性电台.
  qq: [{ id: '', name: '个性电台' }],
  kugou: [
    // Kugou's personal FM in its "normal" (发现) and "small" (小众) modes.
    { id: '', name: '发现电台' },
    { id: 'small', name: '小众电台' },
  ],
};
