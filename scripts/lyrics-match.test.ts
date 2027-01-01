import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import type { OnlineLyricsCandidate } from '@shared/online-api.js';
registerHooks({
  resolve(specifier, context, next) {
    return specifier.startsWith('@shared/')
      ? {
          url: pathToFileURL(resolve('src/shared', `${specifier.slice(8)}.ts`)).href,
          shortCircuit: true,
        }
      : next(specifier, context);
  },
});
const { isEligibleOnlineLyricsMatch } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/library/dialogs/song-edit/rankOnlineLyrics.ts'))
    .href
)) as {
  isEligibleOnlineLyricsMatch: (
    item: OnlineLyricsCandidate,
    track: { title: string; artist: string; album: string; durationMs: number },
  ) => boolean;
};
await test('automatic lyrics compare every name of a song and album on its own', () => {
  const track = {
    title: 'カゲロウデイズ',
    artist: 'じん / 初音ミク',
    album: 'メカクシティデイズ',
    durationMs: 0,
  };
  const match = (titles: string[], albums: string[], song = track) =>
    isEligibleOnlineLyricsMatch(
      {
        provider: 'amll',
        id: '1.ttml',
        title: titles.join(' / '),
        titles,
        artist: song.artist,
        album: albums.join(' / '),
        albums,
        duration_ms: 0,
      },
      song,
    );
  assert.ok(match(['カゲロウデイズ', 'Kagerou Days'], ['Mekakucity Days', 'メカクシティデイズ']));
  // The song itself is listed next to its instrumental version.
  assert.ok(match(['カゲロウデイズ', 'カゲロウデイズ (Instrumental)'], [track.album]));
  assert.ok(!match(['カゲロウデイズ instrumental', 'カゲロウデイズ (Inst.)'], [track.album]));
  const slashes = {
    ...track,
    title: '乙女詞華集',
    album: '乙女詞華集/ガランドFlash/バイタルサイン',
  };
  assert.ok(match(['乙女詞華集'], ['乙女詞華集 / ガランドFlash / バイタルサイン'], slashes));
  const english = { ...track, title: '睡蕉之歌（英文版）' };
  assert.ok(match(['睡蕉之歌 (英文版)'], [track.album], english));
  assert.ok(!match(['睡蕉之歌', '睡蕉之歌 (中文版)'], [track.album], english));
  const abbreviated = { ...track, title: '睡蕉之歌 (EN Ver.)' };
  assert.ok(!match(['睡蕉之歌'], [track.album], abbreviated));
});
const matchArtists = (
  artist: string,
  other: string,
  {
    album = '',
    otherAlbum,
    seconds = 0,
    aliases = false,
  }: { album?: string; otherAlbum?: string; seconds?: number; aliases?: boolean } = {},
) =>
  isEligibleOnlineLyricsMatch(
    {
      provider: 'qq',
      id: '1',
      title: 'Song',
      artist: other,
      artistAliases: aliases,
      album: otherAlbum ?? album,
      duration_ms: seconds * 1000,
    },
    { title: 'Song', artist, album, durationMs: seconds * 1000 },
  );
await test('the same artists match in any order and with any separator', () => {
  for (const other of [
    '刘罡 / 陈洁丽',
    '刘罡、陈洁丽',
    '刘罡;陈洁丽',
    '刘罡/陈洁丽',
    '刘罡,陈洁丽',
  ])
    assert.ok(matchArtists('陈洁丽 / 刘罡', other), other);
  assert.ok(matchArtists('陈洁丽/刘罡', '刘罡/陈洁丽'));
});
await test('different artists never match, even with the same album and duration', () => {
  const same = { album: 'Album', seconds: 200 };
  assert.ok(!matchArtists('A / B', 'A / C', same));
  assert.ok(!matchArtists('A / B', 'A / C', { ...same, aliases: true }));
  assert.ok(!matchArtists('A', 'B', same));
});
await test('a slash inside an artist name does not separate artists', () => {
  const same = { album: 'Album', seconds: 200 };
  assert.ok(matchArtists('AC/DC', 'AC/DC'));
  assert.ok(!matchArtists('AC/DC', 'AC', same));
  assert.ok(!matchArtists('AC', 'AC/DC', same));
});
await test('extra or missing artists need the same main artist and album or duration', () => {
  assert.ok(!matchArtists('A', 'A / B'));
  assert.ok(matchArtists('A', 'A / B', { album: 'Album' }));
  assert.ok(matchArtists('A / B', 'A', { seconds: 200 }));
  assert.ok(!matchArtists('A', 'B / A', { album: 'Album', seconds: 200 }));
  // AMLL DB lists other spellings of the same artist, in any order.
  assert.ok(matchArtists('花譜', 'KAF / 花譜', { album: 'Album', aliases: true }));
  assert.ok(
    !matchArtists('花譜', 'KAF / 花譜', { album: 'Album', otherAlbum: 'Live', aliases: true }),
  );
});
const matchTitles = (title: string, other: string, { artist = 'A', seconds = 0 } = {}) =>
  isEligibleOnlineLyricsMatch(
    {
      provider: 'amll',
      id: '1',
      title: other,
      titles: [other],
      artist,
      artistAliases: true,
      album: 'Album',
      albums: ['Album'],
      duration_ms: seconds * 1000,
    },
    { title, artist: 'A', album: 'Album', durationMs: 200000 },
  );
await test('a title inside another one is not the same song', () => {
  assert.ok(!matchTitles('Cruel Summer', 'ME!'));
  assert.ok(!matchTitles('Love', 'Love Story'));
  assert.ok(!matchTitles('Love', 'Love Story', { artist: 'B / A' }));
  assert.ok(!matchTitles('Love', 'Love Story', { seconds: 200 }));
  // A translation is accepted only when the length agrees.
  assert.ok(matchTitles('Gangnam Style (강남스타일)', '강남스타일', { seconds: 200 }));
  assert.ok(!matchTitles('Gangnam Style (강남스타일)', '강남스타일'));
});
await test('credits and uses in a title may be missing when the artists are the same', () => {
  for (const other of ['Song (feat. B)', 'Song feat. B', 'Song (电视剧《X》片尾曲)'])
    assert.ok(matchTitles('Song', other), other);
  for (const note of ['Part II', 'Reprise', 'Piano Version', '巴扬版', '日'])
    assert.ok(!matchTitles('Song', `Song (${note})`), note);
  // With the same length, any note may be missing, but not one that names a version.
  assert.ok(matchTitles('Song', 'Song (翻自 B)', { seconds: 200 }));
  assert.ok(!matchTitles('Song', 'Song (TV Size)', { seconds: 200 }));
  assert.ok(matchTitles('Song (Speed)', 'Song (Speed) [Explicit]', { seconds: 200 }));
  assert.ok(matchTitles('Song (Live版)', 'Song (Live)', { seconds: 200 }));
  // Notes that contradict each other tell two songs apart.
  assert.ok(!matchTitles('Song (Part I)', 'Song (Part II)', { seconds: 200 }));
  assert.ok(!matchTitles('Song (日)', 'Song (英) [Explicit]', { seconds: 200 }));
  assert.ok(!matchTitles('Song', 'Song (feat. B)', { artist: 'A / B' }));
});
await test('other versions of a song do not match', () => {
  for (const version of [
    'Cover',
    '翻唱',
    'カバー',
    'TV Size',
    'TV-Size',
    'TV‐EDIT',
    'TV Ver.',
    'TVサイズ',
    'Short Version',
    'Game Ver.',
    '游戏版',
    'ライブ',
    'カラオケ',
  ]) {
    assert.ok(!matchTitles('Song', `Song (${version})`), version);
    assert.ok(matchTitles(`Song (${version})`, `Song - ${version}`), version);
  }
  // ドライブ and ディスカバー are words, not versions.
  assert.ok(matchTitles('Song', 'Song (feat. ドライブ)'));
  assert.ok(matchTitles('Song', 'Song (feat. ディスカバー)'));
});
