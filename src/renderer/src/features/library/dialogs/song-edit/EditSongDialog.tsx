import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import type React from 'react';
import { IoChevronBack, IoChevronForward } from 'react-icons/io5';
import i18n from '@/i18n/index';
import type { SongMetadata } from '@/types';
import CoverImage from '@/components/common/CoverImage';
import CustomTooltip from '@/components/common/CustomTooltip';
import MetadataEditDialogShell from '@/features/library/dialogs/metadata-edit/MetadataEditDialogShell';
import { followRenamedAlbum } from '@/features/library/followRenamedAlbum';
import { libraryService } from '@/services/libraryService';
import { fileService } from '@/services/fileService';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import type { OnlineQuality } from '@/features/online-music/types';
import { switchCurrentOnlineQuality } from '@/features/online-music/switchCurrentOnlineQuality';
import SongQualityFields from '@/features/library/dialogs/song-edit/SongQualityFields';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { EditSongTab } from '@/store/useDialogStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import SongInfoFields from '@/features/library/dialogs/song-edit/SongInfoFields';
import SongLyricsFields from '@/features/library/dialogs/song-edit/SongLyricsFields';
import OnlineLyricsSearch from '@/features/library/dialogs/song-edit/OnlineLyricsSearch';
import SongArtworkFields from '@/features/library/dialogs/song-edit/SongArtworkFields';
import {
  buildUpdateSongDetailsRequest,
  getSongEditCoverPath,
  makeInitialSongEditForm,
  type SongEditFormErrors,
  type SongEditFormValues,
} from '@/features/library/dialogs/song-edit/songEditForm';
import { errorMessage } from '@/utils/errorMessage';

interface EditSongDialogProps {
  isOpen: boolean;
  song: SongMetadata | null;
  initialTab: EditSongTab;
  onClose: () => void;
}

const LYRICS_OFFSET_STEP_MS = 100;
const LYRICS_OFFSET_LIMIT_MS = 5000;

function formatSeconds(seconds: number) {
  return Number.isInteger(seconds)
    ? String(seconds)
    : seconds.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
}

const LYRICS_OFFSET_STEP = formatSeconds(LYRICS_OFFSET_STEP_MS / 1000);

function formatLyricsOffset(offsetMs: number) {
  if (offsetMs === 0) return i18n.t('lyrics.noOffset');
  const seconds = formatSeconds(Math.abs(offsetMs) / 1000);
  return i18n.t(offsetMs > 0 ? 'lyrics.later' : 'lyrics.earlier', { seconds });
}

function isSameSong(a: SongMetadata | null, b: SongMetadata) {
  if (!a) return false;
  return (typeof a.id === 'number' && a.id === b.id) || (!!a.path && a.path === b.path);
}

export default function EditSongDialog({ isOpen, song, initialTab, onClose }: EditSongDialogProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<EditSongTab>('details');
  const [values, setValues] = useState<SongEditFormValues | null>(null);
  const [originalValues, setOriginalValues] = useState<SongEditFormValues | null>(null);
  const [errors, setErrors] = useState<SongEditFormErrors>({});
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [artworkActionsContainer, setArtworkActionsContainer] = useState<HTMLDivElement | null>(
    null,
  );
  const [loadedLyrics, setLoadedLyrics] = useState<{
    song: SongMetadata;
    text: string | null;
  } | null>(null);
  const [lyricsError, setLyricsError] = useState('');
  const lyricsReady = loadedLyrics !== null && loadedLyrics.song === song;
  const isOnline = Boolean(song?.online);
  const [trackQuality, setTrackQuality] = useState<OnlineQuality | 'default'>('default');
  const [changingQuality, setChangingQuality] = useState(false);

  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);
  const triggerPlaylistUpdate = useLibraryStore((state) => state.triggerPlaylistUpdate);
  const refreshLibrarySnapshots = useLibraryStore((state) => state.refreshLibrarySnapshots);
  const updateSongInQueues = useLibraryStore((state) => state.updateSongInQueues);
  const playerMetadata = usePlayerStore((state) => state.metadata);
  const setPlayerMetadata = usePlayerStore((state) => state.setMetadata);
  const reloadLyricsForPath = usePlayerStore((state) => state.reloadLyricsForPath);

  useEffect(() => {
    if (!isOpen || !song) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 弹窗打开或目标歌曲切换时初始化编辑表单状态
    setValues(makeInitialSongEditForm(song));
    setTrackQuality(
      song.path
        ? (useOnlineMusicSettings.getState().trackQualities[song.path] ?? 'default')
        : 'default',
    );
    setOriginalValues(null);
    setLoadedLyrics(null);
    setLyricsError('');
    setErrors({});
    setMessage('');
    setActiveTab(initialTab);
    setSearchOpen(false);
  }, [isOpen, song, initialTab]);

  useEffect(() => {
    if (!isOpen || !song?.path) return;

    let cancelled = false;
    const loadLyrics = async () => {
      const saved = song.online ? await onlineMusicService.lyricsOverride(song.path!) : null;
      const text = song.online
        ? (saved?.lyrics_text ?? null)
        : song.id !== undefined
          ? await libraryService.getCustomLyrics(song.id)
          : null;
      if (cancelled) return;
      setLoadedLyrics({ song, text });
      setValues((current) =>
        current
          ? {
              ...current,
              lyricsText: text ?? '',
              customLyricsEnabled: text !== null,
              lyricsOffsetMs: saved?.lyrics_offset_ms ?? current.lyricsOffsetMs,
            }
          : current,
      );
    };
    void loadLyrics().catch((error) => {
      if (!cancelled) setLyricsError(errorMessage(error));
    });
    if (song.online)
      return () => {
        cancelled = true;
      };
    fileService
      .getOriginalMetadata(song.path)
      .then((original) => {
        if (cancelled) return;
        setOriginalValues(
          makeInitialSongEditForm({
            ...song,
            ...original,
            id: song.id,
            path: song.path,
            lyrics_text: song.lyrics_text,
            lyrics_source_path: song.lyrics_source_path,
            lyrics_offset_ms: song.lyrics_offset_ms,
          }),
        );
      })
      .catch((error) => {
        if (cancelled) return;
        console.warn('Failed to load original song metadata', error);
        setOriginalValues(null);
      });

    return () => {
      cancelled = true;
    };
  }, [isOpen, song]);

  const handleChange = (patch: Partial<SongEditFormValues>) => {
    setValues((current) => (current ? { ...current, ...patch } : current));
    setErrors({});
    setMessage('');
  };

  const handleQualityChange = async (quality: OnlineQuality | 'default') => {
    if (!song?.online || !song.path || changingQuality) return;
    const previous = trackQuality;
    setTrackQuality(quality);
    setChangingQuality(true);
    setMessage('');
    try {
      const settings = useOnlineMusicSettings.getState();
      const nextQuality = quality === 'default' ? settings.quality : quality;
      if (nextQuality !== settings.qualityFor(song.path))
        await switchCurrentOnlineQuality(song.online, nextQuality);
      useOnlineMusicSettings.getState().setTrackQuality(song.path, quality);
    } catch (error) {
      setTrackQuality(previous);
      setMessage(errorMessage(error));
    } finally {
      setChangingQuality(false);
    }
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!song || !values || !song.path || !lyricsReady) return;

    if (song.online) {
      setSaving(true);
      setMessage('');
      try {
        const lyrics = values.customLyricsEnabled ? values.lyricsText : null;
        await onlineMusicService.saveLyrics(song.path, lyrics, values.lyricsOffsetMs);
        const updated = {
          ...song,
          lyrics_text: lyrics,
          lyrics_source_path: null,
          lyrics_offset_ms: values.lyricsOffsetMs,
        };
        updateSongInQueues(updated);
        const current = usePlayerStore.getState().metadata;
        if (isSameSong(current, updated)) {
          setPlayerMetadata({ ...current, ...updated });
          await reloadLyricsForPath(song.path);
        }
        onClose();
      } catch (error) {
        setMessage(errorMessage(error));
      } finally {
        setSaving(false);
      }
      return;
    }

    const { request, errors: nextErrors } = buildUpdateSongDetailsRequest(
      song,
      values,
      originalValues,
    );
    setErrors(nextErrors);
    if (!request) {
      setActiveTab('details');
      return;
    }

    // A metadata-only edit must not overwrite lyrics acquired while the dialog was open.
    const lyricsChanged =
      values.customLyricsEnabled !== (loadedLyrics.text !== null) ||
      (values.customLyricsEnabled &&
        (values.lyricsText !== loadedLyrics.text ||
          values.lyricsSourcePath !== (song.lyrics_source_path ?? '')));
    if (!lyricsChanged) {
      delete request.lyrics_text;
      delete request.lyrics_source_path;
    }
    setSaving(true);
    setMessage('');
    try {
      const updated = await libraryService.updateSongDetails(request);
      updateSongInQueues({ ...updated, lyrics_text: null });
      await followRenamedAlbum(song, [updated]).catch(console.error);
      triggerLibraryUpdate();
      triggerPlaylistUpdate();
      await refreshLibrarySnapshots();

      if (isSameSong(playerMetadata, updated)) {
        setPlayerMetadata({ ...playerMetadata, ...updated, lyrics_text: null });
        if (
          updated.path &&
          (lyricsChanged || request.lyrics_offset_ms !== (song.lyrics_offset_ms ?? 0))
        ) {
          await reloadLyricsForPath(updated.path);
        }
      }
      onClose();
    } catch (error) {
      console.error('Failed to update song details', error);
      setMessage(errorMessage(error, 'save'));
    } finally {
      setSaving(false);
    }
  };

  const resolvedValues = values ?? (song ? makeInitialSongEditForm(song) : null);
  if (!song || !resolvedValues) return null;

  const displayedCoverPath = getSongEditCoverPath(song, resolvedValues);
  const tabs: Array<{ id: EditSongTab; label: string }> = [
    { id: 'details', label: t('edit.details') },
    { id: 'artwork', label: t('artwork.title') },
    { id: 'lyrics', label: t('common.lyrics') },
  ];
  if (isOnline) tabs.push({ id: 'quality', label: t('edit.quality') });

  const lyricsFooter =
    activeTab === 'lyrics' ? (
      <div className="flex min-w-0 items-center gap-1">
        <CustomTooltip text={t('lyrics.delay', { seconds: LYRICS_OFFSET_STEP })} placement="top">
          <button
            type="button"
            aria-label={t('lyrics.delay', { seconds: LYRICS_OFFSET_STEP })}
            disabled={resolvedValues.lyricsOffsetMs >= LYRICS_OFFSET_LIMIT_MS}
            onClick={() =>
              handleChange({
                lyricsOffsetMs: Math.min(
                  LYRICS_OFFSET_LIMIT_MS,
                  resolvedValues.lyricsOffsetMs + LYRICS_OFFSET_STEP_MS,
                ),
              })
            }
            className="grid h-9 w-9 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10 disabled:opacity-30"
          >
            <IoChevronBack className="text-[26px]" />
          </button>
        </CustomTooltip>
        <span
          aria-live="polite"
          className="min-w-23 text-center text-[13px] font-medium tabular-nums text-on-surface-variant"
        >
          {formatLyricsOffset(resolvedValues.lyricsOffsetMs)}
        </span>
        <CustomTooltip text={t('lyrics.advance', { seconds: LYRICS_OFFSET_STEP })} placement="top">
          <button
            type="button"
            aria-label={t('lyrics.advance', { seconds: LYRICS_OFFSET_STEP })}
            disabled={resolvedValues.lyricsOffsetMs <= -LYRICS_OFFSET_LIMIT_MS}
            onClick={() =>
              handleChange({
                lyricsOffsetMs: Math.max(
                  -LYRICS_OFFSET_LIMIT_MS,
                  resolvedValues.lyricsOffsetMs - LYRICS_OFFSET_STEP_MS,
                ),
              })
            }
            className="grid h-9 w-9 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10 disabled:opacity-30"
          >
            <IoChevronForward className="text-[26px]" />
          </button>
        </CustomTooltip>
      </div>
    ) : undefined;

  return (
    <MetadataEditDialogShell
      isOpen={isOpen}
      saving={saving || changingQuality}
      submitDisabled={!lyricsReady}
      onClose={searchOpen ? () => setSearchOpen(false) : onClose}
      onSubmit={(event) => {
        void handleSubmit(event).catch(console.error);
      }}
      title={t('edit.song')}
      cover={
        <CoverImage
          song={song}
          src={displayedCoverPath}
          className="h-full w-full"
          iconClassName="text-5xl"
          fallbackToSongCover={false}
        />
      }
      header={
        <>
          <div className="truncate text-[18px] leading-6 text-on-surface">
            {resolvedValues.title || song.title}
          </div>
          <div className="truncate text-[15px] leading-6 text-on-surface-variant">
            {resolvedValues.artist || t('common.unknownArtist')}
          </div>
          <div className="truncate text-[15px] leading-6 text-on-surface-variant">
            {resolvedValues.album || t('common.unknownAlbum')}
          </div>
        </>
      }
      tabs={tabs}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tabLayoutId="edit-song-tab-underline"
      scrollContent={activeTab === 'details' || activeTab === 'quality'}
      message={lyricsError || message}
      footerStart={
        activeTab === 'artwork' ? <div ref={setArtworkActionsContainer} /> : lyricsFooter
      }
      replacementView={
        searchOpen ? (
          <OnlineLyricsSearch
            title={resolvedValues.title}
            artist={resolvedValues.artist}
            album={resolvedValues.album}
            durationMs={song.duration * 1000}
            onClose={() => setSearchOpen(false)}
            onDismiss={onClose}
            onApply={(content) => {
              handleChange({
                lyricsText: content,
                lyricsSourcePath: '',
                customLyricsEnabled: true,
              });
              setSearchOpen(false);
            }}
          />
        ) : undefined
      }
    >
      {activeTab === 'quality' && isOnline && (
        <SongQualityFields
          value={trackQuality}
          changing={changingQuality}
          onChange={(quality) => {
            void handleQualityChange(quality);
          }}
        />
      )}
      {activeTab === 'details' && (
        <SongInfoFields
          readOnly={isOnline}
          values={resolvedValues}
          originalValues={originalValues}
          errors={errors}
          onChange={handleChange}
        />
      )}
      {activeTab === 'lyrics' && lyricsReady && (
        <SongLyricsFields
          songPath={song.path}
          values={resolvedValues}
          onChange={handleChange}
          onError={setMessage}
          onSearchOnline={() => setSearchOpen(true)}
        />
      )}
      {activeTab === 'artwork' && (
        <SongArtworkFields
          readOnly={isOnline}
          actionsContainer={artworkActionsContainer}
          song={song}
          values={resolvedValues}
          onChange={handleChange}
          onError={setMessage}
        />
      )}
    </MetadataEditDialogShell>
  );
}
