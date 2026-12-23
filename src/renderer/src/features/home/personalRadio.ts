import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { recordingIndex } from '@/features/home/genreMatch';
import type { SongMetadata } from '@/types';
import type { OnlineTrack } from '@shared/music-catalog';
import type { RadioSession } from '@/utils/historyContext';
import { invokeLocal } from '@/services/localService';
import { historyService } from '@/services/historyService';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { similarTracks } from '@/features/home/personalMetadata';
import {
  artistKey,
  interleaveLead,
  normalize,
  type Profile,
} from '@/features/home/personalRecommendations';
import { paused } from '@/features/home/personalRequests';

const LEAD_PAGES = 3;
/** Songs before one may repeat: a station of 30 reaches it on the fifth refill of 10. */
const REPLAY_GAP = 60;
/** First page of the lead artist's catalogue that may still hold unplayed songs; 0 if none does. */
let leadCursor = { key: '', page: 1 };

export async function personalRadioNext(
  { sessionId, mode, seedCount, artist }: Extract<RadioSession, { provider: 'personal' }>,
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
  const isLead = (song: SongMetadata) => !!artist && artistKey(song) === artist;
  const leadCredit = (track: OnlineTrack | undefined) =>
    track?.artists?.find((credit) => normalize(credit.name) === artist);
  // Copies from another source may credit the lead artist second.
  const leadSeeds = seeds.filter((song) => isLead(song) || leadCredit(song.online));
  if (artist) artists.add(artist);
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
  const preferredCopy = (song: SongMetadata) => {
    const copy = sources.get(recording(song));
    // Online copies may order the credits differently, which would shift the lead artist's share.
    return copy && (!copy.online || isLead(copy) === isLead(song)) ? copy : song;
  };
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
    const onlineTracks = (list: SongMetadata[]) =>
      list.flatMap((song) => (song.online?.id ? [song.online] : []));
    const leadTracks = onlineTracks(leadSeeds);
    const guestTracks = onlineTracks(seeds.filter((song) => !leadSeeds.includes(song)));
    const leadCount = () => [...fresh, ...familiar].filter(isLead).length;
    // Top up the lead artist once the library runs out of their songs.
    const source = leadTracks.find((track) => leadCredit(track)?.id);
    const leadId = source && leadCredit(source)?.id;
    if (leadId) {
      const key = `${sessionId}/${source.provider}/${leadId}`;
      if (leadCursor.key !== key) leadCursor = { key, page: 1 };
      let { page } = leadCursor;
      try {
        for (let i = 0; i < LEAD_PAGES && page && active() && leadCount() < 3; i++) {
          const before = leadCount();
          const result = await onlineMusicService.artistSongs(source.provider, leadId, page);
          // Songs crediting someone else first would crowd out the similar artists found below.
          for (const song of result.items.map(onlineTrackMetadata))
            if (isLead(song)) add(song, false);
          const next = result.has_more ? page + 1 : 0;
          // Later refills skip the leading pages that have nothing left to offer.
          if (leadCount() === before && leadCursor.page === page) leadCursor = { key, page: next };
          page = next;
        }
      } catch (error) {
        console.warn('电台主艺人歌曲获取失败', error);
      }
    }
    const enoughGuests = () =>
      fresh.slice(relatedStart).filter((song) => !isLead(song)).length >=
      10 - Math.min(3, leadCount());
    // Rotate through the original songs instead of drifting to similarities of similarities; an
    // artist station only turns to its guests once the lead artist's songs yield too little.
    const offset = Math.floor(Date.now() / 60000);
    for (const tracks of [leadTracks, guestTracks])
      for (let i = 0; i < Math.min(3, tracks.length); i++) {
        const { provider, id } = tracks[(offset + i) % tracks.length];
        if (!active() || enoughGuests()) break;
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
  // An artist's songs are finite, so earlier ones return, longest ago first, once new ones run out.
  const replays: SongMetadata[] = [];
  const recentKeys = new Set(disliked.map(recording));
  for (const [age, song] of songs.toReversed().entries()) {
    const key = recording(song);
    if (age >= REPLAY_GAP && !recentKeys.has(key) && (online || !song.online)) replays.push(song);
    recentKeys.add(key);
  }
  familiar.push(...replays.reverse());
  const unplayed = fresh.slice(0, relatedStart).sort((a, b) => priority(b) - priority(a));
  const found = fresh.slice(relatedStart);
  const next = [...found, ...unplayed];
  if (leadSeeds.length) {
    // The online top-up only fills in for lead songs the library lacks.
    return interleaveLead(
      [...unplayed, ...found, ...familiar].filter(isLead),
      [...next, ...familiar].filter((song) => !isLead(song)),
      10,
    ).map(preferredCopy);
  }
  const result: SongMetadata[] = [];
  let old = 0,
    recent = 0;
  while (result.length < 10 && (old < familiar.length || recent < next.length)) {
    const preferFresh = mode !== 'personal' || recent < Math.round((result.length + 1) * 0.3);
    if (old === familiar.length || (preferFresh && recent < next.length))
      result.push(next[recent++]);
    else result.push(familiar[old++]);
  }
  return result.map(preferredCopy);
}
