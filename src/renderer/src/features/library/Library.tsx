import type { CoverTransitionSource } from '@/utils/viewTransition';
import { pageMotion } from '@/utils/viewTransition';
import { useState, useEffect, useMemo, useRef } from 'react';
import { motion } from 'framer-motion';

import PageContainer from '@/components/layout/PageContainer';
import SongListView from '@/features/library/components/SongListView';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import ArtistSplitView from '@/features/library/components/ArtistSplitView';
import LibraryToolbar from '@/features/library/components/LibraryToolbar';
import SortMenu from '@/components/common/SortMenu';

import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';

import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SongMetadata, RecentItem } from '@/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { buildAlbums, buildArtists } from '@/features/library/utils/grouping';
import { getAlbumMusicItemId } from '@/utils/musicItemUtils';
import type { SortKey, SortOrder } from '@/utils/songSort';
import {
  changeSongListSorting,
  persistSongListSorting,
  readSongListSorting,
} from '@/features/library/utils/songListSorting';
import type { SongListSorting } from '@/features/library/utils/songListSorting';

export default function Library() {
  const currentTab = useNavigationStore((state) =>
    state.currentPage === 'library' ? state.currentTab : state.lastLibraryTab,
  );
  const activeTab: 'songs' | 'albums' | 'artists' =
    currentTab === 'albums' || currentTab === 'artists' || currentTab === 'songs'
      ? currentTab
      : 'songs';

  const [albumSortKey, setAlbumSortKey] = useState<'name' | 'artist'>('name');
  const [albumSortOrder, setAlbumSortOrder] = useState<SortOrder>('asc');
  const [artistSortOrder, setArtistSortOrder] = useState<SortOrder>('asc');
  const [songSorting, setSongSorting] = useState<SongListSorting>(readSongListSorting);
  const handleSongSortingChange = (sorting: SongListSorting): void => {
    setSongSorting(sorting);
    persistSongListSorting(sorting);
  };

  const { addToRecent, libraryVersion } = useLibraryStore();
  const { playSong, shufflePlay } = usePlaybackActions();
  const { push } = useNavigationStore();

  const [librarySongs, setLibrarySongs] = useState<SongMetadata[]>([]);
  const loadedVersion = useRef<number | null>(null);
  useEffect(() => {
    if (loadedVersion.current === libraryVersion) return;
    let cancelled = false;
    const frame = requestAnimationFrame(() => {
      void libraryService
        .getLibrarySongs()
        .then((songs) => {
          if (cancelled) return;
          setLibrarySongs(songs);
          loadedVersion.current = libraryVersion;
        })
        .catch((error) => console.error('Failed to load library:', error));
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
    };
  }, [libraryVersion]);

  const albums = useMemo(() => {
    if (activeTab !== 'albums') return [];
    const list = buildAlbums(librarySongs, albumSortKey);
    return albumSortOrder === 'desc' ? list.reverse() : list;
  }, [activeTab, librarySongs, albumSortKey, albumSortOrder]);

  const artists = useMemo(() => {
    if (activeTab !== 'artists') return [];
    const list = buildArtists(librarySongs);
    return artistSortOrder === 'desc' ? list.reverse() : list;
  }, [activeTab, librarySongs, artistSortOrder]);

  const handleOpenArtist = (artist: ArtistData, transitionSource?: CoverTransitionSource): void => {
    useSelectionStore.getState().clearSelection();
    push({ type: 'artist_detail', data: artist, transitionSource });
  };

  const handleOpenAlbum = (album: AlbumData, transitionSource?: CoverTransitionSource): void => {
    useSelectionStore.getState().clearSelection();
    push({ type: 'album_detail', data: album, transitionSource });
  };

  const handleOpenArtistByName = (name: string): void => {
    const songs = librarySongs.filter((song) => (song.artist || 'Unknown Artist') === name);
    if (songs.length === 0) return;
    handleOpenArtist({
      name,
      cover: songs.find((song) => song.cover_path)?.cover_path || null,
      count: songs.length,
      albumCount: new Set(songs.map((song) => song.album)).size,
      songs,
    });
  };

  const handleOpenAlbumByName = (name: string): void => {
    const songs = librarySongs.filter((song) => (song.album || 'Unknown Album') === name);
    if (songs.length === 0) return;
    const first = songs[0];
    handleOpenAlbum({
      name,
      artist: first.artist || 'Unknown Artist',
      cover: first.cover_path || null,
      cover_path: first.cover_path || null,
      songs,
    });
  };

  const buildRecentForSong = (song: SongMetadata): RecentItem => ({
    id: song.path || '',
    type: 'file',
    title: song.title,
    description: song.artist,
    cover: null,
    cover_path: song.cover_path || null,
    path: song.path || '',
    lastPlayed: Date.now(),
    artist: song.artist,
    album: song.album,
    isLibraryItem: true,
  });

  const handlePlaySong = async (
    song: SongMetadata,
    index: number,
    scopeSongs: SongMetadata[] = librarySongs,
    addToHistory = true,
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
    context?: { type: string; name: string; id?: string },
  ): Promise<void> => {
    await playSong({
      song,
      index,
      playlist: scopeSongs,
      options: {
        ...options,
        addToRecent: addToHistory,
        recentItem: addToHistory ? buildRecentForSong(song) : undefined,
      },
      context: context || {
        type: 'library',
        name: '音乐库',
        id: 'library',
      },
    });
  };

  const handlePlayAlbum = (album: AlbumData): void => {
    addToRecent({
      id: getAlbumMusicItemId(album.name, album.artist),
      type: 'album',
      title: album.name,
      artist: album.artist,
      description: `${album.songs.length} 首歌曲`,
      cover: null,
      cover_path: album.cover_path || null,
      path: album.songs[0]?.path || '',
      lastPlayed: Date.now(),
      isLibraryItem: true,
    });
    if (album.songs.length > 0) {
      void handlePlaySong(
        album.songs[0],
        0,
        album.songs,
        false,
        { restartIfCurrent: true, disableShuffle: true },
        { type: 'album_detail', name: album.name, id: album.name },
      ).catch(console.error);
    }
  };

  const handleShuffleAlbum = (album: AlbumData): void => {
    if (album.songs.length > 0) {
      void shufflePlay({
        songs: album.songs,
        context: { type: 'album_detail', name: album.name, id: album.name },
      }).catch(console.error);
    }
  };

  const handlePlayArtist = (artist: ArtistData): void => {
    if (artist.songs.length > 0) {
      const sorted = [...artist.songs].sort((a, b) => (b.year || 0) - (a.year || 0));
      void handlePlaySong(
        sorted[0],
        0,
        sorted,
        true,
        { restartIfCurrent: true, disableShuffle: true },
        { type: 'artist_detail', name: artist.name, id: artist.name },
      ).catch(console.error);
    }
  };

  const handleShuffleArtist = (artist: ArtistData): void => {
    if (artist.songs.length > 0) {
      void shufflePlay({
        songs: artist.songs,
        context: { type: 'artist_detail', name: artist.name, id: artist.name },
      }).catch(console.error);
    }
  };

  const pageTitle = activeTab === 'albums' ? '专辑' : activeTab === 'artists' ? '艺人' : '歌曲';

  return (
    <PageContainer
      title={pageTitle}
      compactHeader
      actions={
        <LibraryToolbar
          currentTab={activeTab}
          librarySongs={librarySongs}
          albums={albums}
          artists={artists}
          sortControl={
            activeTab === 'albums' ? (
              <SortMenu
                value={albumSortKey}
                onChange={setAlbumSortKey}
                order={{ value: albumSortOrder, onChange: setAlbumSortOrder }}
                options={[
                  { value: 'name', label: '按名称' },
                  { value: 'artist', label: '按艺人' },
                ]}
              />
            ) : activeTab === 'songs' ? (
              <SortMenu<SortKey>
                value={songSorting.key ?? 'manual'}
                onChange={(key) =>
                  handleSongSortingChange({ key: key === 'manual' ? null : key, order: 'asc' })
                }
                order={{
                  value: songSorting.order,
                  onChange: (order) =>
                    handleSongSortingChange(changeSongListSorting(songSorting, { order })),
                }}
                options={[
                  { value: 'manual', label: '默认顺序' },
                  { value: 'title', label: '标题' },
                  { value: 'artist', label: '艺人' },
                  { value: 'album', label: '专辑' },
                  { value: 'duration', label: '时长' },
                ]}
              />
            ) : (
              <SortMenu
                value="name"
                onChange={() => setArtistSortOrder('asc')}
                order={{ value: artistSortOrder, onChange: setArtistSortOrder }}
                options={[{ value: 'name', label: '名称' }]}
              />
            )
          }
          onShufflePlay={(songsToPlay) => {
            void shufflePlay({
              songs: songsToPlay,
              options: {
                addToRecent: true,
                buildRecentItem: buildRecentForSong,
              },
              context: {
                type: 'library',
                name: '音乐库',
                id: 'library',
              },
            }).catch(console.error);
          }}
        />
      }
    >
      <div className="flex flex-col h-full">
        <div className="flex-1 min-h-0 relative">
          {/* No exit animation: the new tab must be in place when its scroll position is restored. */}
          {activeTab === 'songs' && (
            <motion.div key="songs" {...pageMotion} className="h-full">
              <SongListView
                songs={librarySongs}
                onPlay={(song, index, options, songs) => {
                  void handlePlaySong(song, index, songs, true, options).catch(console.error);
                }}
                sortControl={{ value: songSorting, onChange: handleSongSortingChange }}
                onOpenArtist={handleOpenArtistByName}
                onOpenAlbum={handleOpenAlbumByName}
                footerSpacerClassName="h-0"
                headerTopClassName="top-[84px]"
              />
            </motion.div>
          )}
          {activeTab === 'albums' && (
            <motion.div key="albums" {...pageMotion} className="h-full">
              <AlbumGridView
                albums={albums}
                hideYear={true}
                onPlayAlbum={handlePlayAlbum}
                onShuffleAlbum={handleShuffleAlbum}
                onOpenAlbum={handleOpenAlbum}
                onOpenArtist={handleOpenArtistByName}
              />
            </motion.div>
          )}
          {activeTab === 'artists' && (
            <motion.div key="artists" {...pageMotion} className="h-full">
              <ArtistSplitView
                artists={artists}
                onPlayArtist={handlePlayArtist}
                onShuffleArtist={handleShuffleArtist}
                onOpenArtist={handleOpenArtist}
                onPlayAlbum={handlePlayAlbum}
                onShuffleAlbum={handleShuffleAlbum}
                onOpenAlbum={handleOpenAlbum}
              />
            </motion.div>
          )}
        </div>
      </div>
    </PageContainer>
  );
}
