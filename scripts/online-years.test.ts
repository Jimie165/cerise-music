import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Song {
  id: number;
  year?: number;
  online?: { provider: string; album_id: string };
}
const source = (path: string) => pathToFileURL(resolve('src/renderer/src', `${path}.ts`)).href;
const fixtures: Record<string, string> = {
  '@/features/home/personalRequests': 'paused,personalRequest',
  '@/features/online-music/useOnlineMusicSettings': 'useOnlineMusicSettings',
  '@/services/libraryService': 'libraryService',
  '@/store/useLibraryStore': 'useLibraryStore',
};
registerHooks({
  resolve(specifier, context, next) {
    const names = fixtures[specifier];
    if (names)
      return {
        shortCircuit: true,
        url: `data:text/javascript,export const {${names}}=globalThis.__onlineYears;`,
      };
    return next(specifier.startsWith('@/') ? source(specifier.slice(2)) : specifier, context);
  },
});

const song = (id: number, provider: string, album_id: string, year?: number): Song => ({
  id,
  ...(year && { year }),
  online: { provider, album_id },
});
const songs: Song[] = [
  song(1, 'qq', 'date'),
  song(2, 'qq', 'date'),
  song(3, 'netease', 'timestamp'),
  song(4, 'netease', 'zero'),
  song(5, 'kugou', 'broken'),
  song(6, 'qq', 'date', 1999),
  song(7, 'kugou', ''),
  { id: 8 },
];
const dates: Record<string, string> = { date: '2003-07-31', timestamp: '1738684800000', zero: '0' };
const paused = new Error('paused');
let online = false;
let refreshes = 0;
let lookups: string[] = [];
const globals = globalThis as unknown as Record<string, unknown>;
globals['window'] = {
  cerise: {
    online: {
      catalog: (_method: string, _provider: string, id: string) => {
        lookups.push(id);
        // The user enters a year by hand while the album is being looked up.
        if (id === 'date') songs[1]!.year = 1980;
        return id in dates
          ? Promise.resolve({ album: { release_date: dates[id] } })
          : Promise.reject(new Error('missing album'));
      },
    },
  },
};
globals['__onlineYears'] = {
  paused,
  personalRequest: (_provider: string, _active: () => boolean, run: () => unknown) =>
    online ? run() : Promise.reject(paused),
  useOnlineMusicSettings: { getState: () => ({ enabled: true }) },
  libraryService: {
    getLibrarySongs: () => Promise.resolve(structuredClone(songs)),
    updateAlbumDetails: ({ updates }: { updates: { id: number; year: { value: number } }[] }) => {
      for (const { id, year } of updates) songs.find((each) => each.id === id)!.year = year.value;
      return Promise.resolve([]);
    },
  },
  useLibraryStore: { getState: () => ({ triggerLibraryUpdate: () => refreshes++ }) },
};

await test('online songs in the library take the year of their album', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { fillOnlineYears } = (await import(source('features/library/onlineYears'))) as {
    fillOnlineYears: () => Promise<void>;
  };
  await fillOnlineYears();
  assert.equal(refreshes, 0, 'nothing changes while the platforms cannot be reached');

  online = true;
  await Promise.all([fillOnlineYears(), fillOnlineYears()]);
  assert.deepEqual(
    songs.map(({ year }) => year),
    [2003, 1980, 2025, undefined, undefined, 1999, undefined, undefined],
  );
  assert.deepEqual(lookups.sort(), ['broken', 'date', 'timestamp', 'zero'], 'one lookup an album');
  assert.equal(refreshes, 1);

  lookups = [];
  songs.push(song(9, 'qq', 'date'));
  songs.push(song(10, 'qq', 'new'));
  dates['new'] = '2020-01-01';
  await fillOnlineYears();
  assert.deepEqual(lookups, ['new'], 'an album is not asked about again');
  assert.deepEqual(
    songs.slice(-2).map(({ year }) => year),
    [2003, 2020],
  );
});
