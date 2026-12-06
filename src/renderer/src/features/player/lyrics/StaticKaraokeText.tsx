import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { LyricsWord } from '@/types';
import { useThemeStore } from '@/store/useThemeStore';
import { parseLyricsWordsToChars } from '@/features/player/lyrics/lyricCharSplitting';
import KaraokeWordRomanization from '@/features/player/lyrics/KaraokeWordRomanization';
import {
  cjkLayoutCharPattern,
  groupKaraokeLayout,
  groupKaraokeWords,
  groupKaraokeWordLayout,
  type IndexedCharItem,
} from '@/features/player/lyrics/karaokeLayout';
import { queueLyricKerning } from '@/features/player/lyrics/lyricKerning';

/** 沿用逐字层的换行分组，不创建遮罩、动画或逐帧订阅。 */
function StaticKaraokeText({
  words,
  hasWordRomanization,
  showWordRomanization,
}: {
  words: LyricsWord[];
  hasWordRomanization: boolean;
  showWordRomanization: boolean;
}) {
  const kerningEnabled = useThemeStore((state) => state.lyricKerningEnabled);
  const { groups, textRuns } = useMemo(() => {
    const chars = parseLyricsWordsToChars(words, null, { enabled: false });
    const groups = groupKaraokeWordLayout(groupKaraokeWords(chars), groupKaraokeLayout(chars));
    // Plain Latin text can use native kerning. Keep the split layout for text with
    // script-specific shaping, special whitespace, or aligned word pronunciation.
    const textRuns =
      !hasWordRomanization && words.every(({ text }) => !/[^\x20-\x7E‘’“”‐‑–—…]/u.test(text))
        ? groups.map((group) =>
            group.map((word) => word.map(({ item }) => item.char).join('')).join(''),
          )
        : null;
    return { groups, textRuns };
  }, [hasWordRomanization, words]);
  const rootRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (!textRuns && rootRef.current) queueLyricKerning([rootRef.current], kerningEnabled);
  }, [groups, kerningEnabled, textRuns]);

  const renderGroup = (group: IndexedCharItem[]) => (
    <span
      key={group[0].flatIndex}
      style={{
        display: 'inline-block',
        whiteSpace: 'nowrap',
        verticalAlign: hasWordRomanization ? 'top' : 'bottom',
        textAlign: hasWordRomanization ? 'start' : undefined,
        contain: cjkLayoutCharPattern.test(group[0].item.char) ? undefined : 'layout style',
        padding: '0.5em',
        margin: '-0.5em',
      }}
    >
      {group.map(({ item, flatIndex }) => (
        <span
          key={flatIndex}
          data-c={item.char}
          style={{
            display: 'inline-block',
            whiteSpace: 'pre-wrap',
            padding: '0.1em',
            marginBlock: '-0.1em',
            marginInlineStart: '-0.1em',
            marginInlineEnd: 'calc(var(--kk, 0em) - 0.1em)',
          }}
        >
          {item.char}
        </span>
      ))}
      {hasWordRomanization && (
        <KaraokeWordRomanization
          text={words[group[0].item.wordIndex].romanization}
          visible={showWordRomanization}
        />
      )}
    </span>
  );

  return (
    <span
      ref={rootRef}
      style={{
        display: 'block',
        fontKerning: textRuns && kerningEnabled ? 'normal' : 'none',
        fontVariantLigatures: 'none',
      }}
    >
      {groups.map((group, index) => (
        <span
          key={group[0][0].flatIndex}
          data-lyrics-word-group={hasWordRomanization ? '' : undefined}
          style={{
            display: 'inline-block',
            whiteSpace: textRuns ? 'pre' : 'nowrap',
            verticalAlign: hasWordRomanization ? 'top' : 'bottom',
          }}
        >
          {textRuns ? textRuns[index] : group.map(renderGroup)}
        </span>
      ))}
    </span>
  );
}

export default memo(StaticKaraokeText);
