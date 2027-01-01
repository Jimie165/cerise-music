import type { FavoriteArtist, SongMetadata } from '@/types';
import type { AlbumSongCount } from '@/services/libraryService';
import type { AlbumData } from '@/features/library/components/AlbumGridView';

export interface ArtistData {
  name: string;
  cover: string | null;
  count: number;
  albumCount: number;
  songs: SongMetadata[];
  includeAlbumArtistSongs?: boolean;
}

const compareAlphaNum = (a: string, b: string) => {
  const isAsciiA = /^[a-zA-Z]/.test(a);
  const isAsciiB = /^[a-zA-Z]/.test(b);
  if (isAsciiA && !isAsciiB) return -1;
  if (!isAsciiA && isAsciiB) return 1;
  return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
};

const UNKNOWN_ALBUM = 'Unknown Album';
const UNKNOWN_ARTIST = 'Unknown Artist';

const normalize = (value: string) => value.trim().toLocaleLowerCase();

/**
 * Identifies an artist by name, as loved artists are matched with the library's. The native
 * `artistKey` follows the same rules, so a sigma counts as one letter wherever it stands.
 */
export const artistNameKey = (name: string) => normalize(name).replaceAll('ς', 'σ');

/** Prefer a direct artist link over resolving it from the track's album. */
export function findOnlineArtistTrack(songs: SongMetadata[], artist: string) {
  const name = artistNameKey(artist);
  let albumTrack: SongMetadata['online'];
  for (const { online } of songs) {
    if (!online || artistNameKey(online.artist) !== name) continue;
    if (online.artists?.some((link) => link.id)) return online;
    if (online.album_id && !online.artists?.length) albumTrack ??= online;
  }
  return albumTrack;
}

type AlbumTags = Partial<Pick<SongMetadata, 'album' | 'artist'>>;

export const albumName = ({ album }: AlbumTags): string => album?.trim() || UNKNOWN_ALBUM;

/** The artist of the `songs` of one album. */
export function getAlbumDisplayArtist(songs: SongMetadata[]): string {
  // Untagged songs are grouped by their own artist, so their album is found by that one alone.
  if (songs.length && albumName(songs[0]) === UNKNOWN_ALBUM)
    return songs[0].artist?.trim() || UNKNOWN_ARTIST;
  const albumArtists = new Set(songs.map((song) => song.album_artist?.trim()).filter(Boolean));
  const trackArtists = new Set(songs.map((song) => song.artist?.trim()).filter(Boolean));
  if (albumArtists.size === 1) return Array.from(albumArtists)[0]!;
  if (trackArtists.size === 1) return Array.from(trackArtists)[0];
  return 'Various Artists';
}

export function songMatchesAlbum(
  song: SongMetadata,
  albumName: string,
  albumArtist?: string,
): boolean {
  const songAlbum = song.album?.trim() || UNKNOWN_ALBUM;
  if (normalize(songAlbum) !== normalize(albumName)) return false;
  if (songAlbum !== UNKNOWN_ALBUM) return true;
  return (
    normalize(song.artist?.trim() || UNKNOWN_ARTIST) === normalize(albumArtist || UNKNOWN_ARTIST)
  );
}

/**
 * Identifies the album of a song. Track artists commonly differ on compilations and
 * collaborations, so a named album is identified by its name alone. Untagged tracks are kept apart
 * by artist, so that they do not all collapse into one giant album.
 */
export function albumKey(song: AlbumTags): string {
  const name = albumName(song);
  return name === UNKNOWN_ALBUM
    ? `${name}\0${normalize(song.artist?.trim() || UNKNOWN_ARTIST)}`
    : normalize(name);
}

/** Song counts by `albumKey`. */
export function countAlbumSongs(groups: readonly AlbumSongCount[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const group of groups) {
    const key = albumKey(group);
    counts.set(key, (counts.get(key) ?? 0) + group.count);
  }
  return counts;
}

export function buildAlbums(
  librarySongs: SongMetadata[],
  albumSortKey: 'name' | 'artist',
): AlbumData[] {
  const map = new Map<string, SongMetadata[]>();
  librarySongs.forEach((song) => {
    const key = albumKey(song);
    const songs = map.get(key) ?? [];
    songs.push(song);
    map.set(key, songs);
  });

  const list = Array.from(map.values(), (songs) => {
    const first = songs[0];
    const coverPath = songs.find((song) => song.cover_path)?.cover_path || null;

    return {
      name: first.album?.trim() || UNKNOWN_ALBUM,
      artist: getAlbumDisplayArtist(songs),
      cover: coverPath,
      cover_path: coverPath,
      songs,
    };
  });
  if (albumSortKey === 'name') {
    list.sort((a, b) => compareAlphaNum(a.name, b.name));
  } else {
    list.sort((a, b) => compareAlphaNum(a.artist, b.artist));
  }
  return list;
}

/** Artists of the library songs, plus the loved artists that have none there. */
export function buildArtists(
  librarySongs: SongMetadata[],
  favorites: readonly FavoriteArtist[] = [],
): ArtistData[] {
  const map = new Map<string, ArtistData>();
  librarySongs.forEach((song) => {
    const artistName = song.artist || 'Unknown Artist';
    if (!map.has(artistName)) {
      map.set(artistName, {
        name: artistName,
        cover: null,
        count: 0,
        albumCount: 0,
        songs: [],
      });
    }
    const artist = map.get(artistName)!;
    artist.songs.push(song);
    artist.count += 1;

    if (!artist.cover && song.cover_path) {
      artist.cover = song.cover_path;
    }
  });

  const list = Array.from(map.values());
  list.forEach((artist) => {
    const artistAlbums = new Set(artist.songs.map((s) => s.album));
    artist.albumCount = artistAlbums.size;
  });
  const names = new Set(list.map((artist) => artistNameKey(artist.name)));
  for (const { name, cover } of favorites)
    if (!names.has(artistNameKey(name)))
      list.push({ name, cover, count: 0, albumCount: 0, songs: [] });

  list.sort((a, b) => compareAlphaNum(a.name, b.name));
  return list;
}
