import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { artistNameKey } from '@/features/library/utils/grouping';
import type { SongMetadata } from '@/types';
import type { OnlineTrack } from '@shared/music-catalog';

type AlbumTrack = Pick<OnlineTrack, 'provider' | 'album_id'>;

interface OnlineAlbumSizes {
  /** By `provider/album_id`; zero means that the platform lists no songs. */
  sizes: Record<string, number>;
}

/** Song counts of the online albums in the library, kept so that no page has to ask for them. */
export const useOnlineAlbumSizes = create<OnlineAlbumSizes>()(
  persist(() => ({ sizes: {} }), { name: 'online-album-sizes' }),
);

export const onlineAlbumKey = ({ provider, album_id }: AlbumTrack) => `${provider}/${album_id}`;

export function saveOnlineAlbumSizes(sizes: Record<string, number>): void {
  useOnlineAlbumSizes.setState((state) => ({ sizes: { ...state.sizes, ...sizes } }));
}

/** Corrects the count of a library album when its page shows that it has changed. */
export function refreshOnlineAlbumSize(album: AlbumTrack, size: number): void {
  const key = onlineAlbumKey(album);
  const known = useOnlineAlbumSizes.getState().sizes[key];
  if (known !== undefined && known !== size) saveOnlineAlbumSizes({ [key]: size });
}

/**
 * The place of a track in its whole album, where that is certain. QQ numbers the tracks on across
 * discs; Netease starts over on each, and Kugou does either, depending on the album.
 */
function albumPosition({ provider, disc_number, track_number }: OnlineTrack): number | undefined {
  return provider === 'qq' || (disc_number || 1) === 1 ? track_number || undefined : undefined;
}

const artistKeys = ({ artist, artists }: OnlineTrack) =>
  (artists?.length ? artists.map(({ name }) => name) : [artist]).map(artistNameKey);

/**
 * How many songs of an album there are, given those from its own platform. The rest of `online` may
 * fill its gaps, being the same album from elsewhere unless the artists tell otherwise.
 */
function countAlbumSongs(own: OnlineTrack[], online: OnlineTrack[], size: number): number {
  const positions = new Set(own.map(albumPosition));
  // A song without a place could be the very one that another platform seems to add.
  if (positions.has(undefined)) return own.length;
  const artists = new Set(own.flatMap(artistKeys));
  const added = new Set<number>();
  for (const track of online) {
    const position = albumPosition(track);
    if (!position || position > size || positions.has(position)) continue;
    if (artistKeys(track).some((name) => artists.has(name))) added.add(position);
  }
  return own.length + added.size;
}

/** A track of the first online album that is not, or not known to be, all among `songs`. */
export function findIncompleteOnlineAlbum(
  songs: SongMetadata[],
  sizes: Record<string, number>,
): OnlineTrack | undefined {
  const online = songs.flatMap((song) => (song.online?.album_id ? [song.online] : []));
  for (const [key, own] of Map.groupBy(online, onlineAlbumKey))
    if (!sizes[key] || countAlbumSongs(own, online, sizes[key]) < sizes[key]) return own[0];
  return undefined;
}
