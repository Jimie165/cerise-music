import { create } from 'zustand';
import type { SongMetadata } from '@/types';

interface AddToPlaylistState {
  isOpen: boolean;
  songsToAdd: SongMetadata[]; // Can be single or multiple
  /** Songs come from whole playlists, so the sheet offers adding them in reverse order. */
  fromPlaylist: boolean;
  reversed: boolean;
  open: (songs: SongMetadata | SongMetadata[], options?: { fromPlaylist?: boolean }) => void;
  setReversed: (reversed: boolean) => void;
  close: () => void;
}

export const useAddToPlaylistStore = create<AddToPlaylistState>((set) => ({
  isOpen: false,
  songsToAdd: [],
  fromPlaylist: false,
  reversed: false,
  open: (songs, options) =>
    set({
      isOpen: true,
      songsToAdd: Array.isArray(songs) ? songs : [songs],
      fromPlaylist: options?.fromPlaylist ?? false,
      reversed: false,
    }),
  setReversed: (reversed) => set({ reversed }),
  close: () => set({ isOpen: false, songsToAdd: [], fromPlaylist: false, reversed: false }),
}));
