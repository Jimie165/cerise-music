/**
 * Offline ablation benchmark for Cerise Music's local recommendation engine.
 * Run with: node scripts/recommendation-eval.ts
 */
import { registerHooks } from 'node:module';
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
        chosen: number;
        completed: number;
        skips: number;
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
  ) => { mixes: EvalSelection[] };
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
    listens.push({
      song_id: i + 1,
      year: '2026',
      plays: 6 + (i % 5),
      chosen: 3,
      completed: 5,
      skips: 0,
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

const scenario = buildScenario();

// 1. Baseline: no multi-channel signals
const baseline = recommend(scenario.profile, scenario.extra, [], now, 1, new Set(), [], new Map());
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
