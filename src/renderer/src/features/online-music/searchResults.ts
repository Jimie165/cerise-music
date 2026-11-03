import type { OnlineAlbum, OnlineArtist, OnlineTrack } from '@/features/online-music/types';

export type TopSearchResult =
  | { kind: 'artist'; item: OnlineArtist }
  | { kind: 'album'; item: OnlineAlbum }
  | { kind: 'song'; item: OnlineTrack };
const normalize = (value: string) =>
  value
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\s\p{P}\p{S}]/gu, '');

export function rankSearchResults(
  query: string,
  artists: OnlineArtist[],
  albums: OnlineAlbum[],
  songs: OnlineTrack[],
): TopSearchResult[] {
  const keyword = normalize(query);
  const match = (name: string) => {
    const value = normalize(name);
    return value === keyword ? 3 : value.startsWith(keyword) ? 2 : value.includes(keyword) ? 1 : 0;
  };
  // Keep platform order within each type; exact names beat matches in secondary fields.
  const candidates: TopSearchResult[] = [
    ...artists.slice(0, 6).map((item) => ({ kind: 'artist' as const, item })),
    ...songs.slice(0, 12).map((item) => ({ kind: 'song' as const, item })),
    ...albums.slice(0, 6).map((item) => ({ kind: 'album' as const, item })),
  ];
  return candidates
    .map((result, order) => ({
      result,
      order,
      score: match(result.kind === 'song' ? result.item.title : result.item.name),
    }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(b.result.kind === 'song') - Number(a.result.kind === 'song') ||
        a.order - b.order,
    )
    .map(({ result }) => result);
}
