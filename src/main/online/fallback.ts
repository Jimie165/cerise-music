import { parseError } from '@shared/errors.js';
import type { MusicProvider, OnlineTrack } from '@shared/music-catalog.js';
import { foldLyricsMatchText } from '@shared/lyricsMatchCharacters.js';

const normalize = (value: string) =>
  foldLyricsMatchText(value)
    .normalize('NFD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .normalize('NFC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');

const versionPatterns: [string, RegExp][] = [
  ['live', /\blive\b|现场|演唱会|ライブ/],
  ['instrumental', /\binstrumental\b|\boff[\s-]*vocal\b|\bkaraoke\b|伴奏|カラオケ/],
  ['remix', /\b(?:remix|mix)\b|重混|リミックス/],
  ['acoustic', /\bacoustic\b|不插电/],
  ['cover', /\bcover\b|翻唱|カバー/],
  [
    'short',
    /\btv[\s-]*(?:size|edit|ver(?:sion)?)\b|\bshort[\s-]*(?:ver|version|edit)\b|剪辑版|游戏版/,
  ],
  ['radio', /\bradio[\s-]*edit\b/],
  ['speedup', /\bsped[\s-]*up\b|加速版/],
  ['slowed', /\bslowed\b|慢速版/],
  ['remaster', /\bremaster(?:ed)?\b|重制版/],
];
const feature = /(?:\(|\[)?\s*\b(?:feat\.?|ft\.?|featuring)\s+([^()[\]]+)[)\]]?/gi;
const splitArtists = (value: string) =>
  value.split(/\s+(?:\/|&|and|feat\.?|ft\.?|featuring|with)\s+|、|;\s*|,\s+/i);
const soundtrackCategory =
  '(?:电视剧|网络剧|网剧|电视动画|电视|影视|动漫|动画电影|动画片?|网络电影|微电影|电影|手机游戏|网络游戏|手游|游戏|广播剧|舞台剧|综艺|tvアニメ|アニメ|ドラマ|tv)';
const soundtrackDescription = new RegExp(
  `^(?:${soundtrackCategory}\\s*)?(?:(?:《[^》]+》|「[^」]+」|『[^』]+』)\\s*)?(?:${soundtrackCategory}\\s*)?(?:主题曲|片头曲|片尾曲|插曲|推广曲|宣传曲|主題歌|挿入歌|オープニング(?:テーマ)?|エンディング(?:テーマ)?|(?:op|ed|opening|ending)\\s*(?:theme|曲))$`,
  'i',
);
const isSoundtrackDescription = (text: string) =>
  soundtrackDescription.test(foldLyricsMatchText(text).trim());

function artistNames(track: OnlineTrack): string[][] {
  const names = track.artists?.length
    ? track.artists.map((artist) => [artist.name, ...(artist.aliases ?? [])])
    : splitArtists(track.artist).map((name) => [name]);
  for (const match of track.title.matchAll(feature)) names.push([match[1]!]);
  const result: string[][] = [];
  for (const group of names) {
    for (const name of splitArtists(group[0]!)) {
      const variants = [name, ...(group.length > 1 && name === group[0] ? group.slice(1) : [])];
      const alias = /^(.+?)\s*\(([^()]+)\)\s*$/.exec(name.normalize('NFKC'));
      const roleCredit = /\(\s*(?:cv\b|voice[ds]?\b|声优|聲優|配音|声\s*[:：]|キャスト)/i.test(
        foldLyricsMatchText(name),
      );
      // A role credit identifies a performance, not an alias for the voice actor.
      if (roleCredit) variants.splice(1);
      if (
        alias &&
        !roleCredit &&
        /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}・ー\s]+$/u.test(alias[2]!) &&
        !versionPatterns.some(([, pattern]) => pattern.test(alias[2]!.toLowerCase())) &&
        !/トリビュート|翻自|原唱|\bfrom\b/i.test(alias[2]!)
      ) {
        variants.push(alias[1]!, alias[2]!);
      }
      const normalized = [
        ...new Set(
          variants
            .map((variant) => (roleCredit ? `role:${normalize(variant)}` : normalize(variant)))
            .filter(Boolean),
        ),
      ];
      if (
        normalized.length &&
        !result.some((existing) => normalized.some((value) => existing.includes(value)))
      )
        result.push(normalized);
    }
  }
  return result;
}

function titleIdentity(track: OnlineTrack) {
  const value = foldLyricsMatchText(
    `${track.title} ${track.subtitle && !isSoundtrackDescription(track.subtitle) ? `(${track.subtitle})` : ''}`,
  ).toLowerCase();
  const versions = versionPatterns
    .filter(([, pattern]) => pattern.test(value))
    .map(([name]) => name);
  const part = /\b(?:part|pt\.?)\s*([\divxlcdm]+)\b/i.exec(value);
  if (part) versions.push(`part:${part[1]!.toLowerCase()}`);
  const language =
    /\b(english|japanese|chinese|korean)\s*(?:ver(?:sion)?|version)\b|(?:国语|粤语|日语|韩语|英语)版/i.exec(
      value,
    );
  if (language) {
    const languages: Record<string, string> = {
      国语: 'chinese',
      粤语: 'cantonese',
      日语: 'japanese',
      韩语: 'korean',
      英语: 'english',
    };
    versions.push(
      `language:${language[1]?.toLowerCase() ?? languages[language[0].replace(/版$/, '')]}`,
    );
  }
  const cleaned = track.title.normalize('NFKC').replace(feature, '').trim();
  const annotations: string[] = [];
  const translations: string[] = [];
  // Unknown annotations also constrain alias and fuzzy matches independently of the title.
  const presentationOnly = (content: string) => {
    const text = foldLyricsMatchText(content).toLowerCase().trim();
    const knownVersion =
      /^(?:cover|live|instrumental|off[\s-]*vocal|karaoke|acoustic|remix|radio[\s-]*edit|tv[\s-]*(?:size|edit)|short[\s-]*(?:ver(?:sion)?|edit)|remaster(?:ed)?|sped[\s-]*up|slowed|伴奏|翻唱|现场|演唱会|不插电|重混|剪辑|游戏|加速|慢速|カバー|ライブ|カラオケ)(?:\s*(?:ver(?:sion)?\.?|版))?$/.test(
        text,
      );
    const knownLanguage =
      /^(?:(?:english|japanese|chinese|korean)\s*ver(?:sion)?\.?|(?:国语|粤语|日语|韩语|英语)版)$/.test(
        text,
      );
    const soundtrack = isSoundtrackDescription(content);
    const translation =
      /^[\p{Script=Han}\s・ー]+$/u.test(text) &&
      !/版|钢琴|重录|试作|演奏|编曲|独唱|合唱/.test(text) &&
      (track.aliases ?? []).some((alias) => normalize(alias) === normalize(content));
    if (translation) translations.push(content.trim());
    if (knownVersion || knownLanguage || soundtrack || translation) return true;
    annotations.push(normalize(content));
    return false;
  };
  const main = cleaned
    .replace(
      /\(([^()]*)\)|\[([^[\]]*)\]|【([^【】]*)】/g,
      (
        annotation,
        round: string | undefined,
        square: string | undefined,
        corner: string | undefined,
      ) => (presentationOnly((round ?? square ?? corner)!) ? '' : annotation),
    )
    .replace(/\s+-\s+(.+)$/, (suffix, content: string) => (presentationOnly(content) ? '' : suffix))
    .trim();
  if (track.subtitle) presentationOnly(track.subtitle);
  const forms = new Set([normalize(cleaned), normalize(main)]);
  for (const alias of track.aliases ?? []) forms.add(normalize(alias));
  for (const translation of translations) forms.add(normalize(translation));
  const details = [...value.matchAll(/\(([^()]+)\)|\s+-\s+(.+)$/g)]
    .map((match) => (match[1] ?? match[2])!)
    .filter((text) => /\blive\b|\b(?:remix|mix|cover)\b|\bremaster(?:ed)?\b/.test(text))
    .map((text) =>
      normalize(
        text.replace(
          /\blive\b|\b(?:remix|mix|cover)\b|\bremaster(?:ed)?\b|\bversion\b|\bver\b|版/g,
          '',
        ),
      ),
    )
    .filter(Boolean)
    .join('|');
  forms.delete('');
  return {
    forms,
    main,
    versions,
    details,
    translations,
    annotations: [...new Set(annotations)].sort().join('|'),
  };
}

function similarity(left: string, right: string): number {
  if (!left || !right) return 0;
  if (left === right) return 1;
  const a = Array.from(left),
    b = Array.from(right);
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 0; i < a.length; i++) {
    const next = [i + 1];
    for (let j = 0; j < b.length; j++)
      next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + Number(a[i] !== b[j])));
    row = next;
  }
  return 1 - row[b.length]! / Math.max(a.length, b.length);
}

/** Same recording candidates; platform identity is independent of song metadata. */
export function fallbackCandidates(original: OnlineTrack, tracks: OnlineTrack[]): OnlineTrack[] {
  const title = titleIdentity(original);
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
      const candidateTitle = titleIdentity(track);
      const delta = Math.abs(track.duration - original.duration);
      const knownDuration = original.duration > 0 && track.duration > 0;
      const tolerance = Math.min(10, Math.max(3, original.duration * 0.03));
      const sameAlbum =
        Boolean(normalize(original.album)) && normalize(original.album) === normalize(track.album);
      const exactTitle = [...title.forms].some((name) => candidateTitle.forms.has(name));
      const majorVersions = (versions: string[]) =>
        versions.filter((version) => version !== 'cover').join('|');
      if (
        (track.provider === original.provider && track.id === original.id) ||
        majorVersions(title.versions) !== majorVersions(candidateTitle.versions) ||
        title.annotations !== candidateTitle.annotations ||
        (title.details && candidateTitle.details && title.details !== candidateTitle.details) ||
        !sameArtists(track) ||
        (knownDuration ? delta > tolerance : !sameAlbum || !exactTitle) ||
        (title.versions.includes('cover') !== candidateTitle.versions.includes('cover') &&
          knownDuration &&
          delta > 3)
      )
        return [];
      if (
        !exactTitle &&
        (!sameAlbum ||
          !knownDuration ||
          delta > 1 ||
          (title.main.match(/\d+/g) ?? []).join('|') !==
            (candidateTitle.main.match(/\d+/g) ?? []).join('|'))
      )
        return [];
      const titleScore = exactTitle
        ? 1
        : Math.max(
            0,
            ...[...title.forms].flatMap((a) =>
              [...candidateTitle.forms].map((b) =>
                Math.min(a.length, b.length) >= 12 ? similarity(a, b) : 0,
              ),
            ),
          );
      if (titleScore < 0.94) return [];
      const score =
        titleScore * 50 +
        25 +
        (knownDuration ? 20 * (1 - delta / tolerance) : 0) +
        (sameAlbum ? 5 : 0);
      return [{ track, score, delta }];
    })
    .sort((a, b) => b.score - a.score || a.delta - b.delta)
    .map(({ track }) => track);
}

export function fallbackSearchQueries(track: OnlineTrack): string[] {
  const title = titleIdentity(track);
  const artist = track.artists?.[0]?.name ?? track.artist;
  const primary = artist.replace(/\s*\([^()]*\)\s*$/, '').trim();
  return [
    ...new Set(
      [
        `${track.title} ${track.artist}`.trim(),
        `${title.main} ${primary}`.trim(),
        title.main,
        ...[...(track.aliases ?? []), ...title.translations].map((alias) =>
          `${alias} ${primary}`.trim(),
        ),
      ].filter(Boolean),
    ),
  ].slice(0, 4);
}

export function isSourceFailure(error: unknown): error is Error {
  return (
    error instanceof Error &&
    /(?:^|: )(?:AUDIO_UNAVAILABLE|DECODE|SESSION_EXPIRED): /.test(error.message)
  );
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
    const sessionExpired = originalError.message.includes('SESSION_EXPIRED:');
    async function* providerOrder() {
      if (!sessionExpired) yield original.provider;
      options.check();
      const others = [...new Set(await options.providers())].filter(
        (provider) => provider !== original.provider,
      );
      if (!others.length) failures.push('没有其他已登录且可用的平台');
      yield* others;
    }
    const tried = new Set([`${original.provider}/${original.id}`]);
    for await (const provider of providerOrder()) {
      options.check();
      let attempts = 0;
      let searched = false;
      let lastFailure: Error | undefined;
      for (const keyword of fallbackSearchQueries(original)) {
        options.check();
        let tracks: OnlineTrack[];
        try {
          tracks = await options.search(provider, keyword);
          searched = true;
        } catch (error) {
          options.check();
          console.warn(`无法搜索备用音源 ${provider}:`, error);
          continue;
        }
        options.check();
        const candidates = fallbackCandidates(original, tracks)
          .filter((track) => !tried.has(`${track.provider}/${track.id}`))
          .slice(0, 5 - attempts);
        for (const track of candidates) {
          options.check();
          tried.add(`${track.provider}/${track.id}`);
          attempts++;
          try {
            return await options.load(track);
          } catch (error) {
            options.check();
            if (!isSourceFailure(error)) throw error;
            lastFailure = error;
            console.warn(`备用音源不可用 ${track.provider}/${track.id}:`, error);
          }
        }
        if (attempts >= 5) break;
      }
      if (lastFailure) failures.push(`${providerNames[provider]}：${parseError(lastFailure).text}`);
      else failures.push(`${providerNames[provider]}：${searched ? '未找到匹配版本' : '搜索失败'}`);
    }
    options.check();
    const reason = failures.length ? failures.join('；') : '没有其他已登录且可用的平台';
    // The original codes stay in front; the added one marks the appended reasons.
    const message = originalError.message.replace(/^(?:[A-Z_]+: )*/, '$&SOURCE_SWITCH_FAILED: ');
    throw new Error(`${message}；自动换源失败（${reason}）`, { cause: originalError });
  }
}
