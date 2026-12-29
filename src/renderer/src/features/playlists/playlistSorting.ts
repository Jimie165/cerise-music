import type { MusicProvider } from '@/features/online-music/types';
import type { Playlist } from '@/types';
import type { SortOrder } from '@/utils/songSort';

export type PlaylistSortKey = 'type' | 'name' | 'created_at' | 'last_played_at' | 'updated_at';
export type PlaylistListItem = Omit<Playlist, 'id'> & { id: number | 'favorites' };

export function onlinePlaylistSource(
  source?: string | null,
): { provider: MusicProvider; id: string; source: string } | undefined {
  if (!source || source.startsWith('[')) return;
  const separator = source.indexOf('/');
  const provider = source.slice(0, separator);
  if (provider === 'qq' || provider === 'netease' || provider === 'kugou')
    return { provider, id: source.slice(separator + 1), source };
}

export function comparePlaylistNames(a: PlaylistListItem, b: PlaylistListItem): number {
  return (
    a.name.localeCompare(b.name, 'zh-CN', { numeric: true, sensitivity: 'base' }) ||
    String(a.id).localeCompare(String(b.id), 'en', { numeric: true })
  );
}

export function sortPlaylists<T extends PlaylistListItem>(
  playlists: readonly T[],
  key: PlaylistSortKey,
  order: SortOrder,
): T[] {
  return [...playlists].sort((a, b) => {
    if (key === 'type') {
      if (a.id === 'favorites') return -1;
      if (b.id === 'favorites') return 1;
      return (
        Number(!!onlinePlaylistSource(a.source)) - Number(!!onlinePlaylistSource(b.source)) ||
        comparePlaylistNames(a, b)
      );
    }
    const direction = order === 'asc' ? 1 : -1;
    if (key === 'name') return direction * comparePlaylistNames(a, b);
    const aTime = Date.parse(a[key] ?? '');
    const bTime = Date.parse(b[key] ?? '');
    if (Number.isNaN(aTime) !== Number.isNaN(bTime)) return Number.isNaN(aTime) ? 1 : -1;
    return (Number.isNaN(aTime) ? 0 : direction * (aTime - bTime)) || comparePlaylistNames(a, b);
  });
}
