import { withoutQueueMetadata } from '@/store/actions/queueActions';
import type { RecentItem, SongMetadata } from '@/types';
import type { QueueContext } from '@/utils/historyContext';
import { recommendationKey } from '@/utils/recommendation';
import type { MusicProvider, OnlineDetailTarget } from '@shared/music-catalog';

function recentTracks(songs: SongMetadata[]): SongMetadata[] {
  return songs.flatMap((song) => {
    if (!song.path) return [];
    const { cover: _cover, lyrics_text: _lyrics, ...track } = withoutQueueMetadata(song);
    return [track];
  });
}

function playlistSnapshotId(tracks: SongMetadata[], context?: QueueContext): string {
  // Include the tracks so two selections from the same page can be replayed independently.
  const key = JSON.stringify([
    context?.type,
    context?.id ?? context?.name,
    tracks.map((song) => song.path),
  ]);
  let hash = 2166136261;
  for (let index = 0; index < key.length; index++) {
    hash = Math.imul(hash ^ key.charCodeAt(index), 16777619);
  }
  return `queue:${(hash >>> 0).toString(36)}`;
}

function onlineAlbumTarget(source: string, name: string): OnlineDetailTarget | undefined {
  const separator = source.indexOf('/');
  const provider = source.slice(0, separator);
  const id = source.slice(separator + 1);
  if (separator > 0 && id && (provider === 'netease' || provider === 'qq' || provider === 'kugou'))
    return { provider, id, name };
}

export function getRecentOnlineAlbum(item: RecentItem): OnlineDetailTarget | undefined {
  if (item.type !== 'album' || !item.id.startsWith('online-album://')) return;
  const url = new URL(item.id);
  return onlineAlbumTarget(
    `${url.hostname}/${decodeURIComponent(url.pathname.slice(1))}`,
    item.title,
  );
}

export function playlistSnapshotItem(songs: SongMetadata[], context?: QueueContext): RecentItem {
  const tracks = recentTracks(songs);
  const album =
    context?.type === 'online_album' && onlineAlbumTarget(context.id ?? '', context.name);
  const id = album
    ? `online-album://${album.provider}/${encodeURIComponent(album.id)}`
    : context?.type === 'recommendation' && context.name
      ? `recommendation:${context.station ? 'station' : 'playlist'}:${context.recommendation ? recommendationKey(context.recommendation) : context.name}`
      : playlistSnapshotId(tracks, context);
  return {
    id,
    path: id,
    type: album ? 'album' : 'playlist',
    title: context?.name ?? '播放列表',
    ...(context?.recommendation && { recommendation: context.recommendation }),
    ...(album && { artist: tracks[0]?.artist }),
    description: `${tracks.length} 首歌曲`,
    ...(context?.station
      ? { station: context.station }
      : { cover_path: context?.cover || tracks.find((song) => song.cover_path)?.cover_path }),
    lastPlayed: Date.now(),
    songs: tracks,
  };
}

export function artistRecentItem(
  name: string,
  songs: SongMetadata[],
  cover?: string | null,
  online?: { provider: MusicProvider; id: string },
): RecentItem {
  const id = online
    ? `online-artist://${online.provider}/${encodeURIComponent(online.id)}`
    : `artist:${name}`;
  return {
    id,
    path: id,
    type: 'artist',
    title: name,
    description: '',
    cover_path: cover || null,
    lastPlayed: Date.now(),
    songs: recentTracks(songs),
  };
}
