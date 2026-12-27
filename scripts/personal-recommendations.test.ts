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
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000000 });
  const active = () => true;
  const limited = () =>
    Promise.reject(
      new Error(
        "Error invoking remote method 'online:catalog': Error: RATE_LIMITED: 网易云请求失败（405）",
      ),
    );
  let calls = 0;
  const fetch = () => Promise.resolve(++calls);
  const first = Promise.withResolvers<number>();
  const running = assert.rejects(
    personalRequest('netease', active, () => first.promise),
    /429/,
  );
  t.mock.timers.tick(900);
  await Promise.all([
    assert.rejects(personalRequest('netease', active, limited), /405/),
    assert.rejects(personalRequest('netease', active, fetch), paused),
  ]);
  first.reject(new Error('RATE_LIMITED: HTTP 429'));
  await running;
  assert.equal(calls, 0);
  assert.equal(resumeTime('netease') - Date.now(), 300000);
  assert.equal(await personalRequest('qq', active, fetch), 1);
  assert.equal(genreInterval('netease'), 2000);
  assert.equal(genreInterval('qq'), 1000);
  t.mock.timers.tick(300000);
  await assert.rejects(
    personalRequest('qq', active, () => Promise.reject(new Error('RATE_LIMITED: HTTP 429'))),
    /429/,
  );
  assert.equal(resumeTime('qq') - Date.now(), 300000);
  await assert.rejects(
    personalRequest('kugou', active, () => Promise.reject(new Error('平台请求失败（HTTP 503）'))),
    /503/,
  );
  t.mock.timers.tick(250);
  assert.equal(await personalRequest('kugou', active, fetch), 2);
  await assert.rejects(personalRequest('netease', active, limited), /405/);
  assert.equal(resumeTime('netease') - Date.now(), 600000);
  assert.equal(genreInterval('netease'), 4000);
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
  skip_weight: 0,
  last_skip: 0,
  recent: plays * 5 * Math.exp(-4 / 7),
  long_term: plays * 5 * Math.exp(-4 / 180),
  completed: plays,
  listened_ms: plays * 180000,
  last: plays ? now - 4 * 86400000 : 0,
});
type Song = ReturnType<typeof song>;
type List = {
  recommendation: { kind: string; mood?: string; album?: string; artist?: string; decade?: number };
  songs: Song[];
};
const { recommend, rankExposedCards } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/home/personalRecommendations.ts')).href
)) as {
  rankExposedCards: (
    items: string[],
    ignored: Map<string, number>,
    key: (item: string) => string,
  ) => string[];
  recommend: (
    profile: {
      songs: Song[];
      listens: ReturnType<typeof listen>[];
      ignored?: { target: string; misses: number }[];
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
      lovedArtists?: string[];
      preferredProvider?: string;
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
    ignored: Map<string, number>;
    playlistArtists: string[];
    dailyMixes: (List & { lead: { key: string }; cover?: string })[];
    personalMix: List & { meta?: Record<string, { source: string; score: number }> };
    mixes: (List & { meta?: Record<string, { source: string; score: number }> })[];
    stations: (List & {
      portraits?: string[];
      meta?: Record<string, { source: string; score: number }>;
    })[];
    shelves: (List & { anchor?: Song; category: string })[];
    memories: List[];
    artists: Song[];
    moods: List[];
  };
};
const empty = { songs: [], members: [], listens: [], ignored: [] };

await test('recording identity merges reordered credits, preserves cuts and shares feedback across sources', () => {
  const make = (id: number, provider: string, artists: string[]) => ({
    ...song(id),
    title: 'Tune',
    artist: artists.join(' / '),
    path: 'online://' + provider + '/' + id,
    online: {
      provider,
      id: String(id),
      album_id: String(id),
      artists: artists.map((name) => ({ name })),
    },
  });
  const first = make(1, 'netease', ['A', 'B']);
  const preferred = make(2, 'qq', ['B', 'A']);
  const live = { ...make(3, 'kugou', ['A', 'B']), duration: 245 };
  const profile = { ...empty, songs: [first], listens: [listen(1, 5)] };
  const pick = (blocked: Song[] = [], local: Song[] = []) =>
    recommend(profile, [preferred, live, ...local], blocked, now, 1, new Set(), [], new Map(), {
      preferredProvider: 'qq',
    });
  const result = pick();
  assert.equal(result.personalMix.songs.length, 2);
  assert.equal(result.memories[0]?.songs[0]?.path, preferred.path);
  assert.deepEqual(
    result.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs.map((s) => s.path),
    [live.path],
  );
  assert.deepEqual(
    pick([first]).personalMix.songs.map((s) => s.path),
    [live.path],
  );
  const local = { ...song(4, 'A / B'), title: 'Tune' };
  assert.equal(pick([], [local]).memories[0]?.songs[0]?.path, local.path);
  const saved = recommend(
    { ...empty, songs: [first] },
    [preferred, live],
    [],
    now,
    1,
    new Set([first.path]),
    [],
    new Map(),
    { preferredProvider: 'qq' },
  );
  assert.deepEqual(
    saved.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs.map((s) => s.path),
    [live.path],
  );
});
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
    listens: [listen(1, 2), { ...listen(4, 0), skip_weight: 3 }],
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
  assert.ok(!picks.stations.some((s) => s.recommendation.artist === 'first'));
  assert.ok(picks.shelves.some((s) => s.recommendation.album === 'Album 1'));
  assert.ok(picks.moods.some((s) => s.recommendation.mood === 'chill'));
  assert.deepEqual(
    picks.memories.map((m) => m.songs[0]?.id),
    [1, 2],
  );
  assert.deepEqual(
    picks.mixes
      .find((m) => m.recommendation.kind === 'discoveryMix')
      ?.songs.map((s) => s.id)
      .sort((a, b) => a - b),
    [5, 6],
  );
  assert.equal(
    recommend({ ...profile, listens: [listen(2, 9)] }, [], [], now, 1).artists[0]?.artist,
    'Second',
  );
});
await test('ranking uses decayed interest instead of applying the last play to lifetime counts', () => {
  const songs = [song(1, 'Brief'), song(2, 'Deep')];
  const rank = (first: number, second: number) =>
    recommend(
      {
        ...empty,
        songs,
        listens: [first, second].map((weight, i) => ({
          ...listen(i + 1, i === 0 ? 101 : 3),
          recent: weight,
          long_term: weight,
        })),
      },
      [],
      [],
      now,
      1,
    );
  assert.equal(rank(1, 3).artists[0]?.artist, 'Deep');
  assert.equal(rank(3, 1).artists[0]?.artist, 'Brief');
  const skips = { ...listen(1, 0), skip_weight: 2, listened_ms: 32000 };
  const picks = recommend({ ...empty, songs, listens: [skips] }, [], [], now, 1);
  assert.deepEqual(picks.artists, []);
  assert.ok(!picks.personalMix.songs.some((s) => s.id === 1));
});

await test('counted plays soften skips without boosting the score of an unskipped track', () => {
  const score = (plays: number, skip_weight: number) => {
    // Keep all decayed interest and recency features fixed to isolate the skip penalty.
    const row = { ...listen(1, 0), plays, skip_weight };
    return recommend({ ...empty, songs: [song(1)], listens: [row] }, [], [], now, 1).personalMix
      .meta!['local/1']!.score;
  };
  assert.equal(score(0, 0), score(10, 0));
  assert.ok(score(0, 1) < score(1, 1));
  assert.ok(score(1, 1) < score(3, 1));
  assert.ok(score(3, 1) < score(3, 0));
});

await test('ignored targets lower song and card ranks without blocking them', () => {
  const songs = [song(1), song(2)];
  const before = recommend({ ...empty, songs }, [], [], now, 1);
  const ignored = [
    { target: 'local/1', misses: 4 },
    { target: 'mix:personalMix', misses: 3 },
  ];
  const after = recommend({ ...empty, songs, ignored }, [], [], now, 1);
  const heard = { ...empty, songs, listens: [listen(1, 3)] };
  const copy = { ...songs[0]!, id: 3, path: 'online://qq/copy' };
  const score = (misses: number) =>
    recommend(
      { ...heard, ignored: misses ? [{ target: copy.path, misses }] : [] },
      [copy],
      [],
      now,
      1,
    ).personalMix.meta!['local/1']!.score;
  assert.equal(score(6), score(0));
  assert.ok(after.personalMix.meta!['local/1']!.score < before.personalMix.meta!['local/1']!.score);
  assert.equal(
    after.personalMix.meta!['local/2']!.score,
    before.personalMix.meta!['local/2']!.score,
  );
  const cards = ['mix:personalMix', 'mix:favoritesMix', 'mix:replayMix'];
  assert.deepEqual(
    rankExposedCards(cards, after.ignored, (key) => key),
    ['mix:favoritesMix', 'mix:personalMix', 'mix:replayMix'],
  );
});

await test('new personal stations omit recent skips even for a favorite', () => {
  const songs = [{ ...song(1), is_favorite: true }, song(2)];
  const skipped = { ...listen(1, 4), last_skip: now - 1000, skip_weight: 0.8 };
  const station = (last: number) =>
    recommend(
      { ...empty, songs, listens: [{ ...skipped, last }] },
      [],
      [],
      now,
      1,
    ).stations[0]!.songs.map((s) => s.id);
  assert.deepEqual(station(now - 60000), [2]);
  assert.ok(station(now).includes(1));
  const onlySkipped = recommend(
    { ...empty, songs: songs.slice(0, 1), listens: [skipped] },
    [],
    [],
    now,
    1,
  );
  assert.deepEqual(onlySkipped.stations, []);
});

await test('artist station needs an eligible lead even when both guest portraits are available', () => {
  const seed = song(1, 'Lead');
  const guests = [song(2, 'First'), song(3, 'Second')];
  const build = (last_skip: number) =>
    recommend(
      { ...empty, songs: [seed], listens: [{ ...listen(1, 10), last_skip }] },
      guests,
      [],
      now,
      1,
      new Set(),
      [
        ['lead', 'first'],
        ['lead', 'second'],
      ],
      new Map(),
      {
        artistCovers: new Map([
          ['lead', 'L'],
          ['first', 'F'],
          ['second', 'S'],
        ]),
      },
    );
  assert.ok(build(0).stations.some((s) => s.recommendation.artist === 'lead'));
  const cooled = build(now - 1000);
  assert.ok(!cooled.stations.some((s) => s.recommendation.artist === 'lead'));
  assert.equal(cooled.stations[0]!.songs.length, 2);
});

await test('replay ranks by lifetime plays across years, independent of decay and shuffle', () => {
  const songs = Array.from({ length: 47 }, (_, i) => song(i + 1, i < 5 ? 'Old' : 'Artist ' + i));
  const day = 86400000;
  const listens = songs.map(({ id }) =>
    id <= 5
      ? { ...listen(id, 100, '2023'), last: now - 1095 * day, recent: 0, long_term: 0.1 }
      : { ...listen(id, id === 47 ? 200 : 48 - id), last: now - (id === 47 ? 1 : 31) * day },
  );
  listens.push({ ...listen(5, 1, '2022'), last: now - 1400 * day, recent: 0, long_term: 0 });
  for (let round = 0; round < 5; round++) {
    const replay = recommend({ ...empty, songs, listens }, [], [], now, round).mixes.find(
      (m) => m.recommendation.kind === 'replayMix',
    )!;
    assert.equal(replay.songs.length, 30);
    assert.deepEqual(
      replay.songs.slice(0, 6).map((s) => s.id),
      [5, 1, 2, 3, 4, 6],
    );
    assert.equal(replay.meta?.['local/5']?.score, 101);
    assert.ok(!replay.songs.some((s) => s.id === 47));
  }
});

await test('replay skips recent rejections and spreads a dominant artist across the list', () => {
  const songs = Array.from({ length: 160 }, (_, i) => song(i + 1, i < 130 ? 'Lead' : 'Guest ' + i));
  const listens = songs.map(({ id }) => ({
    ...listen(id, id <= 130 ? 100 - Math.floor((id - 1) / 2) : 1, '2023'),
    last: now - 1095 * 86400000,
    recent: 0,
    long_term: 0.1,
  }));
  const rejection = { ...listen(1, 0, '2026'), last_skip: now - 2 * 86400000, skip_weight: 4 };
  const replay = (size: number, skip = rejection) =>
    recommend(
      { ...empty, songs: songs.slice(0, size), listens: [...listens.slice(0, size), skip] },
      [],
      [],
      now,
      1,
    ).mixes.find((m) => m.recommendation.kind === 'replayMix')!.songs;
  const picks = replay(songs.length);
  assert.equal(picks.length, 30);
  assert.ok(!picks.some((s) => s.id === 1));
  assert.deepEqual(
    picks.filter((s) => s.artist === 'Lead').map((s) => s.id),
    [2, 3, 4, 5, 6],
  );
  assert.ok(picks.every((s, i) => !i || picks[i - 1]!.artist !== s.artist));
  const limited = replay(31);
  assert.equal(new Set(limited.map((s) => s.id)).size, 30);
  assert.ok(!limited.some((s) => s.id === 1));
  // Four late skips in the past week still matter, but a single old skip can fade.
  const lateSkips = 4 * (1.5 - 29 / 30) * Math.exp(-7 / 30);
  assert.ok(!replay(31, { ...rejection, skip_weight: lateSkips }).some((s) => s.id === 1));
  assert.ok(
    !replay(31, { ...rejection, last_skip: now - 1000, skip_weight: 0.6 }).some((s) => s.id === 1),
  );
  assert.equal(
    replay(31, { ...rejection, last_skip: now - 180 * 86400000, skip_weight: 0.01 })[0]?.id,
    1,
  );
});

await test('online lead credits only contribute actual artist listening time once', () => {
  const songs = ['Core', 'Core', 'Other', 'Other'].map((artist, index) => ({
    ...song(index + 1, artist),
    online: { provider: 'qq', id: String(index + 1), artists: [{ name: artist }] },
  }));
  const rank = (seconds: number) =>
    recommend(
      {
        ...empty,
        songs,
        listens: songs.map((s) => ({
          ...listen(s.id, 2),
          listened_ms: s.id <= 2 ? 360000 : seconds * 1000,
        })),
      },
      [],
      [],
      now,
      1,
    );
  assert.deepEqual(rank(149).releaseArtists, ['core']);
  assert.ok(rank(150).releaseArtists.includes('other'));
});

await test('loved artists lead the catalogue seeds and rank higher, even before being played', () => {
  const songs = [song(1, 'Heard'), song(2, 'Heard')];
  const profile = { ...empty, songs, listens: [listen(1, 1), listen(2, 1)] };
  const extra = ['Loved', 'Other'].flatMap((name, group) =>
    Array.from({ length: 6 }, (_, i) => ({
      ...song(10 + group * 10 + i, name),
      genre: '',
      path: `online://qq/${name}-${i}`,
    })),
  );
  const pick = (lovedArtists: string[]) =>
    recommend(profile, extra, [], now, 1, new Set(), [], new Map(), { lovedArtists });
  const lovedScores = (picks: ReturnType<typeof pick>) =>
    extra.slice(0, 6).map((s) => picks.personalMix.meta?.[s.path]?.score ?? -Infinity);

  const before = pick([]);
  assert.deepEqual(before.releaseArtists, ['heard']);
  assert.ok(!before.artists.some((s) => s.artist === 'Loved'));

  // A blank artist tag can be loved from the library, but names nobody.
  const after = pick([' ＬOVED ', ' ']);
  assert.deepEqual(after.releaseArtists, ['loved', 'heard']);
  assert.equal(after.artists[0]?.artist, 'Loved');
  assert.ok(!after.artists.some((s) => s.artist === 'Other'));
  const previous = lovedScores(before);
  assert.ok(lovedScores(after).every((score, i) => score > previous[i]!));
  // Without any history, the names alone still tell the platforms whom to look up.
  assert.deepEqual(
    recommend(empty, [], [], now, 1, new Set(), [], new Map(), { lovedArtists: ['Loved'] })
      .releaseArtists,
    ['loved'],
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
    listens: [listen(1, 1), { ...listen(4, 0), skip_weight: 1 }],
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
  const shelf = result.shelves.find((s) => s.recommendation.album === 'Album 1')!;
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
  const radio = result.stations.find((m) => m.recommendation.kind === 'personalRadio')!;
  assert.equal(fresh(radio), 18);
  assert.equal(radio.songs.length - fresh(radio), 42);
  assert.equal(fresh(result.moods[0]!), 21);
  assert.equal(fresh(result.mixes.find((m) => m.recommendation.kind === 'discoveryMix')!), 30);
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
  assert.ok(result.shelves.every((row) => !['genre', 'decade_genre'].includes(row.category)));
  const decade = result.shelves.find((s) => s.recommendation.decade === 2000)!;
  assert.equal(decade.songs.length, 3);
  assert.ok(decade.songs.slice(0, 2).every((s) => s.id >= 30));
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
  const row = picks.shelves.find((s) => s.recommendation.album === 'Album 1')!;
  assert.deepEqual(
    row.songs.map((s) => s.id).sort((a, b) => a - b),
    [6, 7],
  );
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
await test('today checks engagement and recent plays across the whole album', () => {
  const songs = [
    { ...song(1), album: 'Shared', track_number: 1, track_total: 2 },
    { ...song(2), album: 'Shared', genre: '', track_number: 2, track_total: 2 },
    ...[3, 4, 5].map((id) => ({ ...song(id, 'Other' + id), track_number: 1, track_total: 1 })),
  ];
  const today = (listens: ReturnType<typeof listen>[]) =>
    recommend({ ...empty, songs, listens }, [], [], now, 1).shelves.find(
      (row) => row.category === 'recommended',
    )!.songs;
  assert.ok(today([listen(2, 3)]).some((s) => s.id === 1));
  assert.ok(
    !today([listen(1, 3), { ...listen(2, 1), last: now - 1000 }]).some((s) => s.album === 'Shared'),
  );
});

await test('daily mixes leave a missing lead portrait open for background lookup', () => {
  const songs = Array.from({ length: 6 }, (_, i) => song(i + 1, 'Lead'));
  const mix = (artistCovers: Map<string, string>) =>
    recommend(
      { ...empty, songs, listens: [listen(1, 5), listen(2, 5)] },
      [],
      [],
      now,
      1,
      undefined,
      [['lead', 'guest']],
      undefined,
      { artistCovers },
    ).dailyMixes[0]!;
  const covers = new Map([['guest', 'guest.jpg']]);
  assert.equal(mix(covers).lead.key, 'lead');
  assert.equal(mix(covers).cover, undefined);
  covers.set('lead', 'lead.jpg');
  assert.equal(mix(covers).cover, 'lead.jpg');
});

await test('recommended albums count distinct tracks per disc and use available online editions', () => {
  const track = (id: number, artist: string, disc: number) => ({
    ...song(id, artist),
    album: artist,
    disc_number: disc,
    disc_total: 2,
    track_number: 1,
    track_total: 1,
  });
  const songs = [
    track(1, 'Missing', 1),
    track(2, 'Missing', 1),
    track(3, 'Full', 1),
    track(4, 'Full', 2),
    track(5, 'Other', 1),
    track(6, 'Other', 2),
  ];
  const recommended = (extra: Song[]) =>
    recommend({ ...empty, songs }, extra, [], now, 1).shelves.find(
      (row) => row.category === 'recommended',
    )!.songs;
  assert.deepEqual(
    recommended([])
      .map((s) => s.artist)
      .sort(),
    ['Full', 'Other'],
  );
  const copy = {
    ...song(10, 'Missing'),
    album: 'Missing',
    path: 'online://qq/10',
    online: { provider: 'qq', id: '10', album_id: '10' },
  };
  assert.equal(recommended([copy]).find((s) => s.artist === 'Missing')?.id, 10);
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
  assert.ok(!result.shelves.some((s) => s.recommendation.kind === 'similarAlbums'));
  const linked = recommend(profile, [], [], now, 1, new Set(), [['a', 'd']]);
  assert.deepEqual(
    linked.shelves
      .find((s) => s.recommendation.kind === 'similarAlbums')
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
        { path: singleHit.path, channel: 'artist_catalog', provider: 'netease', rank: 5 },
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
  const discovery = picks.mixes.find((m) => m.recommendation.kind === 'discoveryMix')!;
  assert.equal(discovery.songs[0]?.title, 'Track 3');
  assert.ok(discovery.meta?.[consensusHit.path]);
  assert.equal(discovery.meta?.[consensusHit.path]?.source, 'netease:similar_song');
  assert.ok((discovery.meta?.[consensusHit.path]?.score ?? 0) > 0);
});

await test('similar artist station prioritizes unfamiliar similar tracks over saved playlist tracks', () => {
  const seed = song(1, 'Seed');
  const savedTracks = Array.from({ length: 12 }, (_, i) => song(10 + i, 'Seed'));
  const freshSimilar = Array.from({ length: 10 }, (_, i) => ({
    ...song(100 + i, 'Similar ' + (i % 2)),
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
    {
      signals,
      artistCovers: new Map([
        ['seed', 'https://img/seed'],
        ['similar 0', 'https://img/0'],
        ['similar 1', 'https://img/1'],
      ]),
    },
  );
  const station = picks.stations.find((s) => s.recommendation.artist === 'seed')!;
  assert.equal(new Set(station.songs.map((s) => s.artist)).size, 3);
  const freshCount = station.songs.filter((s) => s.id >= 100).length;
  assert.ok(freshCount >= 8, `expected >= 8 unfamiliar similar tracks, got ${freshCount}`);
});

await test('similar artist station reaches beyond its portraits and favors them only slightly', () => {
  const own = Array.from({ length: 12 }, (_, i) => song(1 + i, 'Seed'));
  const guests = Array.from({ length: 80 }, (_, i) => ({
    ...song(100 + i, 'Similar ' + (i % 8)),
    path: 'online://qq/' + (100 + i),
  }));
  const picks = recommend(
    { songs: own, listens: [listen(1, 20)], members: [] },
    guests,
    [],
    now,
    1,
    new Set(),
    guests.map((s): [string, string] => ['seed', s.artist.toLowerCase()]),
    new Map(),
    {
      signals: guests.map((s, i) => ({
        path: s.path,
        channel: 'similar_artist',
        provider: 'qq',
        rank: i + 1,
        seedArtist: 'seed',
      })),
      artistCovers: new Map([
        ['seed', 'https://img/seed'],
        ['similar 6', 'https://img/6'],
        ['similar 7', 'https://img/7'],
      ]),
    },
  );
  const { songs } = picks.stations.find((s) => s.recommendation.artist === 'seed')!;
  const count = (name: string) => songs.filter((s) => s.artist === name).length;
  assert.equal(songs.length, 30);
  assert.equal(songs[0]?.artist, 'Seed');
  assert.equal(count('Seed'), 9);
  const portraits = [count('Similar 6'), count('Similar 7')];
  const others = Array.from({ length: 6 }, (_, i) => count('Similar ' + i));
  assert.ok(others.filter(Boolean).length >= 5, others.join());
  assert.ok(Math.max(...others) <= 3 && Math.max(...portraits) <= 4);
  const average = (values: number[]) => values.reduce((a, b) => a + b, 0) / values.length;
  assert.ok(average(portraits) > average(others), `${portraits.join()} vs ${others.join()}`);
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
  const station = picks.stations.find((s) => s.recommendation.artist === 'jay')!;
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
        blue: {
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
  const blue = picks.moods.find((m) => m.recommendation.mood === 'blue');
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
        { ...listen(6, 0, '2026'), skip_weight: 2, completed: 0 },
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

await test('clusterTasteCommunities separates distinct artist clusters for Daily Mixes', async () => {
  const { clusterTasteCommunities } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalGraph.ts')).href
  )) as {
    clusterTasteCommunities: (
      edges: { from: string; to: string; weight: number }[],
      artistWeights: Map<string, number>,
      maxClusters?: number,
    ) => string[][];
  };
  const clusters = clusterTasteCommunities(
    [
      // Cluster 1: Anime idols
      { from: 'a:cerise', to: 'a:hasunosora', weight: 2 },
      { from: 'a:cerise', to: 'a:aqours', weight: 1.5 },
      { from: 'a:hasunosora', to: 'a:aqours', weight: 1.5 },
      // Cluster 2: Mandopop
      { from: 'a:jay', to: 'a:jj', weight: 2 },
      { from: 'a:jay', to: 'a:eason', weight: 1.5 },
      { from: 'a:jj', to: 'a:eason', weight: 1.5 },
    ],
    new Map([
      ['cerise', 4],
      ['hasunosora', 3],
      ['jay', 4],
      ['jj', 2],
    ]),
    4,
  );
  assert.equal(clusters.length, 2);
  const hasAnime = clusters.some(
    (c) => c.includes('cerise') && c.includes('hasunosora') && !c.includes('jay'),
  );
  const hasMando = clusters.some(
    (c) => c.includes('jay') && c.includes('jj') && !c.includes('cerise'),
  );
  assert.ok(hasAnime);
  assert.ok(hasMando);
});

await test('mix recall rewards distinct recordings, isolates groups and skips blocked and saved copies', async () => {
  const { planMixRecall } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalMixRecall.ts')).href
  )) as {
    planMixRecall: (
      groups: string[][],
      providers: string[],
      library: ReturnType<typeof track>[],
      extra: ReturnType<typeof track>[],
      blocked: ReturnType<typeof track>[],
      round: number,
    ) => (read: (seed: ReturnType<typeof track>) => ReturnType<typeof track>[] | undefined) => {
      songs: { title: string }[];
      signals: { provider: string; seedArtist: string }[];
    };
  };
  const track = (provider: 'qq' | 'netease' | 'kugou', id: string, artist = 'A') => ({
    provider,
    id,
    artist,
    title: id,
    album: 'Album',
    duration: 180,
    album_id: '1',
    media_id: id,
    cover: '',
  });
  const seeds = Array.from({ length: 5 }, (_, i) => [
    track('qq', 'q' + i),
    track('netease', 'n' + i),
    track('kugou', 'k' + i, 'B'),
  ])
    .flat()
    .map((online) => ({
      ...online,
      online,
      path: 'online://' + online.provider + '/' + online.id,
    }));
  const plan = planMixRecall(
    [['a'], ['b']],
    ['netease', 'qq', 'kugou'],
    [track('qq', 'owned')],
    seeds,
    [track('qq', 'blocked')],
    0,
  );
  const calls: string[] = [];
  const result = plan((seed) => {
    calls.push(seed.id);
    if (seed.provider === 'netease')
      return [track('netease', 'blocked'), track('netease', 'owned')];
    if (seed.provider === 'kugou') return [track('kugou', 'q0-0'), track('kugou', 'guest', 'B')];
    return Array.from({ length: 10 }, (_, i) => track('qq', seed.id + '-' + i));
  });
  assert.deepEqual(calls.slice(0, 4), ['n0', 'q0', 'q1', 'q2']);
  assert.equal(result.songs.length, 31);
  assert.equal(result.signals.filter((s) => s.seedArtist === 'b').length, 1);
  assert.ok(!result.songs.some((s) => s.title === 'owned' || s.title === 'blocked'));
  const partial = plan((seed) =>
    seed.provider === 'qq' ? undefined : [track(seed.provider, seed.id + '-new')],
  );
  assert.ok(partial.signals.some((s) => s.provider === 'kugou'));
  assert.equal(partial.signals.filter((s) => s.provider === 'netease').length, 2);
});

await test('playback promotes shared lookups, survives cancellation and shares fresh results with mixes', async (t) => {
  const { similarTracks, cachedSimilarTracks } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalMetadata.ts')).href
  )) as {
    similarTracks: (
      provider: string,
      id: string,
      active: () => boolean,
      priority?: string,
    ) => Promise<string[]>;
    cachedSimilarTracks: (provider: string, id: string) => string[] | undefined;
  };
  const { onlineMusicService } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/online-music/onlineMusicService.ts')).href
  )) as {
    onlineMusicService: { similarSongs: (provider: string, id: string) => Promise<string[]> };
  };
  const calls: string[] = [];
  t.mock.method(onlineMusicService, 'similarSongs', (_provider: string, id: string) => {
    calls.push(id);
    return Promise.resolve([id + calls.length]);
  });
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 10000000 });
  const active = () => true;
  await similarTracks('qq', 'warm', active);
  const other = similarTracks('qq', 'other', active, 'background');
  let needed = true;
  const queued = similarTracks('qq', 'shared', () => needed, 'background');
  await new Promise<void>((resolve) => setImmediate(resolve));
  needed = false;
  const playback = similarTracks('qq', 'shared', active);
  t.mock.timers.tick(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(200);
  await Promise.all([queued, other]);
  assert.deepEqual(await playback, ['shared2']);
  assert.deepEqual(calls, ['warm', 'shared', 'other']);
  t.mock.timers.tick(7 * 86400000 + 1);
  assert.equal(cachedSimilarTracks('qq', 'shared'), undefined);
  assert.deepEqual(await similarTracks('qq', 'shared', active, 'background'), ['shared4']);
  assert.deepEqual(cachedSimilarTracks('qq', 'shared'), ['shared4']);

  const { clearPersonalCatalog } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalCatalogCache.ts')).href
  )) as { clearPersonalCatalog: () => void };
  // A stale hit keeps the queued refresh alive after playback ends, but not after logout.
  needed = true;
  assert.deepEqual(await similarTracks('qq', 'warm', () => needed), ['warm1']);
  needed = false;
  t.mock.timers.tick(200);
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.deepEqual(cachedSimilarTracks('qq', 'warm'), ['warm5']);
  assert.deepEqual(await similarTracks('qq', 'other', active), ['other3']);
  const obsolete = assert.rejects(similarTracks('qq', 'reset', active, 'background'), /暂停/);
  await new Promise<void>((resolve) => setImmediate(resolve));
  clearPersonalCatalog();
  const current = similarTracks('qq', 'reset', active, 'background');
  await new Promise<void>((resolve) => setImmediate(resolve));
  t.mock.timers.tick(200);
  await obsolete;
  assert.deepEqual(await current, ['reset6']);
  assert.equal(cachedSimilarTracks('qq', 'other'), undefined);
  assert.equal(calls.length, 6);

  needed = true;
  const cancelled = assert.rejects(
    similarTracks('qq', 'retry', () => needed),
    /暂停/,
  );
  await new Promise<void>((resolve) => setImmediate(resolve));
  needed = false;
  t.mock.timers.tick(200);
  // The queue has rejected, but the previous promise's finally has not run yet.
  const retry = similarTracks('qq', 'retry', active);
  await cancelled;
  assert.deepEqual(await retry, ['retry7']);
});

await test('preferred copies only enqueue during initial ranking and do not invalidate ranking on completion', async (t) => {
  const { createGenreCatalog } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/genreCatalog.ts')).href
  )) as {
    createGenreCatalog: (
      db: Promise<null>,
      label: () => undefined,
      changed: () => void,
    ) => {
      read: (input: object) => Promise<unknown>;
      startMixes: (groups: string[][], blocked: Song[], round: number) => void;
      preferredCopies: (
        provider: string,
        songs: Song[],
        enqueue: boolean,
      ) => Map<string, { id: string }>;
      recordingRevision: number;
      stop: () => void;
    };
  };
  const { onlineMusicService } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/online-music/onlineMusicService.ts')).href
  )) as { onlineMusicService: { search: () => Promise<{ items: Song[] }> } };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1000000000 });
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['window'] = {
    setTimeout,
    clearTimeout,
    requestIdleCallback: (run: () => void) => {
      run();
      return 1;
    },
    cancelIdleCallback: () => {},
  };
  t.after(() => {
    delete globals['window'];
  });
  const source = { ...song(1, 'Artist'), provider: 'netease', id: 'source' };
  const songs = [
    { ...song(1), online: source },
    { ...song(2), online: { ...source, id: 'missing', title: 'Missing' } },
  ];
  const search = t.mock.method(onlineMusicService, 'search', () =>
    Promise.resolve({ items: [{ ...source, provider: 'qq', id: 'copy' }] }),
  );
  let changes = 0;
  const catalog = createGenreCatalog(
    Promise.resolve(null),
    () => undefined,
    () => {
      changes++;
    },
  );
  await catalog.read({
    profile: empty,
    extra: [],
    saved: new Set(),
    providers: ['qq'],
    seeds: [],
    sources: [],
  });
  catalog.startMixes([], [], 0);
  catalog.preferredCopies('qq', songs, true);
  for (const delay of [0, 1000]) {
    t.mock.timers.tick(delay);
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
  const more = { ...song(3), online: { ...source, id: 'another' } };
  const matches = catalog.preferredCopies('qq', [...songs, more], false);
  t.mock.timers.tick(5000);
  await new Promise<void>((resolve) => setImmediate(resolve));
  catalog.stop();
  assert.equal(matches.get('local/1')?.id, 'copy');
  assert.equal(matches.size, 1);
  assert.equal(catalog.recordingRevision, 1);
  assert.equal(changes, 0);
  assert.equal(search.mock.callCount(), 2);
});

await test('playlist readers share queued work and an old scan cannot replace a newer directory', async (t) => {
  type List = { id: string; revision: string };
  type Directory = {
    lists: List[];
    current: () => boolean;
    tracks: (list: List) => Promise<string[]>;
  };
  const { personalReader } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalCatalog.ts')).href
  )) as {
    personalReader: (
      account: object,
      active: () => boolean,
      failed: () => void,
      background: boolean,
    ) => { owned: () => Promise<Directory> };
  };
  const { onlineMusicService } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/online-music/onlineMusicService.ts')).href
  )) as {
    onlineMusicService: { playlists: () => Promise<{ items: List[]; has_more: boolean }> };
  };
  t.mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 2000000000 });
  let revision = 'old';
  const calls = t.mock.method(onlineMusicService, 'playlists', () =>
    Promise.resolve({
      items: [{ id: 'playlist', revision, owned: true, count: 1 }],
      has_more: false,
    }),
  );
  const trackCalls: string[] = [];
  const oldTracks = Promise.withResolvers<string[]>();
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['window'] = {
    cerise: {
      online: {
        allTracks: () => {
          trackCalls.push(revision);
          return revision === 'old' ? oldTracks.promise : Promise.resolve(['latest']);
        },
      },
    },
  };
  t.after(() => {
    delete globals['window'];
  });
  const active = () => true;
  let failures = 0;
  const reader = (id: string, valid = active, background = false) =>
    personalReader(
      { provider: 'qq', user_id: id },
      valid,
      () => {
        failures++;
      },
      background,
    );
  await reader('warm').owned();
  let needed = true;
  const obsolete = reader('user', () => needed).owned();
  const settle = () => new Promise<void>((resolve) => setImmediate(resolve));
  await settle();
  needed = false;
  const replacement = reader('user').owned();
  t.mock.timers.tick(200);
  const [, home] = await Promise.all([obsolete, replacement]);
  assert.equal(home.lists[0]?.revision, 'old');
  assert.equal(calls.mock.callCount(), 2);
  assert.equal(failures, 0);

  const scan = await reader('user', active, true).owned();
  const pending = scan.tracks(scan.lists[0]!);
  await settle();
  t.mock.timers.tick(200);
  await settle();
  assert.deepEqual(trackCalls, ['old']);
  t.mock.timers.tick(15 * 60000);
  const renewed = await reader('user').owned();
  assert.equal(scan.current(), true);
  assert.equal(renewed.lists, scan.lists);
  await reader('user').owned();
  assert.equal(calls.mock.callCount(), 3);
  t.mock.timers.tick(15 * 60000);
  revision = 'new';
  const latest = await reader('user').owned();
  assert.equal(scan.current(), false);
  const fresh = latest.tracks(latest.lists[0]!);
  await settle();
  t.mock.timers.tick(200);
  assert.deepEqual(await fresh, ['latest']);
  oldTracks.resolve(['old']);
  await pending;
  assert.deepEqual(await scan.tracks(scan.lists[0]!), []);
  assert.deepEqual(await latest.tracks(latest.lists[0]!), ['latest']);
  assert.deepEqual(trackCalls, ['old', 'new']);
});

await test('a playlist removed during artist recall invalidates the completed catalogue', async (t) => {
  const { personalReader, personalCatalog } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/home/personalCatalog.ts')).href
  )) as {
    personalReader: (
      account: object,
      active: () => boolean,
      failed: () => void,
      background: boolean,
    ) => { owned: () => Promise<{ lists: unknown[] }> };
    personalCatalog: (
      account: object,
      seeds: string[],
      playlist: string[],
      discovery: string[],
      round: number,
      active: () => boolean,
    ) => Promise<{ current: () => boolean; failed: boolean; saved: Set<string> }>;
  };
  const { onlineMusicService } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/online-music/onlineMusicService.ts')).href
  )) as {
    onlineMusicService: {
      playlists: () => unknown;
      followedArtists: () => unknown;
      searchArtists: () => unknown;
    };
  };
  let now = 3000000000;
  t.mock.method(Date, 'now', () => (now += 1000));
  const account = { provider: 'qq', user_id: 'during-recall' };
  const active = () => true;
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<{ items: never[] }>();
  let removed = false;
  t.mock.method(onlineMusicService, 'playlists', () =>
    Promise.resolve({
      items: removed ? [] : [{ id: 'pl', name: 'abc', count: 1, owned: true, revision: '1' }],
      has_more: false,
    }),
  );
  t.mock.method(onlineMusicService, 'followedArtists', () => Promise.resolve([]));
  t.mock.method(onlineMusicService, 'searchArtists', () => {
    started.resolve();
    return finish.promise;
  });
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['window'] = {
    cerise: {
      online: {
        allTracks: () =>
          Promise.resolve([{ provider: 'qq', id: '1', title: 'Old', artist: 'A', duration: 200 }]),
      },
    },
  };
  t.after(() => {
    delete globals['window'];
  });
  const pending = personalCatalog(account, ['seed'], [], [], 1, active);
  await started.promise;
  now += 15 * 60000;
  removed = true;
  const latest = await personalReader(account, active, () => assert.fail(), true).owned();
  assert.deepEqual(latest.lists, []);
  finish.resolve({ items: [] });
  const result = await pending;
  assert.ok(result.saved.has('online://qq/1'));
  assert.equal(result.current(), false);
  assert.equal(result.failed, true);
});
