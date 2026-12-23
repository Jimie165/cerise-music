import { createHash } from 'node:crypto';
import { catalog, neRequest, qqRequest, track } from '@main/online/catalog.js';
import { cookie, field as f, list, str } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import { kugou, kugouClient, kugouRsa } from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import { radioStations } from '@shared/music-catalog.js';
import { homeRecommendations } from '@main/online/homeRecommendations.js';
import type {
  CatalogResults,
  MusicProvider,
  OnlineAlbum,
  OnlineArtist,
  OnlineArtistLink,
  OnlinePlaylist,
} from '@shared/music-catalog.js';

const kinds = [
  'dailySongs',
  'personalFm',
  'stationPreview',
  'radioNext',
  'recommendedCollections',
  'newReleases',
  'homeRecommendations',
  'followedArtists',
  'similarSongs',
  'similarArtists',
  'similarPlaylists',
] as const;
type Kind = (typeof kinds)[number];
export const isRecommendation = (method: string): method is Kind =>
  (kinds as readonly string[]).includes(method);
/** How far back an artist's album still counts as a new release. */
const RECENT_RELEASE_DAYS = 180;
/** How many of the user's most frequent playlist artists are checked for new releases. */
const RELEASE_ARTISTS = 20;
/** Requests sent at once when fanning out over playlists or artists. */
const BATCH = 6;
/** Release dates arrive as millisecond timestamps (NetEase) or date strings (QQ, Kugou). */
const releasedAt = (album: OnlineAlbum): number =>
  /^\d{11,}$/.test(album.release_date)
    ? Number(album.release_date)
    : Date.parse(album.release_date.replace(' ', 'T'));
function arrayAt(value: Json, ...paths: string[][]): Json[] {
  for (const path of paths) {
    const found = f(value, ...path);
    if (Array.isArray(found)) return found;
  }
  throw new Error('平台推荐数据格式异常');
}
function songs(provider: MusicProvider, values: Json[]): CatalogResults['dailySongs'] {
  const result = values
    .map((value) => track(provider, f(value, 'song_info') ?? value))
    .filter((song) => song.id && song.title);
  if (values.length && !result.length) throw new Error('平台推荐未返回有效歌曲信息');
  return [...new Map(result.map((song) => [song.id, song])).values()];
}
const FM_BATCH_SIZE = 30;
/** Radio endpoints return different batch sizes. Bound refills and stop on repeated batches. */
async function fmSongs(
  provider: MusicProvider,
  fetchBatch: () => Promise<Json[]>,
  concurrency = 1,
  preview = false,
): Promise<CatalogResults['personalFm']> {
  const result = new Map<string, CatalogResults['personalFm'][number]>();
  let unchanged = 0;
  for (let requests = 0; requests < 60 && result.size < FM_BATCH_SIZE;) {
    const count = preview ? 1 : Math.min(concurrency, FM_BATCH_SIZE - result.size, 60 - requests);
    const batches = await Promise.all(Array.from({ length: count }, fetchBatch));
    requests += count;
    const before = result.size;
    for (const song of songs(provider, batches.flat())) {
      if (!result.has(song.id)) result.set(song.id, song);
    }
    unchanged = result.size === before ? unchanged + 1 : 0;
    if (preview || batches.every((batch) => !batch.length) || unchanged >= 2) break;
  }
  return [...result.values()].slice(0, preview ? 5 : FM_BATCH_SIZE);
}
export async function recommendations(
  kind: Kind,
  provider: MusicProvider,
  value: string,
  credentials: Credentials,
  signal?: AbortSignal,
): Promise<CatalogResults[Kind]> {
  if (!credentials.user_id) throw new Error('NOT_CONNECTED: 请先连接音乐账号以获取个人推荐');
  if (kind === 'homeRecommendations') return homeRecommendations(provider, credentials, signal);
  const preview = kind === 'stationPreview';
  if (
    (kind === 'personalFm' || kind === 'radioNext' || preview) &&
    !radioStations[provider].some((station) => station.id === value)
  )
    throw new Error('无效的电台');
  const ne = (path: string, data: Record<string, Json> = {}) =>
    neRequest(credentials, path, data, signal);
  const qq = (module: string, method: string, param: Json) =>
    qqRequest(credentials, module, method, param, false, signal);
  const kg = async (path: string, router: string, params: Record<string, string>, body?: Json) => {
    const v = await kugou(
      credentials,
      path,
      {
        userid: credentials.user_id,
        token: cookie(credentials.cookie, 'token'),
        ...params,
      },
      body,
      false,
      router,
      signal,
    );
    if (f(v, 'status') === 0 || Number(f(v, 'error_code')) !== 0)
      throw new Error(`酷狗推荐读取失败（${str(f(v, 'error_code'))}）`);
    return v;
  };
  if (kind === 'similarSongs') {
    const id = value.trim();
    if (!id) throw new Error('请输入有效歌曲标识');
    if (provider === 'netease') {
      const v = await ne('/api/v1/discovery/simiSong', { songid: id, limit: 30, offset: 0 });
      return songs(provider, list(f(v, 'songs')));
    }
    if (provider === 'qq') {
      let songId = /^\d+$/.test(id) ? Number(id) : 0;
      if (!songId) {
        const detail = await qq('music.pf_song_detail_svr', 'get_song_detail_yqq', {
          song_mid: id,
        });
        songId = Number(f(detail, 'track_info', 'id')) || 0;
      }
      if (!Number.isSafeInteger(songId) || songId <= 0) return [];
      const v = await qq('music.recommend.TrackRelationServer', 'GetSimilarSongs', {
        songid: songId,
        num: 20,
      });
      return songs(provider, list(f(v, 'vecSong') ?? f(v, 'songs') ?? f(v, 'songlist')));
    }
    const v = await kg(
      '/youth/v1/song/single_card_recommend',
      '',
      {
        card_id: '3014',
        area_code: '1',
        platform: 'ios',
        module_id: '1',
        ver: 'v2',
        pagesize: '30',
        clientver: '12500',
      },
      { tagid: '', u_info: '', source_mixsong: id },
    );
    return songs(
      provider,
      list(
        f(v, 'data', 'songs') ??
          f(v, 'data', 'song_list') ??
          f(v, 'data', 'songlist') ??
          f(v, 'data', 'list') ??
          f(v, 'data'),
      ),
    );
  }
  if (kind === 'similarArtists') {
    const id = value.trim();
    if (!id) throw new Error('请输入有效艺人标识');
    if (provider === 'netease') {
      const v = await ne('/api/discovery/simiArtist', { artistid: id });
      return list(f(v, 'artists'))
        .map((x) => ({
          id: str(f(x, 'id')),
          name: str(f(x, 'name')),
          cover: str(f(x, 'picUrl') ?? f(x, 'img1v1Url')),
        }))
        .filter((x) => x.id && x.name);
    }
    if (provider === 'qq') {
      const v = await qq('music.SimilarSingerSvr', 'GetSimilarSingerList', {
        singerMid: id,
        number: 20,
      });
      return list(f(v, 'singerlist') ?? f(v, 'singerList') ?? f(v, 'list'))
        .map((x) => {
          const mid = str(f(x, 'singerMid') ?? f(x, 'mid') ?? f(x, 'singer_mid'));
          return {
            id: mid,
            name: str(f(x, 'singerName') ?? f(x, 'name') ?? f(x, 'singer_name')),
            cover: mid
              ? `https://y.gtimg.cn/music/photo_new/T001R800x800M000${mid}.jpg`
              : str(f(x, 'singerPic')),
          };
        })
        .filter((x) => x.id && x.name);
    }
    const v = await kg('/v1/author/similar', 'kmr.service.kugou.com', { author_id: id });
    return list(f(v, 'data', 'lists') ?? f(v, 'data', 'list') ?? f(v, 'data'))
      .map((x) => ({
        id: str(f(x, 'author_id') ?? f(x, 'singerid') ?? f(x, 'id')),
        name: str(f(x, 'author_name') ?? f(x, 'singername') ?? f(x, 'name')),
        cover: str(f(x, 'sizable_avatar') ?? f(x, 'avatar') ?? f(x, 'imgurl')).replace(
          '{size}',
          '400',
        ),
      }))
      .filter((x) => x.id && x.name);
  }
  if (kind === 'similarPlaylists') {
    const id = value.trim();
    if (!id) throw new Error('请输入有效歌曲标识');
    if (provider !== 'netease') return [];
    const v = await ne('/api/discovery/simiPlaylist', { songid: id, limit: 20, offset: 0 });
    return list(f(v, 'playlists'))
      .map((x) => ({
        id: str(f(x, 'id')),
        name: str(f(x, 'name')),
        cover: str(f(x, 'coverImgUrl')),
        count: Number(f(x, 'trackCount')) || 0,
        owned: false,
      }))
      .filter((x) => x.id && x.name);
  }
  if (kind === 'newReleases') {
    // Recent albums of the artists that appear most in the user's playlists, newest first.
    const playlists: OnlinePlaylist[] = [];
    for (let page = 1; ; page++) {
      const result = (await catalog(
        'playlists',
        provider,
        '',
        page,
        credentials,
        signal,
      )) as CatalogResults['playlists'];
      playlists.push(...result.items);
      if (!result.has_more || !result.items.length) break;
    }
    // Only each playlist's first page is read: enough to rank artists without loading every song.
    const counts = new Map<string, { artist: OnlineArtistLink; count: number }>();
    for (let i = 0; i < playlists.length; i += BATCH) {
      const pages = await Promise.all(
        playlists
          .slice(i, i + BATCH)
          .map(
            (playlist) =>
              catalog('tracks', provider, playlist.id, 1, credentials, signal) as Promise<
                CatalogResults['tracks']
              >,
          ),
      );
      for (const page of pages)
        for (const song of page.items)
          for (const artist of song.artists ?? [])
            if (artist.id)
              counts.set(artist.id, { artist, count: (counts.get(artist.id)?.count ?? 0) + 1 });
    }
    const artists = [...counts.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, RELEASE_ARTISTS)
      .map(({ artist }) => ({ id: artist.id, name: artist.name }));
    const since = Date.now() - RECENT_RELEASE_DAYS * 86_400_000;
    const albums = new Map<string, OnlineAlbum>();
    for (let i = 0; i < artists.length; i += BATCH) {
      const pages = await Promise.all(
        artists
          .slice(i, i + BATCH)
          .map(
            (artist) =>
              catalog('artistAlbums', provider, artist.id, 1, credentials, signal) as Promise<
                CatalogResults['artistAlbums']
              >,
          ),
      );
      pages.forEach((page, index) => {
        // QQ's artist album list names no artist ids, so the artist it was queried for stands in.
        const artist = artists[i + index]!;
        for (const item of page.items)
          if (releasedAt(item) >= since && !albums.has(item.id))
            albums.set(item.id, item.artists.length ? item : { ...item, artists: [artist] });
      });
    }
    return [...albums.values()].sort((a, b) => releasedAt(b) - releasedAt(a)).slice(0, 30);
  }
  if (kind === 'followedArtists') {
    let artists: OnlineArtist[];
    if (provider === 'netease') {
      const v = await ne('/api/artist/sublist', { limit: 50, offset: 0, total: true });
      artists = arrayAt(v, ['data']).map((x) => ({
        id: str(f(x, 'id')),
        name: str(f(x, 'name')),
        cover: str(f(x, 'picUrl')),
      }));
    } else if (provider === 'qq') {
      // HostUin must stay a string; a numeric uin is rejected with 10006.
      const v = await qq('music.concern.RelationList', 'GetFollowSingerList', {
        HostUin: credentials.user_id,
        From: 0,
        Size: 50,
      });
      artists = arrayAt(v, ['List']).map((x) => {
        const id = str(f(x, 'MID'));
        return {
          id,
          name: str(f(x, 'Name')),
          cover: `https://y.gtimg.cn/music/photo_new/T001R800x800M000${id}.jpg`,
        };
      });
    } else {
      const v = await kg(
        '/v4/follow_list',
        'relationuser.kugou.com',
        { plat: '1' },
        {
          merge: 2,
          need_iden_type: 1,
          ext_params: 'k_pic,jumptype,singerid,score',
          userid: credentials.user_id,
          type: 0,
          id_type: 0,
          p: kugouRsa({
            clienttime: Math.floor(Date.now() / 1000),
            token: cookie(credentials.cookie, 'token'),
          }).toUpperCase(),
        },
      );
      artists = arrayAt(v, ['data', 'lists'])
        .filter((x) => Number(f(x, 'singerid')) > 0)
        .map((x) => ({
          id: str(f(x, 'singerid')),
          name: str(f(x, 'nickname')),
          cover: str(f(x, 'pic')).replace('{size}', '400'),
        }));
    }
    return artists.filter((x) => x.id && x.name);
  }
  if (kind === 'recommendedCollections') {
    if (provider === 'netease') {
      const v = await ne('/api/v1/discovery/recommend/resource');
      return arrayAt(v, ['recommend'])
        .map((x) => ({
          kind: 'playlist' as const,
          playlist: {
            id: str(f(x, 'id')),
            name: str(f(x, 'name')),
            cover: str(f(x, 'picUrl')),
            count: Number(f(x, 'trackCount')) || 0,
            owned: false,
          },
        }))
        .filter((x) => x.playlist.id);
    }
    if (provider === 'qq') return [];
    const cards = [
      { id: '3006', name: 'VIP 专属推荐' },
      { id: '3001', name: '私人专属好歌' },
      { id: '3004', name: '小众宝藏佳作' },
      { id: '3014', name: '喜欢这首歌的 TA 也喜欢' },
      { id: '3101', name: '概念 er 新推' },
      { id: '3005', name: '潮流尝鲜' },
    ];
    const results = await Promise.allSettled(
      cards.map(async (card) => {
        const v = await kg(
          '/youth/v1/song/single_card_recommend',
          '',
          {
            card_id: card.id,
            area_code: '1',
            platform: 'ios',
            module_id: '1',
            ver: 'v2',
            pagesize: '30',
            clientver: '12500',
          },
          { tagid: '', u_info: '', source_mixsong: '' },
        );
        return {
          kind: 'songs' as const,
          ...card,
          tracks: songs(
            provider,
            arrayAt(
              v,
              ['data', 'songs'],
              ['data', 'song_list'],
              ['data', 'songlist'],
              ['data', 'list'],
              ['data'],
            ),
          ),
        };
      }),
    );
    const failures = results.filter((result) => result.status === 'rejected');
    if (failures.length === results.length) throw failures[0]!.reason;
    for (const result of failures) console.warn('酷狗推荐卡片读取失败', result.reason);
    return results.flatMap((result) =>
      result.status === 'fulfilled' && result.value.tracks.length ? [result.value] : [],
    );
  }
  if (provider === 'netease') {
    if (kind === 'dailySongs')
      return songs(
        provider,
        arrayAt(await ne('/api/v3/discovery/recommend/songs'), ['data', 'dailySongs']),
      );
    // NetEase can return just one song even when limit is set. Keep concurrency bounded.
    return fmSongs(
      provider,
      async () =>
        arrayAt(await ne('/api/v1/radio/get', value ? { mode: value, limit: 3 } : {}), ['data']),
      5,
      preview,
    );
  }
  if (provider === 'qq') {
    const checked = (v: Json) => {
      if (f(v, 'code') !== null && f(v, 'code') !== 0)
        throw new Error(`QQ 推荐读取失败（${str(f(v, 'code'))}）`);
      return v;
    };
    if (kind === 'dailySongs') {
      const v = await qq('music.srfDissInfo.aiDissInfo', 'uniform_get_Dissinfo', {
        dirid: 202,
        optype: 3,
        tag: 1,
        userinfo: 0,
        pic_dpi: 300,
      });
      return songs(provider, arrayAt(checked(v), ['songlist']));
    }
    // Follow-up calls continue the stream rather than restarting the first batch.
    let first = kind !== 'radioNext';
    return fmSongs(
      provider,
      async () => {
        const v = await qq('music.radioProxy.MbTrackRadioSvr', 'get_radio_track', {
          id: 99,
          firstplay: first ? 1 : 0,
          num: FM_BATCH_SIZE,
        });
        first = false;
        return arrayAt(checked(v), ['tracks']);
      },
      1,
      preview,
    );
  }
  if (kind === 'dailySongs')
    return songs(
      provider,
      arrayAt(
        // The concept client rejects a JSON body here (200103).
        await kg('/everyday_song_recommend', 'everydayrec.service.kugou.com', { platform: 'ios' }),
        ['data', 'song_list'],
        ['data', 'songlist'],
        ['data', 'songs'],
        ['data', 'list'],
        ['data'],
      ),
    );
  return fmSongs(
    provider,
    async () => {
      const now = Date.now();
      const v = await kg(
        '/v2/personal_recommend',
        'persnfm.service.kugou.com',
        {},
        {
          appid: Number(kugouClient.appid),
          clientver: Number(kugouClient.clientver),
          clienttime: now,
          mid: credentials.device_id,
          userid: credentials.user_id,
          kguid: credentials.user_id,
          token: cookie(credentials.cookie, 'token'),
          action: 'play',
          recommend_source_locked: 0,
          song_pool_id: 0,
          callerid: 0,
          m_type: 1,
          platform: 'ios',
          area_code: 1,
          remain_songcnt: 0,
          is_overplay: 0,
          mode: value || 'normal',
          fakem: 'ca981cfc583a4c37f28d2d49000013c16a0a',
          key: createHash('md5')
            .update(`${kugouClient.appid}${kugouClient.salt}${kugouClient.clientver}${now}`)
            .digest('hex'),
        },
      );
      return arrayAt(
        v,
        ['data', 'song_list'],
        ['data', 'songlist'],
        ['data', 'songs'],
        ['data', 'list'],
        ['data'],
      );
    },
    1,
    preview,
  );
}
