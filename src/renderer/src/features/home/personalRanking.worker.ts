import {
  recommend,
  type MoodPool,
  type Profile,
  type RecommendOptions,
} from '@/features/home/personalRecommendations';
import type { RankingWeights, RetrievalHit } from '@/features/home/personalRankingModel';
import type { SongMetadata } from '@/types';

interface Snapshot {
  profile: Profile;
  blocked: SongMetadata[];
  cutoff: number;
  round: number;
  weights?: RankingWeights;
}
export type RankingRequest =
  | Snapshot
  | {
      extra: SongMetadata[];
      genreAlbums: SongMetadata[];
      genreProvider: RecommendOptions['genreProvider'];
      genreHints: Map<string, string>;
      playlistGenres: Map<string, string>;
      saved: Set<string>;
      related: [string, string][];
      signals?: RetrievalHit[];
      weights?: RankingWeights;
      artistCovers?: Map<string, string>;
      moodPools?: Record<string, MoodPool>;
    };

// Each refresh owns a worker. Keep the same local snapshot while the catalog loads.
let snapshot: Snapshot;
self.onmessage = ({ data }: MessageEvent<RankingRequest>) => {
  if ('profile' in data) snapshot = data;
  const { profile, blocked, cutoff, round } = snapshot;
  const catalog = 'extra' in data ? data : undefined;
  self.postMessage(
    recommend(
      profile,
      catalog?.extra ?? [],
      blocked,
      cutoff,
      round,
      catalog?.saved,
      catalog?.related,
      catalog?.genreHints,
      {
        genreAlbums: catalog?.genreAlbums,
        genreProvider: catalog?.genreProvider,
        playlistGenres: catalog?.playlistGenres,
        signals: catalog?.signals,
        weights: catalog?.weights ?? snapshot.weights,
        artistCovers: catalog?.artistCovers,
        moodPools: catalog?.moodPools,
      },
    ),
  );
};
