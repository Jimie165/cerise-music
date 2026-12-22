import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { recordingIndex } from '@/features/home/genreMatch';
import type { SongMetadata } from '@/types';
import type { RadioSession } from '@/utils/historyContext';
import { invokeLocal } from '@/services/localService';
import { historyService } from '@/services/historyService';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import { similarTracks } from '@/features/home/personalMetadata';
import { artistKey, type Profile } from '@/features/home/personalRecommendations';
import { paused } from '@/features/home/personalRequests';

export async function personalRadioNext(
  { mode, seedCount }: Extract<RadioSession, { provider: 'personal' }>,
  queue: SongMetadata[],
  online: boolean,
  active: () => boolean,
) {
  const [profile, disliked] = await Promise.all([
    invokeLocal<Profile>('history.recommendationProfile', { online }),
    historyService.dislikedSongs(),
  ]);
  const songs = queue.filter((song) => !song.is_queue_item);
  const seeds = mode === 'artist' ? songs.slice(0, seedCount) : songs;
  const artists = new Set(seeds.map(artistKey).filter(Boolean));
  const blocked = [...queue, ...disliked];
  const paths = new Set(blocked.map((song) => song.path));
  const recording = recordingIndex([...blocked, ...profile.songs]);
  const seen = new Set(blocked.map(recording));
  const heard = new Set(profile.listens.filter((l) => l.last || l.plays).map((l) => l.song_id));
  const saved = new Set(profile.members.map((m) => m.song_id));
  const playedKeys = new Set(
    profile.songs.filter((s) => s.id !== undefined && heard.has(s.id)).map(recording),
  );
  const savedKeys = new Set(
    profile.songs
      .filter((s) => s.is_favorite || (s.id !== undefined && saved.has(s.id)))
      .map(recording),
  );
  const preferred = useOnlineMusicSettings.getState().provider;
  const sources = new Map<ReturnType<typeof recording>, SongMetadata>();
  const familiar: SongMetadata[] = [];
  const fresh: SongMetadata[] = [];
  const add = (song: SongMetadata, related: boolean) => {
    if (!song.path || paths.has(song.path) || (song.online && (!online || !song.online.id))) return;
    const key = recording(song);
    const source = sources.get(key);
    if (!source || (source.online && (!song.online || song.online.provider === preferred)))
      sources.set(key, song);
    if (seen.has(key)) return;
    const played = playedKeys.has(key);
    if (mode === 'discovery' && (played || savedKeys.has(key))) {
      seen.add(key);
      return;
    }
    if (mode === 'artist' && !related && !artists.has(artistKey(song))) return;
    seen.add(key);
    paths.add(song.path);
    (played ? familiar : fresh).push(song);
  };
  for (const song of profile.songs) add(song, false);
  const relatedStart = fresh.length;
  if (online) {
    const tracks = seeds.flatMap((song) => (song.online?.id ? [song.online] : []));
    // Rotate through the original artists instead of drifting to similarities of similarities.
    const offset = Math.floor(Date.now() / 60000);
    for (let i = 0; i < Math.min(3, tracks.length); i++) {
      const { provider, id } = tracks[(offset + i) % tracks.length];
      if (!active() || fresh.length - relatedStart >= 10) break;
      try {
        const matches = await similarTracks(provider, id, active);
        for (const match of matches) add(onlineTrackMetadata(match), true);
      } catch (error) {
        if (error !== paused) console.warn('电台相似歌曲获取失败', error);
      }
    }
  }
  const priority = (song: SongMetadata) =>
    Number(artists.has(artistKey(song))) * 2 + Number(!!song.is_favorite);
  familiar.sort((a, b) => priority(b) - priority(a));
  const next = [
    ...fresh.slice(relatedStart),
    ...fresh.slice(0, relatedStart).sort((a, b) => priority(b) - priority(a)),
  ];
  const result: SongMetadata[] = [];
  let old = 0,
    recent = 0;
  while (result.length < 10 && (old < familiar.length || recent < next.length)) {
    const preferFresh = mode !== 'personal' || recent < Math.round((result.length + 1) * 0.3);
    if (old === familiar.length || (preferFresh && recent < next.length))
      result.push(next[recent++]);
    else result.push(familiar[old++]);
  }
  return result.map((song) => sources.get(recording(song)) ?? song);
}
