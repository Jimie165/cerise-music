import type {
  OnlineAlbum,
  OnlineAlbumDetail,
  OnlineArtistDetail,
} from '@/features/online-music/types';

interface Pagination {
  page: number;
  has_more: boolean;
}

export interface OnlineDetailSnapshot {
  album: OnlineAlbumDetail | null;
  artist: OnlineArtistDetail | null;
  albums: OnlineAlbum[];
  /** The last page in `albums`; 0 until the first one has loaded. */
  albumPagination: Pagination;
  songPagination: Pagination;
  latestTrackCount: { id: string; count: number } | null;
  moreByArtist: { albumId: string; items: OnlineAlbum[]; more: boolean } | null;
}

const MAX_DETAILS = 30;
const cache = new Map<string, OnlineDetailSnapshot>();

/** What a detail page last showed, so reopening it can render before its refresh arrives. */
export function onlineDetailSnapshot(key: string): OnlineDetailSnapshot | undefined {
  return cache.get(key);
}

export function saveOnlineDetailSnapshot(key: string, snapshot: OnlineDetailSnapshot): void {
  cache.delete(key);
  cache.set(key, snapshot);
  if (cache.size > MAX_DETAILS) cache.delete(cache.keys().next().value!);
}

export function mergeById<T extends { id: string }>(items: T[], rest: T[]): T[] {
  const ids = new Set(items.map((item) => item.id));
  return [...items, ...rest.filter((item) => !ids.has(item.id))];
}

/** Keeps the shown reference when a refresh returns the same content. */
export function retainEqual<T>(previous: T, next: T): T {
  return JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
}
