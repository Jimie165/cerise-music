import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { DialogBackdrop, DialogPanel } from '@/components/common/DialogSurface';
import { Fragment, useState, useEffect, useMemo, useRef } from 'react';
import { Dialog, Transition, TransitionChild, DialogTitle } from '@headlessui/react';
import { useShallow } from 'zustand/react/shallow';
import { IoAdd, IoAddCircleOutline, IoMusicalNote } from 'react-icons/io5';
import { AddToPlaylistIcon } from '@/components/common/PlaylistActionIcons';
import ConfirmDialog from '@/components/common/ConfirmDialog';

import { useLibraryStore } from '@/store/useLibraryStore';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import { libraryService } from '@/services/libraryService';
import { useLoad } from '@/hooks/useLoad';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import type { Playlist, SongMetadata } from '@/types';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';
import CoverImage from '@/components/common/CoverImage';
import EditPlaylistDialog from '@/features/playlists/dialogs/EditPlaylistDialog';
import { SettingsSegmented } from '@/features/settings/components/SettingsControls';
import {
  resolveSongsWithLibraryIds,
  splitDuplicateSongs,
} from '@/features/playlists/dialogs/playlistDuplicateUtils';

const noSongs: SongMetadata[] = [];
const songIds = (songs: SongMetadata[]) =>
  songs.flatMap((song) => (typeof song.id === 'number' ? [song.id] : []));

function PlaylistSheetCover({ playlist, version }: { playlist: Playlist; version: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [coverPaths, setCoverPaths] = useState<string[]>([]);
  const { id, cover_path: customCover, song_count: songCount } = playlist;

  useEffect(() => {
    const node = ref.current;
    if (!node || visible || (!customCover && !songCount)) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setVisible(true);
      observer.disconnect();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible, customCover, songCount]);

  useLoad(
    visible && !customCover && songCount ? `${id}:${version}` : null,
    () =>
      libraryService.getPlaylistCoverPaths(
        id,
        useLibraryStore.getState().getPlaylistSettings(String(id)),
      ),
    setCoverPaths,
    { defer: true },
  );

  return (
    <div
      ref={ref}
      className="w-12 h-12 rounded-cover-sm bg-on-surface/8 flex items-center justify-center overflow-hidden shrink-0"
    >
      {visible && customCover ? (
        <CoverImage src={customCover} thumbnail={128} className="w-full h-full object-cover" />
      ) : visible && songCount && coverPaths.length > 0 ? (
        <PlaylistCoverCollage songs={noSongs} coverPaths={coverPaths} className="w-full h-full" />
      ) : (
        <div className="w-full h-full flex items-center justify-center bg-neutral-200 dark:bg-neutral-800">
          <IoMusicalNote className="text-4xl text-neutral-400" />
        </div>
      )}
    </div>
  );
}

export default function AddToPlaylistSheet() {
  const { t } = useTranslation();
  const { isOpen, close, songsToAdd, fromPlaylist, reversed, setReversed } = useAddToPlaylistStore(
    useShallow((state) => ({
      isOpen: state.isOpen,
      close: state.close,
      songsToAdd: state.songsToAdd,
      fromPlaylist: state.fromPlaylist,
      reversed: state.reversed,
      setReversed: state.setReversed,
    })),
  );
  const lastAddedToPlaylists = useLibraryStore((state) => state.lastAddedToPlaylists);
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const playlistVersion = useLibraryStore((s) => s.playlistVersion);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const [playlistResult, setPlaylistResult] = useState<{ key: string; items: Playlist[] | null }>();
  const [adding, setAdding] = useState(false);
  const addingRef = useRef(false);
  const dataKey = `${libraryVersion}:${playlistVersion}:${onlineEnabled}`;
  const loading = playlistResult?.key !== dataKey;
  const playlists = useMemo(
    () =>
      (playlistResult?.items ?? []).toSorted((a, b) => {
        const timeA = lastAddedToPlaylists[a.id] || (a.updated_at ? Date.parse(a.updated_at) : 0);
        const timeB = lastAddedToPlaylists[b.id] || (b.updated_at ? Date.parse(b.updated_at) : 0);
        return timeB - timeA;
      }),
    [playlistResult?.items, lastAddedToPlaylists],
  );
  useLoad(
    isOpen ? dataKey : null,
    () => libraryService.getPlaylists(),
    (items) =>
      setPlaylistResult({
        key: dataKey,
        items: items.filter((item) => !onlinePlaylistSource(item.source)),
      }),
    { defer: true, onError: () => setPlaylistResult({ key: dataKey, items: null }) },
  );

  // Duplicate handling state
  const [duplicateDialogState, setDuplicateDialogState] = useState<{
    isOpen: boolean;
    playlistId: number | null;
    songs: SongMetadata[];
    duplicates: SongMetadata[];
    newSongs: SongMetadata[];
  }>({
    isOpen: false,
    playlistId: null,
    songs: [],
    duplicates: [],
    newSongs: [],
  });

  const [isCreateDialogOpen, setCreateDialogOpen] = useState(false);

  const handleCreateNew = () => {
    setCreateDialogOpen(true);
  };

  const resolveSongs = async () => {
    const ordered = reversed ? songsToAdd.toReversed() : songsToAdd;
    const songs = await Promise.all(ordered.map(libraryService.ensureSong));
    return songs.some((song) => !song.id && song.path)
      ? resolveSongsWithLibraryIds(songs, await libraryService.getLibrarySongs())
      : songs;
  };

  const finishAdd = (playlistId: number, added: number, requested: number) => {
    const library = useLibraryStore.getState();
    library.recordPlaylistAddition(playlistId);
    useSelectionStore.getState().clearSelection();
    library.triggerLibraryUpdate();
    library.triggerPlaylistUpdate();
    if (added < requested) toast(t('playlists.addedPartly', { added, count: requested - added }));
    close();
  };

  const reportFailure = (error: unknown) => {
    if (error instanceof Error && error.message.includes('NOT_FOUND: No available songs to add')) {
      toast.error(t('errors.noSongsToAdd'));
      return;
    }
    console.error('Failed to add songs to playlist', error);
    toast.error(t('errors.addToPlaylist'));
  };

  const handleCreateConfirm = async (name: string, description?: string, coverPath?: string) => {
    try {
      const songs = await resolveSongs();
      const playlist = await libraryService.createPlaylist(name, songIds(songs));
      try {
        if (description) await libraryService.updatePlaylistInfo(playlist.id, name, description);
        if (coverPath) await libraryService.updatePlaylistCover(playlist.id, coverPath);
      } catch (error) {
        console.error('Failed to update playlist details', error);
        toast.error(t('errors.savePlaylistDetails'));
      }
      finishAdd(playlist.id, playlist.song_count, songs.length);
    } catch (error) {
      reportFailure(error);
      // The dialog stays open with its input when confirming fails.
      throw error;
    }
  };

  const addSongs = async (playlistId: number, songs: SongMetadata[], requested: number) => {
    const added = await libraryService.batchAddToPlaylist(playlistId, songIds(songs));
    finishAdd(playlistId, added, requested);
  };

  const handleAddToPlaylist = async (playlistId: number) => {
    if (addingRef.current || songsToAdd.length === 0) return;
    addingRef.current = true;
    setAdding(true);

    try {
      const songs = await resolveSongs();
      const existingSongs = await libraryService.getPlaylistSongs(playlistId);
      const { duplicates, newSongs } = splitDuplicateSongs(songs, existingSongs);
      if (duplicates.length) {
        setDuplicateDialogState({ isOpen: true, playlistId, songs, duplicates, newSongs });
      } else {
        await addSongs(playlistId, songs, songs.length);
      }
    } catch (error) {
      reportFailure(error);
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };

  const confirmAddDuplicates = async (includeDuplicates: boolean) => {
    const { playlistId, songs, newSongs, duplicates } = duplicateDialogState;
    if (addingRef.current || playlistId === null) return;
    addingRef.current = true;
    setAdding(true);

    try {
      const requested = includeDuplicates ? songs.length : songs.length - duplicates.length;
      if (requested) await addSongs(playlistId, includeDuplicates ? songs : newSongs, requested);
      else close();
    } catch (error) {
      reportFailure(error);
    } finally {
      addingRef.current = false;
      setAdding(false);
      closeDuplicateDialog();
    }
  };

  const closeDuplicateDialog = () => {
    setDuplicateDialogState((prev) => ({ ...prev, isOpen: false }));
  };

  return (
    <Fragment>
      <Transition show={isOpen} as={Fragment}>
        <Dialog
          as="div"
          className="relative z-200"
          onClose={() => {
            if (!addingRef.current) close();
          }}
        >
          <DialogBackdrop
            transition
            className="fixed inset-0 bg-black/25 backdrop-blur-sm transition-opacity data-closed:opacity-0 data-enter:duration-300 data-leave:duration-200 data-enter:ease-out data-leave:ease-in"
          />

          <div className="fixed inset-0 overflow-y-auto p-3 sm:p-4">
            <div className="flex min-h-full items-center justify-center p-4 text-center">
              <TransitionChild
                as={Fragment}
                enter="ease-out duration-300"
                enterFrom="opacity-0 scale-95"
                enterTo="opacity-100 scale-100"
                leave="ease-in duration-200"
                leaveFrom="opacity-100 scale-100"
                leaveTo="opacity-0 scale-95"
              >
                <DialogPanel className="w-[min(28rem,calc(100vw-1.5rem))] max-h-[calc(100vh-1.5rem)] transform overflow-hidden rounded-2xl bg-surface p-6 text-left align-middle shadow-xl transition-all border border-(--dialog-outline-color) sm:w-full sm:max-w-md sm:max-h-[calc(100vh-2rem)]">
                  <div className="mb-4 flex items-center justify-between gap-3">
                    <DialogTitle
                      as="h3"
                      className="text-lg font-medium leading-6 text-on-surface flex items-center gap-2"
                    >
                      <AddToPlaylistIcon className="text-lg" />
                      {t('playlists.addTo')}
                    </DialogTitle>
                    {fromPlaylist && (
                      <SettingsSegmented
                        label={t('playlists.order')}
                        value={reversed ? 'reversed' : 'original'}
                        onChange={(value) => setReversed(value === 'reversed')}
                        options={[
                          { value: 'original', label: t('playlists.originalOrder') },
                          { value: 'reversed', label: t('playlists.reversedOrder') },
                        ]}
                      />
                    )}
                  </div>

                  <div className="mt-2 flex flex-col gap-2 max-h-[min(60vh,24rem)] overflow-y-auto">
                    <button
                      onClick={handleCreateNew}
                      disabled={adding}
                      className="flex items-center gap-3 w-full p-3 rounded-xl hover:bg-on-surface/5 transition-colors text-left group"
                    >
                      <div className="w-12 h-12 rounded-cover-sm bg-on-surface/8 flex items-center justify-center text-on-surface-variant group-hover:text-primary transition-colors">
                        <IoAdd className="text-2xl" />
                      </div>
                      <span className="font-medium text-primary">{t('playlists.new')}</span>
                    </button>

                    {loading ? (
                      <div className="text-center py-4 text-on-surface-variant">
                        {t('common.loadingItems')}
                      </div>
                    ) : playlistResult?.items === null ? (
                      <div role="alert" className="text-center py-4 text-on-surface-variant">
                        {t('playlists.loadFailed')}
                      </div>
                    ) : (
                      playlists.map((pl) => (
                        <button
                          key={pl.id}
                          disabled={adding}
                          onClick={() => {
                            void handleAddToPlaylist(pl.id).catch(console.error);
                          }}
                          className="flex items-center gap-3 w-full p-2 rounded-xl hover:bg-on-surface/5 transition-colors text-left"
                        >
                          <PlaylistSheetCover playlist={pl} version={dataKey} />
                          <div className="flex flex-col">
                            <span className="font-medium text-on-surface truncate">{pl.name}</span>
                            <span className="text-xs text-on-surface-variant">
                              {t('common.songCount', { count: pl.song_count || 0 })}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </DialogPanel>
              </TransitionChild>
            </div>
          </div>
        </Dialog>
      </Transition>
      <ConfirmDialog
        isOpen={duplicateDialogState.isOpen}
        onClose={closeDuplicateDialog}
        type="info"
        fullWidthActions
        title={t('playlists.duplicates')}
        icon={
          <div className="w-10 h-10 rounded-full bg-on-surface/8 flex items-center justify-center shrink-0">
            <IoAddCircleOutline className="text-xl text-primary" />
          </div>
        }
        description={
          <>
            <p>{t('playlists.duplicatesInfo')}</p>
            <p className="text-xs text-on-surface-variant/75 mt-2">
              {t('playlists.duplicateCount', { count: duplicateDialogState.duplicates.length })}
            </p>
          </>
        }
        cancelText={t('common.add')}
        confirmText={t('playlists.skip')}
        onCancel={() => {
          void confirmAddDuplicates(true).catch(console.error);
        }}
        onConfirm={() => {
          void confirmAddDuplicates(false).catch(console.error);
        }}
      />
      <EditPlaylistDialog
        mode="create"
        isOpen={isCreateDialogOpen}
        onClose={() => setCreateDialogOpen(false)}
        onConfirm={handleCreateConfirm}
      />
    </Fragment>
  );
}
