import { neRequest, qqRequest, track as normalizeTrack } from '@main/online/catalog.js';
import { kugou, kugouClient } from '@main/online/platforms.js';
import type { Credentials } from '@main/online/platforms.js';
import { cookie, field as f, list, requestError, str } from '@main/online/http.js';
import type { Json } from '@main/online/http.js';
import type { OnlineTrack, OnlineQuality } from '@shared/music-catalog.js';
export interface OnlineStream {
  url: string;
  referer: string;
  quality?: string;
  /** A higher quality could not be checked reliably during this resolution. */
  temporaryFallback?: boolean;
  mediaType?: 'audio/mp4';
  loudness?: { lufs: number; peak: number };
}

export const dolbySourceQuality = 'dolbyAudio';

/** A platform audio address, or null when it is malformed or not HTTP(S). */
function httpAddress(value: string, base?: string): URL | null {
  const address = value ? URL.parse(value, base) : null;
  return address && (address.protocol === 'http:' || address.protocol === 'https:')
    ? address
    : null;
}

/** The platform's Dolby candidates, best first; each is only a DD+ JOC claim until decoded. */
export async function resolveDolbyAudio(
  track: OnlineTrack,
  c: Credentials,
  signal?: AbortSignal,
): Promise<OnlineStream[]> {
  signal?.throwIfAborted();
  if (track.provider === 'netease' && /^\d+$/.test(track.id)) {
    const result = await neRequest(
      c,
      '/api/song/enhance/player/url/v1',
      { ids: `[${track.id}]`, level: 'dolby', encodeType: 'mp4' },
      signal,
    );
    const data = list(f(result, 'data'))[0] ?? null;
    if (!data || f(data, 'code') === 429 || Number(f(data, 'code')) >= 500)
      throw new Error('网易云杜比音源响应异常');
    const address = httpAddress(str(f(data, 'url')));
    if (
      address &&
      f(data, 'code') === 200 &&
      f(data, 'freeTrialInfo') === null &&
      str(f(data, 'level')).toLowerCase() === 'dolby'
    ) {
      return [
        {
          url: address.href,
          referer: 'https://music.163.com/',
          quality: dolbySourceQuality,
          mediaType: 'audio/mp4',
        },
      ];
    }
  } else if (track.provider === 'qq' && /^[a-z\d_-]+$/i.test(track.id)) {
    // The track volume describes the stereo mix, not the Dolby one.
    const { media, detailFailed } = await qqPlaybackInfo(track, c, signal, false);
    const ids = [...new Set([media, track.id].filter(Boolean))];
    // D003 (768 kbps) and D001 (448 kbps) are DD+ JOC, best first; QQ's D004 is AC-4.
    const prefixes = ['D003', 'D001'];
    const filenames = prefixes.flatMap((prefix) =>
      ids.flatMap((id) => [`${prefix}${id}${id}.mp4`, `${prefix}${id}.mp4`]),
    );
    const result = await qqRequest(
      c,
      'music.vkey.GetVkey',
      'UrlGetVkey',
      {
        guid: String(Date.now()),
        songmid: filenames.map(() => track.id),
        songtype: filenames.map(() => 0),
        uin: c.user_id || '0',
        loginflag: 1,
        platform: '23',
        filename: filenames,
      },
      false,
      signal,
    );
    const infos = f(result, 'midurlinfo');
    if (!Array.isArray(infos)) throw new Error('QQ 杜比音源响应异常');
    const bases = list(f(result, 'sip')).map(str).filter(Boolean);
    if (!bases.length) bases.push('https://ws.stream.qqmusic.qq.com/');
    // Like ordinary QQ audio, a relative file is tried on every CDN host; an absolute address
    // needs no host. A malformed address or host only drops that one candidate.
    const candidates = new Map<string, { priority: number; stream: OnlineStream }>();
    for (const info of infos) {
      const purl = str(f(info, 'purl'));
      if (f(info, 'result') !== 0 || !purl) continue;
      const absolute = httpAddress(purl);
      const addresses = absolute ? [absolute] : bases.map((base) => httpAddress(purl, base));
      for (const address of addresses) {
        if (!address) continue;
        const filename = address.pathname.split('/').pop() ?? '';
        const prefix = /^(?:M8)?(D00[13])[\w-]+\.mp4$/i.exec(filename)?.[1]?.toUpperCase();
        const key = `${address.host}/${filename}`;
        if (prefix && !candidates.has(key))
          candidates.set(key, {
            priority: prefixes.indexOf(prefix),
            stream: {
              url: address.href,
              referer: 'https://y.qq.com/',
              quality: dolbySourceQuality,
              mediaType: 'audio/mp4',
            },
          });
      }
    }
    if (
      !candidates.size &&
      (detailFailed ||
        infos.some((info) => f(info, 'result') === 429 || f(info, 'result') === null))
    )
      throw new Error('QQ 杜比音源信息请求失败');
    // The response order is the platform's; quality order is ours. The sort keeps host order.
    return [...candidates.values()]
      .sort((a, b) => a.priority - b.priority)
      .map((candidate) => candidate.stream);
  }
  return [];
}

/** The audio file of a Dolby candidate; a file that cannot decode fails on every host. */
export const dolbyCandidateFile = (stream: OnlineStream): string =>
  new URL(stream.url).pathname.split('/').pop() ?? '';

/** Identifies a Dolby candidate (host and file) across signed-address refreshes. */
export const dolbyCandidateKey = (stream: OnlineStream): string =>
  `${new URL(stream.url).host}/${dolbyCandidateFile(stream)}`;

/** The media id for file names and, for stereo playback, the track's volume. */
async function qqPlaybackInfo(
  track: OnlineTrack,
  c: Credentials,
  signal: AbortSignal | undefined,
  stereo: boolean,
) {
  let media = track.media_id;
  let detailFailed = false;
  let volume = stereo ? track.volume : undefined;
  // Search results carry neither volume nor always a media id; the song detail has both.
  if (!media || (stereo && !volume)) {
    // The song id itself is still tried if the detail is unavailable.
    const detail = await qqRequest(
      c,
      'music.pf_song_detail_svr',
      'get_song_detail_yqq',
      { song_mid: track.id },
      false,
      signal,
    ).catch(() => {
      signal?.throwIfAborted();
      detailFailed = !media;
      return null;
    });
    if (detail) {
      const song = normalizeTrack('qq', f(detail, 'track_info'));
      media ||= song.media_id;
      if (stereo && song.id === track.id) volume = song.volume;
    }
  }
  if (media && !/^[a-z\d_-]+$/i.test(media)) throw new Error('无效 QQ 音频标识');
  return { media, volume, detailFailed };
}

export async function resolveAudio(
  track: OnlineTrack,
  quality: OnlineQuality,
  c: Credentials,
  signal?: AbortSignal,
): Promise<OnlineStream> {
  signal?.throwIfAborted();
  if (
    !track ||
    !['qq', 'netease', 'kugou'].includes(track.provider) ||
    !/^[a-z\d_-]+$/i.test(track.id) ||
    !['standard', 'high', 'lossless', 'hires'].includes(quality)
  )
    throw new Error('无效在线歌曲或音质');
  let temporaryFallback = false;
  if (track.provider === 'netease') {
    if (!/^\d+$/.test(track.id)) throw new Error('无效网易云歌曲 ID');
    const levels =
      quality === 'hires'
        ? ['hires', 'lossless', 'exhigh', 'standard']
        : quality === 'lossless'
          ? ['lossless', 'exhigh', 'standard']
          : quality === 'high'
            ? ['exhigh', 'standard']
            : ['standard'];
    for (const level of levels) {
      let v: Json;
      try {
        v = await neRequest(
          c,
          '/api/song/enhance/player/url/v1',
          {
            ids: `[${track.id}]`,
            level,
            encodeType: 'flac',
          },
          signal,
        );
      } catch (error) {
        signal?.throwIfAborted();
        // Accounts without Hi-Res access may reject the level outright.
        if (level === 'hires') {
          temporaryFallback = true;
          continue;
        }
        throw error;
      }
      const data = list(f(v, 'data'))[0] ?? null;
      if (!data || f(data, 'code') === 429 || Number(f(data, 'code')) >= 500)
        temporaryFallback = true;
      const address = str(f(data, 'url'));
      if (address && f(data, 'code') === 200 && f(data, 'freeTrialInfo') === null) {
        // The stereo gain is relative to -18 LUFS, as checked against the served audio.
        const gain = Number(str(f(data, 'gain')).trim() || NaN);
        const peak = Number(str(f(data, 'peak')).trim() || NaN);
        const loudness =
          Number.isFinite(gain) && Number.isFinite(peak) && peak > 0
            ? { lufs: -18 - gain, peak }
            : undefined;
        return {
          url: address,
          referer: 'https://music.163.com/',
          temporaryFallback,
          ...(loudness && { loudness }),
          quality:
            str(f(data, 'level')) === 'hires'
              ? 'hires'
              : str(f(data, 'type')).toLowerCase() === 'flac'
                ? 'lossless'
                : str(f(data, 'type')).toUpperCase() +
                  ' · ' +
                  Math.round(Number(f(data, 'br')) / 1000) +
                  ' kbps',
        };
      }
    }
  } else if (track.provider === 'qq') {
    const { media, volume, detailFailed } = await qqPlaybackInfo(track, c, signal, true);
    const formats =
      quality === 'hires'
        ? ['RS01:flac', 'F000:flac', 'M800:mp3', 'M500:mp3', 'C400:m4a']
        : quality === 'lossless'
          ? ['F000:flac', 'M800:mp3', 'M500:mp3', 'C400:m4a']
          : quality === 'high'
            ? ['M800:mp3', 'M500:mp3', 'C400:m4a']
            : ['M500:mp3', 'C400:m4a'];
    const filenames = [
      ...new Set(
        formats.flatMap((format) => {
          const [prefix, ext] = format.split(':');
          return [media, track.id].filter(Boolean).map((id) => `${prefix!}${id}.${ext!}`);
        }),
      ),
    ];
    const v = await qqRequest(
      c,
      'vkey.GetVkeyServer',
      'CgiGetVkey',
      {
        guid: String(Date.now()),
        songmid: filenames.map(() => track.id),
        songtype: filenames.map(() => 0),
        uin: c.user_id || '0',
        loginflag: 1,
        platform: '20',
        filename: filenames,
      },
      false,
      signal,
    );
    const rejected: number[] = [];
    let invalid = false,
      unreachable = false;
    for (const info of list(f(v, 'midurlinfo'))) {
      const purl = str(f(info, 'purl'));
      if (f(info, 'result') === 429 || f(info, 'result') === null) temporaryFallback = true;
      if (f(info, 'result') !== 0 || !purl) continue;
      const bases = list(f(v, 'sip')).map(str).filter(Boolean);
      if (!bases.length) bases.push('https://ws.stream.qqmusic.qq.com/');
      // A malformed or unreachable address only skips itself; an absolute one needs no host.
      const absolute = httpAddress(purl);
      for (const address of absolute ? [absolute] : bases.map((base) => httpAddress(purl, base))) {
        if (!address) {
          invalid = true;
          continue;
        }
        let response: Response;
        try {
          response = await fetch(address, {
            headers: {
              Referer: 'https://y.qq.com/',
              Range: 'bytes=0-0',
              'Accept-Encoding': 'identity',
            },
            signal: signal
              ? AbortSignal.any([signal, AbortSignal.timeout(8000)])
              : AbortSignal.timeout(8000),
          });
          // A host that drops the connection after its headers is unreachable too.
          await response.body?.cancel();
        } catch (error) {
          signal?.throwIfAborted();
          console.debug('QQ 音频地址无法连接', error instanceof Error ? error.name : 'Error');
          unreachable = true;
          continue;
        }
        if (response.ok) {
          const prefix = str(f(info, 'filename')).slice(0, 4) || purl.split('/').pop()?.slice(0, 4);
          // Choose the reference for the file we actually got, including quality fallback.
          const reference = prefix === 'F000' || prefix === 'RS01' ? -18 : -18.04;
          const loudness = volume && { lufs: reference - volume.gain, peak: volume.peak };
          return {
            url: address.href,
            referer: 'https://y.qq.com/',
            temporaryFallback: temporaryFallback || detailFailed,
            ...(loudness && { loudness }),
            quality:
              prefix === 'RS01'
                ? 'hires'
                : prefix === 'F000'
                  ? 'lossless'
                  : prefix === 'M800'
                    ? 'MP3 · 320 kbps'
                    : prefix === 'M500'
                      ? 'MP3 · 128 kbps'
                      : 'AAC · 96 kbps',
          };
        }
        rejected.push(response.status);
      }
      // Moving to a lower candidate after all its predecessor's hosts failed.
      temporaryFallback = true;
    }
    const infos = list(f(v, 'midurlinfo'));
    if (infos.some((info) => Number(f(info, 'result')) === 104013))
      throw new Error('AUDIO_RESTRICTED: 当前账号的播放设备受限，平台未提供完整音频');
    if (rejected.length)
      throw new Error(
        `QQ 音频服务器拒绝读取（HTTP ${[...new Set(rejected)].join(' / ')}），已尝试其他音质和地址`,
      );
    if (unreachable) throw new Error('无法连接 QQ 音频服务器，已尝试其他音质和地址');
    if (invalid) throw new Error('无效 QQ 音频地址');
    const codes = infos.map((info) => str(f(info, 'result'))).filter(Boolean);
    throw new Error(
      `AUDIO_RESTRICTED: 平台未返回此曲的完整音频（返回码：${codes.join(' / ')}），可能是账号授权、地区或曲目可用性限制`,
    );
  } else {
    let hiresHash = '';
    if (quality === 'hires') {
      const details = await kugou(
        c,
        '/v2/get_res_privilege/lite',
        {},
        {
          appid: Number(kugouClient.appid),
          area_code: 1,
          behavior: 'play',
          clientver: Number(kugouClient.clientver),
          need_hash_offset: 1,
          relate: 1,
          support_verify: 1,
          resource: [
            {
              type: 'audio',
              page_id: 0,
              hash: track.id.toLowerCase(),
              album_id: track.album_id || '0',
            },
          ],
          qualities: ['high'],
        },
        false,
        'media.store.kugou.com',
        signal,
      ).catch(() => {
        signal?.throwIfAborted();
        return null;
      });
      if (!list(f(details, 'data')).length) temporaryFallback = true;
      hiresHash = str(
        f(
          list(f(list(f(details, 'data'))[0] ?? null, 'relate_goods')).find(
            (x) => f(x, 'level') === 6 && f(x, 'quality') === 'high',
          ) ?? null,
          'hash',
        ),
      );
      if (hiresHash && !/^[a-f\d]{32}$/i.test(hiresHash)) {
        temporaryFallback = true;
        hiresHash = '';
      }
    }
    const qualities =
      quality === 'hires' || quality === 'lossless'
        ? ['flac', '320', '128']
        : quality === 'high'
          ? ['320', '128']
          : ['128'];
    if (hiresHash) qualities.unshift('high');
    // Why the last quality tried got no answer; only an answer without audio is a restriction.
    let failure: Error | null = null;
    for (const q of qualities) {
      let v: Json;
      try {
        v = await kugou(
          c,
          '/v5/url',
          {
            album_id: track.album_id || '0',
            area_code: '1',
            hash: q === 'high' ? hiresHash.toLowerCase() : track.id.toLowerCase(),
            ssa_flag: 'is_fromtrack',
            version: '11430',
            page_id: '967177915',
            quality: q,
            album_audio_id: track.media_id || '0',
            behavior: 'play',
            pid: '411',
            cmd: '26',
            pidversion: '3001',
            IsFreePart: '0',
            ppage_id: '356753938,823673182,967485191',
            cdnBackup: '1',
            module: '',
            clientver: '11430',
            userid: c.user_id || '0',
            token: cookie(c.cookie, 'token'),
          },
          undefined,
          false,
          'trackercdn.kugou.com',
          signal,
        );
        failure = null;
      } catch (error) {
        signal?.throwIfAborted();
        // A rejected quality falls through to the next lower one.
        temporaryFallback = true;
        failure = error as Error;
        continue;
      }
      const data = f(v, 'data') ?? v;
      const address = str(list(f(data, 'url'))[0] ?? f(data, 'play_url') ?? f(data, 'url'));
      const duration = Number(f(data, 'timeLength')) || Number(f(data, 'timelength')) / 1000;
      if (
        address &&
        !Number(f(data, 'is_free_part')) &&
        !Number(f(data, 'is_trial')) &&
        !(duration > 0 && track.duration > 0 && duration + 5 < track.duration * 0.9)
      ) {
        const extension = (
          str(f(data, 'extName')) ||
          str(f(data, 'extname')) ||
          str(f(data, 'format')) ||
          new URL(address).pathname.split('.').pop() ||
          ''
        ).toLowerCase();
        const bitrate =
          Number(f(data, 'bitRate')) || Number(f(data, 'bitrate')) || Number(f(data, 'bit_rate'));
        const kbps = bitrate < 1000 ? bitrate : Math.round(bitrate / 1000);
        const returnedHash = str(f(data, 'hash') ?? f(data, 'fileHash') ?? f(data, 'filehash'));
        // The tracker reports integrated LUFS in volume and true peak in dBTP.
        const lufs = Number(str(f(data, 'volume')).trim() || NaN);
        const peakDb = Number(str(f(data, 'volume_peak')).trim() || NaN);
        const peak = 10 ** (peakDb / 20);
        const loudness =
          Number.isFinite(lufs) && lufs < 0 && Number.isFinite(peak) && peak > 0
            ? { lufs, peak }
            : undefined;
        return {
          url: address,
          referer: 'https://www.kugou.com/',
          temporaryFallback,
          ...(loudness && { loudness }),
          quality:
            extension === 'flac'
              ? q === 'high' && returnedHash.toLowerCase() === hiresHash.toLowerCase()
                ? 'hires'
                : 'lossless'
              : extension && kbps > 0
                ? extension.toUpperCase() + ' · ' + kbps + ' kbps'
                : 'unknown',
        };
      }
      // Refusals carry a nonzero status and trials an address; anything else is a failed request.
      const code = str(f(v, 'error_code'));
      const limited = code === '429';
      if (limited || (!address && !Number(f(v, 'status')))) {
        temporaryFallback = true;
        failure = requestError(`酷狗请求失败（${code || '返回结构异常'}）`, limited);
      }
    }
    if (failure) throw failure;
  }
  throw new Error('AUDIO_RESTRICTED: 平台未提供完整音频，请检查账号登录、会员或单曲购买权限');
}
