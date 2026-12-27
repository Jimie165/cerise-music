import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = (path: string) => pathToFileURL(resolve('src/renderer/src', `${path}.ts`)).href;
const track = (artist: string, index: number) => ({
  provider: 'qq',
  id: `${artist}-${index}`,
  title: `${artist} ${index}`,
  artist,
  artists: [{ id: artist, name: artist }],
});
const metadata = (online: ReturnType<typeof track>) => ({
  path: `online://${online.provider}/${online.id}`,
  title: online.title,
  artist: online.artist,
  online,
});
type Song = Omit<ReturnType<typeof metadata>, 'online'> & { online?: ReturnType<typeof track> };

let library: Song[] = [];
let listens: { song_id: number; plays: number; last: number; last_skip: number }[] = [];
let similar: Record<string, ReturnType<typeof track>[]> = {};
const pages: number[] = [];
const similarRequests: string[] = [];
const globals = globalThis as unknown as Record<string, unknown>;
globals['__personalRadio'] = {
  invokeLocal: () => Promise.resolve({ songs: library, listens, members: [] }),
  historyService: { dislikedSongs: () => Promise.resolve([]) },
  useOnlineMusicSettings: { getState: () => ({ provider: 'qq' }) },
  onlineTrackMetadata: metadata,
  onlineMusicService: {
    // The lead's only song has nothing new to offer; the guest's one does.
    similarSongs: (_provider: string, id: string) => {
      similarRequests.push(id);
      return Promise.resolve(
        id === 'guest-0'
          ? Array.from({ length: 20 }, (_, i) => track('other' + i, 0))
          : id.startsWith('star-')
            ? Array.from({ length: 7 }, (_, i) => track(`near-${id}-${i}`, 0))
            : (similar[id] ?? []),
      );
    },
    artistSongs: (_provider: string, id: string, page = 1) => {
      pages.push(page);
      if (id === 'ended') return Promise.resolve({ items: [], has_more: false });
      if (id === 'duo')
        return Promise.resolve({
          items: [
            ...Array.from({ length: 3 }, (_, i) => track(id, i + 1)),
            ...Array.from({ length: 7 }, (_, i) => track('guest', i + 1)),
          ],
          has_more: false,
        });
      return Promise.resolve({
        items: Array.from({ length: 30 }, (_, i) => track(id, (page - 1) * 30 + i)),
        has_more: page < 6,
      });
    },
  },
};
const fixtures: Record<string, string[]> = {
  '@/services/localService': ['invokeLocal'],
  '@/services/historyService': ['historyService'],
  '@/features/online-music/onlineMusicService': ['onlineMusicService', 'onlineTrackMetadata'],
  '@/features/online-music/useOnlineMusicSettings': ['useOnlineMusicSettings'],
};
registerHooks({
  resolve(specifier, context, next) {
    const names = fixtures[specifier];
    if (names)
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(names.map((name) => `export const ${name}=globalThis.__personalRadio.${name};`).join('\n'))}`,
      };
    if (specifier === '@shared/errors')
      return next(pathToFileURL(resolve('src/shared/errors.ts')).href, context);
    return next(specifier.startsWith('@/') ? source(specifier.slice(2)) : specifier, context);
  },
});

const { personalRadioNext, loadRadioSkipRule } = (await import(
  source('features/home/personalRadio')
)) as {
  personalRadioNext: (
    session: Record<string, unknown>,
    queue: Song[],
    online: boolean,
    active: () => boolean,
  ) => Promise<Song[]>;
  loadRadioSkipRule: (
    queue: Song[],
    lead: string | undefined,
  ) => Promise<(previous: Song, current: Song) => { kind: string } | undefined>;
};
// Refills of one station share a session; separate tests must not.
const startStation =
  (artist = 'lead', seedCount = 2, sessionId = crypto.randomUUID()) =>
  (queue: Song[]) =>
    personalRadioNext(
      { sessionId, provider: 'personal', mode: 'artist', seedCount, artist },
      queue,
      true,
      () => true,
    );
const count = (songs: Song[], artist: string) =>
  songs.filter((song) => song.artist === artist).length;
const leads = (songs: Song[]) => count(songs, 'lead');

await test('an artist station pages through the lead artist and falls back to guest similarities', async () => {
  const refill = startStation();
  const station = [metadata(track('lead', 0)), metadata(track('guest', 0))];

  const first = await refill(station);
  assert.deepEqual(similarRequests, ['lead-0', 'guest-0']);
  assert.equal(first.length, 10);
  assert.equal(leads(first), 3);
  assert.deepEqual(pages, [1]);

  // Four pages are used up: one refill gives up after three, the next resumes behind them.
  const played = Array.from({ length: 119 }, (_, i) => metadata(track('lead', i + 1)));
  pages.length = 0;
  const oldest = ['lead-0', 'lead-1', 'lead-2'];
  const leadIds = (songs: Song[]) =>
    songs.filter((song) => song.artist === 'lead').map((song) => song.online?.id);
  assert.deepEqual(leadIds(await refill([...station, ...played])), oldest);
  assert.deepEqual(leadIds(await refill([...station, ...played])), [
    'lead-120',
    'lead-121',
    'lead-122',
  ]);
  assert.deepEqual(pages, [1, 2, 3, 4, 5]);

  // Once the whole catalogue is used up, later refills stop asking for it.
  const all = Array.from({ length: 179 }, (_, i) => metadata(track('lead', i + 1)));
  pages.length = 0;
  for (let i = 0; i < 3; i++) assert.deepEqual(leadIds(await refill([...station, ...all])), oldest);
  assert.deepEqual(pages, [5, 6]);
});

await test('an artist station stops looking for similar songs once a refill is covered', async () => {
  similarRequests.length = 0;
  const station = Array.from({ length: 4 }, (_, i) => metadata(track('star', i)));
  const next = await startStation('star', 4)(station);
  assert.equal(next.length, 10);
  assert.equal(count(next, 'star'), 3);
  assert.equal(similarRequests.length, 1);
});

await test('an artist station recognizes its lead when another source credits them second', async () => {
  const duet = {
    ...track('host', 0),
    artists: [
      { id: 'host', name: 'host' },
      { id: 'lead', name: 'Lead' },
    ],
  };
  const next = await startStation()([metadata(duet), metadata(track('guest', 0))]);
  assert.equal(next.length, 10);
  assert.equal(leads(next), 3);
});

await test('songs the lead artist only features on do not stand in for similar artists', async () => {
  const next = await startStation('duo')([metadata(track('duo', 0)), metadata(track('guest', 0))]);
  assert.equal(count(next, 'duo'), 3);
  assert.equal(count(next, 'guest'), 0);
  assert.equal(new Set(next.map((song) => song.artist)).size, 8);
});

await test('an artist station keeps its lead share when preferred copies credit them second', async (t) => {
  t.after(() => {
    library = [];
    similar = {};
  });
  const credits = ['mix', 'host'].map((name) => ({ id: name, name }));
  const duet = (index: number, provider: string, artists: typeof credits) => ({
    ...track(artists[0]!.name, index),
    provider,
    id: `${provider}-${index}`,
    title: `Duet ${index}`,
    artists,
  });
  const songs = [0, 1, 2].map((i) => metadata(duet(i, 'netease', credits)));
  const copies = [0, 1, 2].map((i) => duet(i, 'qq', credits.toReversed()));
  // Similar songs are cached per track, so every case starts from its own seed.
  const station = (seed: number) => [metadata(track('mix', seed)), metadata(track('guest', 0))];
  pages.length = 0;

  // The copies are known up front, or only turn up while looking for similar songs.
  library = songs.flatMap((song, i) => [song, metadata(copies[i]!)]);
  assert.equal(count(await startStation('mix')(station(0)), 'mix'), 3);
  library = songs;
  similar = { 'mix-1': copies };
  assert.equal(count(await startStation('mix')(station(1)), 'mix'), 3);
  assert.deepEqual(pages, []);

  // A local file still replaces the online song, whatever its artist tag looks like.
  const local = { path: 'duet.flac', title: 'Duet 0', artist: 'host / mix' };
  library = [...songs, local];
  const next = await startStation('mix')(station(2));
  assert.ok(next.some((song) => song.path === local.path));
  assert.ok(!next.some((song) => song.title === local.title && song.path !== local.path));
});

await test("the lead artist's unplayed library songs come before the online top-up", async (t) => {
  t.after(() => {
    library = [];
  });
  library = [1, 2].map((i) => ({ path: `own-${i}.flac`, title: `Own ${i}`, artist: 'lead' }));
  const station = [metadata(track('lead', 0)), metadata(track('guest', 0))];
  const next = await startStation()(station);
  assert.equal(leads(next), 3);
  assert.deepEqual(
    next
      .filter((song) => song.artist === 'lead')
      .slice(0, 2)
      .map((song) => song.path),
    ['own-1.flac', 'own-2.flac'],
  );
});

await test('radio refills avoid skipped recordings across copies and replay, then treat expired skips as unheard', async (t) => {
  t.after(() => {
    library = [];
    listens = [];
  });
  const now = Date.now();
  const local = { id: 1, path: 'skip.flac', title: 'skip', artist: 'test' };
  const copy = { ...local, id: 2, path: 'copy.flac' };
  library = [local, copy];
  const skip = { song_id: 1, plays: 0, last: 0, last_skip: now - 1000 };
  listens = [skip];
  const refill = (mode: string, queue: Song[] = []) =>
    personalRadioNext({ provider: 'personal', mode, seedCount: 1 }, queue, false, () => true);
  assert.deepEqual(await refill('personal'), []);
  const queue = [
    local,
    ...Array.from({ length: 60 }, (_, i) => ({
      path: String(i),
      title: String(i),
      artist: 'test',
    })),
  ];
  assert.deepEqual(await refill('personal', queue), []);
  listens = [{ ...skip, last_skip: now - 2 * 86400000 }];
  assert.equal((await refill('discovery')).length, 1);
  listens = [skip, { song_id: 2, plays: 1, last: now, last_skip: 0 }];
  assert.equal((await refill('personal')).length, 1);
  assert.equal((await refill('discovery')).length, 0);
});

await test('three plays or a favorite make a skip familiar, while refills keep their share of unheard songs', async (t) => {
  t.after(() => {
    library = [];
    listens = [];
  });
  const songs = Array.from({ length: 24 }, (_, id) => ({
    id,
    title: 'track ' + id,
    path: String(id),
    artist: 'artist ' + id,
    is_favorite: id === 23,
  }));
  library = [...songs, { ...songs[0]!, id: 24, path: 'copy' }];
  const listen = (song_id: number, plays: number) => ({
    song_id,
    plays,
    last: Date.now(),
    last_skip: 0,
  });
  // The first recording reaches three plays across two years and another copy.
  listens = [listen(0, 1), ...songs.slice(0, 12).map(({ id }) => listen(id, 1)), listen(24, 1)];
  const rule = await loadRadioSkipRule(library, undefined);
  assert.equal(rule(songs[0]!, songs[23]!)?.kind, 'fresh');
  assert.equal(rule(songs[0]!, songs[1]!), undefined, 'one play is not familiar enough');

  const result = await personalRadioNext(
    { provider: 'personal', mode: 'personal', seedCount: 0 },
    [],
    false,
    () => true,
  );
  assert.equal(result.length, 10);
  assert.equal(result.filter((song) => Number(song.path) >= 12).length, 3);
});

await test('an exhausted artist station repeats songs from the fifth refill, 60 songs apart', async () => {
  similarRequests.length = 0;
  const refill = startStation('ended', 30);
  let queue: Song[] = Array.from({ length: 60 }, (_, i) => metadata(track('ended', i)));
  assert.equal((await refill(queue)).length, 0);
  queue = Array.from({ length: 70 }, (_, i) => metadata(track('ended', i)));
  for (let wave = 0; wave < 10; wave++) {
    const next = await refill(queue);
    assert.equal(next.length, 10);
    queue = [...queue, ...next];
  }
  for (const [i, song] of queue.entries())
    assert.ok(!queue.slice(Math.max(0, i - 60), i).some((other) => other.path === song.path));
  assert.equal(new Set(queue.slice(-70).map((song) => song.path)).size, 70);
});
