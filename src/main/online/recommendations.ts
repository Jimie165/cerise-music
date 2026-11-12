import { createHash } from 'node:crypto';
import { catalog, neRequest, qqRequest, track } from '@main/online/catalog.js';
import { cookie, field as f, str } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import { kugou } from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import { moodPlaylistProviders, radioStations } from '@shared/music-catalog.js';
import type {
  CatalogResults,
  MusicProvider,
  OnlineAlbum,
  OnlineArtist,
  OnlineArtistLink,
  OnlineMoodPlaylist,
  OnlinePlaylist,
} from '@shared/music-catalog.js';

const kinds = [
  'dailySongs',
  'personalFm',
  'recommendedCollections',
  'newReleases',
  'moodPlaylists',
  'followedArtists',
] as const;
type Kind = (typeof kinds)[number];
export const isRecommendation = (method: string): method is Kind =>
  (kinds as readonly string[]).includes(method);
const moods = [
  { name: '快乐', netease: '快乐', qq: 3142 },
  { name: '放松', netease: '放松', qq: 3902 },
  { name: '专注', netease: '学习', qq: 3248 },
  { name: '运动', netease: '运动', qq: 132 },
  { name: '治愈', netease: '治愈', qq: 7 },
  { name: '夜晚', netease: '夜晚', qq: 27 },
];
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
export async function recommendations(
  kind: Kind,
  provider: MusicProvider,
  value: string,
  credentials: Credentials,
  signal?: AbortSignal,
): Promise<CatalogResults[Kind]> {
  if (!credentials.user_id) throw new Error('请先连接音乐账号以获取个人推荐');
  if (kind === 'personalFm' && !radioStations[provider].some((station) => station.id === value))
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
  if (kind === 'moodPlaylists') {
    if (!moodPlaylistProviders.includes(provider)) throw new Error('该平台暂不支持心情歌单');
    const results = await Promise.all(
      moods.map(async (mood): Promise<OnlineMoodPlaylist> => {
        let playlist: OnlinePlaylist;
        if (provider === 'netease') {
          const v = await ne('/api/playlist/list', {
            cat: mood.netease,
            order: 'hot',
            limit: 1,
            offset: 0,
            total: true,
          });
          const x = arrayAt(v, ['playlists'])[0] ?? null;
          playlist = {
            id: str(f(x, 'id')),
            name: str(f(x, 'name')),
            cover: str(f(x, 'coverImgUrl')),
            count: Number(f(x, 'trackCount')) || 0,
            owned: false,
          };
        } else {
          const v = await qq('playlist.PlayListCategoryServer', 'get_category_content', {
            caller: '0',
            category_id: mood.qq,
            page: 0,
            use_page: 1,
            size: 1,
          });
          const x = f(arrayAt(v, ['content', 'v_item'])[0] ?? null, 'basic');
          playlist = {
            id: str(f(x, 'tid')),
            name: str(f(x, 'title')),
            cover: str(f(x, 'cover', 'medium_url')) || str(f(x, 'cover', 'default_url')),
            count: Number(f(x, 'song_cnt')) || 0,
            owned: false,
          };
        }
        return { mood: mood.name, playlist };
      }),
    );
    return results.filter((x) => x.playlist.id);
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
        '/v4/follow_newlist',
        'relationuser.service.kugou.com',
        {},
        {
          merge: 2,
          need_iden_type: 1,
          ext_params: '',
          userid: Number(credentials.user_id),
          type: 0,
          id_type: 0,
          p: 1,
          token: cookie(credentials.cookie, 'token'),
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
    if (provider === 'qq') {
      const v = await qq('music.playlist.PlaylistSquare', 'GetRecommendFeed', {
        From: 0,
        Size: 12,
      });
      return arrayAt(v, ['List'])
        .map((entry) => {
          const x = f(entry, 'Playlist', 'basic');
          return {
            kind: 'playlist' as const,
            playlist: {
              id: str(f(x, 'tid')),
              name: str(f(x, 'title')),
              cover: str(f(x, 'cover', 'default_url')) || str(f(x, 'cover', 'big_url')),
              count: Number(f(x, 'song_cnt')) || 0,
              owned: false,
            },
          };
        })
        .filter((x) => x.playlist.id);
    }
    const cards = [
      { id: '3001', name: '私人专属好歌' },
      { id: '3004', name: '小众宝藏佳作' },
      { id: '3005', name: '潮流尝鲜' },
    ];
    return Promise.all(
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
  }
  if (provider === 'netease') {
    if (kind === 'dailySongs')
      return songs(
        provider,
        arrayAt(await ne('/api/v3/discovery/recommend/songs'), ['data', 'dailySongs']),
      );
    // NetEase FM returns a single song per call, and parallel calls return different songs.
    const batches = await Promise.all(
      Array.from({ length: 10 }, () =>
        ne('/api/v1/radio/get', value ? { mode: value, limit: 3 } : {}),
      ),
    );
    return songs(
      provider,
      batches.flatMap((v) => arrayAt(v, ['data'])),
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
    // The radio caps each reply at five songs; follow-up calls (firstplay 0) continue the stream.
    const tracks: Json[] = [];
    for (const firstplay of [1, 0, 0]) {
      const v = await qq('music.radioProxy.MbTrackRadioSvr', 'get_radio_track', {
        id: 99,
        firstplay,
        num: 15,
      });
      tracks.push(...arrayAt(checked(v), ['tracks']));
    }
    return songs(provider, tracks);
  }
  const now = Date.now();
  const v =
    kind === 'dailySongs'
      ? await kg(
          '/everyday_song_recommend',
          'everydayrec.service.kugou.com',
          { platform: 'ios' },
          {},
        )
      : await kg(
          '/v2/personal_recommend',
          'persnfm.service.kugou.com',
          {},
          {
            appid: 1005,
            clientver: 20489,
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
              .update(`1005OIlwieks28dk2k092lksi2UIkp20489${now}`)
              .digest('hex'),
          },
        );
  return songs(
    provider,
    arrayAt(
      v,
      ['data', 'song_list'],
      ['data', 'songlist'],
      ['data', 'songs'],
      ['data', 'list'],
      ['data'],
    ),
  );
}
