import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { RecentItem, SongMetadata } from '@/types/index';
import {
  addMultipleToNextFn,
  clearUserQueueFn,
  getNextIndexFn,
  removeQueueItemFn,
  removeSongFromPlaylistByIndexFn,
  removeSongFromPlaylistFn,
  reorderPlaylistFn,
  toggleShuffleListFn,
  withoutQueueMetadata,
} from '@/store/actions/queueActions';
import {
  isFavoriteFn,
  refreshFavoritesFn,
  toggleFavoriteFn,
} from '@/store/actions/favoriteActions';
import { libraryService } from '@/services/libraryService';
import { historyService } from '@/services/historyService';
import type { QueueContext } from '@/utils/historyContext';

const recordQueue = (type: 'queue_add' | 'queue_remove', songs: SongMetadata[]) => {
  const paths = songs.flatMap((song) => (song.path ? [song.path] : []));
  if (paths.length) historyService.recordQueue(type, paths).catch(console.error);
};

type SortKey = 'manual' | 'title' | 'artist' | 'album' | 'duration';
type SortOrder = 'asc' | 'desc';

interface PlaylistSettings {
  sortKey: SortKey;
  sortOrder: SortOrder;
}

interface LibraryState {
  recentHistory: RecentItem[];
  playlistSettings: Record<string, PlaylistSettings>;
  playlist: SongMetadata[];
  originalPlaylist: SongMetadata[];
  currentSongIndex: number;
  favoriteSet: Set<number>;
  favoritesLoaded: boolean;
  favoritesVersion: number;
  pathMap: Map<string, number>;
  optimisticallyDeletedSongIds: Set<number>;
  markSongsAsOptimisticallyDeleted: (ids: number[]) => void;
  clearOptimisticallyDeletedSongs: (ids?: number[]) => void;
  refreshFavorites: () => Promise<void>;
  refreshRecentHistory: () => Promise<void>;
  isFavorite: (song: SongMetadata | { id?: number | string; path?: string }) => boolean;

  addToRecent: (item: RecentItem) => void;
  removeFromRecent: (id: string) => void;
  updateRecentItemCover: (id: string, newCoverPath: string | null) => void;
  updateRecentItemDescription: (id: string, description: string) => void;
  setPlaylist: (songs: SongMetadata[], context: QueueContext | null) => void;
  updateSongInQueues: (song: SongMetadata) => void;
  setCurrentSongIndex: (index: number) => void;

  toggleShuffleList: (enable: boolean) => void;
  getNextIndex: (repeatMode: 'off' | 'all' | 'one') => number;
  removeSongFromPlaylist: (path: string) => void;
  removeSongFromPlaylistByIndex: (index: number) => void;
  reorderPlaylist: (fromIndex: number, toIndex: number) => void;

  addToPlaylist: (song: SongMetadata) => void;
  addToNext: (song: SongMetadata, asQueueItem?: boolean) => void;
  /** `asQueueItem` marks a user's "add to queue"; `context` is where it was added from. */
  addMultipleToNext: (
    songs: SongMetadata[],
    asQueueItem?: boolean,
    context?: QueueContext | null,
  ) => void;

  clearUserQueue: () => void;
  removeQueueItem: (index: number) => void;
  recordPlaylistAddition: (playlistId: number) => void;
  lastAddedToPlaylists: Record<number, number>;

  libraryVersion: number;
  triggerLibraryUpdate: () => void;

  playlistVersion: number;
  triggerPlaylistUpdate: () => void;

  toggleFavorite: (song: SongMetadata) => Promise<void>;

  setPlaylistSettings: (id: string, settings: PlaylistSettings) => void;
  getPlaylistSettings: (id: string) => PlaylistSettings;

  queueContext: QueueContext | null;
  setQueueContext: (context: QueueContext | null) => void;

  /** Paths of songs marked "suggest less", local or online. */
  dislikedPaths: Set<string>;
  refreshDisliked: () => Promise<void>;
  setDisliked: (songs: SongMetadata[], disliked: boolean) => Promise<void>;
  clearDisliked: () => Promise<void>;
}

const MAX_RECENT_ITEMS = 50;

const sanitizeRecentItem = (item: RecentItem): RecentItem => ({
  ...item,
  cover: null,
});

const safeStorage = createJSONStorage(() => ({
  getItem: (name) => localStorage.getItem(name),
  setItem: (name, value) => {
    try {
      localStorage.setItem(name, value);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'QuotaExceededError') {
        try {
          const parsed: unknown = JSON.parse(value);
          if (
            parsed &&
            typeof parsed === 'object' &&
            'state' in parsed &&
            parsed.state &&
            typeof parsed.state === 'object' &&
            'recentHistory' in parsed.state &&
            Array.isArray(parsed.state.recentHistory)
          ) {
            const recent = parsed.state.recentHistory.slice(0, 20);
            // A saved queue can be larger than several older entries combined.
            for (let count = recent.length; count > 0; count = Math.floor(count / 2)) {
              parsed.state.recentHistory = recent.slice(0, count);
              try {
                localStorage.setItem(name, JSON.stringify(parsed));
                return;
              } catch (retryError) {
                if (
                  !(retryError instanceof DOMException) ||
                  retryError.name !== 'QuotaExceededError'
                )
                  throw retryError;
              }
            }
            parsed.state.recentHistory = [];
          }
          localStorage.setItem(name, JSON.stringify(parsed));
        } catch (innerError) {
          console.error('Failed to shrink library-store payload', innerError);
        }
      } else {
        console.error('Failed to persist library-store', error);
      }
    }
  },
  removeItem: (name) => localStorage.removeItem(name),
}));

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set, get) => ({
      recentHistory: [],
      playlistSettings: {},
      playlist: [],
      originalPlaylist: [],
      currentSongIndex: -1,
      queueContext: null,
      lastAddedToPlaylists: {},

      setQueueContext: (context) => set({ queueContext: context }),

      favoriteSet: new Set<number>(),
      favoritesLoaded: false,
      favoritesVersion: 0,
      pathMap: new Map<string, number>(),
      optimisticallyDeletedSongIds: new Set<number>(),

      markSongsAsOptimisticallyDeleted: (ids) =>
        set((state) => {
          if (ids.length === 0) return {};
          const next = new Set(state.optimisticallyDeletedSongIds);
          ids.forEach((id) => next.add(id));
          return { optimisticallyDeletedSongIds: next };
        }),

      clearOptimisticallyDeletedSongs: (ids) =>
        set((state) => {
          if (!ids || ids.length === 0) {
            if (state.optimisticallyDeletedSongIds.size === 0) return {};
            return { optimisticallyDeletedSongIds: new Set<number>() };
          }
          const next = new Set(state.optimisticallyDeletedSongIds);
          ids.forEach((id) => next.delete(id));
          return { optimisticallyDeletedSongIds: next };
        }),

      isFavorite: (song) => {
        const { favoriteSet, pathMap } = get();
        return isFavoriteFn(favoriteSet, pathMap, song);
      },

      refreshFavorites: async () => {
        try {
          const { favoriteSet, pathMap } = await refreshFavoritesFn(get().pathMap);
          set({ favoriteSet, pathMap, favoritesLoaded: true });
        } catch (e) {
          console.error('Failed to refresh favorites', e);
        }
      },

      refreshRecentHistory: async () => {
        try {
          const { recentHistory } = get();
          if (recentHistory.length === 0) return;

          const hasLocalPlaylists = recentHistory.some(
            (item) =>
              item.type === 'playlist' && !item.songs && !item.id.startsWith('online-playlist://'),
          );

          const [allSongs, playlists] = await Promise.all([
            libraryService.getLibrarySongs().catch(() => [] as SongMetadata[]),
            hasLocalPlaylists ? libraryService.getPlaylists().catch(() => []) : Promise.resolve([]),
          ]);

          const songMap = new Map<string, SongMetadata>();
          allSongs.forEach((s: SongMetadata) => {
            if (s.path) songMap.set(s.path.replace(/[\\/]/g, '/').toLowerCase(), s);
          });

          const playlistIds = new Set(playlists.map((playlist) => playlist.id));

          const newRecent = recentHistory
            .map((item) => {
              if (item.type === 'file') {
                const normPath = item.path.replace(/[\\/]/g, '/').toLowerCase();
                const found = songMap.get(normPath);
                if (found) {
                  return {
                    ...item,
                    title: found.title || item.title,
                    artist: found.artist || item.artist,
                    album: found.album || item.album,
                    cover_path: found.cover_path || item.cover_path,
                    description: found.artist || item.description,
                    isLibraryItem: true,
                  };
                }
              }
              return item;
            })
            .filter((item) => {
              // Entries saved before online songs kept their track cannot be replayed.
              if (item.type === 'file' && item.path.startsWith('online://') && !item.online)
                return false;
              if (item.type === 'playlist') {
                if (
                  item.songs ||
                  item.id === 'playlist:favorites' ||
                  item.id.startsWith('online-playlist://')
                ) {
                  return true;
                }
                const rawId = item.id.replace('playlist:', '');
                const playlistId = Number.parseInt(rawId, 10);
                return Number.isInteger(playlistId) && playlistIds.has(playlistId);
              }

              if (item.type === 'file' && item.isLibraryItem) {
                const normPath = item.path.replace(/[\\/]/g, '/').toLowerCase();
                return songMap.has(normPath);
              }

              return true;
            });

          const refreshed = new Map(newRecent.map((item) => [item.id, item]));
          set((state) => ({
            recentHistory: state.recentHistory.flatMap((item) => {
              // Keep entries added or replayed while the library data was loading.
              if (!recentHistory.includes(item)) return [item];
              const updated = refreshed.get(item.id);
              return updated ? [updated] : [];
            }),
          }));
        } catch (e) {
          console.error('Failed to refresh recent history', e);
        }
      },

      addToRecent: (item) =>
        set((state) => {
          const safeItem = sanitizeRecentItem(item);
          const filtered = state.recentHistory.filter((i) => {
            if (i.id === safeItem.id) return false;
            if (safeItem.type !== 'album' || i.type !== 'album') return true;

            const sameTitle =
              i.title.trim().toLocaleLowerCase() === safeItem.title.trim().toLocaleLowerCase();
            if (!sameTitle) return true;
            if (safeItem.title !== 'Unknown Album') return false;

            return (
              (i.artist || 'Unknown Artist').trim().toLocaleLowerCase() !==
              (safeItem.artist || 'Unknown Artist').trim().toLocaleLowerCase()
            );
          });
          return { recentHistory: [safeItem, ...filtered].slice(0, MAX_RECENT_ITEMS) };
        }),

      removeFromRecent: (id) =>
        set((state) => ({
          recentHistory: state.recentHistory.filter((i) => i.id !== id),
        })),

      updateRecentItemCover: (id, newCoverPath) =>
        set((state) => ({
          recentHistory: state.recentHistory.map((i) =>
            i.id === id ? { ...i, cover_path: newCoverPath } : i,
          ),
        })),

      updateRecentItemDescription: (id, description) =>
        set((state) => {
          if (
            !state.recentHistory.some((item) => item.id === id && item.description !== description)
          )
            return state;
          return {
            recentHistory: state.recentHistory.map((item) =>
              item.id === id ? { ...item, description } : item,
            ),
          };
        }),

      setPlaylist: (songs, context) => {
        const playlist = songs.map(withoutQueueMetadata);
        set({ playlist, originalPlaylist: playlist, queueContext: context });
      },

      updateSongInQueues: (song) =>
        set((state) => {
          const matches = (candidate: SongMetadata) =>
            (song.id !== undefined && candidate.id === song.id) ||
            (!!song.path && candidate.path === song.path);
          const mergeSong = (candidate: SongMetadata) =>
            matches(candidate)
              ? {
                  ...candidate,
                  ...song,
                  unique_id: candidate.unique_id,
                  is_queue_item: candidate.is_queue_item,
                }
              : candidate;

          return {
            playlist: state.playlist.map(mergeSong),
            originalPlaylist: state.originalPlaylist.map(mergeSong),
          };
        }),

      setCurrentSongIndex: (currentSongIndex) => set({ currentSongIndex }),

      toggleShuffleList: (enable) => {
        const next = toggleShuffleListFn(get(), enable);
        if (next) set(next);
      },

      getNextIndex: (repeatMode) => getNextIndexFn(get(), repeatMode),

      removeSongFromPlaylist: (path: string) => {
        const next = removeSongFromPlaylistFn(get(), path);
        if (next) set(next);
      },

      removeSongFromPlaylistByIndex: (index) => {
        const next = removeSongFromPlaylistByIndexFn(get(), index);
        if (next) set(next);
      },

      reorderPlaylist: (fromIndex, toIndex) =>
        set((state) => {
          const next = reorderPlaylistFn(state, fromIndex, toIndex);
          return next ?? state;
        }),

      addToPlaylist: (song) =>
        set((state) => ({
          playlist: [...state.playlist, song],
          originalPlaylist: [...state.originalPlaylist, song],
        })),

      addToNext: (song, asQueueItem = false) => get().addMultipleToNext([song], asQueueItem),

      addMultipleToNext: (songs, asQueueItem = false, context = null) => {
        set((state) => addMultipleToNextFn(state, songs, asQueueItem, context));
        if (asQueueItem) recordQueue('queue_add', songs);
      },

      clearUserQueue: () => {
        const { playlist, currentSongIndex } = get();
        recordQueue(
          'queue_remove',
          playlist.filter((song, index) => song.is_queue_item && index !== currentSongIndex),
        );
        set((state) => clearUserQueueFn(state));
      },

      removeQueueItem: (index: number) => {
        const next = removeQueueItemFn(get(), index);
        if (!next) return;
        recordQueue('queue_remove', [get().playlist[index]]);
        set(next);
      },

      dislikedPaths: new Set<string>(),
      refreshDisliked: async () => {
        set({ dislikedPaths: new Set(await historyService.getDisliked()) });
      },
      setDisliked: async (songs, disliked) => {
        const paths: string[] = [];
        for (const song of songs) {
          // Online tracks join the library on first mark, as they do when loved.
          const stored = await libraryService.ensureSong(song);
          if (typeof stored.id !== 'number' || !stored.path) continue;
          await historyService.setDisliked(stored.id, disliked);
          paths.push(stored.path);
        }
        set((state) => {
          const next = new Set(state.dislikedPaths);
          for (const path of paths) {
            if (disliked) next.add(path);
            else next.delete(path);
          }
          return { dislikedPaths: next };
        });
      },
      clearDisliked: async () => {
        await historyService.clearDisliked();
        set({ dislikedPaths: new Set<string>() });
      },

      recordPlaylistAddition: (playlistId) =>
        set((state) => ({
          lastAddedToPlaylists: {
            ...state.lastAddedToPlaylists,
            [playlistId]: Date.now(),
          },
        })),

      libraryVersion: 0,
      triggerLibraryUpdate: () => set((state) => ({ libraryVersion: state.libraryVersion + 1 })),

      playlistVersion: 0,
      triggerPlaylistUpdate: () => set((state) => ({ playlistVersion: state.playlistVersion + 1 })),

      toggleFavorite: async (song) => {
        try {
          await toggleFavoriteFn(song, get, set);
          // Loving a song clears its "suggest less" mark in the library.
          if (song.path && get().dislikedPaths.has(song.path)) await get().refreshDisliked();
        } catch (error) {
          console.error('Failed to toggle favorite', error);
        }
      },

      setPlaylistSettings: (id, settings) => {
        set((state) => ({
          playlistSettings: {
            ...state.playlistSettings,
            [id]: settings,
          },
        }));
        get().triggerLibraryUpdate();
      },

      getPlaylistSettings: (id) => {
        const { playlistSettings } = get();
        if (id === 'favorites' && !playlistSettings[id]) {
          return { sortKey: 'manual', sortOrder: 'asc' };
        }
        return playlistSettings[id] || { sortKey: 'manual', sortOrder: 'asc' };
      },
    }),
    {
      name: 'library-store',
      storage: safeStorage,
      partialize: (state) => ({
        recentHistory: state.recentHistory,
        playlistSettings: state.playlistSettings,
        queueContext: state.queueContext,
        currentSongIndex: state.currentSongIndex,
        playlist: state.playlist,
        originalPlaylist: state.originalPlaylist,
        lastAddedToPlaylists: state.lastAddedToPlaylists,
      }),
    },
  ),
);
