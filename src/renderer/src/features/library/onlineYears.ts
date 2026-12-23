import { paused, personalRequest } from '@/features/home/personalRequests';
import {
  onlineAlbumKey,
  saveOnlineAlbumSizes,
  useOnlineAlbumSizes,
} from '@/features/library/onlineAlbumSizes';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { OnlineTrack } from '@shared/music-catalog';

/** Albums looked up before their years and sizes are saved and shown. */
const BATCH = 10;

/** Albums looked up since the app started; those without a date are not asked about again. */
const years = new Map<string, number | undefined>();
let running = false;

/** Platforms give either a date or a timestamp, and a zero for an unknown one. */
function releaseYear(date: string): number | undefined {
  const year = /^\d{11,}$/.test(date)
    ? new Date(Number(date)).getFullYear()
    : Number(date.slice(0, 4));
  return year >= 1900 ? year : undefined;
}

async function lookUp({ provider, album_id }: OnlineTrack) {
  const { album, tracks } = await personalRequest(
    provider,
    () => useOnlineMusicSettings.getState().enabled,
    () => window.cerise.online.catalog('album', provider, album_id, 1),
    'background',
  );
  return { year: releaseYear(album.release_date), size: tracks.length };
}

/**
 * Songs of the platforms come without a year, so library songs take that of their album. The same
 * lookup tells how many songs the album has.
 */
export async function fillOnlineYears(): Promise<void> {
  if (running) return;
  running = true;
  try {
    while (true) {
      const updates: { id: number; year: { value: number } }[] = [];
      const albums = new Map<string, OnlineTrack>();
      const { sizes } = useOnlineAlbumSizes.getState();
      for (const song of await libraryService.getLibrarySongs()) {
        if (!song.online?.album_id) continue;
        const key = onlineAlbumKey(song.online);
        if (song.year && sizes[key] !== undefined) continue;
        const year = years.get(key);
        if (year && !song.year) updates.push({ id: song.id!, year: { value: year } });
        else if (!years.has(key)) albums.set(key, song.online);
      }
      if (updates.length) {
        await libraryService.updateAlbumDetails({ ids: [], updates });
        useLibraryStore.getState().triggerLibraryUpdate();
      }
      const batch = [...albums].slice(0, BATCH);
      if (!batch.length) return;

      const results = await Promise.allSettled(batch.map(([, track]) => lookUp(track)));
      for (const [index, result] of results.entries())
        if (result.status === 'rejected' && result.reason !== paused)
          console.warn('专辑年份查询失败', batch[index][0], result.reason);
      // Nothing gets through while offline or rate limited: the next library update tries again.
      if (results.every((result) => result.status === 'rejected')) return;
      const found: Record<string, number> = {};
      for (const [index, result] of results.entries()) {
        const [key] = batch[index];
        years.set(key, result.status === 'fulfilled' ? result.value.year : undefined);
        if (result.status === 'fulfilled') found[key] = result.value.size;
      }
      saveOnlineAlbumSizes(found);
    }
  } finally {
    running = false;
  }
}
