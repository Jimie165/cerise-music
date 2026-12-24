import { useTranslation } from 'react-i18next';
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from 'react';
import { IoArrowBack, IoChevronForward, IoClose, IoSearch } from 'react-icons/io5';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { onlineLyricsService, orderedLyricsProviders } from '@/services/onlineLyricsService';
import type { OnlineLyricsCandidate } from '@/services/onlineLyricsService';
import type { LyricsProvider } from '@shared/online-api';
import {
  lyricsCandidateKey,
  useOnlineLyricsDetails,
} from '@/features/library/dialogs/song-edit/useOnlineLyricsDetails';
import type { OnlineLyricsDetails } from '@/features/library/dialogs/song-edit/useOnlineLyricsDetails';
import {
  OnlineLyricsBadges,
  OnlineLyricsResultBadges,
} from '@/features/library/dialogs/song-edit/OnlineLyricsBadges';
import { SettingsPopup } from '@/features/settings/components/SettingsControls';
import { rankOnlineLyrics } from '@/features/library/dialogs/song-edit/rankOnlineLyrics';
import { useOnlineLyricsSettingsStore } from '@/features/settings/useOnlineLyricsSettingsStore';
import { errorMessage } from '@/utils/errorMessage';

interface Props {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  onClose: () => void;
  onDismiss: () => void;
  onApply: (content: string) => void;
}
export default function OnlineLyricsSearch({
  title,
  artist,
  album,
  durationMs,
  onClose,
  onDismiss,
  onApply,
}: Props) {
  const { t } = useTranslation();
  const originalQuery = [title, artist, album]
    .map((value) => value.trim())
    .filter(Boolean)
    .join(' ');
  const reducedMotion = useReducedMotion();
  const [query, setQuery] = useState(originalQuery);
  const [provider, setProvider] = useState('all');
  const [results, setResults] = useState<OnlineLyricsCandidate[]>([]);
  const [selected, setSelected] = useState<OnlineLyricsCandidate | null>(null);
  const [preview, setPreview] = useState<OnlineLyricsDetails | null>(null);
  const { details, load } = useOnlineLyricsDetails();
  const [busy, setBusy] = useState(false);
  const [searching, setSearching] = useState(false);
  const [searchQuery, setSearchQuery] = useState(originalQuery);
  const [searchMessage, setSearchMessage] = useState('');
  const [message, setMessage] = useState('');
  const revision = useRef(0);
  const searchRevision = useRef(0);
  const resultList = useRef<HTMLDivElement | null>(null);
  const resultScrollTop = useRef(0);
  const attachResultList = useCallback((element: HTMLDivElement | null) => {
    resultList.current = element;
    if (element) element.scrollTop = resultScrollTop.current;
  }, []);
  const cancelRequests = useCallback(() => {
    searchRevision.current++;
    revision.current++;
  }, []);
  const providerOrder = useOnlineLyricsSettingsStore((state) => state.providerOrder);
  const sourceName = (candidate: OnlineLyricsCandidate) =>
    t(`providers.${candidate.provider as LyricsProvider}`);
  const sourceOptions = [
    { value: 'all', label: t('lyricsSearch.allSources') },
    ...orderedLyricsProviders(providerOrder).map((value) => ({
      value,
      label: t(`providers.${value}`),
    })),
  ];
  const visibleResults = useMemo(
    () =>
      rankOnlineLyrics(
        results,
        { title, artist, album, durationMs },
        searchQuery,
        originalQuery,
        providerOrder,
      ).filter((item) => provider === 'all' || item.provider === provider),
    [
      results,
      title,
      artist,
      album,
      durationMs,
      searchQuery,
      originalQuery,
      providerOrder,
      provider,
    ],
  );
  const search = useCallback(
    async (keyword: string, source: string) => {
      keyword = keyword.trim();
      if (!keyword) {
        setSearchMessage(t('lyricsSearch.keywordsRequired'));
        return;
      }
      const id = ++searchRevision.current;
      resultScrollTop.current = 0;
      if (resultList.current) resultList.current.scrollTop = 0;
      revision.current++;
      setSelected(null);
      setPreview(null);
      setBusy(false);
      setSearching(true);
      setResults([]);
      setSearchQuery(keyword);
      const sources = orderedLyricsProviders(providerOrder).filter(
        (key) => source === 'all' || source === key,
      );
      const found = new Map<string, OnlineLyricsCandidate[]>();
      const statuses = new Map<string, string>(
        sources.map((key) => [key, t('lyricsSearch.searching')]),
      );
      const publish = () => {
        if (searchRevision.current !== id) return;
        setResults([...found.values()].flat());
        setSearchMessage(
          sources
            .map((key) =>
              t('lyricsSearch.sourceStatus', {
                source: t(`providers.${key}`),
                status: statuses.get(key) ?? '',
              }),
            )
            .join(' · '),
        );
      };
      publish();
      // Request sources independently so a slow API never delays usable results.
      await Promise.all(
        sources.map(async (key) => {
          try {
            const automatic = keyword === originalQuery;
            // AMLL's index matches title/artist, not album; avoid a guaranteed empty first query.
            const sourceQuery =
              automatic && key === 'amll' ? [title, artist].filter(Boolean).join(' ') : keyword;
            let result = await onlineLyricsService.search(sourceQuery, key);
            if (searchRevision.current !== id) return;
            if (
              automatic &&
              !result.candidates.length &&
              title.trim() &&
              title.trim() !== sourceQuery.trim()
            ) {
              statuses.set(key, t('lyricsSearch.searchingByTitle'));
              publish();
              result = await onlineLyricsService.search(title.trim(), key);
              if (searchRevision.current !== id) return;
            }
            found.set(key, result.candidates);
            statuses.set(
              key,
              result.errors.length
                ? t('lyricsSearch.failed', {
                    reason: result.errors
                      .map((reason) => errorMessage(reason, 'search'))
                      .join('; '),
                  })
                : t('lyricsSearch.found', { count: result.candidates.length }),
            );
          } catch (error) {
            statuses.set(key, t('lyricsSearch.failed', { reason: errorMessage(error, 'search') }));
          }
          publish();
        }),
      );
      if (searchRevision.current === id) setSearching(false);
    },
    [title, artist, originalQuery, providerOrder, t],
  );
  const runInitialSearch = useEffectEvent(() => {
    if (useOnlineLyricsSettingsStore.getState().searchOnOpenEnabled) {
      void search(originalQuery, 'all');
    }
  });
  useEffect(() => {
    let active = true;
    // Defer one microtask so StrictMode's setup/cleanup probe does not send duplicate requests.
    void Promise.resolve().then(() => {
      if (active) runInitialSearch();
    });
    return () => {
      active = false;
      cancelRequests();
    };
  }, [cancelRequests]);
  const select = async (candidate: OnlineLyricsCandidate) => {
    resultScrollTop.current = resultList.current?.scrollTop ?? resultScrollTop.current;
    const id = ++revision.current;
    setSelected(candidate);
    setPreview(null);
    setBusy(true);
    setMessage(t('lyricsSearch.loading'));
    try {
      const detail = await load(candidate, true);
      if (revision.current !== id) return;
      setPreview(detail);
      setMessage('');
    } catch (error) {
      if (revision.current === id) setMessage(errorMessage(error, 'loadLyrics'));
    } finally {
      if (revision.current === id) setBusy(false);
    }
  };
  const back = () => {
    revision.current++;
    setSelected(null);
    setPreview(null);
    setBusy(false);
    setMessage('');
  };
  const direction = selected ? 1 : -1;
  const pageVariants = {
    enter: (direction: number) => ({ opacity: 0, x: reducedMotion ? 0 : direction * 16 }),
    center: { opacity: 1, x: 0 },
    exit: (direction: number) => ({ opacity: 0, x: reducedMotion ? 0 : direction * -16 }),
  };
  const button =
    'rounded-lg border border-(--dialog-outline-color) px-4 py-2 text-sm font-medium transition-colors disabled:opacity-40';
  return (
    <div
      className="flex h-full min-h-0 flex-col bg-transparent p-6 text-on-surface"
      aria-label={t('lyricsSearch.title')}
    >
      <div className="mb-4 flex items-center gap-3">
        <button
          type="button"
          aria-label={t('common.back')}
          onClick={selected ? back : onClose}
          className="grid h-8 w-8 place-items-center rounded-lg transition-colors hover:bg-primary/10"
        >
          <IoArrowBack className="h-5 w-5" />
        </button>
        <h3 className="flex-1 font-semibold">{t('lyricsSearch.title')}</h3>
        <button
          type="button"
          aria-label={t('lyricsSearch.close')}
          onClick={onDismiss}
          className="grid h-8 w-8 place-items-center transition-colors hover:text-primary"
        >
          <IoClose className="h-6 w-6" />
        </button>
      </div>
      <AnimatePresence mode="wait" initial={false} custom={direction}>
        <motion.div
          key={selected ? 'preview' : 'results'}
          custom={direction}
          variants={pageVariants}
          initial="enter"
          animate="center"
          exit="exit"
          transition={{ duration: reducedMotion ? 0 : 0.16 }}
          className="flex min-h-0 flex-1 flex-col"
        >
          {!selected ? (
            <>
              <div className="flex gap-2">
                <input
                  aria-label={t('lyricsSearch.keywords')}
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      event.preventDefault();
                      event.stopPropagation();
                      if (!searching && query.trim()) void search(query, provider);
                    }
                  }}
                  className="min-w-0 flex-1 rounded-lg border border-(--dialog-outline-color) bg-transparent px-3 py-2 text-sm outline-none focus:border-primary"
                />
                <button
                  type="button"
                  onClick={() => void search(query, provider)}
                  disabled={searching || !query.trim()}
                  aria-busy={searching}
                  className={`${button} inline-flex items-center gap-1.5 border-transparent bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary transition-[background-color,box-shadow,transform] duration-150 enabled:hover:bg-primary/85 base-theme:dark:enabled:hover:bg-primary-container/80 enabled:hover:shadow-md enabled:active:scale-[0.97] enabled:active:bg-primary/75 base-theme:dark:enabled:active:bg-primary-container focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none`}
                >
                  <IoSearch className={searching ? 'h-4 w-4 animate-pulse' : 'h-4 w-4'} />
                  {searching ? t('lyricsSearch.searching') : t('common.search')}
                </button>
              </div>
              <div className="my-2 flex items-center justify-between text-xs text-neutral-500">
                <span>{t('lyricsSearch.hint')}</span>
                <button
                  type="button"
                  onClick={() => setQuery(originalQuery)}
                  className="rounded-md px-2 py-1 text-primary transition-[background-color,transform] duration-150 hover:bg-primary/10 active:scale-[0.97] active:bg-primary/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transform-none"
                >
                  {t('lyricsSearch.reset')}
                </button>
              </div>
              <div className="my-3 flex items-center justify-between">
                <span className="text-sm font-medium">
                  {t('lyricsSearch.results', { number: visibleResults.length })}
                </span>
                <SettingsPopup
                  label={t('lyricsSearch.source')}
                  value={provider}
                  onChange={setProvider}
                  options={sourceOptions}
                  menuClassName="z-[10000]"
                />
              </div>
              {searchMessage && (
                <p
                  aria-live="polite"
                  className="lyrics-editor-scrollbar mb-2 max-h-20 overflow-auto text-xs text-neutral-500"
                >
                  {searchMessage}
                </p>
              )}
              <div
                ref={attachResultList}
                className="lyrics-editor-scrollbar min-h-0 flex-1 overflow-y-auto"
              >
                {visibleResults.map((item) => (
                  <button
                    key={`${item.provider}:${item.id}`}
                    type="button"
                    onClick={() => void select(item)}
                    className="mb-2 flex w-full items-center gap-3 rounded-lg border border-(--dialog-outline-color) p-3 text-left hover:border-primary hover:bg-primary/5"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-semibold">{item.title}</span>
                      <span className="block truncate text-xs text-neutral-500">{item.artist}</span>
                      <span className="block truncate text-xs text-neutral-500">{item.album}</span>
                      <span className="mt-1 block truncate text-xs text-primary">
                        {sourceName(item)} ·{' '}
                        {item.duration_ms
                          ? `${Math.floor(item.duration_ms / 60000)}:${Math.floor(
                              (item.duration_ms / 1000) % 60,
                            )
                              .toString()
                              .padStart(2, '0')}`
                          : t('lyricsSearch.unknownDuration')}{' '}
                        · ID: {item.id}
                      </span>
                      <OnlineLyricsResultBadges
                        candidate={item}
                        details={details.get(lyricsCandidateKey(item))}
                        load={load}
                      />
                    </span>
                    <IoChevronForward />
                  </button>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="mb-4 border-b border-(--dialog-divider-color) pb-4">
                <div className="font-semibold">{selected.title}</div>
                <div className="text-sm text-neutral-500">{selected.artist}</div>
                <div className="text-xs text-neutral-500">{selected.album}</div>
                <div className="mt-2 text-xs text-primary">
                  {sourceName(selected)} · ID: {selected.id}
                </div>
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-2 text-sm font-semibold">
                {t('lyricsSearch.preview')} {preview && <OnlineLyricsBadges details={preview} />}
              </div>
              <div className="lyrics-editor-scrollbar min-h-0 flex-1 overflow-y-auto">
                {message && (
                  <p aria-live="polite" className="text-sm text-neutral-500">
                    {message}
                  </p>
                )}
                {preview?.document.lines
                  .filter((line) => line.text)
                  .map((line) => (
                    <div key={line.id} className="mb-3 flex gap-4 text-sm">
                      <span className="w-14 shrink-0 text-xs text-neutral-400">
                        {line.start_time_ms === null
                          ? '—'
                          : `${Math.floor(line.start_time_ms / 60000)
                              .toString()
                              .padStart(
                                2,
                                '0',
                              )}:${((line.start_time_ms / 1000) % 60).toFixed(3).padStart(6, '0')}`}
                      </span>
                      <span>
                        {line.text}
                        {line.translation && (
                          <span className="block text-neutral-500">{line.translation}</span>
                        )}
                        {line.romanization && (
                          <span className="block text-neutral-500">{line.romanization}</span>
                        )}
                      </span>
                    </div>
                  ))}
              </div>
            </>
          )}
        </motion.div>
      </AnimatePresence>
      <div className="mt-3 flex justify-end gap-2">
        <button
          type="button"
          onClick={onClose}
          className={`${button} text-on-surface-variant hover:bg-on-surface/5 hover:text-on-surface`}
        >
          {t('common.cancel')}
        </button>
        {selected && (
          <button
            type="button"
            disabled={busy || !preview}
            onClick={() => {
              if (preview) onApply(preview.text);
            }}
            className={`${button} border-transparent bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary hover:bg-primary/90 base-theme:dark:hover:bg-primary-container/80`}
          >
            {t('lyricsSearch.use')}
          </button>
        )}
      </div>
    </div>
  );
}
