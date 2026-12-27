/**
 * Offline ablation benchmark for Cerise Music's local recommendation engine.
 * Run with: node scripts/recommendation-eval.ts
 * Local next-day replay: node scripts/recommendation-eval.ts --history path/to/library.sqlite3
 */
import { registerHooks } from 'node:module';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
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

interface EvalSong {
  id: number;
  title: string;
  artist: string;
  album: string;
  genre: string;
  year: number;
  duration: number;
  path: string;
  online?: { provider: string; id: string; album_id: string };
}

interface EvalHit {
  path: string;
  channel: string;
  provider: string;
  rank: number;
  seedArtist?: string;
  seedTrack?: string;
  playlistId?: string;
}

interface EvalFeatures {
  graphPpr: number;
  rrf: number;
  consensus: number;
  artistAffinity: number;
  shortTerm: number;
  genreMatch: number;
  novelty: number;
  exploreBonus: number;
}

interface EvalWeights extends EvalFeatures {
  updates: number;
}

interface EvalSelection {
  recommendation: { kind: string };
  songs: EvalSong[];
  meta?: Record<string, { source: string; score: number; features: EvalFeatures }>;
}

const { recommend } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/home/personalRecommendations.ts')).href
)) as {
  recommend: (
    profile: {
      songs: EvalSong[];
      listens: {
        song_id: number;
        year: string;
        plays: number;
        listened_ms: number;
        recent: number;
        long_term: number;
        last_skip: number;
        completed: number;
        skip_weight: number;
        last: number;
      }[];
      members: { playlist_id: number; song_id: number }[];
    },
    extra: EvalSong[],
    blocked: EvalSong[],
    now: number,
    round: number,
    saved: Set<string>,
    related: [string, string][],
    genreHints: Map<string, string>,
    options?: { signals?: EvalHit[]; weights?: EvalWeights },
  ) => { mixes: EvalSelection[]; personalMix: EvalSelection };
};

const { DEFAULT_RANKING_WEIGHTS, updateRankingWeights } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/home/personalRankingModel.ts')).href
)) as {
  DEFAULT_RANKING_WEIGHTS: EvalWeights;
  updateRankingWeights: (current: EvalWeights, features: EvalFeatures, label: 0 | 1) => EvalWeights;
};

const now = Date.UTC(2026, 6, 1);

function makeSong(id: number, artist: string, genre: string, online = false): EvalSong {
  return {
    id,
    title: `Track ${id}`,
    artist,
    album: `Album ${Math.floor(id / 3)}`,
    genre,
    year: 2020 + (id % 6),
    duration: 210,
    path: online ? `online://netease/${id}` : `local/${id}`,
    ...(online && {
      online: { provider: 'netease', id: String(id), album_id: String(Math.floor(id / 3)) },
    }),
  };
}

function buildScenario() {
  const broadGenres = ['J-Pop', 'Rock'] as const;
  const historySongs: EvalSong[] = [];
  const listens = [];
  const members = [];

  for (let i = 0; i < 20; i++) {
    const artist = `CoreArtist_${i % 4}`;
    const genre = broadGenres[i % 2] ?? 'J-Pop';
    historySongs.push(makeSong(i + 1, artist, genre, i % 2 === 0));
    const weight = 5 * 2 + (1 + (i % 5)) * (1 + 30 / 210) + 3 * 2;
    listens.push({
      song_id: i + 1,
      year: '2026',
      plays: 6 + (i % 5),
      listened_ms: 5 * 210000 + (1 + (i % 5)) * 30000,
      recent: weight * Math.exp(-(i % 10) / 7),
      long_term: weight * Math.exp(-(i % 10) / 180),
      completed: 5,
      skip_weight: 0,
      last_skip: 0,
      last: now - (i % 10) * 86400000,
    });
    if (i < 12) members.push({ playlist_id: 1, song_id: i + 1 });
  }

  // External candidates: 15 truly relevant unseen tracks + 60 same-genre distractors.
  const relevantIds = new Set<string>();
  const extra: EvalSong[] = [];
  const signals: EvalHit[] = [];
  const related: [string, string][] = [];

  for (let i = 0; i < 15; i++) {
    const artist = `SimArtist_${i % 6}`;
    const song = makeSong(100 + i, artist, broadGenres[i % 2] ?? 'J-Pop', true);
    extra.push(song);
    relevantIds.add(song.path);
    related.push([`coreartist_${i % 4}`, artist.toLowerCase()]);
    signals.push({
      path: song.path,
      channel: i % 2 === 0 ? 'similar_song' : 'similar_artist',
      provider: 'netease',
      rank: (i % 8) + 1,
      seedArtist: `coreartist_${i % 4}`,
    });
    if (i < 8) {
      const seedPath = historySongs[i % 4]?.path;
      signals.push({
        path: song.path,
        channel: 'playlist_cooccurrence',
        provider: 'qq',
        rank: i + 1,
        ...(seedPath ? { seedTrack: seedPath } : {}),
        playlistId: `netease:pl_${i % 3}`,
      });
    }
  }

  for (let i = 0; i < 60; i++) {
    const artist = `NoiseArtist_${i % 15}`;
    const song = makeSong(200 + i, artist, broadGenres[i % 2] ?? 'J-Pop', true);
    extra.push(song);
    if (i < 15) {
      signals.push({
        path: song.path,
        channel: 'artist_catalog',
        provider: 'kugou',
        rank: i + 10,
      });
    }
  }

  return {
    profile: { songs: historySongs, listens, members },
    extra,
    signals,
    related,
    relevantIds,
  };
}

function evaluate(name: string, recommended: EvalSong[], relevantIds: Set<string>, k = 10) {
  const topK = recommended.slice(0, k);
  let hits = 0;
  let dcg = 0;
  for (let i = 0; i < topK.length; i++) {
    const item = topK[i];
    if (item && relevantIds.has(item.path)) {
      hits++;
      dcg += 1 / Math.log2(i + 2);
    }
  }
  const idealHits = Math.min(k, relevantIds.size);
  let idcg = 0;
  for (let i = 0; i < idealHits; i++) idcg += 1 / Math.log2(i + 2);
  const ndcg = idcg > 0 ? dcg / idcg : 0;
  const hitRate = hits > 0 ? 1 : 0;
  const precision = topK.length ? hits / topK.length : 0;
  const uniqueArtists = new Set(topK.map((s) => s.artist)).size;
  const diversity = topK.length ? uniqueArtists / topK.length : 0;
  return {
    variant: name,
    'Hit@10': hitRate.toFixed(2),
    'P@10': precision.toFixed(3),
    'NDCG@10': ndcg.toFixed(3),
    'ArtistDiv@10': diversity.toFixed(3),
  };
}

function replayHistory(path: string) {
  // A closed WAL database can be read without creating sidecars. Never ignore a live WAL.
  const file =
    existsSync(path + '-wal') || existsSync(path + '-journal')
      ? path
      : pathToFileURL(path).href + '?immutable=1';
  const db = new DatabaseSync(file, { readOnly: true });
  const day = 86400000;
  const events = db
    .prepare(`
    SELECT e.song_id, e.started_at, e.ended_at, e.listened_ms, e.duration_ms, e.tz_offset_min,
           e.trigger='select' chosen, e.end_reason='completed' completed, o.counted, o.skipped,
           json_extract(e.details,'$.song_snapshot') snapshot
    FROM play_events e JOIN play_event_outcomes o ON o.id=e.id
    WHERE e.song_id IS NOT NULL AND e.end_reason IS NOT NULL ORDER BY e.started_at, e.id
  `)
    .all() as unknown as Array<{
    song_id: number;
    started_at: number;
    ended_at: number;
    listened_ms: number;
    duration_ms: number | null;
    tz_offset_min: number;
    chosen: number;
    completed: number;
    counted: number;
    skipped: number;
    snapshot: string | null;
  }>;
  // A simulated hit or skip can come from any playback source. Report real decisions separately.
  const attributed = db
    .prepare(`
    SELECT json_extract(a.data,'$.algorithm_version') AS version,
           coalesce(json_extract(a.data,'$.recommendation_kind'),'unknown') AS kind,
           count(*) AS starts, sum(o.counted) AS counted, sum(o.skipped) AS skips,
           count(DISTINCT CASE WHEN o.skipped THEN e.media_path END) AS skippedSongs
    FROM play_events e JOIN play_event_outcomes o ON o.id=e.id
    JOIN activity_events a ON a.event_id=substr(e.context_ref,length('recommendation:')+1)
    WHERE e.context_type='recent' AND e.context_ref GLOB 'recommendation:?*'
      AND NOT e.user_queued AND e.end_reason IS NOT NULL
      AND a.type='recommendation' AND json_extract(a.data,'$.phase')='decision'
    GROUP BY 1,2 ORDER BY 1,2
  `)
    .all();
  db.close();
  if (!events.length) throw Error('No completed playback history');
  const current = { name: 'current', short: 7, long: 180, skipDays: 30, skipScale: 1 };
  const variants = [
    current,
    { ...current, name: 'short 3d', short: 3 },
    { ...current, name: 'short 14d', short: 14 },
    { ...current, name: 'long 60d', long: 60 },
    { ...current, name: 'skip 7d', skipDays: 7 },
    { ...current, name: 'skip x0.5', skipScale: 0.5 },
    { ...current, name: 'skip x2', skipScale: 2 },
  ];
  // A fixed offset keeps successive windows disjoint even when travelling.
  const offset = events[0]!.tz_offset_min * 60000;
  const midnight = (time: number) => Math.floor((time + offset) / day) * day - offset;
  const end = midnight(events.at(-1)!.started_at);
  const folds: {
    cutoff: number;
    past: typeof events;
    songs: Map<number, EvalSong>;
    targets: Set<number>;
    skipped: Set<number>;
    total: number;
  }[] = [];
  for (let cutoff = midnight(events[0]!.started_at) + 14 * day; cutoff < end; cutoff += day) {
    const past = events.filter((e) => e.ended_at < cutoff && e.started_at < cutoff);
    const songs = new Map<number, EvalSong>();
    // Never use today's library, playlist membership, favorites or future track metadata.
    for (const e of past) {
      if (!e.snapshot) continue;
      const song = JSON.parse(e.snapshot) as EvalSong | null;
      if (song?.path) songs.set(e.song_id, { ...song, id: e.song_id });
    }
    const next = events.filter((e) => e.started_at >= cutoff && e.started_at < cutoff + day);
    const positives = new Set(next.filter((e) => e.counted).map((e) => e.song_id));
    const skipped = new Set(next.filter((e) => e.skipped).map((e) => e.song_id));
    if ((!positives.size && !skipped.size) || songs.size < 10) continue;
    const targets = new Set([...positives].filter((id) => songs.has(id)));
    folds.push({ cutoff, past, songs, targets, skipped, total: positives.size });
  }
  if (folds.length < 2) throw Error('Need two active evaluation days after the first two weeks');
  // Use the same five daily/manual-refresh rounds for every variant.
  const rounds = [0, 1, 2, 3, 4];
  function score(sample: typeof folds, config: typeof current, popularity = false) {
    const runs = (popularity ? [0] : rounds).map((round) => ({
      round,
      hits: 0,
      returnHits: 0,
      skips: 0,
      ndcg: 0,
    }));
    let returnTargets = 0,
      possible = 0,
      total = 0;
    for (const { cutoff, past, songs, targets, skipped, total: count } of sample) {
      const listens = new Map<string, Parameters<typeof recommend>[0]['listens'][number]>();
      // Mirror history.recommendationProfile with only outcomes known by this cutoff.
      for (const e of past) {
        const year = String(new Date(e.started_at + e.tz_offset_min * 60000).getUTCFullYear());
        const key = e.song_id + '/' + year;
        const row = listens.get(key) ?? {
          song_id: e.song_id,
          year,
          plays: 0,
          completed: 0,
          listened_ms: 0,
          last: 0,
          last_skip: 0,
          recent: 0,
          long_term: 0,
          skip_weight: 0,
        };
        const age = (cutoff - e.started_at) / day;
        row.listened_ms += e.listened_ms;
        if (e.counted) {
          const fraction = e.duration_ms ? Math.min(1, e.listened_ms / e.duration_ms) : 0;
          const interest = 1 + fraction + 2 * e.chosen + e.completed;
          row.plays++;
          row.completed += e.completed;
          row.last = e.started_at;
          row.recent += interest * Math.exp(-age / config.short);
          row.long_term += interest * Math.exp(-age / config.long);
        } else if (e.skipped) {
          const threshold = e.duration_ms ? Math.min(30000, e.duration_ms / 2) : 30000;
          row.last_skip = e.started_at;
          row.skip_weight +=
            config.skipScale * (1.5 - e.listened_ms / threshold) * Math.exp(-age / config.skipDays);
        }
        listens.set(key, row);
      }
      const profile = { songs: [...songs.values()], listens: [...listens.values()], members: [] };
      const plays = new Map<number, number>();
      const last = new Map<number, number>();
      for (const l of profile.listens) {
        plays.set(l.song_id, (plays.get(l.song_id) ?? 0) + l.plays);
        if (l.plays) last.set(l.song_id, Math.max(last.get(l.song_id) ?? 0, l.last));
      }
      // Measure rediscovery in the actual top ten, without promoting lower-ranked entries.
      const returning = new Set(
        [...targets].filter((id) => {
          const played = last.get(id);
          return played !== undefined && played < cutoff - 7 * day;
        }),
      );
      returnTargets += returning.size;
      let ideal = 0;
      for (let i = 0; i < Math.min(10, targets.size); i++) ideal += 1 / Math.log2(i + 2);
      for (const run of runs) {
        const result = popularity
          ? profile.songs.sort((a, b) => (plays.get(b.id) ?? 0) - (plays.get(a.id) ?? 0))
          : recommend(
              profile,
              [],
              [],
              cutoff,
              (cutoff + offset) / day + run.round * 100003,
              new Set(),
              [],
              new Map(),
            ).personalMix.songs;
        let dcg = 0;
        for (const [index, song] of result.slice(0, 10).entries()) {
          if (skipped.has(song.id)) run.skips++;
          if (!targets.has(song.id)) continue;
          run.hits++;
          if (returning.has(song.id)) run.returnHits++;
          dcg += 1 / Math.log2(index + 2);
        }
        if (ideal) run.ndcg += dcg / ideal;
      }
      possible += targets.size;
      total += count;
    }
    const mean = (key: 'hits' | 'skips' | 'returnHits' | 'ndcg') =>
      runs.reduce((sum, r) => sum + r[key], 0) / runs.length;
    const hits = runs.map((r) => r.hits);
    return {
      variant: popularity ? 'play count' : config.name,
      days: sample.length,
      hits: mean('hits'),
      range: [Math.min(...hits), Math.max(...hits)].join('–'),
      skips: mean('skips'),
      returnHits: mean('returnHits'),
      returnTargets,
      possible,
      total,
      'P@10': mean('hits') / (10 * sample.length),
      'NDCG@10': mean('ndcg') / sample.length,
    };
  }
  const split = Math.floor((folds.length * 2) / 3);
  const validation = folds.slice(0, split),
    test = folds.slice(split);
  const trials = variants.map((config) => ({ config, metrics: score(validation, config) }));
  const report = (rows: ReturnType<typeof score>[]) =>
    console.table(
      rows.map((row) => ({
        ...row,
        'P@10': row['P@10'].toFixed(4),
        'NDCG@10': row['NDCG@10'].toFixed(4),
      })),
    );
  console.log('Recorded recommendation plays · all history');
  console.table(attributed);
  console.log(
    `Simulated top 10 · mean over ${rounds.length} fixed rounds. Each song counts once per day for skips and independently for hits.`,
  );
  console.log('Validation · next-day counted listens among previously observed tracks');
  console.log(
    'Return hits count previously played tracks absent from the preceding 7 days, within the same top 10.',
  );
  report([score(validation, current, true), ...trials.map((t) => t.metrics)]);
  const best = trials.sort((a, b) => b.metrics['NDCG@10'] - a.metrics['NDCG@10'])[0]!.config;
  console.log('Held out · latest days');
  report([
    score(test, current, true),
    score(test, current),
    ...(best === current ? [] : [score(test, best)]),
  ]);
}

if (process.argv[2] === '--history') {
  if (!process.argv[3]) throw Error('Pass the path to library.sqlite3 after --history');
  replayHistory(resolve(process.argv[3]));
} else {
  const scenario = buildScenario();

  // 1. Baseline: no multi-channel signals
  const baseline = recommend(
    scenario.profile,
    scenario.extra,
    [],
    now,
    1,
    new Set(),
    [],
    new Map(),
  );
  const baselineDiscovery =
    baseline.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs ?? [];

  // 2. Multi-channel RRF + MMR (graphPpr ablated to 0)
  const rrfOnly = recommend(
    scenario.profile,
    scenario.extra,
    [],
    now,
    1,
    new Set(),
    scenario.related,
    new Map(),
    { signals: scenario.signals, weights: { ...DEFAULT_RANKING_WEIGHTS, graphPpr: 0 } },
  );
  const rrfDiscovery =
    rrfOnly.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs ?? [];

  // 3. Multi-channel RRF + Co-occurrence Graph PPR + MMR
  const hybrid = recommend(
    scenario.profile,
    scenario.extra,
    [],
    now,
    1,
    new Set(),
    scenario.related,
    new Map(),
    { signals: scenario.signals },
  );
  const hybridDiscovery =
    hybrid.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs ?? [];

  // 4. + On-device Online LR (after simulated engagement feedback)
  let trained: EvalWeights = { ...DEFAULT_RANKING_WEIGHTS };
  const discoveryMeta =
    hybrid.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.meta ?? {};
  for (const song of hybridDiscovery.slice(0, 10)) {
    const info = discoveryMeta[song.path];
    if (!info) continue;
    const label: 0 | 1 = scenario.relevantIds.has(song.path) ? 1 : 0;
    trained = updateRankingWeights(trained, info.features, label);
  }
  const onlineTrained = recommend(
    scenario.profile,
    scenario.extra,
    [],
    now,
    1,
    new Set(),
    scenario.related,
    new Map(),
    { signals: scenario.signals, weights: trained },
  );
  const trainedDiscovery =
    onlineTrained.mixes.find((m) => m.recommendation.kind === 'discoveryMix')?.songs ?? [];

  console.table([
    evaluate('1. Baseline (No Signals)', baselineDiscovery, scenario.relevantIds),
    evaluate('2. Multi-Channel RRF + MMR', rrfDiscovery, scenario.relevantIds),
    evaluate('3. + Co-occurrence Graph PPR', hybridDiscovery, scenario.relevantIds),
    evaluate('4. + On-Device Online LR', trainedDiscovery, scenario.relevantIds),
  ]);
}
