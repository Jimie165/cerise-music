import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import type { SongMetadata } from '@/types';

export async function addSongsToLibrary(songs: SongMetadata[]) {
  const { onlineLibraryIds, triggerLibraryUpdate } = useLibraryStore.getState();
  const ids = new Set<number>();
  for (const song of songs) {
    if (!song.online || onlineLibraryIds.has(song.path!)) continue;
    const saved = await libraryService.ensureSong(song);
    ids.add(saved.id!);
  }
  if (!ids.size) return false;
  await libraryService.addOnlineSongs([...ids]);
  triggerLibraryUpdate();
  return true;
}

export function useLibraryAction(saved: boolean, disabled: boolean, onAdd: () => Promise<unknown>) {
  const { t } = useTranslation();
  const [adding, setAdding] = useState(false);
  const add = async () => {
    setAdding(true);
    try {
      await onAdd();
      toast.success(t('menu.addedToLibrary'));
    } catch (error) {
      console.error(error);
      toast.error(t('errors.addToLibrary'));
    } finally {
      setAdding(false);
    }
  };
  return { saved, disabled: disabled || adding || saved, adding, onClick: () => void add() };
}

export function useSongLibraryAction(songs: SongMetadata[]) {
  const saved = useLibraryStore(
    (s) => songs.length > 0 && songs.every((song) => s.onlineLibraryIds.has(song.path!)),
  );
  return useLibraryAction(saved, !songs.length, () => addSongsToLibrary(songs));
}

/** Generated mixes reuse their ID even when the track list changes. */
export function playlistLibrarySource(
  provider: string | undefined,
  id: string,
  snapshot?: SongMetadata[],
) {
  return snapshot
    ? JSON.stringify([provider, id, snapshot.map((song) => (song.online ? song.path : song.id))])
    : provider + '/' + id;
}

export function usePlaylistLibraryAction(
  name: string,
  cover: string | null | undefined,
  source: string,
  loadSongs: () => Promise<SongMetadata[]>,
  disabled = false,
) {
  const lists = useLibraryStore((state) => state.userPlaylists);
  const savedPlaylist = useMemo(
    () => lists && [...lists.values()].find((list) => list.source === source),
    [lists, source],
  );
  const libraryAction = useLibraryAction(!!savedPlaylist, disabled || !lists, async () => {
    const songs = await Promise.all((await loadSongs()).map(libraryService.ensureSong));
    await libraryService.savePlaylist(
      name,
      source,
      cover || null,
      songs.map((song) => song.id!),
    );
    useLibraryStore.getState().triggerPlaylistUpdate();
  });
  return { savedPlaylist: savedPlaylist ?? undefined, libraryAction };
}
