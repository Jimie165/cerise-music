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

/** 与逐字层保持相同断行和字形盒，不创建遮罩、动画或逐帧订阅。 */
function StaticKaraokeText({
  words,
  hasWordRomanization,
  showWordRomanization,
}: {
  words: LyricsWord[];
  hasWordRomanization: boolean;
  showWordRomanization: boolean;
}) {
  const wordFloat = useThemeStore((state) => state.lyricFloatMode === 'word');
  const kerningEnabled = useThemeStore((state) => state.lyricKerningEnabled);
  const groupByWord = wordFloat || hasWordRomanization;
  const groups = useMemo(() => {
    const chars = parseLyricsWordsToChars(words, null, { enabled: false });
    const layout = groupKaraokeLayout(chars);
    return groupByWord
      ? groupKaraokeWordLayout(groupKaraokeWords(chars), layout)
      : layout.map((group) => [group]);
  }, [words, groupByWord]);
  const rootRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    if (rootRef.current) queueLyricKerning([rootRef.current], kerningEnabled);
  }, [groups, kerningEnabled]);

  const renderGroup = (group: IndexedCharItem[]) => (
    <span
      key={group[0].flatIndex}
      style={{
        display: 'inline-block',
        whiteSpace: 'nowrap',
        verticalAlign: hasWordRomanization ? 'top' : 'bottom',
        textAlign: hasWordRomanization ? 'start' : undefined,
        contain: cjkLayoutCharPattern.test(group[0].item.char) ? undefined : 'layout style',
        padding: wordFloat ? '0.5em' : undefined,
        margin: wordFloat ? '-0.5em' : undefined,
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
      style={{ display: 'block', fontKerning: 'none', fontVariantLigatures: 'none' }}
    >
      {groups.map((group) =>
        groupByWord ? (
          <span
            key={group[0][0].flatIndex}
            data-lyrics-word-group={hasWordRomanization ? '' : undefined}
            style={{
              display: 'inline-block',
              whiteSpace: 'nowrap',
              verticalAlign: hasWordRomanization ? 'top' : 'bottom',
            }}
          >
            {group.map(renderGroup)}
          </span>
        ) : (
          renderGroup(group[0])
        ),
      )}
    </span>
  );
}

export default memo(StaticKaraokeText);
