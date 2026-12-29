import { createCipheriv, createHash } from 'node:crypto';
import { parseError } from '@shared/errors.js';
import { isRecommendation, recommendations } from '@main/online/recommendations.js';
import { cookie, field as f, json, list, requestError, str, url } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import { kugou } from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import type {
  CatalogResults,
  MusicProvider,
  OnlineTrack,
  OnlineAlbum,
  OnlineArtistLink,
  OnlinePage,
  OnlinePlaylist,
} from '@shared/music-catalog.js';
const first = (v: Json, ...keys: string[]): string =>
  keys.map((k) => str(f(v, k))).find(Boolean) ?? '';
const num = (v: Json, ...keys: string[]): number =>
  Math.max(0, ...keys.map((k) => Number(f(v, k)) || 0));
const aliases = (v: Json): string[] => [
  ...new Set(['alia', 'alias', 'tns'].flatMap((key) => list(f(v, key)).map(str)).filter(Boolean)),
];
const links = (v: Json, id = 'id', name = 'name'): OnlineArtistLink[] =>
  list(v).map((x) => {
    const names = aliases(x);
    return {
      id: str(f(x, id)),
      name: str(f(x, name)),
      ...(names.length ? { aliases: names } : {}),
    };
  });
export function track(provider: MusicProvider, input: Json): OnlineTrack {
  if (provider === 'kugou' && f(input, 'base') !== null)
    input = {
      hash: f(input, 'audio_info', 'hash'),
      album_audio_id: f(input, 'base', 'album_audio_id'),
      songname: f(input, 'base', 'audio_name'),
      timelen: f(input, 'audio_info', 'duration'),
      album_id: f(input, 'base', 'album_id'),
      album_name: f(input, 'album_info', 'album_name'),
      authors: f(input, 'authors'),
      singername: list(f(input, 'authors'))
        .map((x) => str(f(x, 'author_name')))
        .join(' / '),
      cover: f(input, 'trans_param', 'union_cover'),
      cd: f(input, 'extend', 'disc'),
      no: f(input, 'extend', 'sort'),
    };
  const v =
    ['musicData', 'track_info', 'songInfo', 'songinfo', 'song', 'track']
      .map((k) => f(input, k))
      .find((x) => x !== null && typeof x === 'object' && !Array.isArray(x)) ?? input;
  const ne = provider === 'netease',
    qq = provider === 'qq';
  const gain = Number(str(f(v, 'volume', 'gain')).trim() || NaN);
  const peak = Number(str(f(v, 'volume', 'peak')).trim() || NaN);
  const volume =
    qq && Number.isFinite(gain) && Number.isFinite(peak) && peak > 0 ? { gain, peak } : undefined;
  const album = ne ? (f(v, 'al') ?? f(v, 'album')) : f(v, 'album');
  const artists =
    provider === 'kugou'
      ? f(v, 'authors') !== null
        ? links(f(v, 'authors'), 'author_id', 'author_name')
        : links(f(v, 'singerinfo'))
      : links(ne ? (f(v, 'ar') ?? f(v, 'artists')) : f(v, 'singer'), qq ? 'mid' : 'id');
  const albumId = ne
    ? str(f(album, 'id'))
    : qq
      ? str(f(album, 'mid')) || str(f(v, 'albummid'))
      : first(v, 'album_id', 'AlbumID', 'albumid');
  const coverId = qq ? str(f(album, 'pmid')) || albumId : '';
  let title = first(
    v,
    ...(ne
      ? ['name']
      : qq
        ? ['title', 'songname', 'name']
        : ['songname', 'SongName', 'song_name', 'filename', 'FileName', 'audio_name']),
  );
  let artist =
    artists.map((x) => x.name).join(' / ') ||
    first(v, 'singername', 'SingerName', 'singer_name', 'author_name') ||
    list(f(v, 'authors'))
      .map((x) => first(x, 'author_name', 'name'))
      .join(' / ');
  // Kugou playlist entries carry the title only as the file name "artists - title.ext".
  const named =
    !title && provider === 'kugou'
      ? str(f(v, 'name')).replace(/\.(?:mp3|flac|m4a|aac|ogg|wav|ape|wma)$/i, '')
      : '';
  if (named) title = named;
  if ((!artist || named) && title.includes(' - ')) {
    const parts = title.split(' - ');
    const prefix = parts.shift()!;
    artist ||= prefix;
    title = parts.join(' - ');
  }
  return {
    provider,
    ...(volume && { volume }),
    id: ne
      ? str(f(v, 'id'))
      : qq
        ? first(v, 'mid', 'songmid')
        : first(v, 'hash', 'Hash', 'FileHash', 'filehash'),
    media_id: qq
      ? str(f(v, 'file', 'media_mid')) || first(v, 'strMediaMid', 'media_mid')
      : first(v, 'album_audio_id', 'mixsongid', 'add_mixsongid', 'audio_id'),
    album_id: albumId,
    artists,
    title,
    aliases: [...new Set([...aliases(v), ...(qq ? [str(f(v, 'name'))] : [])])].filter(
      (name) => name && name !== title,
    ),
    subtitle: str(f(v, 'subtitle')),
    artist,
    album:
      ne || qq
        ? str(f(album, 'name')) || str(f(v, 'albumname'))
        : first(v, 'album_name', 'AlbumName', 'albumname') || str(f(v, 'albuminfo', 'name')),
    duration: ne
      ? num(v, 'dt', 'duration') / 1000
      : qq
        ? num(v, 'interval')
        : num(v, 'duration', 'Duration', 'time_length') || num(v, 'timelen', 'timelength') / 1000,
    cover: ne
      ? str(f(album, 'picUrl'))
      : qq
        ? coverId
          ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${coverId}.jpg`
          : ''
        : (
            first(v, 'cover', 'img', 'imgurl', 'Image') || str(f(v, 'trans_param', 'union_cover'))
          ).replace('{size}', '600'),
    track_number: num(v, 'no', 'index_album'),
    // QQ counts discs from zero.
    disc_number: qq ? num(v, 'index_cd') + 1 : num(v, 'cd') || 1,
  };
}
export function album(provider: MusicProvider, v: Json): OnlineAlbum {
  const id = first(
    v,
    'mid',
    'albummid',
    'albumMID',
    'albumMid',
    'album_mid',
    'id',
    'album_id',
    'AlbumID',
    'AlbumId',
    'albumid',
  );
  return {
    id,
    name: first(v, 'name', 'albumName', 'album_name', 'AlbumName', 'albumname'),
    cover:
      provider === 'qq'
        ? `https://y.gtimg.cn/music/photo_new/T002R800x800M000${id}.jpg`
        : first(v, 'picUrl', 'imgurl', 'sizable_cover', 'img', 'SizableCover').replace(
            '{size}',
            '800',
          ),
    artists:
      provider === 'kugou' && f(v, 'authors') !== null
        ? links(f(v, 'authors'), 'author_id', 'author_name')
        : links(f(v, 'artists') ?? f(v, 'singers') ?? f(v, 'singer_list')),
    release_date: first(
      v,
      'publish_date',
      'publicTime',
      'publishTime',
      'publishDate',
      'pub_time',
      'publish_time',
    ),
    company: first(v, 'company', 'publish_company'),
    description: first(v, 'description', 'intro'),
    kind: '',
    genre: '',
    language: first(v, 'language'),
    count: num(v, 'size', 'song_num', 'songcount'),
  };
}
export async function neRequest(
  c: Credentials,
  path: string,
  data: Record<string, Json>,
  signal?: AbortSignal,
): Promise<Json> {
  const payload = JSON.stringify({
    ...data,
    header: {
      os: 'pc',
      appver: '3.0.18.203152',
      requestId: String(Date.now()),
      MUSIC_U: cookie(c.cookie, 'MUSIC_U'),
      __csrf: cookie(c.cookie, '__csrf'),
    },
    e_r: false,
  });
  const digest = createHash('md5').update(`nobody${path}use${payload}md5forencrypt`).digest('hex');
  const cipher = createCipheriv('aes-128-ecb', Buffer.from('e82ckenh8dichen8'), null);
  const params = Buffer.concat([
    cipher.update(`${path}-36cd479b6b5-${payload}-36cd479b6b5-${digest}`),
    cipher.final(),
  ])
    .toString('hex')
    .toUpperCase();
  const v = await json(`https://interface.music.163.com${path.replace('/api/', '/eapi/')}`, {
    signal: signal ?? null,
    method: 'POST',
    headers: {
      Referer: 'https://music.163.com/',
      Cookie: `os=pc; appver=3.0.18.203152; ${c.cookie}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: `params=${params}`,
  });
  if (f(v, 'code') !== 200) {
    const code = str(f(v, 'code'));
    const message = str(f(v, 'message'));
    throw requestError(
      `网易云请求失败（${code}）：${message}`,
      code === '405' || code === '429' || message.includes('操作频繁'),
    );
  }
  return v;
}
export async function qqRequest(
  c: Credentials,
  module: string,
  method: string,
  param: Json,
  mobile: boolean | 'android' = false,
  signal?: AbortSignal,
): Promise<Json> {
  const key =
    ['qm_keyst', 'qqmusic_key', 'music_key', 'wxskey']
      .map((k) => cookie(c.cookie, k))
      .find(Boolean) ?? '';
  let gtk = 5381;
  for (const byte of Buffer.from(key)) gtk = (gtk * 33 + byte) >>> 0;
  let body = JSON.stringify({
    comm: {
      uin: c.user_id || '0',
      authst: key,
      ct: mobile ? 11 : 19,
      cv: mobile === 'android' ? 14090008 : mobile ? 130000 : 2201,
      ...(mobile === 'android'
        ? { v: 14090008, qq: c.user_id, chid: '10003505', tmeAppID: 'qqmusic' }
        : {}),
      g_tk: gtk & 0x7fffffff,
      format: 'json',
      ...(f(c.qq_refresh ?? null, 'loginType') !== null
        ? { tmeLoginType: f(c.qq_refresh!, 'loginType') }
        : {}),
    },
    req_0: { module, method, param },
  });
  // QQLogin rejects a string musicid (10006). Keep long WeChat IDs exact on the wire.
  if (module === 'QQConnectLogin.LoginServer' && method === 'QQLogin')
    body = body.replace(/("musicid":)"([1-9]\d{0,18})"/g, '$1$2');
  const v = await json('https://u.y.qq.com/cgi-bin/musicu.fcg', {
    signal: signal ?? null,
    method: 'POST',
    headers: {
      Referer: 'https://y.qq.com/',
      Cookie: c.cookie,
      'Content-Type': 'application/json',
      ...(mobile === 'android' ? { 'User-Agent': 'QQMusic 14090008(android 10)' } : {}),
    },
    body,
  });
  if (f(v, 'code') !== 0 || f(v, 'req_0', 'code') !== 0 || f(v, 'req_0', 'data') === null) {
    // A failed envelope decides; req_0 may still claim success.
    const code = str(f(v, 'code') || f(v, 'req_0', 'code'));
    throw requestError(`QQ 音乐请求失败（${code}）`, code === '429');
  }
  return f(v, 'req_0', 'data');
}
/** The failure to report when every alternative failed; a rate limit explains the others. */
const mainFailure = (failures: Error[]): Error =>
  failures.find((error) => parseError(error).codes.includes('RATE_LIMITED')) ?? failures[0]!;
async function qqGet(
  c: Credentials,
  endpoint: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<Json> {
  signal?.throwIfAborted();
  const v = await json(url(endpoint, { ...params, format: 'json', loginUin: c.user_id }), {
    headers: { Referer: 'https://y.qq.com/', Cookie: c.cookie },
    signal: signal ?? null,
  });
  if (f(v, 'code') !== 0) {
    const code = str(f(v, 'code'));
    throw requestError(`QQ 歌单读取失败（${code}）`, code === '429');
  }
  return v;
}
const str_id = (x: Json): string => str(f(x, 'id'));
/** Keeps playlist order; ids the platform no longer describes become unplayable placeholders. */
async function neteaseTracksInOrder(
  c: Credentials,
  ids: string[],
  known: Json[],
): Promise<OnlineTrack[]> {
  const songs = new Map(known.map((x) => [str_id(x), x]));
  const missing = [...new Set(ids.filter((id) => !songs.has(id)))];
  const batches: string[][] = [];
  for (let i = 0; i < missing.length; i += 1000) batches.push(missing.slice(i, i + 1000));
  for (let i = 0; i < batches.length; i += 3) {
    const responses = await Promise.all(
      batches.slice(i, i + 3).map((batch) =>
        neRequest(c, '/api/v3/song/detail', {
          c: JSON.stringify(batch.map((id) => ({ id: Number(id) }))),
        }),
      ),
    );
    for (const response of responses)
      for (const song of list(f(response, 'songs'))) songs.set(str_id(song), song);
  }
  return ids.map((id) => {
    const song = songs.get(id);
    return song
      ? track('netease', song)
      : {
          provider: 'netease',
          id,
          media_id: '',
          album_id: '',
          artists: [],
          track_number: 0,
          disc_number: 0,
          title: `暂不可用的歌曲 ${id}`,
          artist: '',
          album: '',
          duration: 0,
          cover: '',
        };
  });
}
/** Reads pages in parallel batches of up to three and never returns a partial playlist. */
export async function collectPlaylistPages(
  fetchPage: (page: number) => Promise<OnlinePage<OnlineTrack>>,
  expectedCount?: number,
): Promise<OnlineTrack[]> {
  const first = await fetchPage(1);
  if (!first.items.length && first.has_more) throw new Error('歌单分页返回异常');
  const result = [...first.items];
  if (!first.has_more) return result;
  for (let page = 2; page <= 10000;) {
    const count = Math.min(
      expectedCount ? Math.min(3, Math.max(1, Math.ceil(expectedCount / 50) - page + 1)) : 3,
      10001 - page,
    );
    const responses = await Promise.allSettled(
      Array.from({ length: count }, (_, i) => fetchPage(page + i)),
    );
    for (const response of responses) {
      if (response.status === 'rejected') throw response.reason;
      const { items, has_more } = response.value;
      if (!items.length && has_more) throw new Error('歌单分页返回异常');
      result.push(...items);
      if (!has_more) return result;
    }
    page += count;
  }
  throw new Error('歌单分页超出支持范围');
}
export async function refreshTrack(previous: OnlineTrack, c: Credentials): Promise<OnlineTrack> {
  const { provider, id } = previous;
  if (!id || id.length > 160 || !/^[a-zA-Z0-9_:-]+$/.test(id))
    throw new Error('无效的在线歌曲标识');
  let result: OnlineTrack | undefined;
  if (provider === 'netease') {
    const response = await neRequest(c, '/api/v3/song/detail', {
      c: JSON.stringify([{ id: Number(id) }]),
    });
    result = list(f(response, 'songs'))
      .map((song) => track(provider, song))
      .find((song) => song.id === id);
  } else if (provider === 'qq') {
    const response = await qqRequest(c, 'music.pf_song_detail_svr', 'get_song_detail_yqq', {
      song_mid: id,
    });
    result = track(provider, response);
  } else {
    const response = (await catalog(
      'search',
      provider,
      previous.title,
      1,
      c,
    )) as CatalogResults['search'];
    result = response.items.find((song) => song.id.toLowerCase() === id.toLowerCase());
    if (result) {
      result.id = id;
      // Search results do not tell the place of a song in its album.
      if (result.album_id === previous.album_id) {
        result.track_number = previous.track_number ?? 0;
        result.disc_number = previous.disc_number ?? 1;
      }
    }
  }
  if (!result || result.id !== id || !result.title) throw new Error('平台未返回这首歌曲的有效信息');
  return result;
}
export async function allTracks(
  p: MusicProvider,
  id: string,
  expectedCount: number | undefined,
  c: Credentials,
): Promise<OnlineTrack[]> {
  if (!id || id.length > 160) throw new Error('无效的歌单参数');
  if (p === 'netease') {
    const v = await neRequest(c, '/api/v6/playlist/detail', { id, n: 1000, s: 0 });
    return neteaseTracksInOrder(
      c,
      list(f(v, 'playlist', 'trackIds')).map(str_id),
      list(f(v, 'playlist', 'tracks')),
    );
  }
  return collectPlaylistPages(
    (page) => catalog('tracks', p, id, page, c) as Promise<OnlinePage<OnlineTrack>>,
    expectedCount,
  );
}
const qqPortrait = (id: string) =>
  `https://y.gtimg.cn/music/photo_new/T001R800x800M000${encodeURIComponent(id)}.jpg`;

export async function catalog(
  method: keyof CatalogResults,
  p: MusicProvider,
  value: string,
  page: number,
  c: Credentials,
  signal?: AbortSignal,
): Promise<CatalogResults[keyof CatalogResults]> {
  if (
    !Number.isInteger(page) ||
    page < 1 ||
    page > 10000 ||
    typeof value !== 'string' ||
    value.length > 500
  )
    throw new Error('无效的在线查询参数');
  if (isRecommendation(method)) return recommendations(method, p, value, c, signal);
  const search =
    method === 'search' ||
    method === 'searchArtists' ||
    method === 'searchAlbums' ||
    method === 'searchPlaylists';
  if (method !== 'playlists' && !value.trim()) throw new Error('请输入有效查询条件');
  const offset = (page - 1) * 30;
  const ne = (path: string, data: Record<string, Json>) => neRequest(c, path, data, signal);
  if (method === 'personalSongGenres' || method === 'personalAlbumGenres') {
    if (!/^[a-zA-Z0-9]{1,64}$/.test(value)) throw new Error('无效的曲风查询标识');
    const timeout = AbortSignal.timeout(4500);
    const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
    if (p === 'qq') {
      if (method === 'personalAlbumGenres') {
        const detail = await qqRequest(
          c,
          'music.musichallAlbum.AlbumInfoServer',
          'GetAlbumDetail',
          { albumMId: value },
          false,
          abort,
        );
        const info = f(detail, 'basicInfo');
        const genres = list(f(info, 'genres'))
          .map((g) => str(f(g, 'name')).trim())
          .filter(Boolean);
        const genre = str(f(info, 'genre')).trim();
        return genres.length ? genres : genre ? [genre] : [];
      }
      const detail = await qqRequest(
        c,
        'music.pf_song_detail_svr',
        'get_song_detail_yqq',
        { song_mid: value },
        false,
        abort,
      );
      return list(f(detail, 'info', 'genre', 'content'))
        .map((g) => str(f(g, 'value')).trim())
        .filter(Boolean);
    }
    if (p === 'netease' && method === 'personalSongGenres') {
      if (!/^\d+$/.test(value)) throw new Error('无效的网易云歌曲标识');
      const wiki = await neRequest(c, '/api/song/play/about/block/page', { songId: value }, abort);
      // Mood and activity tags also use melody_style. Only read the 曲风 group.
      return list(f(wiki, 'data', 'blocks'))
        .flatMap((b) => list(f(b, 'creatives')))
        .filter(
          (tag) =>
            f(tag, 'creativeType') === 'songTag' &&
            f(tag, 'uiElement', 'mainTitle', 'title') === '曲风',
        )
        .flatMap((tag) => list(f(tag, 'resources')))
        .filter((r) => f(r, 'valid') !== false)
        .map((r) => str(f(r, 'uiElement', 'mainTitle', 'title')).trim())
        .filter(Boolean);
    }
    return [];
  }
  const qq = (module: string, action: string, param: Json, mobile = false) =>
    qqRequest(c, module, action, param, mobile, signal);
  const kg = async (
    path: string,
    router: string,
    params: Record<string, string>,
    body?: Json,
  ): Promise<Json> => {
    const v = await kugou(c, path, params, body, false, router, signal);
    if (f(v, 'status') === 0 || num(v, 'error_code') !== 0) {
      const code = str(f(v, 'error_code'));
      throw requestError(`酷狗请求失败（${code}）`, code === '429');
    }
    return v;
  };
  const tracks = (values: Json): OnlineTrack[] =>
    list(values)
      .map((x) => track(p, x))
      .filter((x) => x.id);
  if (search) {
    let v: Json,
      values: Json,
      total: number,
      next: Json = null;
    const kind =
      method === 'search' ? 0 : method === 'searchArtists' ? 1 : method === 'searchAlbums' ? 2 : 3;
    if (p === 'netease') {
      v = await ne('/api/cloudsearch/pc', {
        s: value,
        type: [1, 100, 10, 1000][kind]!,
        limit: 30,
        offset,
        total: true,
      });
      const key = ['songs', 'artists', 'albums', 'playlists'][kind]!;
      values = f(v, 'result', key);
      total = num(
        f(v, 'result'),
        ['songCount', 'artistCount', 'albumCount', 'playlistCount'][kind]!,
      );
    } else if (p === 'qq') {
      try {
        v = await qq(
          'music.search.SearchCgiService',
          kind === 0 ? 'DoSearchForQQMusicDesktop' : 'DoSearchForQQMusicMobile',
          {
            query: value,
            search_type: kind,
            num_per_page: 30,
            page_num: page,
            highlight: false,
            grp: true,
          },
          kind !== 0,
        );
      } catch (error) {
        signal?.throwIfAborted();
        if (kind !== 0) throw error;
        const legacy = await qqGet(
          c,
          'https://c.y.qq.com/soso/fcgi-bin/client_search_cp',
          {
            w: value,
            p: String(page),
            n: '30',
          },
          signal,
        );
        v = {
          body: {
            song: {
              list: f(legacy, 'data', 'song', 'list'),
              sum: f(legacy, 'data', 'song', 'totalnum'),
            },
          },
        };
      }
      const key = ['song', 'singer', 'album', 'songlist'][kind]!;
      const group = f(v, 'body', key);
      values = Array.isArray(group)
        ? group
        : (f(group, 'list') ?? f(group, 'items') ?? f(v, 'body', `item_${key}`));
      total = Math.max(num(f(v, 'meta'), 'sum'), num(group, 'sum', 'total_num'));
      next = f(v, 'meta', 'nextpage');
    } else {
      v = await kg(
        kind === 0
          ? '/v2/search/song'
          : `/v1/search/${kind === 1 ? 'author' : kind === 2 ? 'album' : 'special'}`,
        'complexsearch.kugou.com',
        {
          keyword: value,
          page: String(page),
          pagesize: '30',
          platform: 'AndroidFilter',
          iscorrection: '1',
          category: '1',
          sorttype: '0',
          searchsong: '0',
          albumhide: '0',
          nocollect: '0',
          privilegefilter: '0',
          area_code: '1',
          dopicfull: '1',
        },
      );
      values = f(v, 'data', 'lists') ?? f(v, 'data', 'info');
      total = num(f(v, 'data'), 'total', 'total_count');
    }
    if (!Array.isArray(values)) {
      if (values === null && total === 0) return { items: [], has_more: false };
      throw new Error('平台搜索返回结构异常');
    }
    const items =
      kind === 0
        ? tracks(values)
        : kind === 2
          ? values.map((x) => album(p, x))
          : kind === 3
            ? values
                .map((x): OnlinePlaylist => {
                  if (p === 'netease') {
                    return {
                      id: str_id(x),
                      name: str(f(x, 'name')),
                      cover: str(f(x, 'coverImgUrl')),
                      count: num(x, 'trackCount'),
                      owned: false,
                    };
                  }
                  if (p === 'qq') {
                    return {
                      id: first(x, 'dissid', 'tid', 'id'),
                      name: first(x, 'dissname', 'title', 'name'),
                      cover: first(x, 'imgurl', 'logo', 'cover'),
                      count: num(x, 'song_count', 'songnum', 'song_cnt'),
                      owned: false,
                    };
                  }
                  return {
                    id: first(x, 'gid', 'global_collection_id', 'specialid'),
                    name: first(x, 'specialname', 'name'),
                    cover: first(x, 'img', 'imgurl').replace('{size}', '400'),
                    count: num(x, 'song_count', 'songcount'),
                    owned: false,
                  };
                })
                .filter((x) => x.id && x.name)
            : values.map((x) => {
                const id = first(
                  x,
                  'singerMID',
                  'singerMid',
                  'singer_mid',
                  'mid',
                  'id',
                  'AuthorId',
                  'SingerId',
                );
                const names = [...new Set([...aliases(x), str(f(x, 'trans'))].filter(Boolean))];
                return {
                  id,
                  name: first(x, 'singerName', 'singer_name', 'name', 'AuthorName', 'SingerName'),
                  ...(names.length ? { aliases: names } : {}),
                  cover:
                    p === 'qq'
                      ? qqPortrait(id)
                      : first(x, 'picUrl', 'Avatar', 'SizableAvatar', 'imgurl').replace(
                          '{size}',
                          '800',
                        ),
                };
              });
    return {
      items,
      has_more:
        items.length > 0 &&
        (next !== null ? Number(next) > page : total > 0 ? page * 30 < total : items.length >= 30),
    } as CatalogResults[typeof method];
  }
  if (method === 'playlists') {
    if (!c.user_id) throw new Error('NOT_CONNECTED: 请先连接账号');
    if (p === 'netease') {
      const v = await ne('/api/user/playlist', {
        uid: c.user_id,
        limit: 30,
        offset,
        includeVideo: false,
      });
      return {
        items: list(f(v, 'playlist')).map((x) => ({
          id: str(f(x, 'id')),
          name: str(f(x, 'name')),
          cover: str(f(x, 'coverImgUrl')),
          count: num(x, 'trackCount'),
          revision: first(x, 'trackUpdateTime', 'updateTime'),
          owned: str(f(x, 'creator', 'userId')) === c.user_id,
        })),
        has_more: f(v, 'more') === true,
      };
    }
    if (p === 'kugou') {
      const v = await kg(
        '/v7/get_all_list',
        'cloudlist.service.kugou.com',
        { plat: '1', userid: c.user_id, token: cookie(c.cookie, 'token') },
        {
          userid: c.user_id,
          token: cookie(c.cookie, 'token'),
          total_ver: 979,
          type: 2,
          page,
          pagesize: 30,
        },
      );
      const values = list(f(v, 'data', 'info'));
      return {
        items: values.map((x) => ({
          id: first(x, 'listid', 'list_id'),
          name: first(x, 'name', 'listname'),
          cover: first(x, 'pic', 'imgurl', 'cover', 'cover_url').replace('{size}', '600'),
          count: num(x, 'count', 'songcount'),
          revision: first(x, 'list_update_time', 'update_time', 'mtime'),
          owned: first(x, 'list_create_userid', 'userid') === c.user_id,
        })),
        has_more: values.length >= 30,
      };
    }
    const results = await Promise.allSettled([
      qq('music.musicasset.PlaylistBaseRead', 'GetPlaylistByUin', { uin: c.user_id }).catch(
        (error: Error) =>
          qqGet(c, 'https://c.y.qq.com/rsc/fcgi-bin/fcg_user_created_diss', {
            hostuin: c.user_id,
            hostUin: '0',
            sin: String(offset),
            size: '30',
            platform: 'yqq.json',
          }).catch((fallbackError: Error) => {
            throw mainFailure([error, fallbackError]);
          }),
      ),
      qqGet(c, 'https://c.y.qq.com/fav/fcgi-bin/fcg_get_profile_order_asset.fcg', {
        ct: '20',
        cid: '205360956',
        userid: c.user_id,
        reqtype: '3',
        sin: String(offset),
        ein: String(offset + 29),
      }),
    ]);
    const failures = results.filter((x) => x.status === 'rejected');
    if (failures.length === results.length)
      throw mainFailure(failures.map((x) => x.reason as Error));
    const items: CatalogResults['playlists']['items'] = [];
    let more = false;
    results.forEach((r, index) => {
      if (r.status !== 'fulfilled') return;
      const modern = f(r.value, 'v_playlist');
      let values = list(modern ?? f(r.value, 'data', index === 0 ? 'disslist' : 'cdlist'));
      more ||= modern !== null ? values.length > offset + 30 : values.length >= 30;
      if (modern !== null) values = values.slice(offset, offset + 30);
      for (const raw of values) {
        const x = f(raw, 'dirinfo') ?? f(raw, 'basic') ?? raw;
        let id = first(x, 'tid', 'dissid', 'diss_id', 'id');
        if (!id || id === '0')
          id = num(x, 'dirid', 'dirId') ? `dir:${num(x, 'dirid', 'dirId')}` : '';
        if (!id || items.some((x) => x.id === id)) continue;
        let cover = first(x, 'bigpicUrl', 'picUrl', 'albumPicUrl', 'picurl', 'picurl2', 'pic_url');
        if (cover.startsWith('//')) cover = `https:${cover}`;
        items.push({
          id,
          name:
            first(x, 'title', 'name', 'diss_name', 'dissname', 'dirName', 'dir_name') ||
            (id === 'dir:201' ? '我喜欢' : `歌单 ${id}`),
          cover,
          count: num(x, 'song_cnt', 'songnum', 'song_count', 'total_song_num', 'songNum'),
          revision: first(x, 'modify_time', 'update_time', 'mtime', 'updateTime'),
          owned: index === 0,
        });
      }
    });
    return { items, has_more: more };
  }
  if (method === 'tracks') {
    if (p === 'netease') {
      const v = await ne('/api/v6/playlist/detail', { id: value, n: 50, s: 0 });
      const all = list(f(v, 'playlist', 'trackIds'));
      const ids = all.slice((page - 1) * 50, page * 50).map(str_id);
      if (!ids.length) return { items: [], has_more: false };
      return {
        playlist: {
          name: str(f(v, 'playlist', 'name')),
          cover: str(f(v, 'playlist', 'coverImgUrl')),
        },
        items: await neteaseTracksInOrder(c, ids, list(f(v, 'playlist', 'tracks'))),
        has_more: page * 50 < all.length,
      };
    }
    if (p === 'qq') {
      const directory = value.startsWith('dir:');
      const rawId = directory ? value.slice(4) : value;
      const id = Number(rawId);
      if (!/^\d+$/.test(rawId) || !Number.isSafeInteger(id) || id <= 0)
        throw new Error('无效的 QQ 歌单标识');
      if (directory && !c.user_id) throw new Error('NOT_CONNECTED: 请先连接 QQ 音乐账号');
      const v = await qq('music.srfDissInfo.DissInfo', 'CgiGetDiss', {
        // QQ requires JSON numbers here; a string disstid returns code 10004.
        disstid: directory ? 0 : id,
        dirid: directory ? id : 0,
        tag: 1,
        song_begin: (page - 1) * 50,
        song_num: 50,
        userinfo: 1,
        orderlist: 1,
        onlysonglist: 0,
      });
      if (!Array.isArray(f(v, 'songlist'))) throw new Error('QQ 歌单曲目返回结构异常');
      const info = f(v, 'dirinfo') ?? f(v, 'dissinfo') ?? v;
      const cover = first(info, 'large_pic', 'picurl', 'picUrl', 'logo', 'pic_url', 'cover');
      return {
        playlist: {
          name: first(info, 'title', 'dissname', 'diss_name', 'name', 'dir_name'),
          cover: cover.startsWith('//') ? 'https:' + cover : cover,
        },
        items: tracks(f(v, 'songlist')),
        has_more: page * 50 < num(v, 'total_song_num'),
      };
    }
    const v = await kg(
      '/v4/get_list_all_file_v3',
      'cloudlist.service.kugou.com',
      {},
      {
        listid: value,
        userid: c.user_id,
        token: cookie(c.cookie, 'token'),
        type: 0,
        page,
        pagesize: 50,
        area_code: 1,
        allplatform: 1,
        show_cover: 1,
      },
    );
    const values = f(v, 'data', 'info') ?? f(v, 'data', 'list');
    const info = f(v, 'data', 'listinfo') ?? f(v, 'data');
    return {
      playlist: {
        name: first(info, 'listname', 'name', 'specialname'),
        cover: first(info, 'pic', 'imgurl', 'cover', 'cover_url').replace('{size}', '600'),
      },
      items: tracks(values),
      has_more: num(f(v, 'data'), 'count', 'total', 'total_count')
        ? page * 50 < num(f(v, 'data'), 'count', 'total', 'total_count')
        : list(values).length >= 50,
    };
  }
  if (method === 'artistSongs') {
    if (p === 'netease') {
      const v = await ne('/api/v1/artist/songs', {
        id: value,
        private_cloud: true,
        work_type: 1,
        order: 'hot',
        offset,
        limit: 30,
      });
      return { items: tracks(f(v, 'songs')), has_more: f(v, 'more') === true };
    }
    if (p === 'qq') {
      const v = await qq('musichall.song_list_server', 'GetSingerSongList', {
        singerMid: value,
        order: 1,
        num: 30,
        begin: offset,
      });
      return {
        items: tracks(f(v, 'songList')),
        has_more: offset + list(f(v, 'songList')).length < num(v, 'totalNum'),
      };
    }
    const v = await kg(
      '/kmr/v1/audio_group/author',
      'openapi.kugou.com',
      {},
      { author_id: value, page, pagesize: 30, sort: 1, area_code: 'all' },
    );
    return { items: tracks(f(v, 'data')), has_more: page * 30 < num(v, 'total') };
  }
  if (method === 'artistAlbums') {
    const v =
      p === 'netease'
        ? await ne(`/api/artist/albums/${value}`, { limit: 30, offset, total: true })
        : p === 'qq'
          ? await qq('music.musichallAlbum.AlbumListServer', 'GetAlbumList', {
              singerMid: value,
              order: 0,
              number: 30,
              begin: offset,
            })
          : await kg(
              '/kmr/v1/author/albums',
              'openapi.kugou.com',
              {},
              { author_id: value, page, pagesize: 30, sort: 1, category: 1, area_code: 'all' },
            );
    return {
      items: list(f(v, p === 'netease' ? 'hotAlbums' : p === 'qq' ? 'albumList' : 'data')).map(
        (x) => album(p, x),
      ),
      has_more: p === 'netease' ? f(v, 'more') === true : page * 30 < num(v, 'total'),
    };
  }
  if (method === 'artist' || method === 'personalArtistCover') {
    if (method === 'personalArtistCover' && p === 'qq') {
      const cover = qqPortrait(value);
      const timeout = AbortSignal.timeout(4500);
      const response = await fetch(cover, {
        method: 'HEAD',
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return response.ok && response.headers.get('content-type')?.startsWith('image/') ? cover : '';
    }
    const v =
      p === 'netease'
        ? await ne('/api/artist/head/info/get', { id: value })
        : p === 'qq'
          ? await qq('music.musichallSinger.SingerInfoInter', 'GetSingerDetail', {
              singer_mids: [value],
              pic: 1,
              wiki_singer: 1,
              ex_singer: 1,
              group_singer: 1,
              photos: 1,
            })
          : await kg('/kmr/v3/author', 'openapi.kugou.com', {}, { author_id: value });
    const x =
      p === 'netease'
        ? f(v, 'data', 'artist')
        : p === 'qq'
          ? (list(f(v, 'singer_list'))[0] ?? null)
          : f(v, 'data');
    const cover =
      p === 'qq'
        ? qqPortrait(value)
        : first(x, 'avatar', 'sizable_avatar').replace('{size}', '800');
    if (method === 'personalArtistCover') return cover;
    const songs = (await catalog('artistSongs', p, value, 1, c)) as OnlinePage<OnlineTrack>;
    return {
      id: value,
      name: p === 'qq' ? str(f(x, 'basic_info', 'name')) : first(x, 'name', 'author_name'),
      cover,
      // Only QQ Music has wide photos. NetEase's `cover` is a nearly square crop, mostly of the
      // avatar, and Kugou only publishes a square avatar.
      banner: p === 'qq' ? first(f(x, 'pic'), 'big_black', 'big_white') : '',
      description: p === 'qq' ? str(f(x, 'ex_info', 'desc')) : first(x, 'briefDesc', 'intro'),
      songs: songs.items,
      songs_has_more: songs.has_more,
    };
  }
  if (method === 'album') {
    if (p === 'netease') {
      const v = await ne(`/api/v1/album/${value}`, {});
      return { album: album(p, f(v, 'album')), tracks: tracks(f(v, 'songs')) };
    }
    if (p === 'qq') {
      const v = await qq('music.musichallAlbum.AlbumInfoServer', 'GetAlbumDetail', {
        albumMId: value,
      });
      const a = album(p, f(v, 'basicInfo'));
      a.company = str(f(v, 'company', 'name'));
      a.artists = links(f(v, 'singer', 'singerList'), 'mid');
      const songs: OnlineTrack[] = [];
      for (let n = 0; n < 1000; n++) {
        const data = await qq('music.musichallAlbum.AlbumSongList', 'GetAlbumSongList', {
          albumMid: value,
          begin: n * 30,
          num: 30,
        });
        const batch = tracks(f(data, 'songList'));
        songs.push(...batch);
        if (songs.length >= num(data, 'totalNum')) break;
        if (!batch.length) throw new Error('专辑曲目读取不完整');
      }
      a.count = songs.length;
      return { album: a, tracks: songs };
    }
    const v = await kg(
      '/kmr/v2/albums',
      'openapi.kugou.com',
      {},
      {
        data: [{ album_id: value }],
        is_buy: 0,
        fields:
          'album_id,album_name,publish_date,sizable_cover,intro,language,authors,author_name,publish_company',
      },
    );
    const songs: OnlineTrack[] = [];
    for (let n = 1; n <= 1000; n++) {
      const data = await kg(
        '/v1/album_audio/lite',
        'openapi.kugou.com',
        {},
        { album_id: value, page: n, pagesize: 30, is_buy: '' },
      );
      const batch = tracks(f(data, 'data', 'songs'));
      songs.push(...batch);
      if (songs.length >= num(f(data, 'data'), 'total')) break;
      if (!batch.length) throw new Error('专辑曲目读取不完整');
    }
    const a = album(p, list(f(v, 'data'))[0] ?? null);
    a.count = songs.length;
    return { album: a, tracks: songs };
  }
  throw new Error('不支持的在线查询');
}
