import type { OnlineAlbum, OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

const unhighlight = (value: string) => value.replace(/<\/?em>/gi, '');
const text = (value: string) =>
  unhighlight(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const title = (value: string) => text(value).replace(/\s+-\s+single$/, '');

type Credit = { name: string; aliases?: string[] };
export function creditKey(artist: string, artists?: Credit[], canonical = text) {
  const names = artists?.length
    ? artists.map((a) => a.name)
    : artist.split(/\s+(?:\/|&|feat\.?|ft\.?)\s+|、|;\s*/i);
  return [...new Set(names.map(canonical).filter(Boolean))].sort().join('\n');
}

export function albumIdentity(name: string, artist: string, artists?: Credit[]) {
  return creditKey(artist, artists) + '\n' + title(name);
}

// Only use explicitly supplied, unambiguous aliases. Keep distinct cuts of the same title apart.
export function recordingIndex(songs: SongMetadata[]) {
  const aliases = new Map<string, string>();
  for (const song of songs)
    for (const artist of song.online?.artists ?? []) {
      const name = text(artist.name);
      for (const alias of artist.aliases ?? []) {
        const key = text(alias);
        if (key && key !== name)
          aliases.set(key, aliases.has(key) && aliases.get(key) !== name ? '' : name);
      }
    }
  const canonical = (name: string) => {
    const key = text(name);
    const other = aliases.get(key);
    return other && aliases.get(other) === key ? [other, key].sort()[0] : other || key;
  };
  const durations = new Map<string, number[]>();
  const keys = new WeakMap<SongMetadata, string>();
  return (song: SongMetadata) => {
    if (!song.title || !song.artist || (song.online && !song.online.id)) return song.path;
    const cached = keys.get(song);
    if (cached) return cached;
    const key = [
      text(song.title),
      creditKey(song.artist, song.online?.artists, canonical),
      text(song.online?.subtitle || ''),
    ].join('\n');
    const cuts = durations.get(key) ?? [];
    let index = cuts.findIndex((d) => !d || !song.duration || Math.abs(song.duration - d) <= 2);
    if (index < 0) {
      index = cuts.length;
      cuts.push(song.duration);
      durations.set(key, cuts);
    }
    const id = key + '\n' + index;
    keys.set(song, id);
    return id;
  };
}

export function matchingAlbum(song: SongMetadata, albums: OnlineAlbum[]) {
  const credits = song.online?.artists?.map((a) => a.name) ?? [];
  if (!credits.length && song.artist) credits.push(song.artist);
  if (!song.album || !credits.length) return;
  const matches = albums.filter((album) => {
    if (!album.id || title(album.name) !== title(song.album)) return false;
    if (
      album.artists.length !== credits.length ||
      !credits.every((name) => album.artists.some((a) => text(a.name) === text(name)))
    )
      return false;
    const date = album.release_date;
    const year = /^\d{11,}$/.test(date)
      ? new Date(Number(date)).getFullYear()
      : Number(date.slice(0, 4));
    return !song.year || !year || year === song.year;
  });
  if (matches.length !== 1) return;
  const album = matches[0];
  return {
    ...album,
    name: unhighlight(album.name),
    artists: album.artists.map((a) => ({ ...a, name: unhighlight(a.name) })),
  };
}

export function matchingRecording(source: OnlineTrack, tracks: OnlineTrack[]) {
  if (!source.title || !source.artist || !source.album || !source.duration) return;
  const matches = tracks.filter(
    (t) =>
      t.id &&
      t.duration &&
      text(t.title) === text(source.title) &&
      creditKey(t.artist, t.artists) === creditKey(source.artist, source.artists) &&
      text(t.subtitle ?? '') === text(source.subtitle ?? '') &&
      title(t.album) === title(source.album) &&
      Math.abs(t.duration - source.duration) <= 2,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
