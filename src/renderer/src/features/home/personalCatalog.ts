import {
  fetchAllPlaylistTracks,
  onlineMusicService as catalog,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { loadRecommendation } from '@/features/online-music/onlineRecommendationCache';
import {
  MOOD_SPECS,
  normalize,
  normalizeGenre,
  type MoodPool,
  type Profile,
} from '@/features/home/personalRecommendations';
import type { RetrievalChannel, RetrievalHit } from '@/features/home/personalRankingModel';
import { paused, personalRequest } from '@/features/home/personalRequests';
import type {
  MusicProvider,
  OnlineAlbum,
  OnlineAccount,
  OnlineArtistLink,
  OnlinePlaylist,
} from '@shared/music-catalog';
import type { SongMetadata } from '@/types';

export interface Release {
  provider: MusicProvider;
  album: OnlineAlbum;
  date: number;
}

const TASTE_PREFIX: Record<string, string> = {
  二次元音乐: '动漫',
  二次元偶像: '动漫',
  Vocaloid: '日语',
  电子游戏音乐: '游戏',
  'J-Pop': '日语',
  'J-Rock': '日语',
  'City Pop': '日语',
  'K-Pop': '韩语',
  国语流行: '华语',
  粤语流行: '粤语',
  华语流行: '华语',
  欧美流行: '欧美',
};

/**
 * Cross-platform Mood × Taste recall: searches curated mood playlists on every connected platform
 * using the user's primary taste prefix + mood keywords, then merges tracks with consensus counts.
 */
export async function personalMoodRecall(
  accounts: OnlineAccount[],
  styles: string[],
  active: () => boolean,
): Promise<Record<string, MoodPool>> {
  const result: Record<string, MoodPool> = {};
  if (!accounts.length || !active()) return result;

  const primaryTaste = styles.map((s) => TASTE_PREFIX[s]).find(Boolean) ?? '';
  const byMood = new Map<
    string,
    { songs: Map<string, SongMetadata>; consensus: Map<string, number> }
  >();
  for (const spec of MOOD_SPECS) {
    byMood.set(spec.title, { songs: new Map(), consensus: new Map() });
  }

  // Spread moods across connected platforms (preferring QQ/Kugou over NetEase when multiple are
  // logged in) so we stay well below NetEase's strict 405 rate limit and never starve genre loads.
  const nonNetease = accounts.filter((a) => a.provider !== 'netease');
  const pool = nonNetease.length > 0 ? nonNetease : accounts;
  const assignments = new Map<OnlineAccount, (typeof MOOD_SPECS)[number][]>();
  for (const [index, spec] of MOOD_SPECS.entries()) {
    const account = pool[index % pool.length];
    const list = assignments.get(account) ?? [];
    list.push(spec);
    assignments.set(account, list);
  }

  await Promise.all(
    [...assignments.entries()].map(async ([account, specs]) => {
      const { provider } = account;
      const { request, readOptional } = personalReader(account, active, () => {});
      await Promise.all(
        specs.map(async (spec) => {
          if (!active()) return;
          const prefix =
            spec.title === '凝神专注'
              ? primaryTaste === '动漫' || primaryTaste === '游戏'
                ? primaryTaste
                : ''
              : primaryTaste;
          const query = prefix ? `${prefix} ${spec.query}` : spec.query;
          const playlists = await readOptional(
            'mood-playlists/' + query,
            async () => (await request(() => catalog.searchPlaylists(provider, query, 1))).items,
          );
          if (!playlists.length || !active()) return;
          // Prefer curated mood playlists (15–300 tracks) whose title explicitly mentions the mood.
          const focused = [...playlists].sort((a, b) => {
            const score = (pl: OnlinePlaylist) =>
              (spec.playlistMatch.test(pl.name) ? 0 : 2) +
              (pl.count >= 15 && pl.count <= 300 ? 0 : 1);
            return score(a) - score(b);
          });
          const picked = focused[0];
          if (!picked?.id || !active()) return;
          const bucket = byMood.get(spec.title)!;
          const tracks = await readOptional(
            'mood-tracks/' + picked.id,
            async () => (await request(() => catalog.tracks(provider, picked.id, 1))).items,
          );
          for (const [rank, track] of tracks.slice(0, 30).entries()) {
            const song = onlineTrackMetadata(track);
            if (!song.path) continue;
            if (!bucket.songs.has(song.path)) bucket.songs.set(song.path, song);
            const rankBoost = rank < 10 ? 1.15 : 1;
            bucket.consensus.set(song.path, (bucket.consensus.get(song.path) ?? 0) + rankBoost);
          }
        }),
      );
    }),
  );

  for (const [title, bucket] of byMood) {
    if (bucket.songs.size > 0) {
      result[title] = {
        songs: [...bucket.songs.values()],
        consensus: Object.fromEntries(bucket.consensus),
      };
    }
  }
  return result;
}

const stripArtistParens = (name: string) =>
  normalize(name.replace(/\s*[([（【][^)\]）】]*[)\]）】]\s*/g, ' '));

function matchArtist(candidates: OnlineArtistLink[], target: string): OnlineArtistLink | undefined {
  const stripped = stripArtistParens(target);
  return (
    candidates.find(
      (a) =>
        a.id &&
        (normalize(a.name) === target ||
          a.aliases?.some((al) => normalize(al) === target) ||
          (stripped &&
            (stripArtistParens(a.name) === stripped ||
              a.aliases?.some((al) => stripArtistParens(al) === stripped)))),
    ) ??
    candidates.find(
      (a) =>
        a.id &&
        stripped.length >= 3 &&
        (normalize(a.name).includes(stripped) ||
          a.aliases?.some((al) => normalize(al).includes(stripped))),
    )
  );
}

const releaseTime = (album: OnlineAlbum) =>
  /^\d{11,}$/.test(album.release_date)
    ? Number(album.release_date)
    : Date.parse(album.release_date.replace(' ', 'T'));

export function albumRepresentative(
  provider: MusicProvider,
  album: OnlineAlbum,
  artist: OnlineArtistLink,
): SongMetadata {
  const year = new Date(releaseTime(album)).getFullYear();
  return {
    title: album.name,
    artist: album.artists.map((a) => a.name).join(' / ') || artist.name,
    album: album.name,
    duration: 0,
    path: `online://${provider}/album-rep/${album.id}`,
    cover_path: album.cover || undefined,
    genre: album.genre || undefined,
    ...(Number.isFinite(year) && year >= 1900 ? { year } : {}),
    online: {
      provider,
      id: '',
      media_id: '',
      album_id: album.id,
      title: album.name,
      artist: album.artists.map((a) => a.name).join(' / ') || artist.name,
      album: album.name,
      duration: 0,
      artists: album.artists.length ? album.artists : [artist],
      cover: album.cover,
    },
  };
}
export function preferredStyles(
  profile: Profile,
  extra: SongMetadata[],
  saved: ReadonlySet<string>,
  direct: ReadonlyMap<string, string>,
) {
  const scores = new Map<string, number>();
  const plays = new Map<number, number>();
  for (const l of profile.listens) plays.set(l.song_id, (plays.get(l.song_id) ?? 0) + l.plays);
  const members = new Set(profile.members.map((m) => m.song_id));
  const seen = new Set<string>();
  for (const song of [...profile.songs, ...extra]) {
    if (!song.path || seen.has(song.path)) continue;
    const name = normalizeGenre(direct.get(song.path) || song.genre);
    if (!name) continue;
    seen.add(song.path);
    const id = typeof song.id === 'number' ? song.id : undefined;
    const weight =
      (id !== undefined ? Math.log1p(plays.get(id) ?? 0) + Number(members.has(id)) : 0) +
      Number(saved.has(song.path)) +
      (song.is_favorite ? 3 : 0);
    if (weight) scores.set(name, (scores.get(name) ?? 0) + weight);
  }
  return [...scores].sort((a, b) => b[1] - a[1]).map(([name]) => name);
}

export function personalReader(account: OnlineAccount, active: () => boolean, onError: () => void) {
  const { provider } = account;
  const request = <T>(fetch: () => Promise<T>) => personalRequest(provider, active, fetch);
  async function read<T>(key: string, fetch: () => Promise<T[]>): Promise<T[]> {
    if (!active()) return [];
    try {
      return await loadRecommendation(provider + ':' + account.user_id + '/personal/' + key, fetch);
    } catch (error) {
      onError();
      if (error !== paused)
        console.warn('个性化推荐曲库读取失败', provider, key.split('/')[0], error);
      return [];
    }
  }

  async function readOptional<T>(key: string, fetch: () => Promise<T[]>): Promise<T[]> {
    if (!active()) return [];
    try {
      return await loadRecommendation(provider + ':' + account.user_id + '/personal/' + key, fetch);
    } catch (error) {
      if (error !== paused)
        console.warn('个性化推荐召回通道跳过', provider, key.split('/')[0], error);
      return [];
    }
  }

  return {
    request,
    read,
    readOptional,
    owned: () =>
      read('owned-lists', async () => {
        const owned = new Map<string, OnlinePlaylist>();
        for (let page = 1; ; page++) {
          const result = await request(() => catalog.playlists(provider, page));
          for (const list of result.items) if (list.owned && list.id) owned.set(list.id, list);
          if (!result.has_more) return [...owned.values()];
          if (!result.items.length) throw new Error('歌单目录分页返回异常');
        }
      }),
    tracks: (list: OnlinePlaylist) =>
      read('tracks/' + list.id, () =>
        request(() => fetchAllPlaylistTracks(provider, list.id, undefined, list.count)),
      ),
  };
}

// Only request catalogue data. Keep account boundaries and sharing of in-flight reads.
export async function personalCatalog(
  account: OnlineAccount,
  seeds: string[],
  playlistArtists: string[],
  discoveryArtists: string[],
  round: number,
  active: () => boolean,
  seedTracks: SongMetadata[] = [],
  hasAlternateProviders = false,
) {
  const { provider } = account;
  const songs: SongMetadata[] = [];
  const releases: Release[] = [];
  const saved = new Set<string>();
  const genreHints = new Map<string, string>();
  const signals: RetrievalHit[] = [];
  let failed = false;
  const {
    request,
    read,
    readOptional,
    owned,
    tracks: loadTracks,
  } = personalReader(account, active, () => {
    failed = true;
  });
  function recordSignal(
    song: SongMetadata,
    channel: RetrievalChannel,
    rank: number,
    extra?: { seedArtist?: string; seedTrack?: string; playlistId?: string },
  ) {
    if (!song.path) return;
    signals.push({
      path: song.path,
      channel,
      provider,
      rank,
      ...extra,
    });
  }
  const [followed, playlists] = await Promise.all([
    read('followed', () => request(() => catalog.followedArtists(provider))),
    owned(),
  ]);
  const known = new Set([...seeds, ...followed.map((a) => a.name)].map(normalize).filter(Boolean));
  const links = new Map<string, OnlineArtistLink & { cover?: string }>();
  const related: [string, string][] = [];
  const candidates = new Map<string, number>();
  function connect(source: string, other: OnlineArtistLink, collaboration: boolean) {
    const name = normalize(other.name);
    if (!name || name === source) return;
    if (other.id && !links.get(name)?.cover) links.set(name, other);
    if (collaboration) related.push([source, name]);
    if (!known.has(name))
      candidates.set(name, (candidates.get(name) ?? 0) + (collaboration ? 3 : 1));
  }
  const eligible = new Set([...known, ...playlistArtists]);
  const onlinePlaylistArtists = new Map<string, number>();
  // Each full playlist already fetches track pages concurrently in the main process.
  for (let i = 0; i < playlists.length && active(); i += 2) {
    const pages = await Promise.all(playlists.slice(i, i + 2).map(loadTracks));
    if (!active()) break;
    for (const [index, tracks] of pages.entries()) {
      // Only accept an explicit genre as the entire playlist name.
      const label = provider === 'kugou' ? playlists[i + index].name.trim() : '';
      const genre =
        /^(?:j[- ]?pop|k[- ]?pop|pop|rock|jazz|classical|folk|hip[- ]?hop|r&b|electronic|edm|metal|punk|country|blues|ambient|动漫音乐|二次元音乐|国语流行|华语流行|日语流行|流行|摇滚|爵士|古典|民谣|嘻哈|说唱|电子|金属|乡村|纯音乐)$/i.test(
          label,
        )
          ? label
          : '';
      const members = new Map<string, OnlineArtistLink>();
      for (const track of tracks) {
        const song = onlineTrackMetadata(track);
        if (genre) {
          const previous = genreHints.get(song.path!);
          genreHints.set(song.path!, previous === undefined || previous === genre ? genre : '');
        }
        if (!saved.has(song.path!)) {
          songs.push(song);
          saved.add(song.path!);
          const names = track.artists?.length ? track.artists.map((a) => a.name) : [track.artist];
          for (const name of names) {
            const key = normalize(name);
            if (key) onlinePlaylistArtists.set(key, (onlinePlaylistArtists.get(key) ?? 0) + 1);
          }
        }
        for (const artist of track.artists ?? []) {
          if (!artist.name || !artist.id) continue;
          const name = normalize(artist.name);
          links.set(name, artist);
          members.set(name, artist);
        }
      }
      for (const source of [...members.keys()].filter((name) => known.has(name)).slice(0, 6))
        for (const artist of members.values()) connect(source, artist, false);
    }
  }
  // Only include online-playlist artists in New Releases if they appear on >=5 saved tracks.
  for (const [name, count] of [...onlinePlaylistArtists].sort((a, b) => b[1] - a[1])) {
    if (count >= 5) eligible.add(name);
  }
  for (const artist of followed) links.set(normalize(artist.name), artist);
  // Keep New Releases focused on the user's top genuinely listened/followed/collected artists.
  const selected = [...eligible].slice(0, 16);
  const checked = new Set<string>();
  const lightNetease = provider === 'netease' && hasAlternateProviders;
  async function loadArtist(
    name: string,
    releasesOnly: boolean,
    channel: RetrievalChannel = 'artist_catalog',
    seedArtist?: string,
  ) {
    const query = stripArtistParens(name) || name;
    const artist =
      links.get(name) ??
      matchArtist(
        await read(
          'artist/' + query,
          async () => (await request(() => catalog.searchArtists(provider, query, 1))).items,
        ),
        name,
      );
    if (!artist || checked.has(artist.id)) return artist;
    links.set(name, artist);
    checked.add(artist.id);
    const singlePage = channel === 'similar_artist' || lightNetease;
    const [albums, tracks] = await Promise.all([
      read(
        'albums/' + artist.id,
        async () => (await request(() => catalog.artistAlbums(provider, artist.id))).items,
      ),
      releasesOnly
        ? []
        : read('songs/' + artist.id, async () => {
            const first = await request(() => catalog.artistSongs(provider, artist.id));
            if (singlePage || !first.has_more) return first.items;
            const second = await request(() => catalog.artistSongs(provider, artist.id, 2));
            return [...first.items, ...second.items];
          }),
    ]);
    const details = new Map(albums.map((a) => [a.id, a]));
    for (const [index, track] of tracks.entries()) {
      if (
        known.has(name) &&
        track.artists?.some((a) => a.id === artist.id || normalize(a.name) === name)
      )
        for (const guest of track.artists) connect(name, guest, true);
      const song = onlineTrackMetadata(track);
      const album = details.get(track.album_id);
      if (album) {
        const year = new Date(releaseTime(album)).getFullYear();
        if (Number.isFinite(year)) song.year = year;
        if (album.genre) song.genre = album.genre;
      }
      songs.push(song);
      recordSignal(song, channel, index + 1, seedArtist ? { seedArtist } : undefined);
    }
    // For similar artists, also surface their distinct albums directly so album/genre/decade shelves
    // get high-quality unseen albums even when top tracks cluster on a few releases.
    if (channel === 'similar_artist' && albums.length) {
      const seenAlbumIds = new Set(tracks.map((t) => t.album_id).filter(Boolean));
      for (const [albumIdx, album] of albums.slice(0, 4).entries()) {
        if (!album.id || !album.name || seenAlbumIds.has(album.id)) continue;
        seenAlbumIds.add(album.id);
        const albumSong = albumRepresentative(provider, album, artist);
        songs.push(albumSong);
        recordSignal(
          albumSong,
          'similar_artist',
          albumIdx + 6,
          seedArtist ? { seedArtist } : undefined,
        );
      }
    }
    if (!eligible.has(name)) return artist;
    for (const album of albums) {
      if (
        album.artists.length &&
        !album.artists.some((a) => (a.id ? a.id === artist.id : normalize(a.name) === name))
      )
        continue;
      const date = releaseTime(album);
      const age = Date.now() - date;
      if (age >= 0 && age < 180 * 86400000)
        releases.push({
          provider,
          date,
          album: album.artists.length ? album : { ...album, artists: [artist] },
        });
    }
    return artist;
  }

  // Load top primary artists (offload NetEase when QQ/Kugou are also connected to stay fast & below 405).
  const primaryLimit = lightNetease ? 6 : 10;
  const primary = [...known].slice(0, primaryLimit);
  const resolvedPrimary: (OnlineArtistLink | undefined)[] = [];
  for (let i = 0; i < primary.length && active(); i += 6)
    resolvedPrimary.push(
      ...(await Promise.all(primary.slice(i, i + 6).map((name) => loadArtist(name, false)))),
    );

  // Run independent recall channels (A2A, I2I, S2P, FM, Daily) in parallel to cut wall-clock time.
  const similarArtistSeeds = new Map<string, string>();
  const topSimilarToLoad = new Map<string, string>();
  const providerSeeds: SongMetadata[] = [];
  const seenSeedArtists = new Set<string>();
  for (const s of seedTracks) {
    if (s.online?.provider !== provider || !s.online.id) continue;
    const artistName = normalize(s.online.artists?.[0]?.name || s.artist || '');
    if (artistName && seenSeedArtists.has(artistName)) continue;
    if (artistName) seenSeedArtists.add(artistName);
    providerSeeds.push(s);
    if (providerSeeds.length >= 4) break;
  }
  const hasPlatformHistory =
    playlists.length > 0 || followed.length > 0 || providerSeeds.length > 0;

  if (active()) {
    await Promise.all([
      // Channel 1 (A2A): Similar artists (skip Kugou where upstream returns empty).
      provider !== 'kugou'
        ? Promise.all(
            primary.map(async (seedName, idx) => {
              const artist = resolvedPrimary[idx];
              if (!artist?.id || !active()) return;
              const simi = await readOptional('simi-artists/' + artist.id, () =>
                request(() => catalog.similarArtists(provider, artist.id)),
              );
              let pickedForSeed = 0;
              for (const other of simi.slice(0, 12)) {
                const otherName = normalize(other.name);
                if (!otherName || otherName === seedName) continue;
                if (other.id && !links.get(otherName)?.cover) links.set(otherName, other);
                related.push([seedName, otherName]);
                if (pickedForSeed < 2 && !topSimilarToLoad.has(otherName)) {
                  topSimilarToLoad.set(otherName, seedName);
                  pickedForSeed++;
                }
                if (!known.has(otherName)) {
                  candidates.set(otherName, (candidates.get(otherName) ?? 0) + 5);
                  if (!similarArtistSeeds.has(otherName))
                    similarArtistSeeds.set(otherName, seedName);
                }
              }
            }),
          )
        : Promise.resolve(),

      // Channel 2 (I2I): Similar songs (QQ reliably returns 20 tracks; NetEase/Kugou return 0).
      provider === 'qq' && providerSeeds.length
        ? Promise.all(
            providerSeeds.map(async (seed) => {
              const seedId = seed.online!.id;
              const seedArtist = normalize(seed.online!.artists?.[0]?.name || seed.artist || '');
              const simiSongs = await readOptional('simi-songs/' + seedId, () =>
                request(() => catalog.similarSongs(provider, seedId)),
              );
              for (const [index, track] of simiSongs.entries()) {
                const song = onlineTrackMetadata(track);
                songs.push(song);
                recordSignal(song, 'similar_song', index + 1, {
                  seedArtist: seedArtist || undefined,
                  seedTrack: seed.path,
                });
                const otherArtist = normalize(track.artists?.[0]?.name || track.artist || '');
                if (index < 5 && seedArtist && otherArtist && otherArtist !== seedArtist) {
                  related.push([seedArtist, otherArtist]);
                  if (track.artists?.[0]?.id && !links.get(otherArtist)?.cover)
                    links.set(otherArtist, track.artists[0]);
                }
              }
            }),
          )
        : Promise.resolve(),

      // Channel 3 (S2P): Playlist co-occurrence on NetEase (capped to stay fast & below 405).
      provider === 'netease' && providerSeeds.length
        ? (async () => {
            const maxLists = lightNetease ? 3 : 5;
            const listsPerSeed = await Promise.all(
              providerSeeds.slice(0, 3).map(async (seed) => ({
                seed,
                lists: await readOptional('simi-playlists/' + seed.online!.id, () =>
                  request(() => catalog.similarPlaylists(provider, seed.online!.id)),
                ),
              })),
            );
            const playlistIds = new Set<string>();
            const pickedLists: { seed: SongMetadata; id: string }[] = [];
            for (const { seed, lists } of listsPerSeed) {
              const focused = [...lists].sort(
                (a, b) =>
                  (a.count > 0 && a.count <= 300 ? 0 : 1) - (b.count > 0 && b.count <= 300 ? 0 : 1),
              );
              let picked = 0;
              for (const pl of focused) {
                if (
                  !pl.id ||
                  playlistIds.has(pl.id) ||
                  picked >= 2 ||
                  pickedLists.length >= maxLists
                )
                  continue;
                playlistIds.add(pl.id);
                pickedLists.push({ seed, id: pl.id });
                picked++;
              }
            }
            await Promise.all(
              pickedLists.map(async ({ seed, id }) => {
                if (!active()) return;
                const plTracks = await readOptional(
                  'simi-playlist-tracks/' + id,
                  async () => (await request(() => catalog.tracks(provider, id, 1))).items,
                );
                for (const [index, track] of plTracks.entries()) {
                  const song = onlineTrackMetadata(track);
                  songs.push(song);
                  recordSignal(song, 'playlist_cooccurrence', index + 1, {
                    seedTrack: seed.path,
                    playlistId: `${provider}:${id}`,
                  });
                }
              }),
            );
          })()
        : Promise.resolve(),

      // Channel 4 (Explore FM) & Channel 5 (Daily).
      hasPlatformHistory
        ? (async () => {
            const fmMode = provider === 'netease' ? 'EXPLORE' : provider === 'kugou' ? 'small' : '';
            const [fmTracks, dailyTracks] = await Promise.all([
              readOptional('fm-explore', () => request(() => catalog.personalFm(provider, fmMode))),
              readOptional('daily-songs', () => request(() => catalog.dailySongs(provider))),
            ]);
            for (const [index, track] of fmTracks.slice(0, 15).entries()) {
              const song = onlineTrackMetadata(track);
              songs.push(song);
              recordSignal(song, 'platform_fm', index + 1);
            }
            for (const [index, track] of dailyTracks.slice(0, 15).entries()) {
              const song = onlineTrackMetadata(track);
              songs.push(song);
              recordSignal(song, 'platform_daily', index + 1);
            }
          })()
        : Promise.resolve(),
    ]);
  }

  for (const name of discoveryArtists)
    if (!known.has(name) && !candidates.has(name)) candidates.set(name, 1);
  const pool = [...candidates]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 16)
    .map(([name]) => name);
  const start = round % Math.max(1, pool.length);
  const explore = [...pool.slice(start), ...pool.slice(0, start)].slice(0, 6);
  const maxExplore = lightNetease ? 8 : provider === 'kugou' ? 8 : 14;
  const exploreList = [...new Set<string>([...topSimilarToLoad.keys(), ...explore])].slice(
    0,
    maxExplore,
  );
  const exploreSet = new Set(exploreList);
  const remaining = selected.slice(primary.length, lightNetease ? primary.length + 4 : undefined);
  for (let i = 0; i < remaining.length && active(); i += 6)
    await Promise.all(
      remaining.slice(i, i + 6).map((name) => loadArtist(name, !exploreSet.has(name))),
    );
  for (let i = 0; i < exploreList.length && active(); i += 6)
    await Promise.all(
      exploreList
        .slice(i, i + 6)
        .map((name) =>
          loadArtist(
            name,
            false,
            topSimilarToLoad.has(name) || similarArtistSeeds.has(name)
              ? 'similar_artist'
              : 'artist_catalog',
            topSimilarToLoad.get(name) ?? similarArtistSeeds.get(name),
          ),
        ),
    );
  return {
    songs,
    saved,
    releases,
    failed,
    selected,
    related,
    genreHints,
    links,
    provider,
    signals,
  };
}
