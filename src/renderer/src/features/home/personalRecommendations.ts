import { recordingIndex, albumIdentity } from '@/features/home/genreMatch';
import type { MusicProvider } from '@shared/music-catalog';
import type { SongMetadata } from '@/types';
import type { Release } from '@/features/home/personalCatalog';
import type { MoodId, Recommendation } from '@/utils/recommendation';
import {
  clusterTasteCommunities,
  runPersonalizedPageRank,
  type GraphEdgeInput,
} from '@/features/home/personalGraph';
import {
  computeRrfScore,
  DEFAULT_RANKING_WEIGHTS,
  rerankMMR,
  scoreFeatures,
  type FeatureVector,
  type RankingWeights,
  type RetrievalHit,
} from '@/features/home/personalRankingModel';

export function releasePreview(releases: Release[], limit: number) {
  const seen = new Set<string>();
  const first: Release[] = [];
  const rest: Release[] = [];
  for (const release of releases) {
    const name = normalize(release.album.artists[0]?.name ?? '');
    (seen.has(name) ? rest : first).push(release);
    seen.add(name);
  }
  return [...first, ...rest].slice(0, limit);
}

interface Listen {
  song_id: number;
  year: string;
  plays: number;
  completed: number;
  last: number;
  last_skip: number;
  recent: number;
  long_term: number;
  skip_weight: number;
  listened_ms: number;
}

export interface Profile {
  songs: SongMetadata[];
  listens: Listen[];
  ignored: { target: string; misses: number }[];
  members: { playlist_id: number; song_id: number }[];
}

// Count across years and copies. A later counted play clears the recording's cooldown.
export function radioHistory(
  profile: Profile,
  recording: ReturnType<typeof recordingIndex>,
  now: number,
) {
  const since = now - 86400000;
  const songs = new Map(profile.songs.map((s) => [s.id, s]));
  const favorites = new Set(profile.songs.filter((s) => s.is_favorite).map(recording));
  const latest = new Map<
    ReturnType<typeof recording>,
    { play: number; skip: number; plays: number }
  >();
  for (const l of profile.listens) {
    if (!l.plays && l.last_skip <= since) continue;
    const song = songs.get(l.song_id);
    if (!song) continue;
    const key = recording(song);
    const times = latest.get(key) ?? { play: 0, skip: 0, plays: 0 };
    times.plays += l.plays;
    if (l.plays) times.play = Math.max(times.play, l.last);
    times.skip = Math.max(times.skip, l.last_skip);
    latest.set(key, times);
  }
  const cooldown = new Set(
    [...latest].filter(([, t]) => t.skip > since && t.skip > t.play).map(([key]) => key),
  );
  const isFamiliar = (song: SongMetadata) => {
    const key = recording(song);
    return (latest.get(key)?.plays ?? 0) >= 3 || !!song.is_favorite || favorites.has(key);
  };
  return {
    cooldown,
    isFamiliar,
    lastPlayed: (song: SongMetadata) => latest.get(recording(song))?.play ?? 0,
  };
}

/** Move repeatedly ignored cards back a few places without changing their contents. */
export function rankExposedCards<T>(
  items: T[],
  ignored: Map<string, number>,
  target: (item: T) => string,
) {
  if (!ignored?.size) return items;
  return items
    .map((item, index) => ({ item, rank: index + 3 * (ignored.get(target(item)) ?? 0) }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ item }) => item);
}
export interface CandidateMeta {
  source: string;
  score: number;
  features: FeatureVector;
}
export interface Selection {
  lead?: { key: string; name: string; provider?: MusicProvider; id?: string };
  portraits?: string[];
  cover?: string;
  recommendation: Recommendation;
  songs: SongMetadata[];
  meta?: Record<string, CandidateMeta>;
}
export interface MoodPool {
  songs: SongMetadata[];
  consensus: Record<string, number>;
}

export type MoodPools = Partial<Record<MoodId, MoodPool>>;

export const MOOD_SPECS = [
  {
    id: 'love' as const,
    query: '情歌 恋爱',
    playlistMatch: /情歌|恋爱|爱情|告白|心动|浪漫|甜/,
    pattern: /love song|情歌|恋爱|爱情/i,
    energy: 'mid' as const,
  },
  {
    id: 'blue' as const,
    query: '伤感 治愈 深夜',
    playlistMatch: /伤感|忧郁|治愈|深夜|孤独|emo|致郁/,
    pattern: /melancholy|ballad|伤感|忧郁/i,
    energy: 'low' as const,
  },
  {
    id: 'happy' as const,
    query: '元气 轻快 开心',
    playlistMatch: /开心|快乐|元气|轻快|欢快|活力/,
    pattern: /upbeat|funk|disco|开心|轻快|欢快/i,
    energy: 'high' as const,
  },
  {
    id: 'focus' as const,
    query: '纯音乐 钢琴 专注',
    playlistMatch: /纯音乐|钢琴|专注|学习|轻音乐|器乐|安静/,
    pattern: /ambient|classical|instrumental|lo[ -]?fi|古典|纯音乐|器乐|钢琴/i,
    energy: 'low' as const,
  },
  {
    id: 'heartbreak' as const,
    query: '虐心 催泪 失恋',
    playlistMatch: /心碎|失恋|虐心|催泪|分手|哭/,
    pattern: /heartbreak|失恋|心碎/i,
    energy: 'low' as const,
  },
  {
    id: 'energy' as const,
    query: '燃 摇滚 高能',
    playlistMatch: /燃|摇滚|高能|运动|电音|舞曲|热血/,
    pattern: /rock|metal|dance|edm|punk|摇滚|舞曲|金属/i,
    energy: 'high' as const,
  },
  {
    id: 'chill' as const,
    query: '轻音乐 民谣 放松',
    playlistMatch: /轻音乐|民谣|爵士|放松|舒缓|悠闲|下午茶/,
    pattern: /acoustic|chill|folk|jazz|bossa|民谣|爵士|轻音乐/i,
    energy: 'low' as const,
  },
];

export interface RecommendOptions {
  /** Names of the artists the user has marked as favorites. */
  lovedArtists?: readonly string[];
  preferredProvider?: MusicProvider;
  playlistGenres?: ReadonlyMap<string, string>;
  signals?: RetrievalHit[];
  weights?: RankingWeights;
  artistCovers?: ReadonlyMap<string, string>;
  moodPools?: MoodPools;
}

export const normalize = (text: string) =>
  text.normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');

const GENRE_RULES: [RegExp, string][] = [
  [
    /video\s*game|game\s*(?:music|ost|soundtrack)|ゲーム|电子游戏|游戏音乐|游戏原声/i,
    '电子游戏音乐',
  ],
  [/anime\s*idol|school\s*idol|二次元偶像|学园偶像|声优偶像/i, '二次元偶像'],
  [/vocaloid|ボーカロイド|ボカロ|术力口/i, 'Vocaloid'],
  [/anime|animation|acg|アニメ|动漫|二次元|动画/i, '二次元音乐'],
  [/city\s*pop|シティポップ|城市流行/i, 'City Pop'],
  [/j[- ]?rock|japanese\s*rock|日语摇滚|日本摇滚|日系摇滚/i, 'J-Rock'],
  [/j[- ]?pop|japanese\s*pop|邦楽|日语流行|日本流行|日系流行/i, 'J-Pop'],
  [/k[- ]?pop|korean\s*pop|韩语流行|韩国流行/i, 'K-Pop'],
  [/cantopop|粤语流行/i, '粤语流行'],
  [/mandopop|c[- ]?pop|国语流行|华语流行/i, '国语流行'],
  [/western\s*pop|欧美流行/i, '欧美流行'],
  [/film|movie|tv\s*soundtrack|影视原声|电影原声|电视原声/i, '影视原声'],
  [/soundtrack|\bost\b|サントラ|サウンドトラック|原声/i, '原声音乐'],
  [/hip[- ]?hop|\brap\b|ヒップホップ|嘻哈|说唱/i, '嘻哈 / 说唱'],
  [/r&b|soul|节奏布鲁斯|灵魂乐/i, 'R&B'],
  [/metal|メタル|金属/i, '金属'],
  [/rock|alternative|ロック|摇滚|另类/i, '摇滚'],
  [/electronic|\bedm\b|dance|house|techno|エレクトロ|电子|舞曲|电音/i, '电子'],
  [/jazz|bossa\s*nova|ジャズ|爵士/i, '爵士'],
  [/classical|クラシック|古典/i, '古典'],
  [/folk|acoustic|フォーク|民谣/i, '民谣'],
  [/ambient|instrumental|easy listening|インスト|纯音乐|轻音乐|器乐/i, '纯音乐'],
  [/\bpop\b|ポップス|ポップ|流行/i, '流行'],
];

export function normalizeGenre(raw: string | undefined): string {
  const trimmed = raw?.normalize('NFKC').trim() ?? '';
  if (!trimmed) return '';
  for (const [pattern, canonical] of GENRE_RULES) {
    if (pattern.test(trimmed)) return canonical;
  }
  return trimmed;
}
const artistOf = (song: SongMetadata) => song.online?.artists?.[0]?.name || song.artist || '';
export const artistKey = (song: SongMetadata) => normalize(artistOf(song));
/** Spreads the lead artist's songs over about 30% of an artist station. */
export function interleaveLead(lead: SongMetadata[], guests: SongMetadata[], limit: number) {
  const songs: SongMetadata[] = [];
  let own = 0,
    guest = 0;
  while (songs.length < limit && (own < lead.length || guest < guests.length)) {
    if (guest === guests.length || (own < lead.length && own < Math.ceil((songs.length + 1) * 0.3)))
      songs.push(lead[own++]);
    else songs.push(guests[guest++]);
  }
  return songs;
}
const albumKey = (song: SongMetadata) =>
  albumIdentity(
    song.album || '',
    song.album_artist || song.artist || '',
    song.album_artist ? undefined : song.online?.artists,
  );
// Discovery should also recognise the same release with different credits or subtitles.
export function discoveryKeys(song: SongMetadata) {
  const artist = artistKey(song);
  const album = normalize(song.album || '').replace(/\s+-\s+(single|ep)$/, '');
  const keys: string[] = [];
  if (song.online?.album_id) keys.push('id:' + song.online.provider + '/' + song.online.album_id);
  if (artist && album) keys.push('album:' + artist + '\n' + album);
  if (album) keys.push('credit:' + albumKey(song));
  if (artist && song.title) keys.push('track:' + artist + '\n' + normalize(song.title));
  return keys;
}

/** Marking an artist counts as much as liking two of their songs, the bar for a core artist. */
const LOVED_ARTIST_AFFINITY = 8;

function group<T, K>(items: T[], key: (item: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const id = key(item);
    const list = groups.get(id);
    if (list) list.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}

// Stable within a day. Manual refresh changes the tie-breaker without discarding preferences.
function jitter(path: string, round: number) {
  let hash = round;
  for (const c of path) hash = Math.imul(hash ^ c.charCodeAt(0), 16777619);
  hash = Math.imul(hash ^ (hash >>> 16), 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

export function recommend(
  profile: Profile,
  extra: SongMetadata[],
  disliked: SongMetadata[],
  now: number,
  round: number,
  saved: ReadonlySet<string> = new Set(),
  relatedArtists: [string, string][] = [],
  genreHints: ReadonlyMap<string, string> = new Map(),
  options: RecommendOptions = {},
) {
  const weights = options.weights ?? DEFAULT_RANKING_WEIGHTS;
  const signalsByPath = new Map<string, RetrievalHit[]>();
  for (const hit of options.signals ?? []) {
    const list = signalsByPath.get(hit.path);
    if (list) list.push(hit);
    else signalsByPath.set(hit.path, [hit]);
  }
  const recording = recordingIndex([
    ...profile.songs,
    ...extra,
    ...disliked,
    ...Object.values(options.moodPools ?? {}).flatMap((pool) => pool.songs),
  ]);
  const blocked = new Set(disliked.map(recording));
  const paths = new Set(disliked.map((s) => s.path));
  const history = group(profile.listens, (l) => l.song_id);
  const ignored = new Map(
    profile.ignored?.map(({ target, misses }) => [target, Math.min(2, (misses - 2) * 0.5)]),
  );
  const lists = group(profile.members, (m) => m.song_id);
  const items = [...profile.songs, ...extra].filter(
    (s) =>
      s.path &&
      !paths.has(s.path) &&
      !blocked.has(recording(s)) &&
      !(s.online?.id && !s.artist && !s.duration),
  );
  // Keep the registered ID for history, and any album tags supplied by the catalogue.
  const byPath = new Map<string, SongMetadata>();
  for (const song of items) {
    const existing = byPath.get(song.path!);
    if (!existing) byPath.set(song.path!, song);
    else if (song.genre || song.year)
      byPath.set(song.path!, {
        ...existing,
        genre: existing.genre || song.genre,
        year: existing.year || song.year,
      });
  }
  const familiarKeys = new Set<string>();
  const albumGenres = new Map<string, Set<string>>();
  const artistGenres = new Map<string, Set<string>>();
  function noteGenre(index: Map<string, Set<string>>, key: string, value: string) {
    if (!key) return;
    const tags = index.get(key) ?? new Set<string>();
    tags.add(value);
    index.set(key, tags);
  }
  for (const song of byPath.values()) {
    const genre =
      normalizeGenre(song.genre) ||
      normalizeGenre(genreHints.get(song.path!)) ||
      normalizeGenre(options.playlistGenres?.get(song.path!));
    if (!genre) continue;
    const aKey = artistKey(song);
    if (song.online && song.online.provider !== 'kugou') continue;
    if (song.album) noteGenre(albumGenres, albumKey(song), genre);
    noteGenre(artistGenres, aKey, genre);
  }
  function uniqueGenre(tags?: Set<string>) {
    return tags?.size === 1 ? [...tags][0] : '';
  }
  const tracks = Array.from(group([...byPath.values()], recording).values(), (copies) => {
    const song =
      copies.find((s) => !s.online) ??
      copies.find((s) => s.online?.provider === options.preferredProvider) ??
      copies[0];
    const tag = (s: SongMetadata) =>
      normalizeGenre(genreHints.get(s.path!)) || normalizeGenre(s.genre);
    const directGenre =
      tag(song) ||
      uniqueGenre(
        new Set(
          copies
            .filter((copy) => copy.album && albumKey(copy) === albumKey(song))
            .map(tag)
            .filter(Boolean),
        ),
      );
    const years = new Map<string, number>();
    const playlists = new Set<number>();
    let last = 0,
      plays = 0,
      skips = 0,
      recent = 0,
      longTerm = 0,
      completed = 0,
      listenedSec = 0;
    const ids = new Set(copies.map((s) => s.id));
    for (const id of ids) {
      if (id === undefined) continue;
      for (const entry of lists.get(id) ?? []) playlists.add(entry.playlist_id);
      for (const l of history.get(id) ?? []) {
        if (l.plays) last = Math.max(last, l.last);
        plays += l.plays;
        skips += l.skip_weight;
        recent += l.recent;
        longTerm += l.long_term;
        completed += l.completed;
        listenedSec += l.listened_ms / 1000;
        if (l.plays) years.set(l.year, (years.get(l.year) ?? 0) + l.plays);
      }
    }

    const age = Math.max(0, now - last) / 86400000;
    const inPlaylist = copies.some((s) => saved.has(s.path!));
    const favorite = copies.some((s) => s.is_favorite);
    if (last || plays || skips >= 0.05 || favorite || inPlaylist || playlists.size) {
      for (const copy of copies) for (const key of discoveryKeys(copy)) familiarKeys.add(key);
    }
    const hits: RetrievalHit[] = [];
    for (const copy of copies) {
      if (!copy.path) continue;
      const copyHits = signalsByPath.get(copy.path);
      if (copyHits) hits.push(...copyHits);
    }
    const { rrf, consensus, primarySource } = computeRrfScore(hits);
    const shortTerm = Math.log1p(recent);
    // A skip is weaker evidence of dislike after counted listens. Keep the raw decayed
    // skips for repeated rejections in replay mixes and the separate radio cooldown.
    const skipPenalty = 2 * Math.log1p(skips / (1 + plays));
    // A listen on one provider also protects the other copies of this recording.
    const exposurePenalty =
      last && age <= 14 ? 0 : Math.max(...copies.map((copy) => ignored.get(copy.path!) ?? 0));
    const affinity =
      (favorite ? 4 : 0) +
      Math.log1p(playlists.size + Number(inPlaylist)) +
      Math.log1p(longTerm) +
      shortTerm -
      skipPenalty;
    const isUnheard = !last && !inPlaylist && !playlists.size && !favorite;
    const features: FeatureVector = {
      graphPpr: 0,
      rrf,
      consensus,
      artistAffinity: 0,
      shortTerm: 0,
      genreMatch: 0,
      novelty: isUnheard ? 1 : !last ? 0.45 : 0,
      exploreBonus:
        isUnheard &&
        hits.some(
          (h) =>
            h.channel === 'similar_song' ||
            h.channel === 'similar_artist' ||
            h.channel === 'playlist_cooccurrence',
        )
          ? 1
          : 0,
    };
    return {
      song,
      inPlaylist,
      favorite,
      years,
      playlists,
      hits,
      source: primarySource === 'library' && song.online ? song.online.provider : primarySource,
      features,
      shortTerm,
      artist: artistKey(song),
      genre:
        directGenre ||
        normalizeGenre(options.playlistGenres?.get(song.path!)) ||
        (song.online?.provider === 'kugou'
          ? uniqueGenre(albumGenres.get(albumKey(song))) ||
            uniqueGenre(artistGenres.get(artistKey(song)))
          : ''),
      album: albumKey(song),
      plays,
      completed,
      listenedSec,
      last,
      affinity,
      skips,
      variation: jitter(song.path!, round + 1),
      score:
        jitter(song.path!, round) * 1.5 - 3 * Math.exp(-age / 2) - skipPenalty - exposurePenalty,
    };
  });
  type Track = (typeof tracks)[number];
  const lovedArtists = new Set(options.lovedArtists?.map(normalize).filter(Boolean));
  const strengths = (
    key: (t: Track) => string | number[],
    valueOf: (t: Track) => number,
    initial?: Iterable<[string, number]>,
  ) => {
    const scores = new Map<string | number, number>(initial);
    for (const t of tracks) {
      const value = key(t);
      const w = valueOf(t);
      for (const k of typeof value === 'string' ? [value] : value)
        if (k && w > 0) scores.set(k, (scores.get(k) ?? 0) + w);
    }
    return (k: string | number) => Math.log1p(scores.get(k) ?? 0);
  };
  const artist = strengths(
      (t) => t.artist,
      (t) => t.affinity,
      Array.from(lovedArtists, (name) => [name, LOVED_ARTIST_AFFINITY]),
    ),
    artistShort = strengths(
      (t) => t.artist,
      (t) => t.shortTerm,
    ),
    genre = strengths(
      (t) => t.genre,
      (t) => t.affinity,
    ),
    playlist = strengths(
      (t) => [...t.playlists],
      (t) => t.affinity,
    );
  // Build local co-occurrence graph (artists <-> tracks <-> external playlists) and run Personalized PageRank.
  const recByPath = new Map<string, string>();
  const trackRec = new Map<Track, string>();
  const localPlaylistSize = new Map<number, number>();
  for (const t of tracks) {
    const rec = recording(t.song) ?? t.song.path ?? '';
    trackRec.set(t, rec);
    if (t.song.path) recByPath.set(t.song.path, rec);
    for (const pid of t.playlists)
      localPlaylistSize.set(pid, (localPlaylistSize.get(pid) ?? 0) + 1);
  }
  const graphEdges: GraphEdgeInput[] = [];
  const graphSeeds = new Map<string, number>(
    Array.from(lovedArtists, (name) => [`a:${name}`, LOVED_ARTIST_AFFINITY * 0.8]),
  );
  for (const [src, dst] of relatedArtists) {
    if (src && dst && src !== dst)
      graphEdges.push({ from: `a:${src}`, to: `a:${dst}`, weight: 1.8 });
  }
  for (const t of tracks) {
    const rec = trackRec.get(t)!;
    const tNode = `t:${rec}`;
    if (t.artist) graphEdges.push({ from: tNode, to: `a:${t.artist}`, weight: 1.0 });
    for (const guest of t.song.online?.artists ?? []) {
      const gName = normalize(guest.name);
      if (gName && gName !== t.artist)
        graphEdges.push({ from: tNode, to: `a:${gName}`, weight: 0.7 });
    }
    for (const pid of t.playlists) {
      if ((localPlaylistSize.get(pid) ?? 0) <= 80)
        graphEdges.push({ from: tNode, to: `lp:${pid}`, weight: 0.6 });
    }
    for (const hit of t.hits) {
      if (hit.channel === 'similar_song' && hit.seedTrack) {
        const seedRec = recByPath.get(hit.seedTrack);
        if (seedRec)
          graphEdges.push({
            from: `t:${seedRec}`,
            to: tNode,
            weight: 2.2 / Math.log2(Math.max(1, hit.rank) + 2),
          });
      } else if (hit.channel === 'similar_artist' && hit.seedArtist && t.artist) {
        graphEdges.push({
          from: `a:${hit.seedArtist}`,
          to: `a:${t.artist}`,
          weight: 2.0 / Math.log2(Math.max(1, hit.rank) + 2),
        });
      } else if (hit.channel === 'playlist_cooccurrence' && hit.playlistId) {
        const pNode = `p:${hit.playlistId}`;
        graphEdges.push({ from: pNode, to: tNode, weight: 1.2 });
        if (hit.seedTrack) {
          const seedRec = recByPath.get(hit.seedTrack);
          if (seedRec) graphEdges.push({ from: pNode, to: `t:${seedRec}`, weight: 1.5 });
        }
      }
    }
    if (t.affinity > 0) {
      const seedWeight = t.affinity + t.shortTerm;
      graphSeeds.set(tNode, (graphSeeds.get(tNode) ?? 0) + seedWeight);
      if (t.artist)
        graphSeeds.set(`a:${t.artist}`, (graphSeeds.get(`a:${t.artist}`) ?? 0) + seedWeight * 0.8);
    }
  }
  const ppr = runPersonalizedPageRank(graphEdges, graphSeeds, { alpha: 0.25, iterations: 12 });

  // X-style negative feedback fatigue: softly suppress other unplayed tracks from disliked/skipped artists.
  const fatiguedArtists = new Set<string>();
  for (const s of disliked) {
    const name = artistKey(s);
    if (name) fatiguedArtists.add(name);
  }
  for (const t of tracks) {
    if (t.artist && t.skips >= 2 && t.plays === 0 && !t.favorite) fatiguedArtists.add(t.artist);
  }

  for (const t of tracks) {
    const rec = trackRec.get(t)!;
    const tPpr = ppr.score(`t:${rec}`);
    const aPpr = t.artist ? ppr.score(`a:${t.artist}`) : 0;
    t.features.graphPpr = Math.max(tPpr, aPpr * 0.85);
    t.features.artistAffinity = artist(t.artist);
    t.features.shortTerm = artistShort(t.artist);
    t.features.genreMatch = genre(t.genre);
    const fatiguePenalty = t.artist && fatiguedArtists.has(t.artist) && t.affinity <= 0 ? 1.5 : 0;
    t.score +=
      scoreFeatures(t.features, weights) +
      Math.max(0, ...[...t.playlists].map(playlist)) * 0.4 +
      0.35 * t.affinity -
      fatiguePenalty;
  }
  const ranked = tracks
    .filter((t) => t.skips < 2 || t.affinity > 0)
    .sort((a, b) => b.score - a.score);
  // Synthetic album representatives (online.id === '') only belong in album shelves, not song mixes.
  const playableRanked = ranked.filter((t) => !t.song.online || !!t.song.online.id);
  const seeds = playableRanked
    .filter((t) => t.affinity > 0)
    .sort((a, b) => b.affinity - a.affinity);
  const artists = [
    ...group(
      // A loved artist may only have songs the user has not played yet.
      [
        ...seeds,
        ...playableRanked.filter((t) => t.affinity <= 0 && lovedArtists.has(t.artist)),
      ].filter((t) => t.artist),
      (t) => t.artist,
    ).values(),
  ]
    .sort((a, b) => artist(b[0].artist) - artist(a[0].artist))
    .slice(0, 50)
    .map((g) => g[0]);
  const releaseArtists = new Set(lovedArtists);
  const playlistArtists = new Set<string>();
  const heardArtists = new Set<string>();
  const artistEngagement = new Map<
    string,
    {
      plays: number;
      completed: number;
      listenedSec: number;
      skips: number;
      favorites: number;
      engagedSongs: number;
      playlistTracks: number;
    }
  >();
  for (const t of tracks) {
    if (!t.plays && !t.skips && !t.favorite && !t.playlists.size) continue;
    const credits = t.song.online?.artists?.map((a) => normalize(a.name)) ?? [];
    for (const name of new Set([t.artist, ...credits])) {
      if (!name) continue;
      const stats = artistEngagement.get(name) ?? {
        plays: 0,
        completed: 0,
        listenedSec: 0,
        skips: 0,
        favorites: 0,
        engagedSongs: 0,
        playlistTracks: 0,
      };
      stats.plays += t.plays;
      stats.completed += t.completed;
      stats.listenedSec += t.listenedSec;
      stats.skips += t.skips;
      if (t.favorite) stats.favorites += 1;
      if (t.plays > 0 || t.favorite) stats.engagedSongs += 1;
      if (t.playlists.size) stats.playlistTracks += 1;
      artistEngagement.set(name, stats);
    }
  }
  // Require real breadth & depth once history is established:
  // >=2 distinct heard/favorited songs by the artist AND (>=5 min listened with >=3 completions
  // or >=6 valid listens with >=1 completion), or >=2 explicitly favorited songs.
  const meetsArtistBar = (s: {
    plays: number;
    completed: number;
    listenedSec: number;
    skips: number;
    favorites: number;
    engagedSongs: number;
  }) =>
    s.favorites >= 2 ||
    (s.engagedSongs >= 2 &&
      s.skips <= s.plays &&
      s.listenedSec >= 300 &&
      (s.completed >= 3 || (s.plays >= 6 && s.completed >= 1)));
  const hasEstablishedHistory = [...artistEngagement.values()].some(meetsArtistBar);
  for (const [name, stats] of artistEngagement) {
    const qualified = hasEstablishedHistory
      ? meetsArtistBar(stats)
      : stats.favorites > 0 || stats.plays >= 1;
    if (qualified) releaseArtists.add(name);
    if (stats.plays > 0 && qualified) heardArtists.add(name);
    if (stats.playlistTracks >= (hasEstablishedHistory ? 5 : 1)) playlistArtists.add(name);
  }
  const orderedArtists = [...releaseArtists].sort((a, b) => artist(b) - artist(a));
  const collaborators = new Map<string, Set<string>>();
  function credit(source: string, target: string) {
    if (!source || !target || source === target) return;
    const guests = collaborators.get(source) ?? new Set<string>();
    guests.add(target);
    collaborators.set(source, guests);
  }
  for (const [source, target] of relatedArtists) {
    credit(source, target);
    credit(target, source);
  }
  for (const song of byPath.values()) {
    const lead = artistKey(song);
    for (const guest of song.online?.artists ?? []) {
      const name = normalize(guest.name);
      credit(lead, name);
      credit(name, lead);
    }
  }
  const preferredLists = new Map<number, Set<string>>();
  for (const t of seeds) {
    if (!releaseArtists.has(t.artist)) continue;
    for (const id of t.playlists) {
      const names = preferredLists.get(id) ?? new Set<string>();
      if (names.size < 6) names.add(t.artist);
      preferredLists.set(id, names);
    }
  }
  const discoveryArtists = [
    ...new Set(
      ranked
        .filter(
          (t) =>
            t.artist &&
            !releaseArtists.has(t.artist) &&
            (genre(t.genre) > 0 || [...t.playlists].some((id) => preferredLists.has(id))),
        )
        .map((t) => t.artist),
    ),
  ].slice(0, 12);
  // MMR diversification across artists, albums, genres and retrieval channels.
  function mix(
    recommendation: Recommendation,
    pool: Track[],
    limit = 30,
    lambda = 0.72,
  ): Selection {
    const picked = rerankMMR(
      pool.map((t) => ({
        item: t,
        score: t.score,
        artist: t.artist,
        album: t.album,
        genre: t.genre,
        source: t.source,
      })),
      limit,
      lambda,
    );
    return selection(recommendation, picked);
  }
  function selection(
    recommendation: Recommendation,
    picked: { item: Track; score: number }[],
  ): Selection {
    const meta: Record<string, CandidateMeta> = {};
    for (const entry of picked) {
      const path = entry.item.song.path;
      if (path)
        meta[path] = {
          source: entry.item.source,
          score: Number(entry.score.toFixed(4)),
          features: entry.item.features,
        };
    }
    return {
      recommendation,
      songs: picked.map((x) => x.item.song),
      meta,
    };
  }
  function balancedMix(
    recommendation: Recommendation,
    pool: Track[],
    ratio: number,
    limit = 30,
  ): Selection {
    const freshSelection = mix(
      recommendation,
      pool.filter((t) => !t.last),
      limit,
    );
    const familiarSelection = mix(
      recommendation,
      pool.filter((t) => t.last),
      limit,
    );
    const fresh = freshSelection.songs;
    const familiar = familiarSelection.songs;
    const songs: SongMetadata[] = [];
    const meta: Record<string, CandidateMeta> = {
      ...freshSelection.meta,
      ...familiarSelection.meta,
    };
    let next = 0,
      old = 0;
    while (songs.length < limit && (next < fresh.length || old < familiar.length)) {
      if (
        old === familiar.length ||
        (next < fresh.length && next < Math.round((songs.length + 1) * ratio))
      )
        songs.push(fresh[next++]);
      else songs.push(familiar[old++]);
    }
    return { recommendation, songs, meta };
  }
  const personalMix = mix({ kind: 'personalMix' }, playableRanked);
  const discovery = mix(
    { kind: 'discoveryMix' },
    playableRanked.filter((t) => !t.last && !t.inPlaylist && !t.playlists.size && !t.favorite),
  );
  const favorites = mix(
    { kind: 'favoritesMix' },
    seeds.filter((t) => t.plays || t.favorite),
  );
  const { cooldown } = radioHistory(profile, recording, now);
  // Keep lifetime counts as the ranking signal, but respect current negative feedback.
  const replayPool = tracks
    .filter(
      (t) =>
        t.plays &&
        now - t.last > 30 * 86400000 &&
        // One skip contributes at most 1.5. Repeated rejections outweigh past popularity.
        t.skips <= 1.5 &&
        !cooldown.has(recording(t.song)) &&
        (!t.song.online || t.song.online.id),
    )
    .sort((a, b) => b.plays - a.plays);
  const replayPicks: Track[] = [];
  const overflow: Track[] = [];
  const replayCounts = new Map<string, number>();
  for (const t of replayPool) {
    const count = replayCounts.get(t.artist) ?? 0;
    if (t.artist && count >= 5) {
      overflow.push(t);
      continue;
    }
    replayCounts.set(t.artist, count + 1);
    replayPicks.push(t);
    if (replayPicks.length === 30) break;
  }
  // Small libraries can fill the remaining slots, without letting one artist take all of them.
  if (replayPicks.length < 30 && overflow.length) {
    const remaining = 30 - replayPicks.length;
    replayPicks.push(...interleaveByArtist(overflow, remaining).slice(0, remaining));
  }
  // Spread the largest groups first so repeated songs don't bunch up at the end.
  if (overflow.length) {
    const groups = [...group(replayPicks, (t) => t.artist).values()];
    replayPicks.length = 0;
    while (groups.length) {
      groups.sort((a, b) => b.length - a.length || b[0].plays - a[0].plays);
      const i = groups.length > 1 && groups[0][0].artist === replayPicks.at(-1)?.artist ? 1 : 0;
      replayPicks.push(groups[i].shift()!);
      if (!groups[i].length) groups.splice(i, 1);
    }
  }
  const replay = selection(
    { kind: 'replayMix' },
    replayPicks.map((item) => ({ item, score: item.plays })),
  );
  const radioTracks = playableRanked.filter((t) => !cooldown.has(recording(t.song)));
  const stations: Selection[] = [];
  if (radioTracks.length)
    stations.push(
      balancedMix(
        { kind: 'personalRadio' },
        radioTracks
          .map((t) => ({ ...t, score: t.score + 4 * t.variation }))
          .sort((a, b) => b.score - a.score),
        0.3,
        60,
      ),
    );
  if (discovery.songs.length && seeds.length) {
    const songs = discovery.songs.filter((s) => !cooldown.has(recording(s)));
    if (songs.length)
      stations.push({ ...discovery, songs, recommendation: { kind: 'discoveryRadio' } });
  }
  const artistCovers = options.artistCovers;
  const artistStations: Selection[] = [];
  for (const seed of artists) {
    if (artistStations.length >= 10) break;
    // Strict artist similarity: only real similar_artist/similar_song signals or explicit collaborators.
    // Never pull in unrelated artists just because they share a broad genre (e.g. Pop) or mixed playlist.
    const cover = artistCovers?.get(seed.artist);
    if (!cover) continue;
    const related = radioTracks
      .filter(
        (t) =>
          t.artist === seed.artist ||
          collaborators.get(seed.artist)?.has(t.artist) ||
          t.hits.some(
            (h) =>
              h.seedArtist === seed.artist &&
              (h.channel === 'similar_artist' || h.channel === 'similar_song'),
          ),
      )
      .map((t) => {
        const directSimilar = t.hits.some(
          (h) =>
            h.seedArtist === seed.artist &&
            (h.channel === 'similar_artist' || h.channel === 'similar_song'),
        );
        return directSimilar ? { ...t, score: t.score + 2.4 } : t;
      });
    const leadTracks = related.filter((t) => t.artist === seed.artist);
    if (!leadTracks.length) continue;
    const portraits = new Map([[seed.artist, cover]]);
    const required = [leadTracks[0].song];
    for (const t of related) {
      const portrait = artistCovers?.get(t.artist);
      if (!t.artist || !portrait || [...portraits.values()].includes(portrait)) continue;
      portraits.set(t.artist, portrait);
      required.push(t.song);
      if (portraits.size === 3) break;
    }
    if (portraits.size !== 3) continue;
    const recommendation: Recommendation = {
      kind: 'artistRadio',
      artist: seed.artist,
      name: artistOf(seed.song),
    };
    const isFresh = (t: Track) => !t.last && !t.inPlaylist && !t.playlists.size && !t.favorite;
    // The portraits only represent the station: they lead the other guests slightly, and every
    // guest is capped while there are enough artists to fill the station.
    const guests = related
      .filter((t) => t.artist && t.artist !== seed.artist)
      .map((t) => (portraits.has(t.artist) ? { ...t, score: t.score + 1 } : t))
      .sort((a, b) => Number(isFresh(b)) - Number(isFresh(a)));
    const counts = new Map<string, number>();
    const preferred: Track[] = [];
    const familiar: Track[] = [];
    const overflow: Track[] = [];
    for (const t of guests) {
      const count = counts.get(t.artist) ?? 0;
      counts.set(t.artist, count + 1);
      const portrait = portraits.has(t.artist);
      if (count >= (portrait ? 4 : 3)) overflow.push(t);
      else (portrait || isFresh(t) ? preferred : familiar).push(t);
    }
    const leadMix = mix(recommendation, leadTracks);
    const guestMixes = [preferred, familiar, overflow].map((pool) => mix(recommendation, pool));
    const stationMix = {
      recommendation,
      songs: interleaveLead(
        leadMix.songs,
        guestMixes.flatMap((m) => m.songs),
        30,
      ),
      meta: Object.assign({}, leadMix.meta, ...guestMixes.map((m) => m.meta)) as Record<
        string,
        CandidateMeta
      >,
    };
    // Reserve a slot for each portrait even when one artist dominates the ranking.
    const missing = required.filter(
      (song) => !stationMix.songs.some((s) => artistKey(s) === artistKey(song)),
    );
    for (const song of missing) {
      if (stationMix.songs.length >= 30) {
        const i = stationMix.songs.findLastIndex((s) =>
          stationMix.songs.some((other) => other !== s && artistKey(other) === artistKey(s)),
        );
        stationMix.songs.splice(i, 1);
      }
      stationMix.songs.push(song);
    }
    artistStations.push({
      ...stationMix,
      lead: { key: seed.artist, name: artistOf(seed.song) },
      portraits: [...portraits.values()],
    });
  }
  // Top Mixes: partition the user's co-occurrence graph into up to 10 distinct
  // taste communities without relying on noisy external genre tags, using the lead artist's
  // portrait as the mix cover.
  const coreArtistWeights = new Map<string, number>();
  for (const name of releaseArtists) {
    const w = artist(name);
    if (w > 0) coreArtistWeights.set(name, w);
  }
  const tasteCommunities = clusterTasteCommunities(graphEdges, coreArtistWeights, 10);
  const dailyMixes: Selection[] = [];
  const usedMixLeads = new Set<string>();
  for (const community of tasteCommunities) {
    const memberSet = new Set(community);
    const clusterPool = playableRanked.filter(
      (t) =>
        memberSet.has(t.artist) || t.hits.some((h) => h.seedArtist && memberSet.has(h.seedArtist)),
    );
    if (clusterPool.length < 6) continue;
    const leadKey =
      community.find((name) => clusterPool.some((t) => t.artist === name)) ?? clusterPool[0].artist;
    const leadTrack = clusterPool.find((t) => t.artist === leadKey) ?? clusterPool[0];
    const leadName = artistOf(leadTrack.song) || leadKey;
    const recommendation: Recommendation = usedMixLeads.has(leadKey)
      ? { kind: 'numberedMix', number: dailyMixes.length + 1 }
      : { kind: 'artistMix', artist: leadKey, name: leadName };
    usedMixLeads.add(leadKey);
    const cover = artistCovers?.get(leadKey);
    dailyMixes.push({
      ...balancedMix(recommendation, clusterPool, 0.55, 30),
      lead: {
        key: leadKey,
        name: leadName,
        provider: leadTrack.song.online?.provider,
        id: leadTrack.song.online?.artists?.[0]?.id,
      },
      ...(cover ? { cover } : {}),
    });
  }
  const energyHint = (song: SongMetadata, energy: 'low' | 'mid' | 'high') => {
    const gain = song.online?.volume?.gain;
    if (gain === undefined || !Number.isFinite(gain) || energy === 'mid') return 0;
    if (energy === 'high') return gain <= -7.5 ? 0.45 : gain >= -4.5 ? -0.35 : 0;
    return gain >= -4.5 ? 0.45 : gain <= -7.5 ? -0.35 : 0;
  };
  const rankedByRecording = new Map(playableRanked.map((t) => [recording(t.song), t]));
  const moods: Selection[] = [];
  for (const spec of MOOD_SPECS) {
    const recalled = options.moodPools?.[spec.id];
    const consensusMap = recalled?.consensus ?? {};
    const poolByRec = new Map<string, Track>();
    for (const t of playableRanked) {
      const regexHit = spec.pattern.test(t.genre);
      const consensus = (t.song.path ? consensusMap[t.song.path] : 0) ?? 0;
      if (!regexHit && !consensus) continue;
      const rec = recording(t.song) ?? t.song.path;
      if (!rec) continue;
      const boost =
        (regexHit ? 0.8 : 0) + Math.min(2.2, consensus * 0.9) + energyHint(t.song, spec.energy);
      const candidate = { ...t, score: t.score + boost };
      const existing = poolByRec.get(rec);
      if (!existing || candidate.score > existing.score) poolByRec.set(rec, candidate);
    }
    for (const song of recalled?.songs ?? []) {
      if (!song.path || paths.has(song.path)) continue;
      const rec = recording(song) ?? song.path;
      if (blocked.has(rec) || poolByRec.has(rec)) continue;
      const existing = rankedByRecording.get(rec);
      if (existing) {
        poolByRec.set(rec, existing);
        continue;
      }
      const artistName = artistKey(song);
      const consensus = consensusMap[song.path] ?? 1;
      const artistAff = artist(artistName);
      const relatedBoost = collaborators.has(artistName) ? 1.4 : 0;
      const score =
        1.6 +
        Math.min(2.4, (consensus - 1) * 0.95) +
        Math.min(2.5, artistAff * 0.8) +
        relatedBoost +
        energyHint(song, spec.energy) -
        (ignored.get(song.path) ?? 0);
      const isFamiliar = discoveryKeys(song).some((k) => familiarKeys.has(k));
      poolByRec.set(rec, {
        song,
        inPlaylist: false,
        favorite: false,
        years: new Map(),
        playlists: new Set(),
        hits: [],
        source: `mood:${song.online?.provider ?? 'local'}`,
        features: {
          graphPpr: 0,
          rrf: Math.min(1, consensus / 3),
          consensus: Math.min(1, consensus / 3),
          artistAffinity: Math.min(1, artistAff / 5),
          shortTerm: 0,
          genreMatch: 0.6,
          novelty: isFamiliar ? 0 : 1,
          exploreBonus: isFamiliar ? 0 : 1,
        },
        shortTerm: 0,
        genre: normalizeGenre(song.genre),
        artist: artistName,
        album: albumKey(song),
        plays: isFamiliar ? 1 : 0,
        completed: 0,
        listenedSec: 0,
        affinity: 0,
        skips: 0,
        last: isFamiliar ? now - 7 * 86400000 : 0,
        variation: jitter(song.path, round + 1),
        score,
      });
    }
    if (poolByRec.size >= 3)
      moods.push(balancedMix({ kind: 'mood', mood: spec.id }, [...poolByRec.values()], 0.7, 30));
  }
  const mixes = [discovery, favorites, personalMix, replay, ...moods].filter((m) => m.songs.length);
  const albumGroups = [
    ...group(
      ranked.filter((t) => t.song.album && (!t.song.online || t.song.online.album_id)),
      (t) => t.album,
    ).values(),
  ];
  const representative = (group: Track[]) => group.find((t) => t.genre) ?? group[0];
  const albums = albumGroups.map(representative);
  // Track numbers restart on each disc. Duplicate files cannot fill a missing slot.
  const completeness = new Map<string, number>();
  for (const [album, songs] of group(
    profile.songs.filter((s) => !s.online && s.album),
    albumKey,
  )) {
    const discs = group(songs, (s) => s.disc_number || 1);
    const expected = Math.max(1, ...songs.map((s) => s.disc_total || s.disc_number || 1));
    let status = discs.size < expected ? -1 : 1;
    for (const tracks of discs.values()) {
      const total = Math.max(...tracks.map((t) => t.track_total || 0));
      const numbers = new Set(
        tracks.map((t) => t.track_number).filter((n) => n && n > 0 && n <= total),
      );
      if (total && numbers.size < total) status = -1;
      else if (!total && status > 0) status = 0;
    }
    completeness.set(album, status);
  }
  type AlbumShelf = Selection & {
    category: 'similar' | 'recommended' | 'liked_albums' | 'decade';
    anchor?: SongMetadata;
  };
  const shelves: AlbumShelf[] = [];
  const addAlbums = (
    category: AlbumShelf['category'],
    recommendation: Recommendation,
    pool: Pick<Track, 'song'>[],
    anchor?: SongMetadata,
  ) => {
    const songs = pool.slice(0, 60).map((t) => t.song);
    if (
      songs.length >= 2 &&
      !shelves.some(
        (s) => s.songs.length === songs.length && s.songs.every((song) => songs.includes(song)),
      )
    )
      shelves.push({ category, recommendation, songs, anchor });
  };
  // A different track on a familiar album must not bring that album back into the shelf.
  const familiarAlbums = new Set<string>();
  for (const t of tracks)
    if (discoveryKeys(t.song).some((key) => familiarKeys.has(key))) familiarAlbums.add(t.album);
  const unseen = albums.filter((t) => !familiarAlbums.has(t.album));
  // Browse and radio may use broad affinity. An album match needs evidence tied to this release.
  function similarity(anchor: Track, t: Track) {
    if (!anchor.artist || !t.artist || t.album === anchor.album) return 0;
    const sameArtist = anchor.artist === t.artist;
    const sharedCredit =
      !sameArtist &&
      (anchor.song.online?.artists?.some((a) => normalize(a.name) === t.artist) ||
        t.song.online?.artists?.some((a) => normalize(a.name) === anchor.artist));
    const sameGenre = !!anchor.genre && normalize(anchor.genre) === normalize(t.genre);
    const collaborator = collaborators.get(anchor.artist)?.has(t.artist);
    const sameEra =
      anchor.song.year && t.song.year && Math.abs(anchor.song.year - t.song.year) <= 5;
    // Broad genres and a shared playlist are not enough to identify similar releases.
    if (!sameArtist && !sharedCredit && !collaborator) return 0;
    if (!sharedCredit && anchor.genre && t.genre && !sameGenre) return 0;
    return (
      (sharedCredit ? 8 : 0) +
      (sameArtist ? 3 : 0) +
      (collaborator ? 6 : 0) +
      (sameGenre ? 4 : 0) +
      (sameEra ? 1 : 0) +
      (!heardArtists.has(t.artist) ? 2 : 0)
    );
  }
  function interleaveByArtist<T extends Track>(items: T[], maxPerArtist = 2): T[] {
    const groups = [...group(items, (t) => t.artist).values()];
    const result: T[] = [];
    for (let roundIdx = 0; roundIdx < maxPerArtist; roundIdx++) {
      for (const bucket of groups) {
        if (bucket[roundIdx]) result.push(bucket[roundIdx]);
      }
    }
    // Only backfill beyond maxPerArtist when total distinct albums are scarce.
    if (result.length < 6) {
      for (let roundIdx = maxPerArtist; result.length < 12; roundIdx++) {
        let added = false;
        for (const bucket of groups) {
          if (bucket[roundIdx]) {
            result.push(bucket[roundIdx]);
            added = true;
          }
        }
        if (!added) break;
      }
    }
    return result;
  }
  const shown = new Set<string>();
  function unseenAlbums(anchor: Track) {
    const matches = unseen
      .filter((t) => !shown.has(t.album))
      .map((t) => ({ t, score: similarity(anchor, t) }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((item) => item.t);
    return interleaveByArtist(matches, 2);
  }
  const anchors = new Set<string>();
  for (const anchor of seeds) {
    if (!anchor.song.album || anchors.has(anchor.song.album) || (!anchor.plays && !anchor.favorite))
      continue;
    anchors.add(anchor.song.album);
    const matches = unseenAlbums(anchor);
    if (matches.length >= 2) {
      addAlbums(
        'similar',
        { kind: 'similarAlbums', album: anchor.song.album },
        matches,
        anchor.song,
      );
      for (const t of matches.slice(0, 12)) shown.add(t.album);
    }
    if (anchors.size === 4) break;
  }
  function prioritizeFreshAlbums<T extends Track>(pool: T[]): T[] {
    const fresh = interleaveByArtist(
      pool.filter((t) => !familiarAlbums.has(t.album)),
      2,
    );
    const familiar = interleaveByArtist(
      pool.filter((t) => familiarAlbums.has(t.album)),
      2,
    );
    return fresh.concat(familiar.slice(0, Math.ceil(fresh.length / 5)));
  }
  const yearNow = new Date(now).getFullYear();
  const decadeOf = (t: Track) =>
    t.song.year && t.song.year >= 1900 && t.song.year <= yearNow
      ? Math.floor(t.song.year / 10) * 10
      : 0;
  const decadeAffinity = new Map<number, number>();
  for (const t of tracks) {
    const d = decadeOf(t);
    if (d && t.affinity > 0) decadeAffinity.set(d, (decadeAffinity.get(d) ?? 0) + t.affinity);
  }
  const decades = [
    ...group(
      albums.filter((t) => decadeOf(t) > 0),
      decadeOf,
    ),
  ]
    .filter(([, pool]) => pool.length >= 3)
    .sort(([a, poolA], [b, poolB]) => {
      const prefDiff = (decadeAffinity.get(b) ?? 0) - (decadeAffinity.get(a) ?? 0);
      if (prefDiff !== 0) return prefDiff;
      const freshDiff =
        poolB.filter((t) => !familiarAlbums.has(t.album)).length -
        poolA.filter((t) => !familiarAlbums.has(t.album)).length;
      return freshDiff || poolB.length - poolA.length;
    });
  for (const [decade, pool] of decades.slice(0, 2)) {
    addAlbums('decade', { kind: 'decadeAlbums', decade }, prioritizeFreshAlbums(pool));
  }
  // Map album keys to preferred online album editions (always full tracklists) for completeness checks.
  const onlineAlbumRep = new Map<string, SongMetadata>();
  for (const s of byPath.values()) {
    if (!s.online?.album_id || !s.album) continue;
    const key = albumKey(s);
    const existing = onlineAlbumRep.get(key);
    if (!existing || s.online.provider === options.preferredProvider) onlineAlbumRep.set(key, s);
  }
  const completeAlbum = (t: Track): Track | null => {
    const onlineSong = t.song.online?.album_id ? t.song : onlineAlbumRep.get(t.album);
    if (onlineSong) return onlineSong === t.song ? t : { ...t, song: onlineSong };
    return completeness.get(t.album) === 1 ? t : null;
  };
  // "Recommended for today" albums: complete albums mixing ~80% top-ranked unseen
  // albums with ~20% familiar liked/played albums (not just played in the last 2 days).
  const freshRecommended = interleaveByArtist(
    unseen
      .filter((t) => !shown.has(t.album))
      .map(completeAlbum)
      .filter((t): t is Track => t !== null),
    2,
  );
  const familiarRecommended = interleaveByArtist(
    albumGroups
      .filter(
        (group) =>
          familiarAlbums.has(group[0].album) &&
          !shown.has(group[0].album) &&
          group.some((t) => t.favorite || t.plays > 0) &&
          group.every((t) => !t.last || now - t.last > 2 * 86400000),
      )
      .map(representative)
      .map(completeAlbum)
      .filter((t): t is Track => t !== null),
    1,
  );
  const recommendedAlbums: Track[] = [];
  const maxFamiliar = Math.max(1, Math.ceil(freshRecommended.length * 0.25));
  let fi = 0;
  let mi = 0;
  while (
    recommendedAlbums.length < 60 &&
    (fi < freshRecommended.length || (mi < familiarRecommended.length && mi < maxFamiliar))
  ) {
    if (
      mi >= familiarRecommended.length ||
      mi >= maxFamiliar ||
      (fi < freshRecommended.length && fi < Math.round((recommendedAlbums.length + 1) * 0.8))
    ) {
      recommendedAlbums.push(freshRecommended[fi++]);
    } else {
      recommendedAlbums.push(familiarRecommended[mi++]);
    }
  }
  if (recommendedAlbums.length >= 2) {
    shelves.push({
      category: 'recommended',
      recommendation: { kind: 'recommendedAlbums' },
      songs: recommendedAlbums.map((t) => t.song),
    });
  }
  // "Albums featuring songs you like": only complete albums (online editions or
  // confirmed-complete local albums) containing favorited or repeatedly completed tracks.
  const likedAlbumCandidates = interleaveByArtist(
    albumGroups
      .map((g) => {
        const favCount = g.filter((t) => t.favorite).length;
        const completedCount = g.filter((t) => t.completed >= 2 && t.plays >= 2).length;
        if (!favCount && !completedCount) return null;
        const base = g.find((t) => t.favorite) ?? g[0];
        const onlineSong =
          g.find((t) => t.song.online?.album_id)?.song ?? onlineAlbumRep.get(base.album);
        if (!onlineSong && completeness.get(base.album) !== 1) return null;
        const rep = onlineSong ? { ...base, song: onlineSong } : base;
        return { rep, score: favCount * 5 + completedCount * 2 + base.affinity };
      })
      .filter((entry): entry is NonNullable<typeof entry> => entry !== null)
      .sort((a, b) => b.score - a.score)
      .map(({ rep }) => rep),
    2,
  );
  if (likedAlbumCandidates.length >= 2) {
    shelves.push({
      category: 'liked_albums',
      recommendation: { kind: 'likedAlbums' },
      songs: likedAlbumCandidates.slice(0, 30).map((t) => t.song),
    });
  }
  // "More like [Artist]" (pure artist-card shelves): up to 2 shelves anchored on
  // top core artists, surfacing strictly similar artists with circular portraits.
  const similarArtistShelves: (Selection & { anchor: SongMetadata })[] = [];
  const usedSimilarAnchors = new Set<string>();
  for (const seed of artists.slice(0, 6)) {
    if (similarArtistShelves.length >= 2) break;
    if (!seed.artist || usedSimilarAnchors.has(seed.artist)) continue;
    const byArtist = new Map<string, { track: Track; priority: number }>();
    for (const t of playableRanked) {
      if (!t.artist || t.artist === seed.artist) continue;
      const directSimilar = t.hits.some(
        (h) =>
          h.seedArtist === seed.artist &&
          (h.channel === 'similar_artist' || h.channel === 'similar_song'),
      );
      const isCollab = collaborators.get(seed.artist)?.has(t.artist) ?? false;
      if (!directSimilar && !isCollab) continue;
      if (!artistCovers?.get(t.artist)) continue;
      const isUnfamiliar = !releaseArtists.has(t.artist);
      const priority = (isUnfamiliar ? 3 : 0) + (directSimilar ? 2.5 : 1) + t.score;
      const existing = byArtist.get(t.artist);
      if (!existing || priority > existing.priority) byArtist.set(t.artist, { track: t, priority });
    }
    const similarReps = [...byArtist.values()]
      .sort((a, b) => b.priority - a.priority)
      .slice(0, 12)
      .map((entry) => entry.track.song);
    if (similarReps.length >= 3) {
      usedSimilarAnchors.add(seed.artist);
      const anchorCover = artistCovers?.get(seed.artist);
      similarArtistShelves.push({
        recommendation: {
          kind: 'similarArtists',
          artist: seed.artist,
          name: artistOf(seed.song),
        },
        songs: similarReps,
        anchor: seed.song,
        ...(anchorCover ? { cover: anchorCover } : {}),
      });
    }
  }
  const memories = [...new Set(profile.listens.map((l) => l.year))]
    .sort()
    .reverse()
    .map((year): Selection => ({
      recommendation: { kind: 'yearMemory', year },
      songs: ranked
        .filter((t) => t.years.has(year))
        .sort((a, b) => b.years.get(year)! - a.years.get(year)!)
        .slice(0, 50)
        .map((t) => t.song),
    }))
    .filter((m) => m.songs.length);
  const seedTracks = seeds
    .filter(
      (t) =>
        t.song.online?.id &&
        (t.favorite ||
          (hasEstablishedHistory
            ? t.completed >= 2 || (t.plays >= 3 && t.completed >= 1)
            : t.plays >= 1)),
    )
    .sort((a, b) => b.shortTerm + b.affinity - (a.shortTerm + a.affinity))
    .slice(0, 24)
    .map((t) => t.song);
  return {
    ignored,
    releaseArtists: orderedArtists,
    playlistArtists: [...playlistArtists]
      .filter((name) => !releaseArtists.has(name))
      .sort((a, b) => artist(b) - artist(a)),
    discoveryArtists,
    seedTracks,
    personalMix,
    stations: [...stations, ...artistStations],
    artistStations,
    dailyMixes,
    tasteCommunities,
    mixes,
    moods,
    shelves,
    similarArtistShelves,
    memories,
    artists: artists.map((t) => t.song),
  };
}
