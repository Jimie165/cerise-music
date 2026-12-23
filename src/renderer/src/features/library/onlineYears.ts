import { paused, personalRequest } from '@/features/home/personalRequests';
import {
  onlineAlbumKey,
  saveOnlineAlbumSizes,
  useOnlineAlbumSizes,
} from '@/features/library/onlineAlbumSizes';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { libraryService } from '@/services/libraryService';
import type { UpdateAlbumSongDetails } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { SongMetadata } from '@/types';
import type { OnlineTrack } from '@shared/music-catalog';

/** Albums looked up before their details are saved and shown. */
const BATCH = 10;

interface AlbumDetails {
  year?: number;
  tracks: OnlineTrack[];
}

/**
 * Albums looked up since the app started, for the songs added to the library later on. Those that
 * failed or have no date are not asked about again.
 */
const lookedUp = new Map<string, AlbumDetails>();
let running = false;

/** Platforms give either a date or a timestamp, and a zero for an unknown one. */
function releaseYear(date: string): number | undefined {
  const year = /^\d{11,}$/.test(date)
    ? new Date(Number(date)).getFullYear()
    : Number(date.slice(0, 4));
  return year >= 1900 ? year : undefined;
}

async function lookUp({ provider, album_id }: OnlineTrack): Promise<AlbumDetails> {
  const { album, tracks } = await personalRequest(
    provider,
    () => useOnlineMusicSettings.getState().enabled,
    () => window.cerise.online.catalog('album', provider, album_id, 1),
    'background',
  );
  const year = releaseYear(album.release_date);
  return { ...(year && { year }), tracks };
}

/** What a library song lacks of its album; numbers that the user has entered stay as they are. */
function missingDetails(
  { id, year, online, disc_number, track_number }: SongMetadata,
  album: AlbumDetails,
): UpdateAlbumSongDetails | undefined {
  const update: UpdateAlbumSongDetails = { id: id! };
  if (!year && album.year) update.year = { value: album.year };
  const track = album.tracks.find((each) => each.id.toLowerCase() === online!.id.toLowerCase());
  const disc = track?.disc_number ?? 1;
  const number = track?.track_number ?? 0;
  if (track && (online!.disc_number !== disc || online!.track_number !== number)) {
    update.online = { value: { ...online!, disc_number: disc, track_number: number } };
    if (disc_number === online!.disc_number) update.disc_number = { value: disc };
    if (track_number === online!.track_number) update.track_number = { value: number };
  }
  return update.year || update.online ? update : undefined;
}

/**
 * Songs of the platforms come without a year, and some without their numbers, so library songs take
 * those of their album. The same lookup tells how many songs the album has.
 */
export async function fillOnlineYears(): Promise<void> {
  if (running) return;
  running = true;
  try {
    let found: Record<string, number> = {};
    while (true) {
      const updates: UpdateAlbumSongDetails[] = [];
      const albums = new Map<string, OnlineTrack>();
      const { sizes } = useOnlineAlbumSizes.getState();
      for (const song of await libraryService.getLibrarySongs()) {
        if (!song.online?.album_id) continue;
        const key = onlineAlbumKey(song.online);
        const album = lookedUp.get(key);
        if (album) {
          const update = missingDetails(song, album);
          if (update) updates.push(update);
        } else if (!song.year || sizes[key] === undefined) albums.set(key, song.online);
      }
      if (updates.length) {
        await libraryService.updateAlbumDetails({ ids: [], updates });
        useLibraryStore.getState().triggerLibraryUpdate();
      }
      // An album with a known size may not be looked up again, so the songs have to be saved first.
      if (Object.keys(found).length) saveOnlineAlbumSizes(found);
      const batch = [...albums].slice(0, BATCH);
      if (!batch.length) return;

      const results = await Promise.allSettled(batch.map(([, track]) => lookUp(track)));
      for (const [index, result] of results.entries())
        if (result.status === 'rejected' && result.reason !== paused)
          console.warn('专辑年份查询失败', batch[index][0], result.reason);
      // Nothing gets through while offline or rate limited: the next library update tries again.
      if (results.every((result) => result.status === 'rejected')) return;
      found = {};
      for (const [index, result] of results.entries()) {
        const [key] = batch[index];
        lookedUp.set(key, result.status === 'fulfilled' ? result.value : { tracks: [] });
        if (result.status === 'fulfilled') found[key] = result.value.tracks.length;
      }
    }
  } finally {
    running = false;
  }
}
