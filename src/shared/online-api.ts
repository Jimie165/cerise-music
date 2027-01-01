import type { CatalogResults, OnlineQuality, OnlineTrack } from '@shared/music-catalog.js';
export type LyricsProvider = 'amll' | 'qq' | 'kugou' | 'netease' | 'lrclib';
export interface OnlineLyricsCandidate {
  provider: string;
  id: string;
  numeric_id?: string | null;
  title: string;
  /** Every name the source lists for the song, when `title` joins several of them. */
  titles?: string[];
  artist: string;
  /** The source lists other spellings of an artist as further artists, in no useful order. */
  artistAliases?: boolean;
  album: string;
  /** Every name the source lists for the album, when `album` joins several of them. */
  albums?: string[];
  duration_ms: number;
}
export interface OnlineLyricsPayload {
  content: string;
  format: string;
  translation: string | null;
  romanization: string | null;
}
export interface LyricsSearchResult {
  candidates: OnlineLyricsCandidate[];
  errors: string[];
}
export type MusicProvider = 'netease' | 'qq' | 'kugou';
export interface OnlineAccount {
  provider: MusicProvider;
  connected: boolean;
  expired: boolean;
  user_id: string;
  nickname: string;
}
export interface OnlineLogin {
  key: string;
  image: string;
  expires_at: number;
  status: string;
  web: boolean;
}
export type OnlineCoverResult = { path: string } | { error: string; retryable: boolean };
/** 方形封面用 square，窄屏沉浸式竖版封面用 portrait。 */
export type VideoCoverShape = 'square' | 'portrait';
export interface OnlineApi {
  catalog<M extends keyof CatalogResults>(
    method: M,
    provider: MusicProvider,
    value: string,
    page: number,
  ): Promise<CatalogResults[M]>;
  /** Every track of a playlist, fetched in bounded parallel pages. */
  allTracks(provider: MusicProvider, id: string, expectedCount?: number): Promise<OnlineTrack[]>;
  /** Prepares the next track; true means its decoder is ready. `null` cancels pending work. */
  prefetch(
    track: OnlineTrack | null,
    quality: OnlineQuality,
    autoSwitchSource?: boolean,
    preferDolbyAtmos?: boolean,
  ): Promise<boolean>;
  /** Caches platform artwork and returns a path relative to the data directory. */
  cover(url: string, cacheOnly: boolean): Promise<OnlineCoverResult>;
  videoCover(
    provider: MusicProvider,
    songId: string,
    albumId: string,
    shape: VideoCoverShape,
  ): Promise<string | null>;
  /** `githubFallback` lets AMLL DB requests use GitHub when AMLL Hub fails. */
  searchLyrics(
    keyword: string,
    provider: string,
    githubFallback?: boolean,
  ): Promise<LyricsSearchResult>;
  fetchLyrics(
    candidate: OnlineLyricsCandidate,
    githubFallback?: boolean,
  ): Promise<OnlineLyricsPayload>;
  accounts(): Promise<OnlineAccount[]>;
  login(provider: MusicProvider, web: boolean): Promise<OnlineLogin>;
  checkLogin(provider: MusicProvider, key: string): Promise<string>;
  cancelLogin(provider: MusicProvider, key?: string): Promise<void>;
  disconnect(provider: MusicProvider): Promise<void>;
}
