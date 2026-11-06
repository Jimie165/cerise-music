import type { MusicProvider, OnlineTrack } from '@shared/music-catalog.js';
import { foldLyricsMatchText } from '@shared/lyricsMatchCharacters.js';

const normalize = (value: string) =>
  foldLyricsMatchText(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

function artistNames(track: OnlineTrack): string[][] {
  return (
    track.artists?.length
      ? track.artists.map((artist) => artist.name)
      : track.artist.split(/\s*[/、;]\s*/)
  )
    .filter((name) => normalize(name))
    .map((name) => {
      // QQ includes CJK aliases/readings, e.g. 爱美 (愛美) and 前島亜美 (まえしまあみ).
      const alias = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(name.normalize('NFKC'));
      if (
        alias &&
        /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}・ー\s]+$/u.test(alias[2]!) &&
        !/カバー|トリビュート|ライブ|カラオケ|伴奏|翻唱|现场/.test(alias[2]!)
      ) {
        return [normalize(alias[1]!), normalize(alias[2]!)];
      }
      return [normalize(name)];
    });
}

function titleIdentity(title: string): { title: string; version: string } {
  const value = foldLyricsMatchText(title).toLowerCase();
  const version = [
    /\blive\b|现场|演唱会|ライブ/,
    /\binstrumental\b|\boff[\s-]*vocal\b|\bkaraoke\b|伴奏|カラオケ/,
    /\bremix\b|重混/,
    /\bacoustic\b|不插电/,
    /\bcover\b|翻唱|カバー/,
    /\btv[\s-]*(?:size|edit|version)\b|\bshort[\s-]*(?:ver|version|edit)\b|剪辑版/,
    /\bradio[\s-]*edit\b/,
    /\bsped[\s-]*up\b|\bslowed\b|加速版|慢速版/,
    /\bremaster(?:ed)?\b|重制版/,
  ]
    .map((pattern, index) => (pattern.test(value) ? String(index) : ''))
    .filter(Boolean)
    .join(',');
  // Only remove soundtrack descriptions; arbitrary version annotations remain significant.
  const main = value.replace(/\(([^()]*)\)/g, (annotation, content: string) =>
    /主题曲|片头曲|片尾曲|插曲|主題歌|挿入歌|オープニング|エンディング|\b(?:op|ed|opening|ending)\s*(?:theme|曲)\b/.test(
      content,
    )
      ? ''
      : annotation,
  );
  return { title: normalize(main), version };
}

/** Deliberately conservative: uncertain recordings must never play automatically. */
export function fallbackCandidates(original: OnlineTrack, tracks: OnlineTrack[]): OnlineTrack[] {
  const title = titleIdentity(original.title);
  const artists = artistNames(original);
  const sameArtists = (track: OnlineTrack) => {
    const remaining = artistNames(track);
    if (!artists.length || artists.length !== remaining.length) return false;
    return artists.every((names) => {
      const index = remaining.findIndex((candidate) =>
        names.some((name) => candidate.includes(name)),
      );
      if (index < 0) return false;
      remaining.splice(index, 1);
      return true;
    });
  };
  const seen = new Set<string>();
  return tracks
    .flatMap((track) => {
      const key = `${track.provider}/${track.id}`;
      if (seen.has(key)) return [];
      seen.add(key);
      const candidateTitle = titleIdentity(track.title);
      const delta = Math.abs(track.duration - original.duration);
      // The cap scales with track length, allowing small metadata offsets without
      // accepting a different cut of a short song. Album agreement is a ranking hint.
      const tolerance = Math.min(10, Math.max(3, original.duration * 0.025));
      if (
        track.provider === original.provider ||
        !title.title ||
        title.title !== candidateTitle.title ||
        title.version !== candidateTitle.version ||
        !sameArtists(track) ||
        original.duration <= 0 ||
        track.duration <= 0 ||
        delta > tolerance
      )
        return [];
      const exactTitle = normalize(original.title) === normalize(track.title);
      const sameAlbum =
        Boolean(normalize(original.album)) && normalize(original.album) === normalize(track.album);
      const score =
        (exactTitle ? 50 : 45) + 30 + 15 * (1 - delta / tolerance) + (sameAlbum ? 5 : 0);
      return [{ track, score, delta }];
    })
    .sort((a, b) => b.score - a.score || a.delta - b.delta)
    .slice(0, 3)
    .map(({ track }) => track);
}

export function isSourceFailure(error: unknown): error is Error {
  return error instanceof Error && /(?:^|: )(?:AUDIO_UNAVAILABLE|DECODE): /.test(error.message);
}

export async function loadWithFallback<T>(
  original: OnlineTrack,
  options: {
    enabled: boolean;
    check: () => void;
    providers: () => Promise<MusicProvider[]>;
    search: (provider: MusicProvider, keyword: string) => Promise<OnlineTrack[]>;
    load: (track: OnlineTrack) => Promise<T>;
  },
): Promise<T> {
  try {
    return await options.load(original);
  } catch (originalError) {
    options.check();
    if (!options.enabled || !isSourceFailure(originalError)) throw originalError;
    const failures: string[] = [];
    const providerNames: Record<MusicProvider, string> = {
      netease: '网易云音乐',
      qq: 'QQ 音乐',
      kugou: '酷狗音乐',
    };
    for (const provider of await options.providers()) {
      options.check();
      if (provider === original.provider) continue;
      let tracks: OnlineTrack[];
      try {
        tracks = await options.search(provider, `${original.title} ${original.artist}`.trim());
        options.check();
        if (!fallbackCandidates(original, tracks).length && original.artist.trim()) {
          // Platform aliases can make a combined query miss an otherwise valid recording.
          tracks = [...tracks, ...(await options.search(provider, original.title))];
        }
      } catch (error) {
        options.check();
        console.warn(`无法搜索备用音源 ${provider}:`, error);
        failures.push(`${providerNames[provider]}：搜索失败`);
        continue;
      }
      options.check();
      const candidates = fallbackCandidates(original, tracks);
      if (!candidates.length) {
        failures.push(`${providerNames[provider]}：未找到匹配版本`);
        console.warn(`备用音源无匹配结果 ${provider}`, {
          original,
          results: tracks,
        });
      }
      let lastFailure: Error | undefined;
      for (const track of candidates) {
        options.check();
        try {
          return await options.load(track);
        } catch (error) {
          options.check();
          if (!isSourceFailure(error)) throw error;
          lastFailure = error;
          console.warn(`备用音源不可用 ${track.provider}/${track.id}:`, error);
        }
      }
      if (lastFailure)
        failures.push(
          `${providerNames[provider]}：${lastFailure.message.replace(/^(?:AUDIO_UNAVAILABLE|DECODE): /, '')}`,
        );
    }
    options.check();
    const reason = failures.length ? failures.join('；') : '没有其他已登录且可用的平台';
    throw new Error(`${originalError.message}；自动换源失败（${reason}）`, {
      cause: originalError,
    });
  }
}
