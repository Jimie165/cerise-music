import type { MusicProvider } from '@shared/music-catalog';

export type RetrievalChannel =
  | 'similar_song'
  | 'similar_artist'
  | 'playlist_cooccurrence'
  | 'platform_fm'
  | 'platform_daily'
  | 'artist_catalog';

export interface RetrievalHit {
  path: string;
  channel: RetrievalChannel;
  provider: MusicProvider;
  /** 1-indexed rank within the channel response. */
  rank: number;
  seedArtist?: string;
  seedTrack?: string;
  playlistId?: string;
}

export interface FeatureVector {
  graphPpr: number;
  rrf: number;
  consensus: number;
  artistAffinity: number;
  shortTerm: number;
  genreMatch: number;
  novelty: number;
  exploreBonus: number;
}

export interface RankingWeights {
  graphPpr: number;
  rrf: number;
  consensus: number;
  artistAffinity: number;
  shortTerm: number;
  genreMatch: number;
  novelty: number;
  exploreBonus: number;
  updates: number;
}

export const DEFAULT_RANKING_WEIGHTS: RankingWeights = {
  graphPpr: 2.5,
  rrf: 1.8,
  consensus: 1.4,
  artistAffinity: 1.1,
  shortTerm: 0.9,
  genreMatch: 0.75,
  novelty: 0.5,
  exploreBonus: 0.35,
  updates: 0,
};

const CHANNEL_WEIGHTS: Record<RetrievalChannel, number> = {
  similar_song: 1.45,
  similar_artist: 1.3,
  playlist_cooccurrence: 1.1,
  platform_fm: 0.35,
  platform_daily: 0.45,
  artist_catalog: 0.55,
};

const RRF_K = 15;
const WEIGHTS_STORAGE_KEY = 'cerise:personal-ranking-weights-v1';

export function computeRrfScore(hits: readonly RetrievalHit[]): {
  rrf: number;
  consensus: number;
  primarySource: string;
} {
  if (!hits.length) return { rrf: 0, consensus: 0, primarySource: 'library' };
  const channels = new Set<string>();
  const providers = new Set<string>();
  let rrf = 0;
  let bestHit = hits[0];
  let bestContribution = -1;
  for (const hit of hits) {
    const weight = CHANNEL_WEIGHTS[hit.channel] ?? 0.5;
    const contribution = weight / (RRF_K + Math.max(1, hit.rank));
    rrf += contribution;
    channels.add(`${hit.provider}:${hit.channel}`);
    providers.add(hit.provider);
    if (contribution > bestContribution) {
      bestContribution = contribution;
      bestHit = hit;
    }
  }
  // Normalize RRF into roughly [0, 3] and reward cross-channel / cross-platform agreement.
  const scaledRrf = Math.min(3, rrf * 18);
  const consensus =
    Math.log1p(Math.max(0, channels.size - 1)) + 0.5 * Math.max(0, providers.size - 1);
  return {
    rrf: scaledRrf,
    consensus,
    primarySource: `${bestHit.provider}:${bestHit.channel}`,
  };
}

export function scoreFeatures(features: FeatureVector, weights: RankingWeights): number {
  const hasRelevance =
    features.graphPpr >= 0.4 ||
    features.artistAffinity > 0 ||
    features.shortTerm > 0 ||
    features.genreMatch > 0 ||
    features.rrf >= 0.9 ||
    features.consensus > 0;
  const noveltyTerm = hasRelevance ? features.novelty * weights.novelty : 0;
  const exploreTerm = hasRelevance ? features.exploreBonus * weights.exploreBonus : 0;
  return (
    features.graphPpr * weights.graphPpr +
    features.rrf * weights.rrf +
    features.consensus * weights.consensus +
    features.artistAffinity * weights.artistAffinity +
    features.shortTerm * weights.shortTerm +
    features.genreMatch * weights.genreMatch +
    noveltyTerm +
    exploreTerm
  );
}

function sigmoid(x: number): number {
  if (x >= 0) return 1 / (1 + Math.exp(-x));
  const e = Math.exp(x);
  return e / (1 + e);
}

function clampWeight(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Online L2-regularized logistic regression update for on-device personalization.
 * label = 1 for positive engagement (completed / favorited), 0 for negative (fast skip / suggest less).
 */
export function updateRankingWeights(
  current: RankingWeights,
  features: FeatureVector,
  label: 0 | 1,
): RankingWeights {
  const lr = 0.08 / (1 + current.updates * 0.015);
  const l2 = 0.01;
  const pred = sigmoid(scoreFeatures(features, current) - 2.0);
  const err = label - pred;
  const step = (key: keyof FeatureVector, min: number, max: number) => {
    const prior = DEFAULT_RANKING_WEIGHTS[key];
    const next = current[key] + lr * (err * features[key] - l2 * (current[key] - prior));
    return clampWeight(next, min, max);
  };
  return {
    graphPpr: step('graphPpr', 0.5, 4.5),
    rrf: step('rrf', 0.4, 4.0),
    consensus: step('consensus', 0.2, 3.0),
    artistAffinity: step('artistAffinity', 0.2, 2.5),
    shortTerm: step('shortTerm', 0.1, 2.5),
    genreMatch: step('genreMatch', 0.1, 2.0),
    novelty: step('novelty', 0.1, 2.0),
    exploreBonus: step('exploreBonus', 0.05, 1.5),
    updates: current.updates + 1,
  };
}

export function loadRankingWeights(): RankingWeights {
  try {
    const raw = localStorage.getItem(WEIGHTS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_RANKING_WEIGHTS };
    const parsed = JSON.parse(raw) as Partial<RankingWeights>;
    const valid = (key: keyof RankingWeights) => {
      const value = parsed[key];
      return typeof value === 'number' && Number.isFinite(value)
        ? value
        : DEFAULT_RANKING_WEIGHTS[key];
    };
    return {
      graphPpr: valid('graphPpr'),
      rrf: valid('rrf'),
      consensus: valid('consensus'),
      artistAffinity: valid('artistAffinity'),
      shortTerm: valid('shortTerm'),
      genreMatch: valid('genreMatch'),
      novelty: valid('novelty'),
      exploreBonus: valid('exploreBonus'),
      updates: Math.max(0, Math.floor(valid('updates'))),
    };
  } catch {
    return { ...DEFAULT_RANKING_WEIGHTS };
  }
}

export function saveRankingWeights(weights: RankingWeights): void {
  try {
    localStorage.setItem(WEIGHTS_STORAGE_KEY, JSON.stringify(weights));
  } catch (error) {
    console.warn('保存推荐排序权重失败', error);
  }
}

export interface MmrCandidate<T> {
  item: T;
  score: number;
  artist: string;
  album: string;
  genre: string;
  source: string;
}

function pairSimilarity<T>(a: MmrCandidate<T>, b: MmrCandidate<T>): number {
  let sim = 0;
  if (a.artist && a.artist === b.artist) sim += 0.65;
  if (a.album && a.album === b.album) sim += 0.35;
  if (a.genre && a.genre === b.genre) sim += 0.12;
  if (a.source && a.source === b.source && a.source !== 'library') sim += 0.08;
  return Math.min(1, sim);
}

/**
 * Maximal Marginal Relevance (MMR) reranking with soft artist-cap diversification.
 * Balances relevance (lambda) against redundancy (1 - lambda) with already selected items.
 */
export function rerankMMR<T>(
  candidates: readonly MmrCandidate<T>[],
  limit: number,
  lambda = 0.72,
): MmrCandidate<T>[] {
  if (candidates.length <= 1 || limit <= 0) return candidates.slice(0, limit);
  // Pre-slice top pool to keep greedy MMR O(limit * pool) fast even for large libraries.
  const poolSize = Math.min(candidates.length, Math.max(limit * 4, 120));
  const pool = [...candidates].sort((a, b) => b.score - a.score).slice(0, poolSize);
  const maxScore = pool[0].score;
  const minScore = pool[pool.length - 1].score;
  const span = Math.max(2, maxScore - minScore);

  const selected: MmrCandidate<T>[] = [];
  const used = new Uint8Array(pool.length);
  const artistCount = new Map<string, number>();

  while (selected.length < limit && selected.length < pool.length) {
    let bestIdx = -1;
    let bestMmr = -Infinity;
    for (let i = 0; i < pool.length; i++) {
      if (used[i]) continue;
      const cand = pool[i];
      const normRel = (cand.score - minScore) / span;
      let maxSim = 0;
      for (const prev of selected) {
        const sim = pairSimilarity(cand, prev);
        if (sim > maxSim) maxSim = sim;
        if (maxSim >= 1) break;
      }
      const repeats = cand.artist ? (artistCount.get(cand.artist) ?? 0) : 0;
      const repeatPenalty = repeats > 0 ? Math.min(0.3, 0.08 * repeats) : 0;
      const mmr = lambda * normRel - (1 - lambda) * maxSim - repeatPenalty;
      if (mmr > bestMmr) {
        bestMmr = mmr;
        bestIdx = i;
      }
    }
    if (bestIdx < 0) break;
    used[bestIdx] = 1;
    const chosen = pool[bestIdx];
    selected.push(chosen);
    if (chosen.artist) artistCount.set(chosen.artist, (artistCount.get(chosen.artist) ?? 0) + 1);
  }
  return selected;
}
