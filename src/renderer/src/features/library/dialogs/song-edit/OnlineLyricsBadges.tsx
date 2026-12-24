import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { useEffect, useRef } from 'react';
import type { LyricsDocument } from '@/types';
import type { OnlineLyricsCandidate } from '@/services/onlineLyricsService';
import type { OnlineLyricsDetails } from '@/features/library/dialogs/song-edit/useOnlineLyricsDetails';

function onlineLyricsTags(t: TFunction, format: string, document: LyricsDocument): string[] {
  return [
    format === 'ttml'
      ? 'TTML'
      : document.timing_mode === 'word'
        ? t('lyrics.wordByWord')
        : document.timing_mode === 'line'
          ? t('lyrics.lineByLine')
          : t('lyrics.plainText'),
    ...(document.lines.some(
      (line) => line.translation?.trim() || line.backgroundLine?.translation?.trim(),
    )
      ? [t('lyrics.translation')]
      : []),
    ...(document.lines.some(
      (line) => line.romanization?.trim() || line.backgroundLine?.romanization?.trim(),
    )
      ? [t('lyrics.pronunciation')]
      : []),
  ];
}

export function OnlineLyricsBadges({ details }: { details: OnlineLyricsDetails }) {
  const { t } = useTranslation();
  return (
    <span className="flex flex-wrap gap-1.5">
      {onlineLyricsTags(t, details.format, details.document).map((tag) => (
        <span
          key={tag}
          className="rounded-full border border-primary/60 px-2 py-0.5 text-xs font-normal leading-4 text-primary"
        >
          {tag}
        </span>
      ))}
    </span>
  );
}

export function OnlineLyricsResultBadges({
  candidate,
  details,
  load,
}: {
  candidate: OnlineLyricsCandidate;
  details: OnlineLyricsDetails | null | undefined;
  load: (candidate: OnlineLyricsCandidate) => Promise<OnlineLyricsDetails>;
}) {
  const { t } = useTranslation();
  const element = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (details !== undefined || !element.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void load(candidate).catch(() => undefined);
    });
    observer.observe(element.current);
    return () => observer.disconnect();
  }, [candidate, details, load]);
  return (
    <span ref={element} className="mt-2 block min-h-6">
      {details ? (
        <OnlineLyricsBadges details={details} />
      ) : (
        <span className="text-xs text-neutral-500">
          {details === null ? t('lyrics.detailsUnavailable') : t('lyrics.loadingDetails')}
        </span>
      )}
    </span>
  );
}
