import { useTranslation } from 'react-i18next';
import { useEffect, useRef, useState } from 'react';
import { IoAttach, IoCheckmark, IoSearch } from 'react-icons/io5';
import { openFileDialog, readLocalTextFile } from '@/services/dialogService';
import { audioService } from '@/services/audioService';
import type { SongEditFormValues } from '@/features/library/dialogs/song-edit/songEditForm';
import { getSelectedPath } from '@/utils/dialogSelection';
import { usePlayerStore } from '@/store/usePlayerStore';
import LoadingRing from '@/components/common/LoadingRing';

interface SongLyricsFieldsProps {
  songPath?: string;
  values: SongEditFormValues;
  onChange: (patch: Partial<SongEditFormValues>) => void;
  onError: (message: string) => void;
  onSearchOnline: () => void;
}

export default function SongLyricsFields({
  songPath,
  values,
  onChange,
  onError,
  onSearchOnline,
}: SongLyricsFieldsProps) {
  const { t } = useTranslation();
  const [embeddedLyrics, setEmbeddedLyrics] = useState('');
  const searchPath = usePlayerStore((state) => state.autoLyricsSearchPath);
  const acquiredLyrics = usePlayerStore((state) =>
    state.metadata && state.metadata.path === songPath ? state.metadata.lyrics_text : null,
  );

  const customEnabled = values.customLyricsEnabled;
  const edited = useRef(false);
  useEffect(() => {
    edited.current = false;
  }, [songPath]);

  useEffect(() => {
    if (!edited.current && !customEnabled && !values.lyricsText.trim() && acquiredLyrics?.trim()) {
      onChange({ lyricsText: acquiredLyrics, lyricsSourcePath: '', customLyricsEnabled: true });
    }
  }, [acquiredLyrics, customEnabled, values.lyricsText, onChange]);

  useEffect(() => {
    if (!songPath || customEnabled) {
      const frame = requestAnimationFrame(() => setEmbeddedLyrics(''));
      return () => cancelAnimationFrame(frame);
    }

    let cancelled = false;
    audioService
      .getRawLyrics(songPath)
      .then((text) => {
        if (cancelled) return;
        setEmbeddedLyrics(text?.trim() || '');
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('Failed to load embedded lyrics for edit dialog', error);
        setEmbeddedLyrics('');
      });

    return () => {
      cancelled = true;
    };
  }, [customEnabled, songPath]);

  const displayText = customEnabled ? values.lyricsText : embeddedLyrics;
  const searching = Boolean(songPath && searchPath === songPath && !displayText.trim());
  const showEmptyState = (!customEnabled || searching) && displayText.trim().length === 0;
  const handleToggleCustom = () => {
    edited.current = true;
    if (customEnabled) {
      onChange({ customLyricsEnabled: false });
      return;
    }

    onChange({
      customLyricsEnabled: true,
      lyricsText: values.lyricsText.trim().length > 0 ? values.lyricsText : embeddedLyrics,
    });
  };

  const handleSelectLyrics = async () => {
    try {
      const selected = await openFileDialog({
        multiple: false,
        filters: [{ name: t('lyrics.files'), extensions: ['lrc', 'ttml', 'txt'] }],
      });
      const lyricsPath = getSelectedPath(selected);
      if (!lyricsPath) return;

      const content = await readLocalTextFile(lyricsPath);
      edited.current = true;
      onChange({
        lyricsText: content,
        lyricsSourcePath: lyricsPath,
        customLyricsEnabled: true,
      });
    } catch (error) {
      console.error('Failed to read lyrics file', error);
      onError(t('errors.readLyricsFile'));
    }
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="relative min-h-0 flex-1 border border-outline-variant/40 bg-on-surface/3">
        <textarea
          aria-label={t('lyrics.content')}
          aria-busy={searching}
          value={displayText}
          onChange={(event) => {
            edited.current = true;
            onChange({
              lyricsText: event.target.value,
              lyricsSourcePath: '',
              customLyricsEnabled: true,
            });
          }}
          className={`lyrics-editor-scrollbar h-full min-h-0 w-full resize-none bg-transparent px-4 py-4 font-mono text-sm leading-6 text-on-surface outline-none ${showEmptyState ? 'text-transparent caret-transparent' : ''}`}
        />
        {showEmptyState && (
          <div
            aria-live="polite"
            className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center text-on-surface"
          >
            {searching ? (
              <>
                <LoadingRing className="mb-4 size-12 text-primary" />
                <div className="text-[18px]">{t('lyrics.finding')}</div>
              </>
            ) : (
              <>
                <div className="text-[18px]">{t('lyrics.none')}</div>
                <div className="mt-1 text-[16px] text-on-surface-variant">
                  {t('lyrics.noneInfo')}
                </div>
              </>
            )}
          </div>
        )}
      </div>

      <div className="mt-2 flex h-10 shrink-0 items-center justify-between gap-3">
        <button
          type="button"
          aria-label={customEnabled ? t('lyrics.turnOffCustom') : t('lyrics.turnOnCustom')}
          onClick={handleToggleCustom}
          className="flex items-center gap-3"
        >
          <span
            className={`grid h-5 w-5 place-items-center rounded-[5px] border-2 transition-colors ${customEnabled ? 'border-primary bg-primary base-theme:dark:bg-primary-container base-theme:dark:text-on-primary-container text-on-primary' : 'border-on-surface-variant/60 text-transparent'}`}
          >
            <IoCheckmark className="text-base" />
          </span>
          <span className="text-[15px] text-on-surface">{t('lyrics.custom')}</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => {
              void handleSelectLyrics().catch(console.error);
            }}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-transparent px-3 text-sm font-medium text-primary hover:bg-primary/10 transition-colors"
          >
            <IoAttach className="h-5 w-5 shrink-0" />
            {t('lyrics.chooseFile')}
          </button>
          <button
            type="button"
            onClick={onSearchOnline}
            className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-primary px-3 text-sm font-medium text-primary transition-colors hover:bg-primary/10"
          >
            <IoSearch className="h-5 w-5 shrink-0" />
            {t('lyrics.searchOnline')}
          </button>
        </div>
      </div>
    </div>
  );
}
