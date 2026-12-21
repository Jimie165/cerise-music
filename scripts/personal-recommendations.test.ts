import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/'))
      return {
        url: pathToFileURL(resolve('src/renderer/src', `${specifier.slice(2)}.ts`)).href,
        shortCircuit: true,
      };
    if (specifier.startsWith('@shared/'))
      return {
        url: pathToFileURL(resolve('src/shared', `${specifier.slice(8)}.ts`)).href,
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});

void test('网易云限流暂停排队的个性化请求，其他平台继续，恢复后再次限流延长等待', async (t) => {
  const { personalRequest, paused, resumeTime, genreInterval } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalRequests.ts')).href
  )) as {
    personalRequest: (
      provider: string,
      active: () => boolean,
      fetch: () => Promise<number>,
    ) => Promise<number>;
    paused: Error;
    resumeTime: (provider: string) => number;
    genreInterval: (provider: string) => number;
  };
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  const active = () => true;
  const limited = () =>
    Promise.reject(
      new Error("Error invoking remote method 'online:catalog': 网易云请求失败（405）：操作频繁"),
    );
  let calls = 0;
  const fetch = () => Promise.resolve(++calls);
  await Promise.all([
    assert.rejects(personalRequest('netease', active, limited), /405/),
    assert.rejects(personalRequest('netease', active, fetch), paused),
  ]);
  assert.equal(calls, 0);
  assert.equal(resumeTime('netease') - Date.now(), 300000);
  assert.equal(await personalRequest('qq', active, fetch), 1);
  assert.equal(genreInterval('netease'), 2000);
  assert.equal(genreInterval('qq'), 1000);
  t.mock.timers.tick(300000);
  await assert.rejects(
    personalRequest('qq', active, () => Promise.reject(new Error('HTTP 429'))),
    /429/,
  );
  assert.equal(resumeTime('qq') - Date.now(), 300000);
  assert.equal(await personalRequest('kugou', active, fetch), 2);
  await assert.rejects(personalRequest('netease', active, limited), /405/);
  assert.equal(resumeTime('netease') - Date.now(), 600000);
  t.mock.timers.tick(600000);
  assert.equal(await personalRequest('netease', active, fetch), 3);
});

const song = (id: number, artist = 'A') => ({
  id,
  title: 'Track ' + id,
  artist,
  album: 'Album ' + id,
  genre: 'Jazz',
  year: 2001,
  duration: 180,
  path: 'local/' + id,
});
const now = Date.UTC(2026, 1, 1);
const listen = (song_id: number, plays: number, year = '2025') => ({
  song_id,
  year,
  plays,
  skips: 0,
  chosen: plays,
  completed: plays,
  last: now - 4 * 86400000,
});
type Song = ReturnType<typeof song>;
type List = { title: string; songs: Song[] };
const { recommend } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/home/personalRecommendations.ts')).href
)) as {
  recommend: (
    profile: {
      songs: Song[];
      listens: ReturnType<typeof listen>[];
      members: { playlist_id: number; song_id: number }[];
    },
    extra: Song[],
    blocked: Song[],
    now: number,
    round: number,
    saved?: Set<string>,
    related?: [string, string][],
    genreHints?: Map<string, string>,
    options?: {
      genreAlbums?: Song[];
      genreProvider?: string;
      playlistGenres?: Map<string, string>;
      signals?: {
        path: string;
        channel: string;
        provider: string;
        rank: number;
        seedArtist?: string;
        seedTrack?: string;
      }[];
      artistCovers?: Map<string, string>;
      moodPools?: Record<string, { songs: Song[]; consensus: Record<string, number> }>;
    },
  ) => {
    releaseArtists: string[];
    playlistArtists: string[];
    personalMix: List & { meta?: Record<string, { source: string; score: number }> };
    mixes: (List & { meta?: Record<string, { source: string; score: number }> })[];
    stations: (List & {
      portraits?: string[];
      meta?: Record<string, { source: string; score: number }>;
    })[];
    shelves: (List & { anchor?: Song })[];
    memories: List[];
    artists: Song[];
    moods: List[];
  };
};
const empty = { songs: [], members: [], listens: [] };
await test('cold start and single artist libraries need no account or listening history', () => {
  assert.deepEqual(recommend(empty, [], [], now, 1).personalMix.songs, []);
  const songs = Array.from({ length: 50 }, (_, i) => song(i));
  const pick = (round: number) => recommend({ ...empty, songs }, [], [], now, round);
  assert.equal(pick(1).personalMix.songs.length, 30);
  assert.deepEqual(pick(1).personalMix, pick(1).personalMix);
  assert.notDeepEqual(pick(1).personalMix, pick(2).personalMix);
  assert.deepEqual(pick(1).memories, []);
  assert.deepEqual(pick(1).artists, []);
});
await test('different sources share history and negative feedback, versions stay separate', () => {
  const copy = { ...song(2), id: 22, path: 'online://qq/22', title: 'TRACK 2 ' };
  const live = { ...song(3), title: 'Track 2 (Live)' };
  const profile = {
    ...empty,
    songs: [song(1), song(2), live, song(4)],
    listens: [listen(1, 2), { ...listen(4, 0), skips: 3 }],
  };
  const picks = recommend(profile, [copy], [], now, 1);
  assert.equal(picks.personalMix.songs.length, 3);
  const filtered = recommend(profile, [copy], [copy], now, 1);
  assert.deepEqual(
    filtered.personalMix.songs.map((s) => s.id).sort((a, b) => a - b),
    [1, 3],
  );
  for (const list of [...filtered.mixes, ...filtered.stations, ...filtered.memories])
    assert.ok(list.songs.every((s) => [1, 3].includes(s.id)));
});
await test('profile changes the artist ranking, mixes, year-by-year replay and album labels', () => {
  const songs = [
    song(1, 'First'),
    song(2, 'Second'),
    song(3, 'Third'),
    song(4, 'First'),
    song(5, 'Second'),
    song(6, 'Fourth'),
  ];
  const profile = {
    songs,
    listens: [listen(1, 15), listen(2, 3), listen(2, 4, '2024')],
    members: [{ playlist_id: 1, song_id: 3 }],
  };
  const picks = recommend(profile, [], [], now, 9, new Set(['local/4']), [
    ['first', 'second'],
    ['first', 'fourth'],
  ]);
  assert.equal(picks.artists[0]?.artist, 'First');
  assert.ok(picks.stations.some((s) => s.title === 'First与类似艺人'));
  assert.ok(picks.shelves.some((s) => s.title.includes('Album 1')));
  assert.ok(picks.moods.some((s) => s.title === '乐享悠闲'));
  assert.deepEqual(
    picks.memories.map((m) => m.songs[0]?.id),
    [1, 2],
  );
  assert.deepEqual(
    picks.mixes
      .find((m) => m.title === '音乐新发现')
      ?.songs.map((s) => s.id)
      .sort((a, b) => a - b),
    [5, 6],
  );
  assert.equal(
    recommend({ ...profile, listens: [listen(2, 9)] }, [], [], now, 1).artists[0]?.artist,
    'Second',
  );
});
await test('release preview prioritizes distinct artists without changing the full list', async () => {
  const albums = ['A', 'A', 'A', 'B', 'C'].map((name) => ({ album: { artists: [{ name }] } }));
  const { releasePreview } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalRecommendations.ts')).href
  )) as { releasePreview: (items: typeof albums, limit: number) => typeof albums };
  const original = albums.slice();
  assert.deepEqual(releasePreview(albums, 3), [original[0], original[3], original[4]]);
  assert.deepEqual(releasePreview(albums, 5), [
    original[0],
    original[3],
    original[4],
    original[1],
    original[2],
  ]);
  assert.deepEqual(albums, original);
});
await test('release candidates include playlist artists separately from plays and favorites, excluding skips', () => {
  const favorite = { ...song(2, 'Favorite'), is_favorite: true };
  const profile = {
    songs: [song(1, 'Heard'), favorite, song(3, 'Playlist'), song(4, 'Skipped')],
    members: [{ song_id: 3, playlist_id: 1 }],
    listens: [listen(1, 1), { ...listen(4, 0), skips: 1 }],
  };
  const result = recommend(profile, [song(5, 'Imported')], [], now, 1, new Set(['local/5']));
  assert.deepEqual(result.releaseArtists.sort(), ['favorite', 'heard']);
  assert.deepEqual(result.playlistArtists, ['playlist']);
  assert.deepEqual(recommend(empty, [song(9)], [], now, 1).releaseArtists, []);
});
await test('similar albums prioritize unfamiliar artists and exclude played albums including unplayed tracks', () => {
  const songs = [
    song(1, 'Anchor'),
    song(2, 'Known'),
    song(3, 'Anchor'),
    song(4, 'Known'),
    { ...song(5, 'Known'), album: 'Album 2' },
    song(6, 'Fresh'),
    song(7, 'Fresh'),
  ];
  const guest = { ...song(8, 'Guest'), genre: '' };
  const result = recommend(
    { ...empty, songs, listens: [listen(1, 15), listen(2, 2)] },
    [guest],
    [],
    now,
    1,
    new Set(),
    [
      ['anchor', 'guest'],
      ['anchor', 'fresh'],
    ],
  );
  const shelf = result.shelves.find((s) => s.title.endsWith('· Album 1'))!;
  assert.equal(shelf.anchor?.path, songs[0]!.path);
  const matches = shelf.songs;
  assert.deepEqual(
    matches
      .slice(0, 2)
      .map((s) => s.artist)
      .sort(),
    ['Fresh', 'Guest'],
  );
  assert.ok(matches.every((s) => s.album !== 'Album 1' && s.album !== 'Album 2'));
});
await test('station and mood mixes balance fresh tracks while discovery stays unheard', () => {
  const songs = Array.from({ length: 90 }, (_, i) => song(i, 'Artist ' + i));
  const result = recommend(
    { ...empty, songs, listens: songs.slice(0, 45).map((s) => listen(s.id, 2)) },
    [],
    [],
    now,
    1,
  );
  const fresh = (list: List) => list.songs.filter((s) => s.id >= 45).length;
  const radio = result.stations.find((m) => m.title === '我的电台')!;
  assert.equal(fresh(radio), 18);
  assert.equal(radio.songs.length - fresh(radio), 42);
  assert.equal(fresh(result.moods[0]!), 21);
  assert.equal(fresh(result.mixes.find((m) => m.title === '音乐新发现')!), 30);
});
await test('scarce new albums do not trigger unlimited familiar backfill', () => {
  const songs = Array.from({ length: 32 }, (_, i) => song(i, 'Artist ' + i));
  const result = recommend(
    { ...empty, songs, listens: songs.slice(0, 30).map((s) => listen(s.id, 2)) },
    [],
    [],
    now,
    1,
  );
  const jazz = result.shelves.find((s) => s.title === '爵士')!;
  assert.equal(jazz.songs.length, 3);
  assert.ok(jazz.songs.slice(0, 2).every((s) => s.id >= 30));
});
await test('similar works exclude saved and played releases across sources and album tracks', () => {
  const anchor = song(1, 'Anchor');
  const saved = song(2, 'Saved');
  const songs = [
    anchor,
    saved,
    { ...song(3, 'Saved'), album: saved.album },
    song(4, 'Played'),
    { ...song(5, 'Star'), is_favorite: true },
    song(6, 'Fresh'),
    song(7, 'Other'),
  ];
  const external = { ...song(8, 'External'), path: 'online://qq/8' };
  const copy = {
    ...song(9, 'Played'),
    title: 'Track 4',
    path: 'online://qq/9',
    online: { album_id: 'republished', provider: 'qq', subtitle: 'film version' },
  };
  const sibling = { ...song(10, 'Played'), album: copy.album };
  const picks = recommend(
    { songs, listens: [listen(1, 10), listen(4, 1)], members: [{ song_id: 2, playlist_id: 1 }] },
    [external, copy, sibling],
    [],
    now,
    1,
    new Set([external.path]),
    ['saved', 'played', 'star', 'fresh', 'other', 'external'].map((name): [string, string] => [
      'anchor',
      name,
    ]),
  );
  const row = picks.shelves.find((s) => s.title.endsWith('· Album 1'))!;
  assert.deepEqual(
    row.songs.map((s) => s.id).sort((a, b) => a - b),
    [6, 7],
  );
});
await test('genre shelves use direct tags instead of inferring QQ genres from the artist', () => {
  const online = (id: number, artist: string) => ({
    ...song(id, artist),
    path: 'online://qq/' + id,
    genre: '',
    online: { album_id: String(id), provider: 'qq' },
  });
  const songs = [song(1, 'Tagged'), song(2, 'Mixed'), { ...song(3, 'Mixed'), genre: 'Rock' }];
  const extra = [online(4, 'Tagged'), online(5, 'Mixed'), online(6, 'Playlist')];
  const picks = recommend(
    { ...empty, songs },
    extra,
    [],
    now,
    1,
    new Set(),
    [],
    new Map([[extra[2]!.path, 'Jazz']]),
  );
  const jazz = picks.shelves.find((s) => s.title === '爵士')!;
  assert.deepEqual(
    jazz.songs.map((s) => s.id).sort((a, b) => a - b),
    [1, 2, 6],
  );
  assert.equal(extra[0]!.genre, '');
});

await test('cross-platform matching rejects ambiguous releases, namesakes and alternate recordings', async () => {
  const { matchingAlbum, matchingRecording } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/genreMatch.ts')).href
  )) as {
    matchingAlbum: (source: Song, items: unknown[]) => unknown;
    matchingRecording: (source: Song, items: unknown[]) => unknown;
  };
  const source = song(1, 'Artist');
  const album = {
    id: '1',
    name: source.album,
    artists: [{ name: source.artist }],
    release_date: '2001-01-01',
  };
  assert.deepEqual(
    matchingAlbum(source, [{ ...album, artists: [{ name: 'Wrong' }] }, album]),
    album,
  );
  assert.deepEqual(
    matchingAlbum(source, [
      { ...album, name: '<em>' + source.album + '</em>', artists: [{ name: '<em>Artist</em>' }] },
    ]),
    album,
  );
  assert.equal(matchingAlbum(source, [album, { ...album, id: '2' }]), undefined);
  assert.equal(matchingAlbum(source, [{ ...album, release_date: '2020-01-01' }]), undefined);
  assert.equal(matchingAlbum(source, [{ ...album, name: source.album + ' (Deluxe)' }]), undefined);
  const copy = { ...source, id: 2, duration: source.duration + 1 };
  assert.equal(matchingRecording(source, [copy]), copy);
  for (const alt of [
    { subtitle: 'Live' },
    { duration: 200 },
    { title: 'Remix' },
    { album: 'Another' },
    { artist: 'Other' },
  ])
    assert.equal(matchingRecording(source, [{ ...copy, ...alt }]), undefined);
});
await test('preferred album replaces the original only in genre shelves', () => {
  const songs = Array.from({ length: 5 }, (_, i) => ({
    ...song(i + 1, 'Artist ' + i),
    year: i === 4 ? 2016 : 2021,
    online: { provider: 'netease', album_id: String(i + 1) },
  }));
  const copy = {
    ...songs[0]!,
    path: 'online://qq/album-rep/abc',
    online: { provider: 'qq', album_id: 'abc' },
  };
  const baseline = recommend({ ...empty, songs }, [], [], now, 1);
  const picks = recommend({ ...empty, songs }, [], [], now, 1, new Set(), [], new Map(), {
    genreAlbums: [copy],
    genreProvider: 'qq',
  });
  assert.ok(picks.shelves.find((s) => s.title === '爵士')?.songs.some((s) => s.path === copy.path));
  assert.deepEqual(picks.personalMix, baseline.personalMix);
  assert.deepEqual(
    picks.shelves.filter((s) => s.title.endsWith('年代')),
    baseline.shelves.filter((s) => s.title.endsWith('年代')),
  );
});

await test('style albums only enrich genre shelves and exclude known, disliked and duplicate releases', () => {
  const item = (id: number, year = 2022) => ({
    ...song(id, 'Artist ' + id),
    year,
    genre: 'ACG',
    online: { provider: 'netease', album_id: String(id) },
  });
  const profile = {
    ...empty,
    songs: [item(1, 2018), item(2)],
    listens: [listen(1, 3), listen(2, 2)],
  };
  const base = recommend(profile, [], [item(3)], now, 1);
  const result = recommend(profile, [], [item(3)], now, 1, new Set(), [], new Map(), {
    genreAlbums: [item(2), item(3), item(4), item(4), item(5), item(6), item(7, 2016)],
  });
  const { shelves } = result;
  assert.deepEqual({ ...result, shelves: base.shelves }, base);
  const genre = shelves.find((s) => s.title === '二次元音乐')!;
  const decade = shelves.find((s) => s.title === '2020 年代二次元音乐专辑')!;
  assert.deepEqual(
    genre.songs
      .filter((s) => s.id >= 3)
      .map((s) => s.id)
      .sort((a, b) => a - b),
    [4, 5, 6, 7],
  );
  assert.deepEqual(
    decade.songs
      .filter((s) => s.id >= 3)
      .map((s) => s.id)
      .sort((a, b) => a - b),
    [4, 5, 6],
  );
  assert.deepEqual(
    shelves.filter((s) => s !== genre && s !== decade),
    base.shelves,
  );
});

await test('genre and decade-genre shelves require direct tags even for similar artists', () => {
  const songs = ['Seed', 'A', 'B', 'C', 'D', 'E'].map((artist, i) => ({
    ...song(i + 1, artist),
    year: i === 0 ? 2016 : 2022,
    genre: i === 5 ? 'Rock' : 'ACG',
  }));
  const target = { ...song(7, 'Taylor Swift'), year: 2022, genre: '' };
  const fromPlaylist = { ...song(8, 'Other'), year: 2022, genre: '' };
  const picks = recommend(
    { ...empty, songs },
    [target, fromPlaylist],
    [],
    now,
    1,
    new Set(),
    [],
    new Map(),
    {
      playlistGenres: new Map([[fromPlaylist.path, 'ACG']]),
      signals: [
        {
          path: target.path,
          channel: 'similar_artist',
          provider: 'netease',
          rank: 1,
          seedArtist: 'seed',
        },
      ],
    },
  );
  for (const title of ['二次元音乐', '2020 年代二次元音乐专辑']) {
    const row = picks.shelves.find((s) => s.title === title);
    assert.ok(row);
    assert.ok(row.songs.every((s) => s.genre === 'ACG'));
  }
  assert.ok(picks.shelves.find((s) => s.title === '2020 年代')?.songs.some((s) => s.id === 7));
});

await test('genre updates keep empty categories and leave the visible feed untouched', async () => {
  type Row = { category: string; title: string };
  const { mergeGenres } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalSnapshot.ts')).href
  )) as { mergeGenres: (previous: Row[], ranked: Row[], genresOnly: boolean) => Row[] };
  const similar = { category: 'similar', title: 'old' };
  const genre = { category: 'genre', title: 'Jazz' };
  const decade = { category: 'decade_genre', title: '2020 Rock' };
  const previous = [similar, genre, decade];
  const updated = { category: 'genre', title: 'Folk' };
  const other = { category: 'similar', title: 'new' };
  assert.deepEqual(mergeGenres(previous, [other, updated], true), [similar, updated, decade]);
  assert.deepEqual(mergeGenres(previous, [other], false), [other, genre, decade]);
  assert.deepEqual(mergeGenres(previous, [], true), previous);
  assert.deepEqual(previous, [similar, genre, decade]);
});

await test('genre shelves normalize cross-platform genre names and prioritize unseen albums', () => {
  const familiarLocal = { ...song(1, 'LocalA'), genre: 'J-Pop', album: 'Local Album' };
  const unseenNe = {
    ...song(2, 'NeB'),
    path: 'online://netease/2',
    genre: '',
    album: 'NE Album',
    online: { provider: 'netease', id: '2', album_id: 'a2' },
  };
  const unseenQq = {
    ...song(3, 'QqC'),
    path: 'online://qq/3',
    genre: '',
    album: 'QQ Album',
    online: { provider: 'qq', id: '3', album_id: 'a3' },
  };
  const picks = recommend(
    { songs: [familiarLocal], listens: [listen(1, 12)], members: [{ playlist_id: 1, song_id: 1 }] },
    [unseenNe, unseenQq],
    [],
    now,
    1,
    new Set(),
    [],
    new Map([
      [unseenNe.path, '日语流行'],
      [unseenQq.path, 'J-Pop'],
    ]),
  );
  const jpop = picks.shelves.find((s) => s.title === 'J-Pop')!;
  assert.equal(jpop.songs.length, 3);
  // First two slots should prioritize the unseen albums over the already-familiar local album.
  assert.deepEqual(
    jpop.songs
      .slice(0, 2)
      .map((s) => s.id)
      .sort((a, b) => a - b),
    [2, 3],
  );
});
await test('a liked genre with new albums gets a shelf ahead of familiar-only genres', () => {
  const songs = ['Jazz', 'Jazz', 'Rock', 'Rock', 'J-Pop'].map((genre, i) => ({
    ...song(i + 1),
    genre,
  }));
  const extra = [6, 7].map((id) => ({ ...song(id), genre: 'J-Pop' }));
  const result = recommend(
    {
      ...empty,
      songs,
      listens: songs.map((s) => listen(s.id, s.id === 5 ? 1 : 20)),
    },
    extra,
    [],
    now,
    1,
  );
  const shelf = result.shelves.find((s) => s.title === 'J-Pop');
  assert.ok(shelf);
  assert.deepEqual(
    shelf.songs
      .slice(0, 2)
      .map((s) => s.id)
      .sort((a, b) => a - b),
    [6, 7],
  );
});

await test('a shared playlist, broad genre and year do not qualify unrelated albums', () => {
  const songs = [
    song(1, 'A'),
    song(2, 'B'),
    song(3, 'B'),
    song(4, 'C'),
    song(5, 'C'),
    song(6, 'D'),
    song(7, 'D'),
    { ...song(8, 'D'), genre: 'Rock' },
  ];
  const profile = {
    songs,
    listens: [listen(1, 12)],
    members: [1, 2, 4].map((song_id) => ({ song_id, playlist_id: 1 })),
  };
  const result = recommend(profile, [], [], now, 1);
  assert.ok(!result.shelves.some((s) => s.title.startsWith('更多相似作品')));
  const linked = recommend(profile, [], [], now, 1, new Set(), [['a', 'd']]);
  assert.deepEqual(
    linked.shelves
      .find((s) => s.title.startsWith('更多相似作品'))
      ?.songs.map((s) => s.id)
      .sort((a, b) => a - b),
    [6, 7],
  );
});

await test('multi-channel RRF consensus boosts cross-platform candidates and populates decision meta', () => {
  const seed = { ...song(1, 'Seed'), path: 'online://netease/1' };
  const singleHit = { ...song(2, 'Single'), path: 'online://netease/2' };
  const consensusHit = { ...song(3, 'Consensus'), path: 'online://netease/3' };
  const consensusQqCopy = {
    ...song(3, 'Consensus'),
    id: 30,
    path: 'online://qq/30',
  };
  const picks = recommend(
    { songs: [seed], listens: [listen(1, 10)], members: [] },
    [singleHit, consensusHit, consensusQqCopy],
    [],
    now,
    1,
    new Set(),
    [],
    new Map(),
    {
      signals: [
        { path: singleHit.path, channel: 'platform_fm', provider: 'netease', rank: 5 },
        {
          path: consensusHit.path,
          channel: 'similar_song',
          provider: 'netease',
          rank: 1,
          seedArtist: 'seed',
        },
        {
          path: consensusQqCopy.path,
          channel: 'similar_artist',
          provider: 'qq',
          rank: 2,
          seedArtist: 'seed',
        },
      ],
    },
  );
  const discovery = picks.mixes.find((m) => m.title === '音乐新发现')!;
  assert.equal(discovery.songs[0]?.title, 'Track 3');
  assert.ok(discovery.meta?.[consensusHit.path]);
  assert.equal(discovery.meta?.[consensusHit.path]?.source, 'netease:similar_song');
  assert.ok((discovery.meta?.[consensusHit.path]?.score ?? 0) > 0);
});

await test('similar artist station prioritizes unfamiliar similar tracks over saved playlist tracks', () => {
  const seed = song(1, 'Seed');
  const savedTracks = Array.from({ length: 12 }, (_, i) => song(10 + i, 'Seed'));
  const freshSimilar = Array.from({ length: 10 }, (_, i) => ({
    ...song(100 + i, 'Similar ' + i),
    path: 'online://qq/' + (100 + i),
  }));
  const signals = freshSimilar.map((s, i) => ({
    path: s.path,
    channel: 'similar_artist',
    provider: 'qq',
    rank: i + 1,
    seedArtist: 'seed',
  }));
  const picks = recommend(
    {
      songs: [seed, ...savedTracks],
      listens: [listen(1, 20)],
      members: savedTracks.map((s) => ({ song_id: s.id, playlist_id: 1 })),
    },
    freshSimilar,
    [],
    now,
    1,
    new Set(),
    freshSimilar.map((s): [string, string] => ['seed', s.artist.toLowerCase()]),
    new Map(),
    { signals },
  );
  const station = picks.stations.find((s) => s.title === 'Seed与类似艺人')!;
  const freshCount = station.songs.filter((s) => s.id >= 100).length;
  assert.ok(freshCount >= 8, `expected >= 8 unfamiliar similar tracks, got ${freshCount}`);
});

await test('similar artist station excludes unrelated same-genre or mixed-playlist artists and builds 3-artist portraits', () => {
  const seed = song(1, 'Jay');
  const unrelatedPlaylist = song(2, 'UnrelatedRock');
  const unrelatedGenre = song(3, 'UnrelatedPop');
  const sim1 = { ...song(10, 'JJ'), path: 'online://qq/10' };
  const sim2 = { ...song(11, 'Leehom'), path: 'online://qq/11' };
  const picks = recommend(
    {
      songs: [seed, unrelatedPlaylist, unrelatedGenre],
      listens: [listen(1, 20)],
      members: [
        { song_id: 1, playlist_id: 1 },
        { song_id: 2, playlist_id: 1 },
      ],
    },
    [sim1, sim2],
    [],
    now,
    1,
    new Set(),
    [
      ['jay', 'jj'],
      ['jay', 'leehom'],
    ],
    new Map(),
    {
      artistCovers: new Map([
        ['jay', 'https://img/jay.jpg'],
        ['jj', 'https://img/jj.jpg'],
        ['leehom', 'https://img/leehom.jpg'],
      ]),
    },
  );
  const station = picks.stations.find((s) => s.title === 'Jay与类似艺人')!;
  assert.ok(
    station.songs.every((s) => s.artist !== 'UnrelatedRock' && s.artist !== 'UnrelatedPop'),
  );
  assert.deepEqual(station.portraits, [
    'https://img/jay.jpg',
    'https://img/jj.jpg',
    'https://img/leehom.jpg',
  ]);
});

await test('online ranking weight updates respond to positive and negative feedback within bounds', async () => {
  const { DEFAULT_RANKING_WEIGHTS, updateRankingWeights, rerankMMR } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalRankingModel.ts')).href
  )) as {
    DEFAULT_RANKING_WEIGHTS: Record<string, number> & { rrf: number; updates: number };
    updateRankingWeights: (
      current: Record<string, number> & { rrf: number; updates: number },
      features: Record<string, number>,
      label: 0 | 1,
    ) => Record<string, number> & { rrf: number; updates: number };
    rerankMMR: <T>(
      candidates: {
        item: T;
        score: number;
        artist: string;
        album: string;
        genre: string;
        source: string;
      }[],
      limit: number,
      lambda?: number,
    ) => { item: T }[];
  };
  const features = {
    graphPpr: 1.8,
    rrf: 2.0,
    consensus: 1.0,
    artistAffinity: 0.5,
    shortTerm: 0.8,
    genreMatch: 0.4,
    novelty: 1.0,
    exploreBonus: 1.0,
  };
  const boosted = updateRankingWeights(DEFAULT_RANKING_WEIGHTS, features, 1);
  const penalized = updateRankingWeights(DEFAULT_RANKING_WEIGHTS, features, 0);
  assert.ok(boosted.rrf > DEFAULT_RANKING_WEIGHTS.rrf);
  assert.ok(penalized.rrf < DEFAULT_RANKING_WEIGHTS.rrf);
  assert.equal(boosted.updates, 1);

  // MMR spreads repeated artists instead of clustering them at the top.
  const mmrInput = [
    { item: 'a1', score: 10, artist: 'A', album: 'al1', genre: 'pop', source: 'qq:similar_song' },
    { item: 'a2', score: 9.9, artist: 'A', album: 'al2', genre: 'pop', source: 'qq:similar_song' },
    { item: 'a3', score: 9.8, artist: 'A', album: 'al3', genre: 'pop', source: 'qq:similar_song' },
    {
      item: 'b1',
      score: 9.5,
      artist: 'B',
      album: 'al4',
      genre: 'rock',
      source: 'netease:similar_artist',
    },
  ];
  const reranked = rerankMMR(mmrInput, 3, 0.7);
  assert.equal(reranked[0]?.item, 'a1');
  assert.equal(reranked[1]?.item, 'b1');
});

await test('Personalized PageRank boosts multi-seed 2-hop community candidates over isolated 1-hop noise', async () => {
  const { runPersonalizedPageRank } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalGraph.ts')).href
  )) as {
    runPersonalizedPageRank: (
      edges: { from: string; to: string; weight: number }[],
      seeds: Map<string, number>,
    ) => { score: (node: string) => number };
  };
  const ppr = runPersonalizedPageRank(
    [
      // Two different seeds both co-occur in playlists with communityCandidate
      { from: 't:seed1', to: 'p:pl1', weight: 1.5 },
      { from: 'p:pl1', to: 't:community', weight: 1.2 },
      { from: 't:seed2', to: 'p:pl2', weight: 1.5 },
      { from: 'p:pl2', to: 't:community', weight: 1.2 },
      // Isolated noise only touches one peripheral node
      { from: 'p:pl1', to: 't:noise1', weight: 0.5 },
      { from: 't:noise1', to: 't:noise2', weight: 0.5 },
    ],
    new Map([
      ['t:seed1', 5],
      ['t:seed2', 5],
    ]),
  );
  assert.ok(ppr.score('t:community') > ppr.score('t:noise1'));
  assert.ok(ppr.score('t:noise1') > ppr.score('t:noise2'));
});

await test('cross-platform moodPools surface unheard mood tracks ranked by consensus and personal taste', () => {
  const liked = { ...song(1, 'Fav Artist'), title: 'Hit', genre: 'Anime' };
  const disliked = {
    ...song(2, 'Other'),
    title: 'Disliked Mood Track',
    path: 'online://qq/bad',
  };
  const consensusTrack = {
    ...song(3, 'New Artist A'),
    title: 'Blue Song A',
    path: 'online://netease/m1',
  };
  const artistMatchTrack = {
    ...song(4, 'Fav Artist'),
    title: 'Blue Song B',
    path: 'online://qq/m2',
  };
  const singleHitTrack = {
    ...song(5, 'New Artist C'),
    title: 'Blue Song C',
    path: 'online://kugou/m3',
  };

  const picks = recommend(
    {
      songs: [liked],
      listens: [listen(1, 10, '2026')],
      members: [],
    },
    [],
    [disliked],
    now,
    1,
    undefined,
    undefined,
    undefined,
    {
      moodPools: {
        '心情有点 Blue': {
          songs: [singleHitTrack, disliked, consensusTrack, artistMatchTrack],
          consensus: {
            [singleHitTrack.path]: 1,
            [disliked.path]: 3,
            [consensusTrack.path]: 3,
            [artistMatchTrack.path]: 2,
          },
        },
      },
    },
  );
  const blue = picks.moods.find((m) => m.title === '心情有点 Blue');
  assert.ok(blue);
  const paths = blue.songs.map((s) => s.path);
  assert.ok(!paths.includes(disliked.path));
  assert.ok(paths.includes(consensusTrack.path));
  assert.ok(paths.includes(artistMatchTrack.path));
  assert.ok(paths.indexOf(singleHitTrack.path) > paths.indexOf(consensusTrack.path));
});

await test('casual test clicks and single-song artists do not pollute releaseArtists once history is established', () => {
  const core1 = song(1, 'Core Artist');
  const core2 = song(2, 'Core Artist');
  const core3 = song(3, 'Core Artist');
  const oneSongArtist = song(4, 'One Song Artist');
  const casual = song(5, 'Test Click Artist');
  const skippedOnly = song(6, 'Quick Skip Artist');
  const picks = recommend(
    {
      songs: [core1, core2, core3, oneSongArtist, casual, skippedOnly],
      listens: [
        listen(1, 2, '2026'),
        listen(2, 2, '2026'),
        listen(3, 2, '2026'),
        listen(4, 10, '2026'), // 10 plays of only 1 song -> still excluded!
        { ...listen(5, 2, '2026'), completed: 1 },
        { ...listen(6, 0, '2026'), skips: 2, completed: 0 },
      ],
      members: [],
    },
    [],
    [],
    now,
    1,
  );
  assert.deepEqual(picks.releaseArtists, ['core artist']);
});
