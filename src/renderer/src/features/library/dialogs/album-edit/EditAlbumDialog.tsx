import { useTranslation } from 'react-i18next';
import { useEffect, useState } from 'react';
import type React from 'react';
import CoverImage from '@/components/common/CoverImage';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import AlbumArtworkFields from '@/features/library/dialogs/album-edit/AlbumArtworkFields';
import AlbumInfoFields from '@/features/library/dialogs/album-edit/AlbumInfoFields';
import {
  buildUpdateAlbumDetailsRequest,
  getAlbumEditCoverPath,
  makeInitialAlbumEditForm,
  makeOriginalAlbumField,
  type AlbumEditFieldKey,
  type AlbumEditFormErrors,
  type AlbumEditFormValues,
  type AlbumOriginalMetadata,
} from '@/features/library/dialogs/album-edit/albumEditForm';
import type { ArtworkFieldValues } from '@/features/library/dialogs/metadata-edit/artworkChanges';
import MetadataEditDialogShell from '@/features/library/dialogs/metadata-edit/MetadataEditDialogShell';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import { fileService } from '@/services/fileService';
import { followRenamedAlbum } from '@/features/library/followRenamedAlbum';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { errorMessage } from '@/utils/errorMessage';

interface EditAlbumDialogProps {
  isOpen: boolean;
  album: AlbumData | null;
  onClose: () => void;
}

type Tab = 'details' | 'artwork';

export default function EditAlbumDialog({ isOpen, album, onClose }: EditAlbumDialogProps) {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState<Tab>('details');
  const [values, setValues] = useState<AlbumEditFormValues | null>(null);
  const [originals, setOriginals] = useState<AlbumOriginalMetadata | null>(null);
  const [errors, setErrors] = useState<AlbumEditFormErrors>({});
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);
  const [artworkActionsContainer, setArtworkActionsContainer] = useState<HTMLDivElement | null>(
    null,
  );

  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);
  const triggerPlaylistUpdate = useLibraryStore((state) => state.triggerPlaylistUpdate);
  const refreshLibrarySnapshots = useLibraryStore((state) => state.refreshLibrarySnapshots);
  const updateSongInQueues = useLibraryStore((state) => state.updateSongInQueues);
  const playerMetadata = usePlayerStore((state) => state.metadata);
  const setPlayerMetadata = usePlayerStore((state) => state.setMetadata);

  useEffect(() => {
    if (!isOpen || !album) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 弹窗打开或目标专辑切换时初始化编辑表单状态
    setValues(makeInitialAlbumEditForm(album));
    setOriginals(null);
    setErrors({});
    setMessage('');
    setActiveTab('details');
  }, [album, isOpen]);

  useEffect(() => {
    if (!isOpen || !album) return;
    const editableSongs = album.songs.filter(
      (song): song is typeof song & { id: number; path: string } =>
        typeof song.id === 'number' && typeof song.path === 'string' && song.path.length > 0,
    );
    if (editableSongs.length !== album.songs.filter((song) => typeof song.id === 'number').length)
      return;

    let cancelled = false;
    Promise.all(
      editableSongs.map(async (song) => {
        if (song.online)
          return [song.id, { ...onlineTrackMetadata(song.online), id: song.id }] as const;
        const original = await fileService.getOriginalMetadata(song.path);
        return [song.id, { ...song, ...original, id: song.id, path: song.path }] as const;
      }),
    )
      .then((entries) => {
        if (!cancelled) setOriginals(Object.fromEntries(entries));
      })
      .catch((error) => {
        if (!cancelled) {
          console.warn('Failed to load original album metadata', error);
          setOriginals(null);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [album, isOpen]);

  const resolvedValues = values ?? (album ? makeInitialAlbumEditForm(album) : null);
  if (!album || !resolvedValues) return null;

  const handleFieldChange = (field: AlbumEditFieldKey, value: string) => {
    setValues((current) => {
      const base = current ?? makeInitialAlbumEditForm(album);
      return {
        ...base,
        fields: {
          ...base.fields,
          [field]: { value, mixed: false, dirty: true, restoreOriginal: false },
        },
      };
    });
    setErrors((current) => ({ ...current, [field]: undefined }));
    setMessage('');
  };

  const handleRestoreField = (field: AlbumEditFieldKey) => {
    if (!originals) return;
    setValues((current) => {
      const base = current ?? makeInitialAlbumEditForm(album);
      return {
        ...base,
        fields: {
          ...base.fields,
          [field]: makeOriginalAlbumField(album, originals, field),
        },
      };
    });
    setErrors((current) => ({ ...current, [field]: undefined }));
    setMessage('');
  };

  const handleArtworkChange = (patch: ArtworkFieldValues) => {
    setValues((current) => ({
      ...(current ?? makeInitialAlbumEditForm(album)),
      ...patch,
    }));
    setMessage('');
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const { request, errors: nextErrors } = buildUpdateAlbumDetailsRequest(
      album,
      resolvedValues,
      originals,
    );
    setErrors(nextErrors);
    if (!request) {
      setActiveTab('details');
      return;
    }

    setSaving(true);
    setMessage('');
    try {
      const updatedSongs = await libraryService.updateAlbumDetails(request);
      updatedSongs.forEach(updateSongInQueues);
      await followRenamedAlbum(
        album.songs.find((song) => song.id === updatedSongs[0].id)!,
        updatedSongs,
      ).catch(console.error);
      triggerLibraryUpdate();
      triggerPlaylistUpdate();
      await refreshLibrarySnapshots();

      const updatedCurrent = updatedSongs.find(
        (song) =>
          (playerMetadata?.id !== undefined && song.id === playerMetadata.id) ||
          (!!playerMetadata?.path && song.path === playerMetadata.path),
      );
      if (playerMetadata && updatedCurrent) {
        setPlayerMetadata({ ...playerMetadata, ...updatedCurrent });
      }
      onClose();
    } catch (error) {
      console.error('Failed to update album details', error);
      setMessage(errorMessage(error, 'save'));
    } finally {
      setSaving(false);
    }
  };

  const displayedCoverPath = getAlbumEditCoverPath(album, resolvedValues);
  const displayedAlbumName = resolvedValues.fields.album.dirty
    ? resolvedValues.fields.album.mixed
      ? t('edit.mixed')
      : resolvedValues.fields.album.value || t('common.unknownAlbum')
    : album.name;
  const displayedAlbumArtist = resolvedValues.fields.albumArtist.mixed
    ? t('edit.mixed')
    : resolvedValues.fields.albumArtist.value || t('edit.unknownAlbumArtist');

  return (
    <MetadataEditDialogShell
      isOpen={isOpen}
      saving={saving}
      onClose={onClose}
      onSubmit={(event) => {
        void handleSubmit(event).catch(console.error);
      }}
      title={t('edit.album')}
      cover={
        <CoverImage
          song={album.songs[0]}
          src={displayedCoverPath}
          className="h-full w-full"
          iconClassName="text-5xl"
          fallbackToSongCover={false}
        />
      }
      header={
        <>
          <div className="truncate text-[18px] leading-6 text-on-surface">{displayedAlbumName}</div>
          <div className="truncate text-[15px] leading-6 text-on-surface-variant">
            {displayedAlbumArtist}
          </div>
          <div className="truncate text-[15px] leading-6 text-on-surface-variant">
            {t('common.songCount', { count: album.songs.length })}
          </div>
        </>
      }
      tabs={[
        { id: 'details', label: t('edit.details') },
        { id: 'artwork', label: t('artwork.title') },
      ]}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      tabLayoutId="edit-album-tab-underline"
      scrollContent={activeTab === 'details'}
      message={message}
      footerStart={activeTab === 'artwork' ? <div ref={setArtworkActionsContainer} /> : undefined}
    >
      {activeTab === 'details' ? (
        <AlbumInfoFields
          album={album}
          fields={resolvedValues.fields}
          originals={originals}
          errors={errors}
          onChange={handleFieldChange}
          onRestore={handleRestoreField}
        />
      ) : (
        <AlbumArtworkFields
          album={album}
          actionsContainer={artworkActionsContainer}
          values={resolvedValues}
          onChange={handleArtworkChange}
          onError={setMessage}
        />
      )}
    </MetadataEditDialogShell>
  );
}
