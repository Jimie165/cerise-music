import type { OnlineLyricsCandidate } from '@/services/onlineLyricsService';
import { foldLyricsMatchText } from '@shared/lyricsMatchCharacters';

const normalize = (text: string) =>
  foldLyricsMatchText(text)
    .toLocaleLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
function similarity(a: string, b: string): number {
  const x = normalize(a),
    y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.65;
  const grams = (s: string) =>
    new Set(
      Array.from(s)
        .slice(1)
        .map((c, i) => Array.from(s)[i] + c),
    );
  const left = grams(x),
    right = grams(y);
  const common = [...left].filter((g) => right.has(g)).length;
  return (common / Math.max(1, left.size + right.size - common)) * 0.5;
}

interface MatchTrack {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
}

const MINIMUM_MATCH_SCORE = 0.8;
const MAXIMUM_DURATION_DIFFERENCE_MS = 10000;

function versionKey(text: string): string {
  const value = foldLyricsMatchText(text).toLocaleLowerCase();
  return [
    // Not the end of another word, such as ドライブ.
    /\blive\b|现场|演唱会|(?<![ァ-ヶー])ライブ/,
    /\binst(?:rumental)?\b|\boff[\s-]*vocal\b|\bkaraoke\b|カラオケ|伴奏/,
    /\bremix\b|重混/,
    /\bacoustic\b|不插电/,
    /\bradio[\s-]*edit\b/,
    /\bsped[\s-]*up\b|\bslowed\b/,
    // Character folding turns 翻 into 飜.
    /\bcover(?:ed)?\b|飜唱|(?<![ァ-ヶー])カバー/,
    /\btv[\s\p{Pd}]*(?:size|ver|edit|版|サイズ)/u,
    /\bshort[\s\p{Pd}]*(?:ver|size|edit)/u,
    /(?:\bgame|ゲーム|游戏)[\s\p{Pd}]*(?:size|ver|版|サイズ)/u,
    /(?:中文|国语|中国语|chinese|mandarin|\bcn)\s*(?:版|ver)/,
    /(?:粤语|cantonese)\s*(?:版|ver)/,
    /(?:英文|英语|english|\ben)\s*(?:版|ver)/,
    /(?:日文|日语|日本语|japanese|\bjp)\s*(?:版|ver)/,
    /(?:韩文|韩语|korean|\bkr)\s*(?:版|ver)/,
  ]
    .map((pattern, index) => (pattern.test(value) ? String(index) : ''))
    .filter(Boolean)
    .join(',');
}

function artistIdentity(name: string): string {
  // QQ appends kana pronunciations, e.g. 前島亜美 (まえしまあみ).
  // Ignore only that annotation, not arbitrary artist names or cover credits.
  const reading = /\s*\(([\p{Script=Hiragana}\p{Script=Katakana}\s・ー]+)\)\s*$/u.exec(name);
  if (reading && !/カバー|トリビュート|ライブ|カラオケ/u.test(reading[1])) {
    const base = name.slice(0, reading.index).trim();
    if (base) return normalize(base);
  }
  return normalize(name);
}

const separateArtists = (text: string): string[] => text.normalize('NFKC').split(/, | \/ |、|;/);
const artistParts = (name: string): string[] =>
  name.split(/[,/]/).map(artistIdentity).filter(Boolean);

/** A bare slash or comma separates artists only if the other side knows every part: AC/DC is one. */
function artistIdentities(names: string[], others: string[]): string[] {
  const known = new Set(others.flatMap(artistParts));
  const identities = names.flatMap((name) => {
    const parts = artistParts(name);
    return parts.every((part) => known.has(part)) ? parts : [artistIdentity(name)];
  });
  return [...new Set(identities.filter(Boolean))];
}

// Names are compared whole: a slash can be part of a title or an album.
const titlesOf = (item: OnlineLyricsCandidate): string[] => item.titles ?? [item.title];
// Credits and uses of a song, which sources add or leave out. Other notes may name a version.
const TITLE_NOTES =
  /[([【](?:\s*(?:feat|ft|with|prod)\b[^)\]】]*|[^)\]】]*(?:主题[曲歌]|片[头尾]曲|插曲)[^)\]】]*)[)\]】]|\s(?:feat|ft)\b.*$/gu;
const ANY_NOTES = /[([【][^)\]】]*[)\]】]/gu;
const bareTitle = (title: string, notes: RegExp): string =>
  normalize(foldLyricsMatchText(title).toLocaleLowerCase().replace(notes, ''));
const sameBareTitle = (a: string, b: string, notes: RegExp): boolean => {
  const bare = bareTitle(a, notes);
  return bare !== '' && bare === bareTitle(b, notes);
};
/** Each title has a note that the other lacks, such as (Part I) and (Part II). */
function notesConflict(a: string, b: string): boolean {
  const notesOf = (title: string) =>
    (foldLyricsMatchText(title).toLocaleLowerCase().replace(TITLE_NOTES, '').match(ANY_NOTES) ?? [])
      // Versions are compared on their own: (Live) and (Live版) are the same.
      .filter((note) => !versionKey(note))
      .map(normalize)
      .filter(Boolean);
  const [left, right] = [notesOf(a), notesOf(b)];
  return left.some((note) => !right.includes(note)) && right.some((note) => !left.includes(note));
}

/** One title is the other with words in another script added, which is usually a translation. */
function addsTranslation(a: string, b: string): boolean {
  const [short, long] = [normalize(a), normalize(b)].sort((x, y) => x.length - y.length);
  if (!short || !long.includes(short)) return false;
  const added = long.replace(short, '');
  const latin = (text: string) => /\p{Script=Latin}/u.test(text);
  const other = (text: string) => /(?!\p{Script=Latin})\p{L}/u.test(text);
  return (
    (latin(short) && !other(short) && other(added) && !latin(added)) ||
    (other(short) && !latin(short) && latin(added) && !other(added))
  );
}

const bestSimilarity = (text: string, names: string[]): number =>
  Math.max(0, ...names.map((name) => similarity(text, name)));

function evaluateMatch(item: OnlineLyricsCandidate, track: MatchTrack) {
  const version = versionKey(track.title);
  const titles = titlesOf(item);
  const sameVersion = titles.filter((name) => versionKey(name) === version);
  const title = bestSimilarity(track.title, sameVersion.length ? sameVersion : titles);
  const trackNames = separateArtists(track.artist);
  const candidateNames = separateArtists(item.artist);
  const trackArtists = artistIdentities(trackNames, candidateNames);
  const candidateArtists = artistIdentities(candidateNames, trackNames);
  const allListed = trackArtists.every((name) => candidateArtists.includes(name));
  const noneAdded = candidateArtists.every((name) => trackArtists.includes(name));
  const artist =
    allListed && (noneAdded || item.artistAliases)
      ? 1
      : similarity(trackArtists.join(' / '), candidateArtists.join(' / '));
  let total = title * 40 + artist * 30;
  let weight = 70;
  const album = bestSimilarity(track.album, item.albums ?? [item.album]);
  if (track.album.trim() && item.album.trim()) {
    total += album * 10;
    weight += 10;
  }
  const knownDuration = track.durationMs > 0 && item.duration_ms > 0;
  const delta = Math.abs(track.durationMs - item.duration_ms);
  if (knownDuration) {
    total += delta <= 3000 ? 30 : delta <= 10000 ? 15 : delta <= 30000 ? 5 : 0;
    weight += 30;
  }
  // Unknown AMLL duration/album is not a mismatch. Score alone must not allow
  // a different performer or recording version to enter the automatic tier.
  const score = total / weight;
  const primaryArtist = trackArtists[0];
  const samePrimary =
    primaryArtist !== undefined &&
    (item.artistAliases
      ? candidateArtists.includes(primaryArtist)
      : candidateArtists[0] === primaryArtist);
  const sameDuration = knownDuration && delta <= 3000;
  const corroborated = album === 1 || sameDuration;
  // One title inside another proves little: "Cruel Summer" contains "ME!" from the same album.
  const sameTitle =
    title === 1 ||
    sameVersion.some(
      (name) =>
        sameBareTitle(name, track.title, TITLE_NOTES) ||
        (sameDuration &&
          ((sameBareTitle(name, track.title, ANY_NOTES) && !notesConflict(name, track.title)) ||
            addsTranslation(name, track.title))),
    );
  // Artists that differ on both sides mean another performance, whatever the score.
  const sameArtist =
    trackArtists.length > 0 &&
    ((allListed && noneAdded) ||
      ((allListed || noneAdded) && samePrimary && title === 1 && corroborated));
  const eligible =
    score >= MINIMUM_MATCH_SCORE &&
    sameTitle &&
    sameArtist &&
    sameVersion.length > 0 &&
    (!knownDuration || delta <= MAXIMUM_DURATION_DIFFERENCE_MS);
  return { score, eligible };
}

export function isEligibleOnlineLyricsMatch(
  item: OnlineLyricsCandidate,
  track: MatchTrack,
): boolean {
  return evaluateMatch(item, track).eligible;
}

export function rankOnlineLyrics(
  items: OnlineLyricsCandidate[],
  track: MatchTrack,
  query: string,
  originalQuery: string,
  providerOrder: readonly string[] = [],
): OnlineLyricsCandidate[] {
  const originalSearch = [originalQuery, `${track.title} ${track.artist}`, track.title].some(
    (value) => normalize(query) === normalize(value),
  );
  const evaluate = (item: OnlineLyricsCandidate) => {
    // A manually changed query takes precedence over the current track's metadata.
    if (!originalSearch) {
      const terms = query.normalize('NFKC').split(/\s+/).filter(Boolean);
      const haystack = `${item.title} ${item.artist} ${item.album}`;
      const score =
        (terms.reduce(
          (total, term) => total + (normalize(haystack).includes(normalize(term)) ? 1 : 0),
          0,
        ) /
          Math.max(1, terms.length) +
          bestSimilarity(
            query,
            titlesOf(item).flatMap((name) => [name, `${name} ${item.artist}`]),
          )) /
        2;
      return {
        score,
        eligible:
          score >= MINIMUM_MATCH_SCORE &&
          titlesOf(item).some((name) => versionKey(name) === versionKey(query)),
      };
    }
    return evaluateMatch(item, track);
  };
  const priority = (provider: string) =>
    providerOrder.includes(provider) ? providerOrder.indexOf(provider) : providerOrder.length;
  return items
    .map((item) => ({ item, ...evaluate(item) }))
    .sort((a, b) => {
      if (a.eligible !== b.eligible) return a.eligible ? -1 : 1;
      const sourceOrder = priority(a.item.provider) - priority(b.item.provider);
      return a.eligible ? sourceOrder || b.score - a.score : b.score - a.score || sourceOrder;
    })
    .map(({ item }) => item);
}
