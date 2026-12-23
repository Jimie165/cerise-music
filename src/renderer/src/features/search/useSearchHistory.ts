import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { SongMetadata } from '@/types';
import type { MusicProvider } from '@shared/music-catalog';

export type SearchHistoryItem =
  | { kind: 'song'; song: SongMetadata }
  | {
      kind: 'artist' | 'album';
      source: 'local';
      name: string;
      artist: string;
      cover: string | null;
    }
  | {
      kind: 'artist' | 'album';
      source: MusicProvider;
      id: string;
      name: string;
      artist: string;
      cover: string;
    };

export const searchHistorySource = (item: SearchHistoryItem) =>
  item.kind === 'song' ? (item.song.online?.provider ?? 'local') : item.source;
export const searchHistoryKey = (item: SearchHistoryItem) =>
  item.kind === 'song'
    ? JSON.stringify(['song', item.song.path])
    : JSON.stringify([
        item.source,
        item.kind,
        item.source === 'local' ? [item.name, item.artist] : item.id,
      ]);

interface SearchHistoryState {
  items: SearchHistoryItem[];
  remember: (item: SearchHistoryItem) => void;
  remove: (item: SearchHistoryItem) => void;
  clear: () => void;
}

export const useSearchHistory = create<SearchHistoryState>()(
  persist(
    (set) => ({
      items: [],
      remember: (item) =>
        set((state) => ({
          items: [
            item,
            ...state.items.filter(
              (previous) => searchHistoryKey(previous) !== searchHistoryKey(item),
            ),
          ].slice(0, 30),
        })),
      remove: (item) =>
        set((state) => ({
          items: state.items.filter(
            (previous) => searchHistoryKey(previous) !== searchHistoryKey(item),
          ),
        })),
      clear: () => set({ items: [] }),
    }),
    { name: 'search-result-history', partialize: ({ items }) => ({ items }) },
  ),
);

export function rememberSearchSong(song: SongMetadata) {
  // Keep metadata and a cover path, not embedded artwork or a whole result queue.
  useSearchHistory.getState().remember({ kind: 'song', song: { ...song, cover: null } });
}
