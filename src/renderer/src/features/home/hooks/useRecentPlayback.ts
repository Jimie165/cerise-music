import { useState } from 'react';
import { toast } from 'react-hot-toast';
import { openFileDialog } from '@/services/dialogService';
import type { RecentItem, SongMetadata } from '@/types';
import { fileService } from '@/services/fileService';
import { libraryService } from '@/services/libraryService';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { sortSongs } from '@/utils/songSort';
import { getSelectedPath } from '@/utils/dialogSelection';
import { songMatchesAlbum } from '@/features/library/utils/grouping';
import { onlineTrackMetadata } from '@/features/online-music/onlineMusicService';
import { resolveSongsFromItems } from '@/utils/musicItemUtils';
import type { QueueContext } from '@/utils/historyContext';

export function useRecentPlayback() {
  const { playSong, playList } = usePlaybackActions();
  const { isSelectionMode, toggleSelection } = useSelectionStore();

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
          name: '主页',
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
    label: string,
  ): RecentItem => ({
    id: folderPath,
    type: 'folder',
    title: folderName,
    description: `${items.length} ${label}`,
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
        name: '主页',
        id: 'home',
      },
    });
  };

  const playFolderItems = async (folderPath: string, songs: SongMetadata[], folderName: string) => {
    if (songs.length > 0) {
      const recentItem = buildFolderRecentItem(folderPath, folderName, songs, '首歌曲');
      await playAudioList(songs, recentItem);
    }
  };

  const handleItemClick = async (item: RecentItem, e?: React.MouseEvent) => {
    const id = item.id;

    if (isSelectionMode) {
      e?.stopPropagation();
      toggleSelection(id, item.type, item);
      return;
    }

    const playListHelper = async (songs: SongMetadata[]) => {
      if (songs.length === 0) return;
      let context: QueueContext = { type: 'home', name: '主页', id: 'home' };
      if (item.type === 'playlist') {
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
            name: item.title,
            id: item.id.replace(/^playlist:/, ''),
          };
        }
      } else if (item.type === 'album') {
        context = { type: 'album_detail', name: item.title, id: item.title };
      }
      await playList({
        songs,
        startIndex: 0,
        options: {
          restartIfCurrent: true,
          recentItem: {
            ...item,
            lastPlayed: Date.now(),
            ...(item.id.startsWith('online-playlist://')
              ? { description: `${songs.length} 首歌曲` }
              : {}),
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
    } else if (item.type === 'album') {
      try {
        const allSongs = await libraryService.scanLibrary();
        const albumSongs = allSongs.filter((s) => songMatchesAlbum(s, item.title, item.artist));
        await playListHelper(albumSongs);
      } catch (err) {
        console.error('Failed to play recent album', err);
      }
    } else if (item.type === 'playlist' && item.id.startsWith('online-playlist://')) {
      try {
        await playListHelper(await resolveSongsFromItems([item]));
      } catch (err) {
        console.error('Failed to play recent online playlist', err);
        toast.error(err instanceof Error ? err.message : '歌单读取失败');
      }
    } else if (item.type === 'playlist') {
      try {
        const plIdStr = item.id.replace('playlist:', '');
        let songs: SongMetadata[] = [];

        if (plIdStr === 'favorites') {
          const settings = useLibraryStore.getState().getPlaylistSettings('favorites');
          const rawSongs = await libraryService.getFavorites(
            settings.sortKey === 'manual' ? settings.sortOrder : 'asc',
          );
          songs =
            settings.sortKey === 'manual'
              ? rawSongs
              : sortSongs(rawSongs, settings.sortKey, settings.sortOrder);
        } else {
          const plId = parseInt(plIdStr, 10);
          if (!isNaN(plId)) {
            const rawSongs = await libraryService.getPlaylistSongs(plId);
            const { getPlaylistSettings } = useLibraryStore.getState();
            const settings = getPlaylistSettings(plIdStr);
            songs = sortSongs(rawSongs, settings.sortKey, settings.sortOrder);
          }
        }
        await playListHelper(songs);
      } catch (err) {
        console.error('Failed to play recent playlist', err);
      }
    } else if (item.online) {
      const song = onlineTrackMetadata(item.online);
      await playSong({
        song,
        index: 0,
        playlist: [song],
        options: { restartIfCurrent: true, recentItem: { ...item, lastPlayed: Date.now() } },
        context: { type: 'home', name: '主页', id: 'home' },
      });
    } else {
      void playSingleFile(item.path, item.isLibraryItem, item).catch(console.error);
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
        toast.error('文件夹中没有可播放的音频', { id: 'open-folder' });
        return;
      }
      const folderName = folderPath.split(/[\\/]/).pop() || 'Unknown Folder';
      await playFolderItems(folderPath, songs, folderName);
    } catch (err) {
      console.error('Failed to open folder:', err);
      toast.error('打开文件夹失败', { id: 'open-folder' });
    }
  };

  const handleOpenFile = async () => {
    const selected = await openFileDialog({
      multiple: false,
      filters: [{ name: 'Audio', extensions: ['mp3', 'flac', 'wav', 'ogg', 'm4a'] }],
    });
    const filePath = getSelectedPath(selected);
    if (filePath) void playSingleFile(filePath).catch(console.error);
  };

  return {
    contextMenu,
    setContextMenu,
    handleContextMenu,
    handleItemClick,
    handleOpenFolder,
    handleOpenFile,
    buildFolderRecentItem,
    playAudioList,
  };
}
