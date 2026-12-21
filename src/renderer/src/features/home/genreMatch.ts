import type { OnlineAlbum, OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

const unhighlight = (value: string) => value.replace(/<\/?em>/gi, '');
const text = (value: string) =>
  unhighlight(value).normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const title = (value: string) => text(value).replace(/\s+-\s+single$/, '');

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
      text(t.artist) === text(source.artist) &&
      text(t.subtitle ?? '') === text(source.subtitle ?? '') &&
      title(t.album) === title(source.album) &&
      Math.abs(t.duration - source.duration) <= 2,
  );
  return matches.length === 1 ? matches[0] : undefined;
}
