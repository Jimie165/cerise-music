import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Song {
  id: number;
  year?: number;
  online?: {
    provider: string;
    album_id: string;
    artist?: string;
    disc_number?: number;
    track_number?: number | undefined;
  };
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
  song(11, 'qq', 'dated', 1999),
  song(7, 'kugou', ''),
  { id: 8 },
];
const dates: Record<string, string> = {
  date: '2003-07-31',
  timestamp: '1738684800000',
  zero: '0',
  dated: '1970',
};
const paused = new Error('paused');
let online = false;
let refreshes = 0;
let lookups: string[] = [];
const storage = new Map<string, string>();
const globals = globalThis as unknown as Record<string, unknown>;
globals['window'] = {
  localStorage: {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => storage.set(key, value),
  },
  cerise: {
    online: {
      catalog: (_method: string, _provider: string, id: string) => {
        lookups.push(id);
        // The user enters a year by hand while the album is being looked up.
        if (id === 'date') songs[1]!.year = 1980;
        return id in dates
          ? Promise.resolve({ album: { release_date: dates[id] }, tracks: Array(id.length) })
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
    [2003, 1980, 2025, undefined, undefined, 1999, 1999, undefined, undefined],
  );
  assert.deepEqual(
    lookups.sort(),
    ['broken', 'date', 'dated', 'timestamp', 'zero'],
    'one lookup an album, also of a dated one whose size is unknown',
  );
  const sizes = { 'qq/date': 4, 'qq/dated': 5, 'netease/timestamp': 9, 'netease/zero': 4 };
  assert.deepEqual(
    JSON.parse(storage.get('online-album-sizes')!),
    { state: { sizes }, version: 0 },
    'the sizes are kept for the next start',
  );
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

await test('an online album is incomplete until the library has all its songs', async () => {
  const { findIncompleteOnlineAlbum, refreshOnlineAlbumSize, useOnlineAlbumSizes } = (await import(
    source('features/library/onlineAlbumSizes')
  )) as {
    findIncompleteOnlineAlbum: (
      songs: Song[],
      sizes: Record<string, number>,
    ) => Song['online'] | undefined;
    refreshOnlineAlbumSize: (album: NonNullable<Song['online']>, size: number) => void;
    useOnlineAlbumSizes: {
      getState: () => { sizes: Record<string, number> };
      setState: (state: { sizes: Record<string, number> }) => void;
    };
  };
  const incomplete = (...owned: Song[]) =>
    findIncompleteOnlineAlbum(owned, useOnlineAlbumSizes.getState().sizes)?.album_id;
  useOnlineAlbumSizes.setState({ sizes: { 'qq/two': 2, 'qq/empty': 0 } });
  const [one, two] = [song(1, 'qq', 'two'), song(2, 'qq', 'two')];
  assert.equal(incomplete({ id: 8 }), undefined, 'local songs have no online album');
  assert.equal(incomplete(one), 'two');
  assert.equal(incomplete(one, { id: 8 }), 'two', 'local songs do not count');
  assert.equal(incomplete(one, two), undefined);
  assert.equal(incomplete(song(3, 'qq', 'unknown')), 'unknown');
  assert.equal(incomplete(song(3, 'qq', 'empty')), 'empty');

  refreshOnlineAlbumSize({ provider: 'qq', album_id: 'two' }, 3);
  assert.equal(incomplete(one, two), 'two', 'an album that has grown is incomplete again');
  refreshOnlineAlbumSize({ provider: 'qq', album_id: 'other' }, 3);
  assert.ok(!('qq/other' in useOnlineAlbumSizes.getState().sizes), 'only library albums are kept');

  const track = (provider: string, track_number?: number, disc_number = 1, artist = 'A') => ({
    id: 0,
    online: { provider, album_id: provider, artist, disc_number, track_number },
  });
  useOnlineAlbumSizes.setState({ sizes: { 'qq/qq': 3, 'netease/netease': 3 } });
  const [first, second] = [track('qq', 1), track('qq', 2)];
  assert.equal(incomplete(first, second), 'qq');
  assert.equal(incomplete(first, second, track('netease', 3)), undefined, 'platforms add up');
  assert.equal(incomplete(first, second, track('netease', 2)), 'qq', 'a song counts once');
  assert.equal(incomplete(first, second, track('netease', 4)), 'qq', 'a longer edition');
  assert.equal(incomplete(first, second, track('netease', 3, 1, 'B')), 'qq', 'another artist');
  assert.equal(incomplete(first, second, track('netease', 3, 2)), 'qq', 'an uncertain place');
  assert.equal(incomplete(first, second, track('kugou')), 'qq', 'no place at all');
  // The second song may well be the third of the album, which QQ numbers on across discs.
  assert.equal(
    incomplete(track('netease', 1), track('netease', 1, 2), track('qq', 3, 2)),
    'netease',
  );
});
