import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Song {
  path: string;
  artist: string;
}
interface Favorite {
  name: string;
  provider: string | null;
  id: string | null;
  cover: string | null;
}
const source = (path: string) => pathToFileURL(resolve('src/renderer/src', `${path}.ts`)).href;
const track = (artist: string, index: number) => ({
  provider: 'qq',
  id: `${artist}-${index}`,
  title: `${artist} ${index}`,
  artist,
  artists: [{ id: artist, name: artist }],
});

const played: {
  songs: Song[];
  context: {
    name: string;
    station: { portraits?: string[] };
    radio: { mode: string; artist?: string };
  };
}[] = [];
// Songs in the artist's catalogue that credit someone else first.
const features = Array.from({ length: 200 }, (_, i) => ({
  ...track('host', i),
  artists: [
    { id: 'host', name: 'host' },
    { id: 'seed', name: 'seed' },
  ],
}));
let similar = ['g1', 'g2', 'g3', 'g4', 'g5'];
let searches = 0;
const globals = globalThis as unknown as Record<string, unknown>;
globals['__favoriteArtists'] = {
  onlineMusicService: {
    searchArtists: () => {
      searches++;
      return Promise.resolve({
        items: [
          { id: 'x', name: 'Seeds' },
          { id: 'seed', name: 'SEED', cover: 'seed' },
        ],
      });
    },
    similarArtists: () => Promise.resolve(similar.map((id) => ({ id, name: id, cover: id }))),
    artistSongs: (_provider: string, id: string) =>
      id === 'g1'
        ? Promise.reject(new Error('offline'))
        : Promise.resolve({
            items: [
              ...Array.from({ length: 20 }, (_, i) => track(id, i)),
              // Each guest's catalogue also lists songs credited to the seed first.
              ...(id === 'seed'
                ? features
                : Array.from({ length: 20 }, (_, i) => track('seed', 100 + i))),
            ],
          }),
  },
  onlineTrackMetadata: (online: ReturnType<typeof track>) => ({
    ...online,
    path: `online://qq/${online.id}`,
    online,
  }),
  historyService: {
    dislikedSongs: () =>
      Promise.resolve([
        { ...track('seed', 0), path: 'online://qq/seed-0', online: track('seed', 0) },
      ]),
  },
  playbackActions: {
    playList: (args: (typeof played)[number]) => {
      played.push(args);
      return Promise.resolve();
    },
  },
  usePlayerStore: { getState: () => ({ setRepeatState: () => {} }) },
  useOnlineMusicSettings: { getState: () => ({ provider: 'qq' }) },
};
const fixtures: Record<string, string[]> = {
  '@/services/historyService': ['historyService'],
  '@/features/online-music/onlineMusicService': ['onlineMusicService', 'onlineTrackMetadata'],
  '@/features/online-music/useOnlineMusicSettings': ['useOnlineMusicSettings'],
  '@/hooks/playback/playbackActions': ['playbackActions'],
  '@/store/usePlayerStore': ['usePlayerStore'],
};
registerHooks({
  resolve(specifier, context, next) {
    const names = fixtures[specifier];
    if (names)
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(names.map((name) => `export const ${name}=globalThis.__favoriteArtists.${name};`).join('\n'))}`,
      };
    return next(specifier.startsWith('@/') ? source(specifier.slice(2)) : specifier, context);
  },
});

await test('loved artists join the library list only when they have no songs there', async () => {
  const { artistNameKey, buildArtists } = (await import(
    source('features/library/utils/grouping')
  )) as {
    artistNameKey: (name: string) => string;
    buildArtists: (
      songs: Song[],
      favorites?: Favorite[],
    ) => { name: string; cover: string | null; songs: Song[] }[];
  };
  const loved = (name: string) => ({ name, provider: 'qq', id: name, cover: 'portrait' });
  const songs = [{ path: 'a', artist: 'Cerise Bouquet' }];
  assert.deepEqual(
    buildArtists(songs, [loved('Mira-Cra Park!'), loved('cerise bouquet'), loved('Aimer')]).map(
      ({ name, cover, songs }) => [name, cover, songs.length],
    ),
    [
      ['Aimer', 'portrait', 0],
      ['Cerise Bouquet', null, 1],
      ['Mira-Cra Park!', 'portrait', 0],
    ],
  );
  assert.equal(buildArtists(songs).length, 1);
  assert.equal(artistNameKey(' Ος'), artistNameKey('Οσ'), 'spellings match as in the native core');
});

await test('an artist station mixes the artist with similar ones and continues as radio', async (t) => {
  t.mock.method(console, 'warn', () => {});
  const { playArtistStation } = (await import(source('features/home/artistStation'))) as {
    playArtistStation: (artist: Favorite) => Promise<void>;
  };
  await playArtistStation({ name: 'seed', provider: 'qq', id: 'seed', cover: 'seed' });
  const { songs, context } = played[0]!;
  assert.equal(songs.length, 30);
  assert.equal(new Set(songs.map((song) => song.path)).size, 30);
  assert.ok(!songs.some((song) => song.path === 'online://qq/seed-0'), 'disliked songs stay out');
  const artists = new Set(songs.map((song) => song.artist));
  assert.ok(artists.has('seed') && artists.size >= 4, 'one unreachable guest does not stop it');
  assert.equal(context.name, 'seed与类似艺人');
  assert.equal(context.radio.mode, 'artist');
  assert.equal(context.radio.artist, 'seed');
  assert.equal(songs[0]?.artist, 'seed');
  assert.equal(songs.filter((song) => song.artist === 'seed').length, 9);
  assert.notEqual(songs[1]?.artist, 'seed');
  assert.equal(context.station.portraits?.length, 3);
  assert.equal(searches, 0);

  similar = [];
  await playArtistStation({ name: 'Seed', provider: null, id: null, cover: null });
  assert.equal(searches, 1, 'an artist loved from the library is found by name');
  assert.ok(played[1]!.songs.slice(0, 19).every((song) => song.artist === 'seed'));
  assert.equal(played[1]!.context.station.portraits, undefined);
  await assert.rejects(
    playArtistStation({ name: 'nobody', provider: null, id: null, cover: null }),
    /没有找到艺人/,
  );
});
