import { create } from 'zustand';
import toast from 'react-hot-toast';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { FavoriteArtist, Playlist, RecentItem, SongMetadata } from '@/types/index';
import {
  addMultipleToNextFn,
  advanceQueueIndexFn,
  clearUserQueueFn,
  consumeCurrentQueueItemFn,
  createPlaylistIds,
  getNextIndexFn,
  removeQueueItemFn,
  removeSongFromPlaylistByIndexFn,
  removeSongFromPlaylistFn,
  reorderPlaylistFn,
  toggleShuffleListFn,
  withoutQueueMetadata,
  type QueueAdvanceDirection,
} from '@/store/actions/queueActions';
import {
  isFavoriteFn,
  refreshFavoritesFn,
  toggleFavoriteFn,
} from '@/store/actions/favoriteActions';
import i18n from '@/i18n/index';
import { artistNameKey } from '@/features/library/utils/grouping';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { libraryService } from '@/services/libraryService';
import { historyService } from '@/services/historyService';
import type { QueueContext } from '@/utils/historyContext';
import { isMac } from '@/utils/platform';
import { usePlayerStore } from '@/store/usePlayerStore';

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
  playlistIds: string[];
  originalPlaylistIds: string[];
  currentSongIndex: number;
  shuffleContextAnchorIndex: number | null;
  favoriteSet: Set<number>;
  favoritesLoaded: boolean;
  favoritesVersion: number;
  pathMap: Map<string, number>;
  optimisticallyDeletedSongIds: Set<number>;
  markSongsAsOptimisticallyDeleted: (ids: number[]) => void;
  clearOptimisticallyDeletedSongs: (ids?: number[]) => void;
  refreshFavorites: () => Promise<void>;
  refreshLibrarySnapshots: () => Promise<void>;
  isFavorite: (song: SongMetadata | { id?: number | string; path?: string }) => boolean;

  addToRecent: (item: RecentItem) => void;
  removeFromRecent: (id: string) => void;
  updateRecentItemCover: (id: string, newCoverPath: string | null) => void;
  updateRecentItemSongCount: (
    id: string,
    songCount: number,
    details?: { name?: string; cover?: string },
  ) => void;
  setPlaylist: (songs: SongMetadata[], context: QueueContext | null) => void;
  updateSongInQueues: (song: SongMetadata) => void;
  setCurrentSongIndex: (index: number, direction?: QueueAdvanceDirection) => void;
  consumeCurrentQueueItem: () => void;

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

  onlineLibraryIds: Map<string, number>;
  libraryVersion: number;
  triggerLibraryUpdate: () => void;

  userPlaylists: Map<number, Playlist> | null;
  playlistVersion: number;
  triggerPlaylistUpdate: () => void;

  toggleFavorite: (song: SongMetadata) => Promise<void>;

  /** Loved artists by `artistNameKey`, the most recently loved first. */
  favoriteArtists: Map<string, FavoriteArtist>;
  refreshFavoriteArtists: () => Promise<void>;
  toggleFavoriteArtist: (artist: FavoriteArtist) => Promise<void>;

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
const artworkFields = [
  'cover_path',
  'embedded_cover_path',
  'artwork_path',
  'video_artwork_path',
  'portrait_video_artwork_path',
] as const;
const normalizePath = (path: string) => path.replace(/[\\/]/g, '/').toLowerCase();

function reuseUnchangedList<T>(current: T[], updated: T[]): T[] {
  return current.length === updated.length &&
    current.every((item, index) => item === updated[index])
    ? current
    : updated;
}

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

function createQueue(songs: SongMetadata[]) {
  const playlist = songs.map(withoutQueueMetadata);
  const ids = createPlaylistIds(playlist.length);
  return {
    playlist,
    originalPlaylist: playlist,
    playlistIds: ids,
    originalPlaylistIds: ids,
    shuffleContextAnchorIndex: null,
  };
}

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set, get) => ({
      recentHistory: [],
      playlistSettings: {},
      playlist: [],
      originalPlaylist: [],
      playlistIds: [],
      originalPlaylistIds: [],
      currentSongIndex: -1,
      shuffleContextAnchorIndex: null,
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

      refreshLibrarySnapshots: async () => {
        try {
          const { recentHistory, playlist, originalPlaylist } = get();
          const paths = new Map<string, string>();
          const addPath = (path?: string) => {
            if (path && !path.startsWith('online://'))
              paths.set(normalizePath(path), isMac ? path : path.replaceAll('/', '\\'));
          };
          addPath(usePlayerStore.getState().metadata?.path);
          for (const queue of [playlist, originalPlaylist])
            for (const song of queue) addPath(song.path);
          for (const item of recentHistory) {
            if (item.type === 'file') addPath(item.path);
            for (const song of item.songs ?? []) addPath(song.path);
          }
          if (!paths.size && !recentHistory.length) return;

          const hasLocalPlaylists = recentHistory.some(
            (item) =>
              item.type === 'playlist' && !item.songs && !item.id.startsWith('online-playlist://'),
          );

          const [storedSongs, playlists] = await Promise.all([
            paths.size ? libraryService.getSnapshotSongs([...paths.values()]) : Promise.resolve([]),
            hasLocalPlaylists ? libraryService.getPlaylists().catch(() => []) : Promise.resolve([]),
          ]);

          const songMap = new Map(
            storedSongs.flatMap((song) =>
              song.path ? [[normalizePath(song.path), song] as const] : [],
            ),
          );

          // Saved queues can outlive the embedded artwork cache paths they were created with.
          const syncArtwork = (song: SongMetadata): SongMetadata => {
            const stored = song.path && songMap.get(normalizePath(song.path));
            if (
              !stored ||
              artworkFields.every((field) => (song[field] ?? null) === (stored[field] ?? null))
            )
              return song;
            const updated = { ...song };
            for (const field of artworkFields) updated[field] = stored[field];
            return updated;
          };
          const syncArtworkList = (songs: SongMetadata[]) =>
            reuseUnchangedList(songs, songs.map(syncArtwork));

          const playlistIds = new Set(playlists.map((playlist) => playlist.id));

          const newRecent = recentHistory
            .map((item) => {
              if (item.type === 'file') {
                const found = songMap.get(normalizePath(item.path));
                if (!found && !item.online && item.isLibraryItem)
                  return { ...item, isLibraryItem: false };
                if (found) {
                  const title = found.title || item.title;
                  const artist = found.artist || item.artist;
                  const album = found.album || item.album;
                  const description = found.artist || item.description;
                  const cover_path = found.cover_path ?? null;
                  if (
                    item.isLibraryItem &&
                    item.title === title &&
                    item.artist === artist &&
                    item.album === album &&
                    item.description === description &&
                    (item.cover_path ?? null) === cover_path
                  )
                    return item;
                  return {
                    ...item,
                    title,
                    artist,
                    album,
                    cover_path,
                    description,
                    isLibraryItem: true,
                  };
                }
              }
              if (item.songs) {
                const songs = syncArtworkList(item.songs);
                if (songs === item.songs) return item;
                const coverIndex = item.cover_path
                  ? item.songs.findIndex((song) => song.cover_path === item.cover_path)
                  : -1;
                return {
                  ...item,
                  songs,
                  cover_path:
                    coverIndex < 0 ? item.cover_path : (songs[coverIndex].cover_path ?? null),
                };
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

              return true;
            });

          const refreshed = new Map(newRecent.map((item) => [item.id, item]));
          const current = get();
          const nextPlaylist = syncArtworkList(current.playlist);
          const nextOriginalPlaylist = syncArtworkList(current.originalPlaylist);
          const nextRecent = reuseUnchangedList(
            current.recentHistory,
            current.recentHistory.flatMap((item) => {
              // Keep entries added or replayed while the library data was loading.
              if (!recentHistory.includes(item)) return [item];
              const updated = refreshed.get(item.id);
              return updated ? [updated] : [];
            }),
          );
          if (
            nextPlaylist !== current.playlist ||
            nextOriginalPlaylist !== current.originalPlaylist ||
            nextRecent !== current.recentHistory
          ) {
            set({
              playlist: nextPlaylist,
              originalPlaylist: nextOriginalPlaylist,
              recentHistory: nextRecent,
            });
          }
          const player = usePlayerStore.getState();
          if (player.metadata) {
            const metadata = syncArtwork(player.metadata);
            if (metadata !== player.metadata) player.setMetadata(metadata);
          }
        } catch (e) {
          console.error('Failed to refresh library snapshots', e);
        }
      },

      addToRecent: (item) =>
        set((state) => {
          const safeItem = sanitizeRecentItem(item);
          const filtered = state.recentHistory.filter((i) => {
            if (i.id === safeItem.id) return false;
            // Records saved without a recommendation identity can only be matched by title.
            if (
              safeItem.station &&
              i.station &&
              !(safeItem.recommendation && i.recommendation) &&
              i.title === safeItem.title
            )
              return false;
            if (
              !safeItem.recommendation &&
              safeItem.id.startsWith('recommendation:playlist:') &&
              !i.station &&
              i.id.startsWith('queue:') &&
              i.title === safeItem.title
            )
              return false;
            if (safeItem.type !== 'album' || i.type !== 'album') return true;
            if (safeItem.id.startsWith('online-album://') || i.id.startsWith('online-album://'))
              return true;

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

      updateRecentItemSongCount: (id, songCount, details) =>
        set((state) => {
          if (
            !state.recentHistory.some(
              (item) => item.id === id && (item.songCount !== songCount || details),
            )
          )
            return state;
          return {
            recentHistory: state.recentHistory.map((item) =>
              item.id === id
                ? {
                    ...item,
                    songCount,
                    title: details?.name ?? item.title,
                    cover_path: details?.cover ?? item.cover_path,
                  }
                : item,
            ),
          };
        }),

      setPlaylist: (songs, context) => set({ ...createQueue(songs), queueContext: context }),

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
                  is_played_queue_item: candidate.is_played_queue_item,
                  queue_context: candidate.queue_context,
                }
              : candidate;

          return {
            playlist: state.playlist.map(mergeSong),
            originalPlaylist: state.originalPlaylist.map(mergeSong),
          };
        }),

      setCurrentSongIndex: (currentSongIndex, direction = 'forward') =>
        set((state) => advanceQueueIndexFn(state, currentSongIndex, direction)),

      consumeCurrentQueueItem: () => set((state) => consumeCurrentQueueItemFn(state) ?? state),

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
        set((state) => {
          const id = crypto.randomUUID();
          return {
            playlist: [...state.playlist, song],
            originalPlaylist: [...state.originalPlaylist, song],
            playlistIds: [...state.playlistIds, id],
            originalPlaylistIds: [...state.originalPlaylistIds, id],
          };
        }),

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

      onlineLibraryIds: new Map(),
      libraryVersion: 0,
      triggerLibraryUpdate: () => set((state) => ({ libraryVersion: state.libraryVersion + 1 })),

      userPlaylists: null,
      playlistVersion: 0,
      triggerPlaylistUpdate: () => set((state) => ({ playlistVersion: state.playlistVersion + 1 })),

      toggleFavorite: async (song) => {
        try {
          if (!(await toggleFavoriteFn(song, get, set))) {
            toast.error(i18n.t('errors.favoriteNotInLibrary'), { id: 'favorite-unavailable' });
            return;
          }
          if (
            song.online &&
            useOnlineMusicSettings.getState().addFavoritesToLibrary &&
            get().isFavorite(song) &&
            !get().onlineLibraryIds.has(song.path!)
          )
            get().triggerLibraryUpdate();
          // Loving a song clears its "suggest less" mark in the library.
          if (song.path && get().dislikedPaths.has(song.path)) await get().refreshDisliked();
        } catch (error) {
          if (
            error instanceof Error &&
            error.message.includes('NOT_FOUND: Song is not in the library')
          ) {
            toast.error(i18n.t('errors.favoriteNotInLibrary'), { id: 'favorite-unavailable' });
            return;
          }
          console.error('Failed to toggle favorite', error);
          toast.error(i18n.t('errors.updateFavorite'));
        }
      },

      favoriteArtists: new Map(),
      refreshFavoriteArtists: async () => {
        const artists = await libraryService.getFavoriteArtists();
        set({
          favoriteArtists: new Map(artists.map((artist) => [artistNameKey(artist.name), artist])),
        });
      },
      toggleFavoriteArtist: async (artist) => {
        const key = artistNameKey(artist.name);
        const stored = get().favoriteArtists.get(key);
        try {
          await libraryService.setArtistFavorite(stored ?? artist, !stored);
          set((state) => {
            if (!stored)
              return { favoriteArtists: new Map([[key, artist], ...state.favoriteArtists]) };
            const next = new Map(state.favoriteArtists);
            next.delete(key);
            return { favoriteArtists: next };
          });
        } catch (error) {
          console.error('Failed to toggle favorite artist', error);
          toast.error(i18n.t('errors.updateFavorite'));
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
      version: 2,
      migrate: (persisted) => {
        const saved = persisted as LibraryState & { recentHistory?: RecentItem[] };
        const state = {
          ...saved,
          // Song counts used to be saved as text.
          recentHistory: (saved.recentHistory ?? []).map((item) => {
            const count = /^(\d+) 首歌曲$/.exec(item.description)?.[1];
            return count ? { ...item, description: '', songCount: Number(count) } : item;
          }),
        };
        if (
          state.playlistIds?.length === state.playlist.length &&
          state.originalPlaylistIds?.length === state.originalPlaylist.length
        ) {
          return state;
        }

        return { ...state, ...createQueue(state.playlist) };
      },
      partialize: (state) => ({
        recentHistory: state.recentHistory,
        playlistSettings: state.playlistSettings,
        queueContext: state.queueContext,
        currentSongIndex: state.currentSongIndex,
        shuffleContextAnchorIndex: state.shuffleContextAnchorIndex,
        playlist: state.playlist,
        originalPlaylist: state.originalPlaylist,
        playlistIds: state.playlistIds,
        originalPlaylistIds: state.originalPlaylistIds,
        lastAddedToPlaylists: state.lastAddedToPlaylists,
      }),
    },
  ),
);
