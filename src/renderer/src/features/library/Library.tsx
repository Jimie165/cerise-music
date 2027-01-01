import { useTranslation } from 'react-i18next';
import { useLoad } from '@/hooks/useLoad';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { getPageMotion } from '@/utils/viewTransition';
import { useState, useMemo } from 'react';
import { motion } from 'framer-motion';
import clsx from 'clsx';

import PageContainer from '@/components/layout/PageContainer';
import SongListView from '@/features/library/components/SongListView';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import ArtistSplitView from '@/features/library/components/ArtistSplitView';
import { openCreditedArtist, openLibraryArtist } from '@/features/library/libraryNavigation';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import LibraryToolbar from '@/features/library/components/LibraryToolbar';
import SortMenu from '@/components/common/SortMenu';

import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';

import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SongMetadata } from '@/types';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { artistNameKey, buildAlbums, buildArtists } from '@/features/library/utils/grouping';
import { albumRecentItem } from '@/utils/musicItemUtils';
import { artistRecentItem } from '@/utils/recentCollections';
import { sortSongs, type SortKey, type SortOrder } from '@/utils/songSort';
import {
  changeSongListSorting,
  persistSongListSorting,
  readSongListSorting,
} from '@/features/library/utils/songListSorting';
import type { SongListSorting } from '@/features/library/utils/songListSorting';

function LibrarySortIcon({ className }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} width="20" height="20" viewBox="0 0 20 20">
      <path
        d="M2.2 5.6h15.6M3.9 10h12.2M5.6 14.4h8.8"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

const filterFavoriteSongs = (songs: SongMetadata[], favorites: Set<number>) =>
  songs.filter((song) => song.id !== undefined && favorites.has(song.id));

export default function Library() {
  const { t } = useTranslation();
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

  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const favoriteArtists = useLibraryStore((state) => state.favoriteArtists);
  const favoriteSet = useLibraryStore((state) => state.favoriteSet);
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const push = useNavigationStore((state) => state.push);

  const [allSongs, setAllSongs] = useState<SongMetadata[]>([]);
  const [source, setSource] = useState<'all' | 'local' | 'online'>('all');
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const onlineEnabled = useOnlineMusicSettings((s) => s.enabled);
  const librarySongs = useMemo(() => {
    if (!onlineEnabled || source === 'all') return allSongs;
    return allSongs.filter((song) => Boolean(song.online) === (source === 'online'));
  }, [allSongs, onlineEnabled, source]);
  useLoad(libraryVersion, () => libraryService.getLibrarySongs(), setAllSongs, { defer: true });

  const shownSongs = useMemo(
    () => (favoritesOnly ? filterFavoriteSongs(librarySongs, favoriteSet) : librarySongs),
    [favoritesOnly, librarySongs, favoriteSet],
  );

  const allAlbums = useMemo(() => {
    if (activeTab !== 'albums') return [];
    const list = buildAlbums(librarySongs, albumSortKey);
    return albumSortOrder === 'desc' ? list.reverse() : list;
  }, [activeTab, librarySongs, albumSortKey, albumSortOrder]);
  // Albums carry no favorite mark of their own: one with a favorite song counts, and stays whole.
  const albums = useMemo(
    () =>
      favoritesOnly
        ? allAlbums.filter((album) => filterFavoriteSongs(album.songs, favoriteSet).length > 0)
        : allAlbums,
    [favoritesOnly, allAlbums, favoriteSet],
  );

  const artists = useMemo(() => {
    if (activeTab !== 'artists') return [];
    // A loved artist without library songs only leads online.
    const loved = onlineEnabled && source !== 'local' ? [...favoriteArtists.values()] : [];
    const all = buildArtists(librarySongs, loved);
    const list = favoritesOnly
      ? all.filter((artist) => favoriteArtists.has(artistNameKey(artist.name)))
      : all;
    return artistSortOrder === 'desc' ? list.reverse() : list;
  }, [
    activeTab,
    librarySongs,
    onlineEnabled,
    source,
    favoritesOnly,
    favoriteArtists,
    artistSortOrder,
  ]);

  const handleOpenAlbum = (album: AlbumData, transitionSource?: CoverTransitionSource): void => {
    useSelectionStore.getState().clearSelection();
    push({ type: 'album_detail', data: album, transitionSource });
  };

  // Leads online only when the songs it was clicked on do; local songs open the library artist.
  const handleOpenArtistByName = (name: string, from: SongMetadata[] = []): void => {
    const songs = librarySongs.filter((song) => (song.artist || 'Unknown Artist') === name);
    if (songs.length === 0) return;
    openCreditedArtist(from, {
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

  const handlePlaySong = async (
    song: SongMetadata,
    index: number,
    scopeSongs: SongMetadata[] = librarySongs,
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
  ): Promise<void> => {
    await playSong({
      song,
      index,
      playlist: scopeSongs,
      options,
      context: {
        type: 'library',
        name: t('common.library'),
        id: 'library',
      },
    });
  };

  const handlePlayAlbum = (album: AlbumData): void => {
    void playList({
      songs: album.songs,
      options: {
        recentItem: albumRecentItem(album.name, album.artist, album.songs, album.cover_path),
      },
      context: { type: 'album_detail', name: album.name, id: album.name },
    }).catch(console.error);
  };

  const handleShuffleAlbum = (album: AlbumData): void => {
    if (album.songs.length > 0) {
      void shufflePlay({
        songs: album.songs,
        options: {
          recentItem: albumRecentItem(album.name, album.artist, album.songs, album.cover_path),
        },
        context: { type: 'album_detail', name: album.name, id: album.name },
      }).catch(console.error);
    }
  };

  const playArtist = (artist: ArtistData, shuffle: boolean): void => {
    if (!artist.songs.length) return;
    const songs = [...artist.songs].sort((a, b) => (b.year || 0) - (a.year || 0));
    void (shuffle ? shufflePlay : playList)({
      songs,
      options: { recentItem: artistRecentItem(artist.name, songs, artist.cover) },
      context: { type: 'artist_detail', name: artist.name, id: artist.name },
    }).catch(console.error);
  };

  const playShown = (shuffle: boolean): void => {
    const songs =
      activeTab === 'albums'
        ? albums.flatMap((album) => album.songs)
        : sortSongs(shownSongs, songSorting.key ?? 'manual', songSorting.order);
    if (!songs.length) return;
    void (
      shuffle
        ? shufflePlay({
            songs,
            recordSelectedSong: true,
            context: { type: 'library', name: t('common.library'), id: 'library' },
          })
        : handlePlaySong(songs[0], 0, songs, { restartIfCurrent: true, disableShuffle: true })
    ).catch(console.error);
  };

  const pageTitle =
    activeTab === 'albums'
      ? t('common.albums')
      : activeTab === 'artists'
        ? t('common.artists')
        : t('common.songs');

  return (
    <PageContainer
      title={pageTitle}
      compactHeader
      // Songs keep room for the stars beside them.
      className={clsx('library-inset', activeTab === 'songs' && 'pl-7!')}
      actions={
        <LibraryToolbar
          // Artists are played from the header of the selected one.
          onPlay={activeTab === 'artists' ? undefined : playShown}
          sortControl={
            activeTab === 'albums' ? (
              <SortMenu
                circleSize="size-7"
                icon={LibrarySortIcon}
                source={onlineEnabled ? { value: source, onChange: setSource } : undefined}
                favoritesOnly={{ value: favoritesOnly, onChange: setFavoritesOnly }}
                value={albumSortKey}
                onChange={setAlbumSortKey}
                order={{ value: albumSortOrder, onChange: setAlbumSortOrder }}
                options={[
                  { value: 'name', label: t('library.byName') },
                  { value: 'artist', label: t('library.byArtist') },
                ]}
              />
            ) : activeTab === 'songs' ? (
              <SortMenu<SortKey>
                circleSize="size-7"
                icon={LibrarySortIcon}
                source={onlineEnabled ? { value: source, onChange: setSource } : undefined}
                favoritesOnly={{ value: favoritesOnly, onChange: setFavoritesOnly }}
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
                  { value: 'manual', label: t('library.defaultOrder') },
                  { value: 'title', label: t('properties.title') },
                  { value: 'artist', label: t('properties.artist') },
                  { value: 'album', label: t('properties.album') },
                  { value: 'duration', label: t('properties.duration') },
                ]}
              />
            ) : (
              <SortMenu
                circleSize="size-7"
                icon={LibrarySortIcon}
                source={onlineEnabled ? { value: source, onChange: setSource } : undefined}
                favoritesOnly={{ value: favoritesOnly, onChange: setFavoritesOnly }}
                value="name"
                onChange={() => setArtistSortOrder('asc')}
                order={{ value: artistSortOrder, onChange: setArtistSortOrder }}
                options={[{ value: 'name', label: t('common.name') }]}
              />
            )
          }
        />
      }
    >
      <div className="flex flex-col h-full">
        <div className="flex-1 min-h-0 relative">
          {/* No exit animation: the new tab must be in place when its scroll position is restored. */}
          {activeTab === 'songs' && (
            <motion.div key="songs" {...getPageMotion()} className="h-full">
              <SongListView
                songs={shownSongs}
                onPlay={(song, index, options, songs) => {
                  void handlePlaySong(song, index, songs, options).catch(console.error);
                }}
                sortControl={{ value: songSorting, onChange: handleSongSortingChange }}
                onOpenArtist={(name) => handleOpenArtistByName(name)}
                onOpenAlbum={handleOpenAlbumByName}
                footerSpacerClassName="h-0"
              />
            </motion.div>
          )}
          {activeTab === 'albums' && (
            <motion.div key="albums" {...getPageMotion()} className="h-full">
              <AlbumGridView
                albums={albums}
                hideYear={true}
                onPlayAlbum={handlePlayAlbum}
                onShuffleAlbum={handleShuffleAlbum}
                onOpenAlbum={handleOpenAlbum}
                onOpenArtist={(album) => handleOpenArtistByName(album.artist, album.songs)}
              />
            </motion.div>
          )}
          {activeTab === 'artists' && (
            <motion.div key="artists" {...getPageMotion()} className="h-full">
              <ArtistSplitView
                artists={artists}
                onPlayArtist={(artist) => playArtist(artist, false)}
                onShuffleArtist={(artist) => playArtist(artist, true)}
                onOpenArtist={openLibraryArtist}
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
