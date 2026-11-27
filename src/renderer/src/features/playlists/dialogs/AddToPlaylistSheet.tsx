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
    (items) => setPlaylistResult({ key: dataKey, items }),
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

  const handleCreateConfirm = async (name: string, description?: string, coverPath?: string) => {
    try {
      const newPl = await libraryService.createPlaylist(name);
      try {
        if (description) {
          await libraryService.updatePlaylistInfo(newPl.id, name, description);
        }
        if (coverPath) {
          await libraryService.updatePlaylistCover(newPl.id, coverPath);
        }
        await handleAddToPlaylist(newPl.id);
      } finally {
        // A creation still changes the list if adding songs fails and the sheet stays open.
        if (useAddToPlaylistStore.getState().isOpen)
          useLibraryStore.getState().triggerPlaylistUpdate();
      }
    } catch (error) {
      console.error('Failed to create playlist', error);
      throw error;
    }
  };

  const handleAddToPlaylist = async (playlistId: number) => {
    if (addingRef.current || songsToAdd.length === 0) return;
    addingRef.current = true;
    setAdding(true);

    try {
      const orderedSongs = reversed ? songsToAdd.toReversed() : songsToAdd;
      const inputSongs = await Promise.all(orderedSongs.map(libraryService.ensureSong));
      const resolvedSongs = inputSongs.some((song) => !song.id && song.path)
        ? resolveSongsWithLibraryIds(inputSongs, await libraryService.getLibrarySongs())
        : inputSongs;
      const existingSongs = await libraryService.getPlaylistSongs(playlistId);

      const { duplicates, newSongs } = splitDuplicateSongs(resolvedSongs, existingSongs);

      if (duplicates.length > 0) {
        // Show dialog
        setDuplicateDialogState({
          isOpen: true,
          playlistId,
          songs: resolvedSongs,
          duplicates,
          newSongs,
        });
      } else {
        // No duplicates, just add all
        const allIds = resolvedSongs
          .map((s) => s.id)
          .filter((id): id is number => id !== undefined);
        if (allIds.length > 0) {
          await libraryService.batchAddToPlaylist(playlistId, allIds);
          finishAdd(playlistId);
        } else {
          alert('无法添加：未找到歌曲的库ID，请先导入到音乐库');
        }
      }
    } catch (error) {
      console.error('Failed to check/add songs', error);
      alert('操作失败');
    } finally {
      addingRef.current = false;
      setAdding(false);
    }
  };

  const confirmAddDuplicates = async (includeDuplicates: boolean) => {
    const { playlistId, songs, newSongs } = duplicateDialogState;
    if (addingRef.current || playlistId === null) return;
    addingRef.current = true;
    setAdding(true);

    try {
      // Both lists keep the chosen order of the songs being added.
      const idsToAdd = (includeDuplicates ? songs : newSongs)
        .map((s) => s.id)
        .filter((id): id is number => id !== undefined);

      if (idsToAdd.length > 0) {
        await libraryService.batchAddToPlaylist(playlistId, idsToAdd);
      }

      finishAdd(playlistId);
    } catch (error) {
      console.error('Failed to add songs after confirm', error);
      alert('添加失败');
    } finally {
      addingRef.current = false;
      setAdding(false);
      closeDuplicateDialog();
    }
  };

  const finishAdd = (playlistId: number) => {
    const library = useLibraryStore.getState();
    library.recordPlaylistAddition(playlistId);
    useSelectionStore.getState().clearSelection();
    library.triggerLibraryUpdate();
    library.triggerPlaylistUpdate();
    close();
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
                      添加到播放列表
                    </DialogTitle>
                    {fromPlaylist && (
                      <SettingsSegmented
                        label="加入顺序"
                        value={reversed ? 'reversed' : 'original'}
                        onChange={(value) => setReversed(value === 'reversed')}
                        options={[
                          { value: 'original', label: '原顺序' },
                          { value: 'reversed', label: '倒序' },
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
                      <span className="font-medium text-primary">新建播放列表</span>
                    </button>

                    {loading ? (
                      <div className="text-center py-4 text-on-surface-variant">加载中...</div>
                    ) : playlistResult?.items === null ? (
                      <div role="alert" className="text-center py-4 text-on-surface-variant">
                        无法加载播放列表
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
                              {pl.song_count || 0} 首歌曲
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
        title="发现重复歌曲"
        icon={
          <div className="w-10 h-10 rounded-full bg-on-surface/8 flex items-center justify-center shrink-0">
            <IoAddCircleOutline className="text-xl text-primary" />
          </div>
        }
        description={
          <>
            <p>有一些重复项目正在添加到播放列表。你要添加这些重复项目，还是跳过？</p>
            <p className="text-xs text-on-surface-variant/75 mt-2">
              检测到 {duplicateDialogState.duplicates.length} 首重复歌曲。
            </p>
          </>
        }
        cancelText="添加"
        confirmText="跳过"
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
