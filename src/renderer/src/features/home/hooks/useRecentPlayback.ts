import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { openFileDialog } from '@/services/dialogService';
import type { RecentItem, SongMetadata } from '@/types';
import { fileService } from '@/services/fileService';
import { libraryService } from '@/services/libraryService';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useNavigationStore, type PlaylistDetailTarget } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { getSelectedPath } from '@/utils/dialogSelection';
import { openGroupedArtist } from '@/features/library/libraryNavigation';
import { songMatchesAlbum } from '@/features/library/utils/grouping';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import { playRecentOnlineArtist } from '@/features/online-music/playRecentOnlineArtist';
import {
  isOnlineDetailTarget,
  openOnlineDetail,
  openOnlinePlaylist,
} from '@/features/online-music/onlineNavigation';
import i18n from '@/i18n/index';
import { resolveSongsFromItems } from '@/utils/musicItemUtils';
import { getRecentOnlineAlbum, recentItemTitle } from '@/utils/recentCollections';
import { stationContext } from '@/utils/historyContext';
import { usePlayerStore } from '@/store/usePlayerStore';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { QueueContext } from '@/utils/historyContext';
import type { PersonalPlaylistTarget } from '@/features/online-music/OnlinePlaylistDetail';
import { errorMessage } from '@/utils/errorMessage';

function openRecentDetail(item: RecentItem, card: HTMLElement): boolean {
  const { id, type, recommendation, cover_path: cover } = item;
  const title = recentItemTitle(item);
  if (type === 'file' || type === 'folder' || item.station || !title.trim()) return false;

  const source = getCoverTransitionSource(card);
  const transitionSource = source?.images?.length ? source : undefined;
  const album = getRecentOnlineAlbum(item);
  if (album) {
    openOnlineDetail('album', { ...album, cover, artist: item.artist }, transitionSource);
    return true;
  }

  if (id.startsWith('online-playlist://') || id.startsWith('online-artist://')) {
    const url = URL.parse(id);
    if (!url) return false;
    const target = {
      provider: url.hostname,
      id: decodeURIComponent(url.pathname.slice(1)),
      name: title,
    };
    if (!target.id || !isOnlineDetailTarget(target)) return false;

    if (type === 'playlist') {
      // Recent recommendations can refer to playlists outside the user's own collection.
      openOnlinePlaylist(
        {
          ...target,
          playlist: { id: target.id, name: title, cover: cover ?? '', count: 0 },
        },
        transitionSource,
      );
    } else if (type === 'artist') {
      openOnlineDetail('artist', target);
    } else {
      return false;
    }
    return true;
  }

  const { push } = useNavigationStore.getState();
  if (type === 'playlist') {
    if (item.songs?.length) {
      push({
        type: 'personal_playlist',
        data: {
          id,
          name: title,
          recommendation,
          songs: item.songs,
          playlist: {
            id,
            name: title,
            cover: cover ?? '',
            count: item.songs.length,
            owned: false,
          },
        } satisfies PersonalPlaylistTarget,
        transitionSource,
      });
      return true;
    }
    if (item.songs) return false;
    const rawId = id.replace(/^playlist:/, '');
    const playlistId = rawId === 'favorites' ? 'favorites' : Number.parseInt(rawId, 10);
    if (playlistId !== 'favorites' && (!Number.isSafeInteger(playlistId) || playlistId < 1))
      return false;
    push({
      type: 'playlist_detail',
      data: { id: playlistId, name: title } satisfies PlaylistDetailTarget,
      transitionSource,
    });
  } else if (type === 'album') {
    push({
      type: 'album_detail',
      data: { name: title, artist: item.artist, cover },
      transitionSource,
    });
  } else {
    openGroupedArtist(item.songs ?? [], { name: title, songs: item.songs, cover });
  }
  return true;
}

export function useRecentPlayback() {
  const { playSong, playList } = usePlaybackActions();

  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; item: RecentItem } | null>(
    null,
  );

  const buildRecentForFile = (
    path: string,
    meta: SongMetadata,
    isLibraryItem: boolean,
    existing?: RecentItem,
  ): RecentItem => {
    if (existing) {
      return {
        ...existing,
        path: existing.path || path,
        cover_path: existing.cover_path || meta.cover_path || null,
        cover: null,
        lastPlayed: Date.now(),
        description:
          existing.description === 'Unknown Artist' || !existing.description
            ? meta.artist
            : existing.description,
      };
    }
    return {
      id: path,
      type: 'file',
      title: meta.title,
      description: meta.artist,
      cover: null,
      cover_path: meta.cover_path || null,
      path,
      lastPlayed: Date.now(),
      artist: meta.artist,
      album: meta.album,
      isLibraryItem,
    };
  };

  const playSingleFile = async (
    path: string,
    isLibraryItem = false,
    existingRecent?: RecentItem,
  ) => {
    try {
      let meta: SongMetadata | null = null;
      try {
        meta = await fileService.getMetadata(path);
      } catch (error) {
        console.warn(`Failed to read metadata for ${path}`, error);
      }

      const safeMeta = meta || {
        title: path.split(/[\\/]/).pop() || 'Unknown',
        artist: 'Unknown Artist',
        album: 'Unknown Album',
        duration: 0,
        cover: null,
        cover_path: null,
        path,
      };

      await playSong({
        song: safeMeta,
        index: 0,
        playlist: [safeMeta],
        options: {
          restartIfCurrent: true,
          recentItem: buildRecentForFile(path, safeMeta, isLibraryItem, existingRecent),
        },
        context: {
          type: 'home',
          name: i18n.t('sidebar.home'),
          id: 'home',
        },
      });
    } catch (err) {
      console.error('Play single file failed', err);
    }
  };

  const buildFolderRecentItem = (
    folderPath: string,
    folderName: string,
    items: SongMetadata[],
  ): RecentItem => ({
    id: folderPath,
    type: 'folder',
    title: folderName,
    description: '',
    songCount: items.length,
    cover: null,
    cover_path: items[0]?.cover_path || null,
    path: folderPath,
    lastPlayed: Date.now(),
  });

  const playAudioList = async (songs: SongMetadata[], recentItem: RecentItem) => {
    if (songs.length === 0) return;
    await playList({
      songs,
      startIndex: 0,
      options: {
        restartIfCurrent: true,
        recentItem,
      },
      context: {
        type: 'home',
        name: i18n.t('sidebar.home'),
        id: 'home',
      },
    });
  };

  const playFolderItems = async (folderPath: string, songs: SongMetadata[], folderName: string) => {
    if (songs.length > 0) {
      const recentItem = buildFolderRecentItem(folderPath, folderName, songs);
      await playAudioList(songs, recentItem);
    }
  };

  const playItem = async (item: RecentItem) => {
    if (item.type === 'artist' && item.id.startsWith('online-artist://')) {
      await playRecentOnlineArtist(item);
      return;
    }
    const onlineAlbum = getRecentOnlineAlbum(item);
    const playListHelper = async (songs: SongMetadata[]) => {
      if (songs.length === 0) return;
      let context: QueueContext = { type: 'home', name: i18n.t('sidebar.home'), id: 'home' };
      if (item.station) {
        context = stationContext(
          {
            name: recentItemTitle(item),
            recommendation: item.recommendation,
          },
          item.station,
          songs.length,
        );
        if (context.radio) usePlayerStore.getState().setRepeatState('off');
      } else if (onlineAlbum) {
        context = {
          type: 'online_album',
          name: onlineAlbum.name,
          id: `${onlineAlbum.provider}/${onlineAlbum.id}`,
        };
      } else if (item.type === 'playlist' && !item.songs) {
        if (item.id.startsWith('online-playlist://')) {
          const url = new URL(item.id);
          context = {
            type: 'online_playlist',
            name: item.title,
            id: `${url.hostname}/${decodeURIComponent(url.pathname.slice(1))}`,
          };
        } else {
          context = {
            type: 'playlist_detail',
            name: recentItemTitle(item),
            id: item.id.replace(/^playlist:/, ''),
          };
        }
      } else if (item.type === 'album') {
        context = { type: 'album_detail', name: item.title, id: item.title };
      } else if (item.type === 'artist') {
        context = { type: 'artist_detail', name: item.title, id: item.title };
      }
      await playList({
        songs,
        startIndex: 0,
        options: {
          restartIfCurrent: true,
          recentItem: {
            ...item,
            lastPlayed: Date.now(),
            ...(item.id.startsWith('online-playlist://') ? { songCount: songs.length } : {}),
          },
        },
        context,
      });
    };

    if (item.type === 'folder') {
      try {
        const songs = await fileService.readFolder(item.path);
        const folderName = item.title || item.path.split(/[\\/]/).pop() || 'Unknown Folder';
        await playFolderItems(item.path, songs, folderName);
      } catch (err) {
        console.error('Failed to play folder', err);
      }
    } else if (item.type === 'album' && !onlineAlbum) {
      try {
        const allSongs = await libraryService.getLibrarySongs();
        const albumSongs = allSongs.filter((s) => songMatchesAlbum(s, item.title, item.artist));
        await playListHelper(albumSongs);
      } catch (err) {
        console.error('Failed to play recent album', err);
      }
    } else if (item.type === 'playlist' || item.type === 'artist' || onlineAlbum) {
      try {
        await playListHelper(await resolveSongsFromItems([item]));
      } catch (err) {
        console.error('Failed to play recent collection', err);
        toast.error(errorMessage(err, 'loadSongs'));
      }
    } else if (item.online) {
      const song = onlineTrackMetadata(item.online);
      await playSong({
        song,
        index: 0,
        playlist: [song],
        options: { restartIfCurrent: true, recentItem: { ...item, lastPlayed: Date.now() } },
        context: { type: 'home', name: i18n.t('sidebar.home'), id: 'home' },
      });
    } else {
      void playSingleFile(item.path, item.isLibraryItem, item).catch(console.error);
    }
  };

  const handleItemClick = async (item: RecentItem, event: React.MouseEvent) => {
    const { isSelectionMode, toggleSelection } = useSelectionStore.getState();
    if (isSelectionMode) {
      event.stopPropagation();
      toggleSelection(item.id, item.type, item);
    } else if (!openRecentDetail(item, event.currentTarget as HTMLElement)) {
      await playItem(item);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, item: RecentItem) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  };

  const handleOpenFolder = async () => {
    try {
      const selected = await openFileDialog({ directory: true, multiple: false });
      const folderPath = getSelectedPath(selected);
      if (!folderPath) return;

      const songs = await fileService.readFolder(folderPath);
      if (songs.length === 0) {
        toast.error(i18n.t('home.noAudio'), { id: 'open-folder' });
        return;
      }
      const folderName = folderPath.split(/[\\/]/).pop() || 'Unknown Folder';
      await playFolderItems(folderPath, songs, folderName);
    } catch (err) {
      console.error('Failed to open folder:', err);
      toast.error(i18n.t('home.openFolderFailed'), { id: 'open-folder' });
    }
  };

  const handleOpenFile = async () => {
    const selected = await openFileDialog({
      multiple: false,
      filters: [
        {
          name: i18n.t('dialogs.audioFiles'),
          extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a', 'aac', 'ac3', 'ec3', 'eac3'],
        },
      ],
    });
    const filePath = getSelectedPath(selected);
    if (filePath) void playSingleFile(filePath).catch(console.error);
  };

  return {
    contextMenu,
    setContextMenu,
    handleContextMenu,
    handleItemClick,
    playItem,
    handleOpenFolder,
    handleOpenFile,
    buildFolderRecentItem,
    playAudioList,
  };
}
