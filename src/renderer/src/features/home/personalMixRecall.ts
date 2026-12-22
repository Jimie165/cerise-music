import { recordingIndex } from '@/features/home/genreMatch';
import { artistKey } from '@/features/home/personalRecommendations';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import type { RetrievalHit } from '@/features/home/personalRankingModel';
import type { MusicProvider, OnlineTrack } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

// Build once per catalogue, not on every idle tick. Only public track relations are persisted.
export function planMixRecall(
  communities: string[][],
  providers: MusicProvider[],
  library: SongMetadata[],
  extra: SongMetadata[],
  blocked: SongMetadata[],
  round: number,
) {
  const recording = recordingIndex([...library, ...extra, ...blocked]);
  const excluded = new Set([...library, ...extra, ...blocked].map(recording));
  const disliked = new Set(blocked.map(recording));
  const artistGroups = new Map<string, number>();
  communities.forEach((names, i) => names.forEach((name) => artistGroups.set(name, i)));
  const groups = communities.map(() =>
    providers.map((provider) => ({ provider, seeds: [] as SongMetadata[] })),
  );
  const seen = new Set<string>();
  for (const song of [...library, ...extra]) {
    const track = song.online;
    if (!track?.id || !song.path || seen.has(song.path) || disliked.has(recording(song))) continue;
    const i = artistGroups.get(artistKey(song));
    if (i === undefined) continue;
    const lane = groups[i].find((l) => l.provider === track.provider);
    if (!lane) continue;
    seen.add(song.path);
    lane.seeds.push(song);
  }
  return (read: (track: OnlineTrack) => OnlineTrack[] | undefined) => {
    const songs: SongMetadata[] = [];
    const signals: RetrievalHit[] = [];
    const used = new Set(excluded);
    for (const group of groups) {
      const lanes = group.map((l) => ({ ...l, attempts: 0, hits: 0, empty: 0, pending: false }));
      let count = 0;
      // Sample each source, then favor the best yield with diminishing returns.
      for (let attempt = 0; attempt < 9 && count < 30; attempt++) {
        const score = (l: (typeof lanes)[number]) =>
          l.attempts ? (1 + l.hits) / (l.attempts * (l.attempts + 1)) : Infinity;
        const lane = lanes
          .filter(
            (l) =>
              !l.pending &&
              l.empty < 2 &&
              l.attempts < l.seeds.length &&
              l.attempts < (l.provider === 'netease' && providers.length > 1 ? 2 : 5),
          )
          .sort((a, b) => score(b) - score(a))[0];
        if (!lane) break;
        const seed = lane.seeds[(round + lane.attempts) % lane.seeds.length];
        const tracks = read(seed.online!);
        if (!tracks) {
          lane.pending = true;
          continue;
        }
        lane.attempts++;
        const before = count;
        for (const [index, t] of tracks.entries()) {
          if (!t.id || !t.artist || !t.title) continue;
          const song = onlineTrackMetadata(t);
          const key = recording(song);
          if (!key || used.has(key) || !song.path) continue;
          used.add(key);
          songs.push(song);
          signals.push({
            path: song.path,
            provider: t.provider,
            channel: 'similar_song',
            rank: index + 1,
            seedArtist: artistKey(seed),
            seedTrack: seed.path!,
          });
          lane.hits++;
          if (++count >= 30) break;
        }
        lane.empty = count === before ? lane.empty + 1 : 0;
      }
    }
    return { songs, signals };
  };
}
