import { sortAlbumSongs } from '@/utils/songSort';
import { memo, useMemo, useRef, useState } from 'react';
import { useLoad } from '@/hooks/useLoad';
import {
  getStackDestination,
  useNavigationStore,
  type PlaylistDetailTarget,
} from '@/store/useNavigationStore';
import { useThemeStore } from '@/store/useThemeStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { libraryService } from '@/services/libraryService';
import AlbumDetailView from '@/features/library/components/AlbumDetailView';
import ArtistDetailView from '@/features/library/components/ArtistDetailView';
import OnlineDetailPage from '@/features/online-music/OnlineDetailPage';
import OnlineReleasesPage from '@/features/online-music/OnlineReleasesPage';
import OnlineFollowedArtistsPage from '@/features/online-music/OnlineFollowedArtistsPage';
import OnlineSearchResults from '@/features/online-music/OnlineSearchResults';
import OnlinePlaylistDetail, {
  type PersonalPlaylistTarget,
} from '@/features/online-music/OnlinePlaylistDetail';
import PersonalDetail, { type PersonalGrid } from '@/features/home/components/PersonalDetail';
import PlaylistDetail from '@/features/playlists/detail/PlaylistDetail';
import {
  isOnlineDetailTarget,
  isOnlineRecommendationTarget,
  isOnlineFollowedArtistsTarget,
  type OnlineArtistCollectionTarget,
} from '@/features/online-music/onlineNavigation';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';
import type { SongMetadata } from '@/types';
import { useSelectionStore } from '@/store/useSelectionStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { ErrorBoundary } from '@/components/common/ErrorBoundary';
import { AnimatePresence, motion } from 'framer-motion';
import ScrollArea from '@/components/common/ScrollArea';
import { MORE_BY_ARTIST_LIMIT } from '@/components/common/MoreByArtistShelf';
import {
  buildAlbums,
  getAlbumDisplayArtist,
  songMatchesAlbum,
} from '@/features/library/utils/grouping';
import { albumRecentItem } from '@/utils/musicItemUtils';
import { artistRecentItem } from '@/utils/recentCollections';
import { useContentArtworkTheme } from '@/hooks/useContentArtworkTheme';
import ArtworkThemeLayer from '@/components/layout/ArtworkThemeLayer';
import RecentHistoryPage from '@/features/home/RecentHistoryPage';
import ListeningStatsPage from '@/features/settings/ListeningStatsPage';
import { getDetailMotion, getDetailStackExitMotion, pageMotion } from '@/utils/viewTransition';
import type { CoverTransitionSource, DetailStackExitContext } from '@/utils/viewTransition';

type OverlayTransitionDirection = 'push' | 'pop' | 'idle';
interface OverlayTransitionContext extends DetailStackExitContext {
  direction: OverlayTransitionDirection;
}

// The exit slides or shrinks a detail, so it needs a resting x to start from.
const restoredMotion = {
  initial: { ...pageMotion.initial, x: '0%' },
  animate: { ...pageMotion.animate, x: '0%' },
  transition: pageMotion.transition,
};

function GlobalDetailStack({
  suspendAlbumVideo,
  pageEntered,
}: {
  suspendAlbumVideo: boolean;
  /** Whether the page that was shown before has finished leaving. */
  pageEntered: boolean;
}) {
  const destination = useNavigationStore(getStackDestination);
  const overlayStack = useNavigationStore((state) => state.overlayStack);
  const coverTransition = useNavigationStore((state) => state.coverTransition);
  const moreTransitionsEnabled = useThemeStore((state) => state.moreTransitionsEnabled);
  const push = useNavigationStore((state) => state.push);
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const playCollection: OverlayProps['onPlayCollection'] = (params, shuffle = false) => {
    void (shuffle ? shufflePlay : playList)(params).catch(console.error);
  };
  const [transitionState, setTransitionState] = useState<{
    stack: typeof overlayStack;
    destination: string;
    direction: OverlayTransitionDirection;
  }>({ stack: overlayStack, destination, direction: 'idle' });
  if (transitionState.stack !== overlayStack) {
    setTransitionState({
      stack: overlayStack,
      destination,
      direction:
        overlayStack.length > transitionState.stack.length ||
        // A stack restored elsewhere enters, however deep the one it replaces was.
        (overlayStack.length > 0 && destination !== transitionState.destination)
          ? 'push'
          : overlayStack.length < transitionState.stack.length
            ? 'pop'
            : 'idle',
    });
  }
  const transitionDirection = transitionState.direction;
  const transitionContext: OverlayTransitionContext = {
    destination,
    direction: transitionDirection,
    coverTransition,
    moreTransitionsEnabled,
  };
  // Keep the immediately covered detail mounted so back navigation restores its
  // data and scroll position. Older detail layers can still be unmounted.
  const visibleOverlayCount = 2;
  const firstVisibleOverlayIndex = Math.max(0, overlayStack.length - visibleOverlayCount);
  const topOverlay = overlayStack.at(-1);
  // A restored detail comes back with the page under it, so like that page it waits for the
  // previous one to leave.
  const restoring = useNavigationStore((state) => state.hasOverlay && state.overlayRestoring);
  const waiting = restoring && !pageEntered;
  const [waitedOverlay, setWaitedOverlay] = useState<typeof topOverlay>();
  if (waiting && waitedOverlay !== topOverlay) setWaitedOverlay(topOverlay);
  const visibleOverlays = overlayStack.slice(firstVisibleOverlayIndex);

  const handlePlaySong = async (
    song: SongMetadata,
    index: number,
    scopeSongs: SongMetadata[] = [],
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
    context?: { type: string; name: string; id?: string },
  ) => {
    await playSong({
      song,
      index,
      playlist: scopeSongs,
      options: {
        ...options,
        disableShuffle: true,
      },
      context,
    });
  };

  // Navigation Helpers
  const handleOpenArtistByName = async (name: string) => {
    const origin = useNavigationStore.getState().activeOverlay;
    try {
      const matches = await libraryService.search(name);
      if (useNavigationStore.getState().activeOverlay !== origin) return;
      const artistSongs = matches.filter((s) => s.artist === name);

      if (artistSongs.length > 0) {
        const albums = new Set(artistSongs.map((s) => s.album));
        const artistData: ArtistData = {
          name: name,
          songs: artistSongs,
          albumCount: albums.size,
          count: artistSongs.length,
          cover: artistSongs[0]?.cover_path || null,
        };
        useSelectionStore.getState().clearSelection();
        push({ type: 'artist_detail', data: artistData });
      } else {
        console.warn(`GlobalStack: Artist '${name}' not found in library.`);
      }
    } catch (error) {
      console.error('Failed to open artist:', error);
    }
  };

  // Render the stack
  return (
    <>
      {topOverlay && restoring && !waiting && (
        // The layers under a restored detail fade in along with it and would show through.
        <motion.div
          key={topOverlay.scrollKey}
          data-detail-backdrop
          aria-hidden
          initial={waitedOverlay === topOverlay ? false : { opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={pageMotion.transition}
          className="pointer-events-none absolute inset-0 bg-background"
          style={{ zIndex: 50 + overlayStack.length - 1 }}
        />
      )}
      <AnimatePresence
        custom={transitionContext}
        onExitComplete={() => {
          const top = overlayStack.at(-1);
          if (top && transitionDirection === 'pop')
            useNavigationStore.getState().completeHomeOverlayEnter(top);
          setTransitionState((current) =>
            current.stack === overlayStack && current.direction === 'pop'
              ? { ...current, direction: 'idle' }
              : current,
          );
        }}
      >
        {visibleOverlays.map((activeView, visibleIndex) => {
          const index = firstVisibleOverlayIndex + visibleIndex;
          const detailMotion = activeView.restored
            ? restoredMotion
            : getDetailMotion(activeView.transitionSource, undefined, moreTransitionsEnabled);
          const isTopOverlay = index === overlayStack.length - 1;
          const isFrozenOverlay = !isTopOverlay && transitionDirection !== 'push';
          const canLoadLocalDetails = isTopOverlay && transitionDirection === 'idle';
          let key = `${activeView.type}-${index}-${activeView.scrollKey}`;
          if (activeView.type === 'album_detail') key += `-${(activeView.data as AlbumData).name}`;
          if (activeView.type === 'artist_detail')
            key += `-${(activeView.data as ArtistData).name}`;

          return (
            <ArtworkThemeLayer
              key={key}
              data-transition-layer={activeView.transitionSource?.coverId}
              custom={transitionContext}
              waiting={waiting}
              variants={{
                initial: detailMotion.initial,
                animate: { ...detailMotion.animate, transitionEnd: { clipPath: 'none' } },
                exit: (context: OverlayTransitionContext) =>
                  getDetailStackExitMotion(
                    !isTopOverlay,
                    destination,
                    activeView.transitionSource,
                    context,
                  ),
              }}
              initial={transitionDirection === 'pop' ? false : 'initial'}
              animate="animate"
              exit="exit"
              transition={detailMotion.transition}
              onAnimationComplete={(definition) => {
                if (definition !== 'animate' || !isTopOverlay) return;
                if (restoring) useNavigationStore.getState().completeOverlayRestore();
                if (transitionDirection !== 'pop')
                  useNavigationStore.getState().completeHomeOverlayEnter(activeView);
                if (transitionDirection === 'push') {
                  setTransitionState((current) =>
                    current.stack === overlayStack && current.direction === 'push'
                      ? { ...current, direction: 'idle' }
                      : current,
                  );
                }
              }}
              className="absolute inset-0 bg-surface dark:bg-surface-container-low base-theme:bg-background shadow-xl z-50 overflow-hidden"
              style={{
                zIndex: 50 + index,
                ...(isFrozenOverlay ? { contentVisibility: 'hidden', contain: 'strict' } : {}),
              }}
              inert={!isTopOverlay}
              aria-hidden={!isTopOverlay}
            >
              <div
                data-tauri-drag-region
                className="absolute top-0 left-0 right-36 h-6 z-100 bg-transparent"
              />
              <ScrollArea
                className="h-full"
                topOffset={48}
                navigationScrollKey={activeView.scrollKey}
                navigationActive={isTopOverlay}
              >
                <ErrorBoundary>
                  {(() => {
                    switch (activeView.type) {
                      case 'personal_grid':
                        return <PersonalDetail grid={activeView.data as PersonalGrid} />;
                      case 'personal_playlist':
                        return (
                          <OnlinePlaylistDetail
                            target={activeView.data as PersonalPlaylistTarget}
                            active={isTopOverlay}
                            transitionSource={activeView.transitionSource}
                          />
                        );
                      case 'recent_history':
                        return <RecentHistoryPage active={isTopOverlay} />;
                      case 'listening_stats':
                        return <ListeningStatsPage />;
                      case 'online_releases':
                        return isOnlineRecommendationTarget(activeView.data) ? (
                          <OnlineReleasesPage
                            provider={activeView.data.provider}
                            accountId={activeView.data.accountId}
                          />
                        ) : null;
                      case 'online_followed_artists':
                        return isOnlineFollowedArtistsTarget(activeView.data) ? (
                          <OnlineFollowedArtistsPage
                            provider={activeView.data.provider}
                            artists={activeView.data.artists}
                          />
                        ) : null;
                      case 'online_search_detail':
                        return isOnlineDetailTarget(activeView.data) &&
                          (activeView.tab === 'top' ||
                            activeView.tab === 'artists' ||
                            activeView.tab === 'albums' ||
                            activeView.tab === 'songs') ? (
                          <OnlineSearchResults
                            provider={activeView.data.provider}
                            query={activeView.data.name}
                            section={activeView.tab}
                            active={isTopOverlay}
                          />
                        ) : null;
                      case 'playlist_detail':
                        return (
                          <PlaylistDetail
                            {...(activeView.data as PlaylistDetailTarget)}
                            transitionSource={activeView.transitionSource}
                            isVisible={isTopOverlay}
                            entered={canLoadLocalDetails}
                          />
                        );
                      case 'online_playlist_detail':
                        return isOnlineDetailTarget(activeView.data) ? (
                          <OnlinePlaylistDetail
                            target={activeView.data}
                            active={isTopOverlay}
                            transitionSource={activeView.transitionSource}
                          />
                        ) : null;
                      case 'online_album_detail':
                      case 'online_artist_detail':
                        return isOnlineDetailTarget(activeView.data) ? (
                          <OnlineDetailPage
                            kind={activeView.type === 'online_album_detail' ? 'album' : 'artist'}
                            target={activeView.data}
                            initialArtist={
                              (activeView.data as OnlineArtistCollectionTarget).artistSnapshot
                            }
                            active={isTopOverlay}
                            playVideo={canLoadLocalDetails && !suspendAlbumVideo}
                            transitionSource={activeView.transitionSource}
                            section={
                              activeView.tab === 'songs' || activeView.tab === 'albums'
                                ? activeView.tab
                                : undefined
                            }
                          />
                        ) : null;
                      case 'album_detail':
                        return (
                          <AlbumOverlay
                            ready={canLoadLocalDetails}
                            data={activeView.data as AlbumData}
                            transitionSource={activeView.transitionSource}
                            onPlaySong={(song, index, scopeSongs, options, context) => {
                              void handlePlaySong(song, index, scopeSongs, options, context).catch(
                                console.error,
                              );
                            }}
                            onPlayCollection={playCollection}
                            onOpenArtistByName={(artistName) => {
                              void handleOpenArtistByName(artistName).catch(console.error);
                            }}
                          />
                        );
                      case 'artist_detail':
                        return (
                          <ArtistOverlay
                            ready={canLoadLocalDetails}
                            initialTab={activeView.tab}
                            data={activeView.data as ArtistData}
                            transitionSource={activeView.transitionSource}
                            onPlaySong={(song, index, scopeSongs, options, context) => {
                              void handlePlaySong(song, index, scopeSongs, options, context).catch(
                                console.error,
                              );
                            }}
                            onPlayCollection={playCollection}
                            push={push}
                            onOpenArtistByName={(artistName) => {
                              void handleOpenArtistByName(artistName).catch(console.error);
                            }}
                          />
                        );
                      default:
                        return null;
                    }
                  })()}
                </ErrorBoundary>
              </ScrollArea>
            </ArtworkThemeLayer>
          );
        })}
      </AnimatePresence>
    </>
  );
}

export default memo(GlobalDetailStack);

// --- Internal Sub-Components to Isolate Hooks ---

interface OverlayProps {
  ready: boolean;
  initialTab?: string;
  transitionSource?: CoverTransitionSource;
  data: AlbumData | ArtistData;
  onPlaySong: (
    song: SongMetadata,
    index: number,
    scopeSongs: SongMetadata[],
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
    context?: { type: string; name: string; id?: string },
  ) => void;
  onPlayCollection: (
    params: Parameters<ReturnType<typeof usePlaybackActions>['playList']>[0],
    shuffle?: boolean,
  ) => void;
  push?: (view: {
    type: 'album_detail';
    data: AlbumData;
    transitionSource?: CoverTransitionSource;
  }) => void;
  onOpenArtistByName: (name: string) => void;
}

function AlbumOverlay({
  ready,
  data: initialData,
  transitionSource,
  onPlaySong,
  onPlayCollection,
  onOpenArtistByName,
}: OverlayProps) {
  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const pop = useNavigationStore((state) => state.pop);
  const pushView = useNavigationStore((state) => state.push);
  const resolvedSongIdsRef = useRef<Set<number> | null>(null);
  const [artistSongs, setArtistSongs] = useState<SongMetadata[]>([]);
  const albumInitialData = useMemo<AlbumData>(() => {
    const data = initialData as Partial<AlbumData>;
    return {
      name: data.name ?? '',
      artist: data.artist ?? '',
      cover: data.cover ?? data.cover_path ?? null,
      cover_path: data.cover_path ?? data.cover ?? null,
      coverPreview: data.coverPreview,
      songs: Array.isArray(data.songs) ? data.songs : [],
    };
  }, [initialData]);
  const [albumData, setAlbumData] = useState<AlbumData>(albumInitialData);
  const orderedSongs = useMemo(() => sortAlbumSongs(albumData.songs), [albumData.songs]);
  // Exiting motion layers retain their props, so consult live navigation ownership.
  const isActive = useNavigationStore(
    (state) =>
      state.activeOverlay?.type === 'album_detail' && state.activeOverlay.data === initialData,
  );
  useContentArtworkTheme(albumData.cover || albumData.songs[0]?.cover_path, isActive);

  // Text links can have artwork but no tracks. Start their read during entry so the
  // animation doesn't add to the wait. Views with seeded tracks can settle first.
  useLoad(
    isActive && albumInitialData.name && (ready || !albumInitialData.songs.length)
      ? libraryVersion
      : null,
    async () => {
      const allSongs = await libraryService.getLibrarySongs();
      const resolvedIds = resolvedSongIdsRef.current;
      const albumSongs = resolvedIds
        ? allSongs.filter((song) => typeof song.id === 'number' && resolvedIds.has(song.id))
        : allSongs.filter((song) =>
            songMatchesAlbum(song, albumInitialData.name, albumInitialData.artist),
          );
      const artist = getAlbumDisplayArtist(albumSongs);
      return {
        albumSongs,
        artistSongs: allSongs.filter(
          (song) => song.artist === artist || song.album_artist?.trim() === artist,
        ),
      };
    },
    ({ albumSongs, artistSongs }) => {
      const [firstSong] = albumSongs;
      if (!firstSong) return;
      setArtistSongs(artistSongs);
      resolvedSongIdsRef.current = new Set(
        albumSongs.flatMap((song) => (typeof song.id === 'number' ? [song.id] : [])),
      );
      const coverPath = albumSongs.find((song) => song.cover_path)?.cover_path ?? null;
      setAlbumData({
        ...albumInitialData,
        name: firstSong.album?.trim() || 'Unknown Album',
        songs: albumSongs,
        cover: coverPath,
        cover_path: coverPath,
        artist: getAlbumDisplayArtist(albumSongs),
      });
    },
    { defer: !albumInitialData.songs.length },
  );

  // Newest first, as on the artist page.
  const moreAlbums = useMemo(
    () =>
      buildAlbums(artistSongs, 'name')
        .filter((album) => album.name !== albumData.name)
        .map((album) => ({
          album,
          year: Math.max(0, ...album.songs.map((song) => song.year ?? 0)),
        }))
        .sort((a, b) => b.year - a.year)
        .map(({ album }) => album),
    [artistSongs, albumData.name],
  );

  const playAlbum = (shuffle: boolean) => {
    onPlayCollection(
      {
        songs: orderedSongs,
        options: {
          recentItem: albumRecentItem(
            albumData.name,
            albumData.artist,
            orderedSongs,
            albumData.cover_path,
          ),
        },
        context: { type: 'album_detail', name: albumData.name, id: albumData.name },
      },
      shuffle,
    );
  };
  return (
    <AlbumDetailView
      transitionSource={transitionSource}
      album={{ ...albumData, songs: orderedSongs }} // Ensure songs is never undefined
      onPlay={(song, idx, options) =>
        onPlaySong(
          song,
          idx,
          orderedSongs,
          { ...options, disableShuffle: true },
          { type: 'album_detail', name: albumData.name, id: albumData.name },
        )
      }
      onPlayAll={() => playAlbum(false)}
      onShuffle={() => playAlbum(true)}
      onOpenAlbumByName={() => {}}
      onOpenArtistByName={onOpenArtistByName}
      onAlbumDeleted={pop}
      moreAlbums={moreAlbums.slice(0, MORE_BY_ARTIST_LIMIT)}
      onOpenAlbum={(album, source) => {
        useSelectionStore.getState().clearSelection();
        pushView({ type: 'album_detail', data: album, transitionSource: source });
      }}
      onPlayAlbum={(album) =>
        onPlayCollection({
          songs: album.songs,
          options: {
            recentItem: albumRecentItem(album.name, album.artist, album.songs, album.cover_path),
          },
          context: { type: 'album_detail', name: album.name, id: album.name },
        })
      }
      onOpenArtistAlbums={
        moreAlbums.length > MORE_BY_ARTIST_LIMIT
          ? () => {
              useSelectionStore.getState().clearSelection();
              pushView({
                type: 'artist_detail',
                tab: 'albums',
                data: {
                  name: albumData.artist,
                  songs: artistSongs,
                  count: artistSongs.length,
                  albumCount: new Set(artistSongs.map((song) => song.album)).size,
                  cover: artistSongs[0]?.cover_path || null,
                  includeAlbumArtistSongs: true,
                } satisfies ArtistData,
              });
            }
          : undefined
      }
    />
  );
}

function ArtistOverlay({
  ready,
  data: initialData,
  transitionSource,
  initialTab,
  onPlaySong,
  onPlayCollection,
  push,
  onOpenArtistByName,
}: OverlayProps) {
  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const artistInitialData = useMemo<ArtistData>(() => {
    const data = initialData as Partial<ArtistData>;
    return {
      name: data.name ?? '',
      cover: data.cover ?? null,
      count: data.count ?? 0,
      albumCount: data.albumCount ?? 0,
      songs: Array.isArray(data.songs) ? data.songs : [],
      includeAlbumArtistSongs: data.includeAlbumArtistSongs ?? false,
    };
  }, [initialData]);
  const [artistData, setArtistData] = useState<ArtistData>(artistInitialData);

  const isActive = useNavigationStore(
    (state) =>
      state.activeOverlay?.type === 'artist_detail' && state.activeOverlay.data === initialData,
  );
  useLoad(
    ready && isActive ? libraryVersion : null,
    async () => {
      const allSongs = await libraryService.getLibrarySongs();
      return allSongs.filter(
        (song) =>
          song.artist === artistInitialData.name ||
          (artistInitialData.includeAlbumArtistSongs &&
            song.album_artist?.trim() === artistInitialData.name),
      );
    },
    (artistSongs) => {
      setArtistData({
        ...artistInitialData,
        songs: artistSongs,
        count: artistSongs.length,
        albumCount: new Set(artistSongs.map((song) => song.album)).size,
        cover: artistSongs[0]?.cover_path || null,
      });
    },
  );

  // Correct usage of useMemo: It is now at the top level of this component
  const artistAlbums = useMemo(() => {
    return buildAlbums(artistData.songs || [], 'name');
  }, [artistData.songs]);

  const handleOpenAlbum = (album: AlbumData, transitionSource?: CoverTransitionSource) => {
    useSelectionStore.getState().clearSelection();
    push?.({ type: 'album_detail', data: album, transitionSource });
  };

  const handlePlayAlbum = (album: AlbumData) => {
    onPlayCollection({
      songs: album.songs,
      options: {
        recentItem: albumRecentItem(album.name, album.artist, album.songs, album.cover_path),
      },
      context: { type: 'album_detail', name: album.name, id: album.name },
    });
  };

  const sortedSongs = useMemo(() => {
    return [...(artistData.songs || [])].sort((a, b) => (b.year || 0) - (a.year || 0));
  }, [artistData.songs]);

  return (
    <ArtistDetailView
      initialTab={initialTab}
      transitionSource={transitionSource}
      artist={artistData}
      albums={artistAlbums}
      onShuffle={() => {
        if (sortedSongs.length > 0) {
          onPlayCollection(
            {
              songs: sortedSongs,
              options: {
                recentItem: artistRecentItem(artistData.name, sortedSongs, artistData.cover),
              },
              context: { type: 'artist_detail', name: artistData.name, id: artistData.name },
            },
            true,
          );
        }
      }}
      onPlayAlbum={handlePlayAlbum}
      onOpenAlbum={handleOpenAlbum}
      onPlaySong={(song, idx, options) =>
        onPlaySong(
          song,
          idx,
          sortedSongs,
          { ...options, disableShuffle: true },
          { type: 'artist_detail', name: artistData.name, id: artistData.name },
        )
      }
      onOpenArtistByName={onOpenArtistByName}
      onOpenAlbumByName={() => {}}
    />
  );
}
