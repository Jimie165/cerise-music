import { useTranslation } from 'react-i18next';
import { useHistoryCollection } from '@/hooks/useHistoryCollection';
import { usePersonalGenreSync } from '@/features/home/personalGenres';
import {
  clearPersonalHome,
  PersonalHomeContext,
  usePersonalHome,
} from '@/features/home/usePersonalHome';
import ContentBackButton from '@/components/layout/ContentBackButton';
import { coveredPageExit, getPageMotion } from '@/utils/viewTransition';
import { pageGlassTone } from '@/utils/liquidGlass';
import { isMac } from '@/utils/platform';
import { Activity, memo, useState, useEffect, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { useCoveredPage } from '@/hooks/useCoveredPage';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import { listenDesktopEvent } from '@/services/eventService';
import { useThemeStore } from '@/store/useThemeStore';
import { useAudioOutputStore } from '@/store/useAudioOutputStore';
import { audioService } from '@/services/audioService';
import { useLoad } from '@/hooks/useLoad';
import { fillOnlineYears } from '@/features/library/onlineYears';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { clearSelectionOnBackgroundClick } from '@/hooks/useItemSelection';
import { AnimatePresence, motion, useIsPresent } from 'framer-motion';

import Sidebar from '@/components/layout/Sidebar';
import {
  COMPACT_SIDEBAR_BREAKPOINT,
  NARROW_CONTENT_WIDTH,
  SIDEBAR_COLLAPSED_OFFSET,
  SIDEBAR_EXPANDED_OFFSET,
} from '@/utils/sidebarLayout';
import TitleBar from '@/components/layout/TitleBar';
import GlobalDetailStack from '@/components/layout/GlobalDetailStack';
import RetainedMediaPage from '@/components/layout/RetainedMediaPage';
import { ContentSurface } from '@/components/layout/ContentSurface';
import { ContentTheme } from '@/components/layout/ContentTheme';
import ScrollArea from '@/components/common/ScrollArea';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';
import { CoverTransitionOverlay } from '@/components/common/SharedCover';

import MusicGrid from '@/features/home/MusicGrid';
import Library from '@/features/library/Library';
import Settings from '@/features/settings/Settings';
import OnlineMusicPage from '@/features/online-music/OnlineMusicPage';
import PlayerControl from '@/features/player/PlayerControl';
import NowPlayingView from '@/features/player/NowPlayingView';
import NowPlayingQueue from '@/features/player/NowPlayingQueue';

import type { PageId } from '@/types/index';
import SearchPage from '@/features/search/SearchPage';
import PlaylistsRoot, { PlaylistDetailOverlay } from '@/features/playlists/PlaylistsRoot';
import { useQueuePersistence } from '@/hooks/playback/useQueuePersistence';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useGlobalEvents } from '@/hooks/useGlobalEvents';
import { useAppMenu } from '@/hooks/useAppMenu';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { useImmersivePlayerTransition } from '@/features/player/hooks/useImmersivePlayerTransition';
import AddToPlaylistSheet from '@/features/playlists/dialogs/AddToPlaylistSheet';
import GlobalDialogLayer from '@/components/common/GlobalDialogLayer';
import { Toaster } from 'react-hot-toast';
import EditableContextMenu from '@/components/common/EditableContextMenu';
import OverflowTooltip from '@/components/common/OverflowTooltip';
import { PlaybackRuntime } from '@/features/player/runtime/usePlaybackRuntime';
import { useAutoUpdateCheck } from '@/hooks/useAutoUpdateCheck';
import { useOnlineSession } from '@/features/online-music/useOnlineSession';
import clsx from 'clsx';
import CompactNavigation from '@/components/layout/CompactNavigation';

const FULL_PLAYER_MIN_WIDTH = 820;
const CONTENT_QUEUE_WIDTH = 300;

// A player transition changes the shell, so reuse the route elements across those renders.
const pageContent = {
  home: <MusicGrid />,
  library: <Library />,
  settings: <Settings />,
  'online-music': <OnlineMusicPage />,
  search: <SearchPage />,
};
const RetainedPlaylistsRoot = memo(PlaylistsRoot);

function RetainedHomePage({
  active,
  upcoming,
  playerFrozen,
  scrollKey,
  onExitComplete,
}: {
  active: boolean;
  upcoming: boolean;
  playerFrozen: boolean;
  scrollKey: number | undefined;
  onExitComplete: () => void;
}) {
  const personalHome = usePersonalHome(playerFrozen);
  const homeOverlayEntered = useNavigationStore((state) => state.homeOverlayEntered);
  return (
    <RetainedMediaPage
      active={active}
      upcoming={upcoming}
      suspended={active && homeOverlayEntered}
      scrollKey={scrollKey}
      onExitComplete={onExitComplete}
    >
      <PersonalHomeContext value={personalHome}>{pageContent.home}</PersonalHomeContext>
    </RetainedMediaPage>
  );
}

function RoutedPage({ children }: { children: ReactNode }) {
  const covered = useCoveredPage(useIsPresent());
  const pageMotion = getPageMotion();
  return (
    <motion.div
      {...pageMotion}
      exit={covered ? coveredPageExit : pageMotion.exit}
      style={{ zIndex: 1 }}
      className="absolute inset-0 min-w-0 overflow-hidden bg-background"
    >
      {children}
    </motion.div>
  );
}

function App() {
  const { t } = useTranslation();
  useOnlineSession();
  useHistoryCollection();
  usePersonalGenreSync();
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const playlistVersion = useLibraryStore((s) => s.playlistVersion);
  useLoad(libraryVersion + ':' + playlistVersion, libraryService.getPlaylists, (lists) => {
    useLibraryStore.setState({ userPlaylists: new Map(lists.map((list) => [list.id, list])) });
  });
  useLoad(libraryVersion, libraryService.getOnlineLibraryEntries, (entries) => {
    useLibraryStore.setState({
      onlineLibraryIds: new Map(entries.map(({ path, id }) => [path, id])),
    });
    if (entries.length) void fillOnlineYears().catch(console.error);
  });
  useEffect(() => {
    window.addEventListener('cerise:history-changed', clearPersonalHome);
    return () => window.removeEventListener('cerise:history-changed', clearPersonalHome);
  }, []);
  const initTheme = useThemeStore((state) => state.init);
  const backgroundPlaybackSync = useThemeStore((state) => state.backgroundPlaybackSync);
  useEffect(() => {
    void window.cerise.windowControls
      .setBackgroundPlaybackSync(backgroundPlaybackSync)
      .catch(console.error);
  }, [backgroundPlaybackSync]);
  const pageAppearance = usePageAppearance();
  const { restorePlayback } = usePlaybackActions();

  useEffect(() => initTheme(), [initTheme]);

  useEffect(() => {
    void useLibraryStore.getState().refreshFavorites().catch(console.error);
    void useLibraryStore.getState().refreshDisliked().catch(console.error);
  }, []);
  // Deleting the last local song of an artist also ends their favorite status.
  useEffect(() => {
    void useLibraryStore.getState().refreshFavoriteArtists().catch(console.error);
  }, [libraryVersion]);

  useEffect(() => {
    void useAudioOutputStore.getState().syncToBackend().catch(console.error);
    const unlisten = listenDesktopEvent<string | null>('audio:output-changed', (e) => {
      audioService
        .getAudioOutput()
        .then((state) => {
          useAudioOutputStore.setState({
            preferredDevice: state.preference,
            activeDevice: state.active_device,
          });
        })
        .catch(() => {
          useAudioOutputStore.getState().setActiveDevice(e.payload ?? null);
        });
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  useEffect(() => {
    const unlisten = listenDesktopEvent('cover-thumbnails-ready', () => {
      useLibraryStore.getState().triggerLibraryUpdate();
    });
    return () => {
      unlisten.then((fn) => fn()).catch(() => {});
    };
  }, []);

  // Subscribing outside React: a store selector here would re-render the whole app on every
  // track change, while this only needs the first restorable song.
  const isRestored = useRef(false);
  const [isRestoringPlayback, setIsRestoringPlayback] = useState(true);
  useEffect(() => {
    let disposed = false;
    let unsubscribe: (() => void) | undefined;
    const restore = ({
      playlist,
      currentSongIndex,
    }: ReturnType<typeof useLibraryStore.getState>) => {
      const song = playlist[currentSongIndex];
      if (isRestored.current || !song?.path) return;
      isRestored.current = true;
      void restorePlayback(song);
    };
    // Resolve saved artwork paths before publishing the restored song to the player.
    void useLibraryStore
      .getState()
      .refreshLibrarySnapshots()
      .then(() => {
        if (disposed) return;
        restore(useLibraryStore.getState());
        setIsRestoringPlayback(false);
        if (!isRestored.current) unsubscribe = useLibraryStore.subscribe(restore);
      });
    return () => {
      disposed = true;
      unsubscribe?.();
    };
  }, [restorePlayback]);

  const currentPage = useNavigationStore((state) => state.currentPage);
  const scrollKey = useNavigationStore((state) => state.scrollKey);
  const [displayedPage, setDisplayedPage] = useState(currentPage);
  // Resolved while rendering: a callback could still hold a page the user has since left, and one
  // that is never shown never finishes leaving either.
  const [exitedPage, completePageExit] = useState<PageId | null>(null);
  if (exitedPage) {
    if (exitedPage === displayedPage) setDisplayedPage(currentPage);
    completePageExit(null);
  }

  const [sidebarCollapsed, setSidebarCollapsed] = useState(
    () => window.innerWidth < COMPACT_SIDEBAR_BREAKPOINT,
  );
  const [isCompactSidebar, setIsCompactSidebar] = useState(
    () => window.innerWidth < COMPACT_SIDEBAR_BREAKPOINT,
  );
  const [windowWidth, setWindowWidth] = useState(() => window.innerWidth);
  const [isQueueOpen, setIsQueueOpen] = useState(false);
  const {
    isOpen: isFullScreen,
    isBaseLayerFrozen,
    isCovering: isFullScreenCovering,
    close: closeFullScreenPlayer,
    toggle: toggleFullScreenPlayer,
    handleOpened: handleFullScreenPlayerOpened,
    handleClosed: handleFullScreenPlayerClosed,
  } = useImmersivePlayerTransition();

  useQueuePersistence();
  useGlobalEvents();
  useAutoUpdateCheck();

  const isSidebarOverlay = isCompactSidebar;
  const wasCompact = useRef(isCompactSidebar);

  useEffect(() => {
    const handleResize = (): void => {
      setWindowWidth(window.innerWidth);
      const compact = window.innerWidth < COMPACT_SIDEBAR_BREAKPOINT;
      setIsCompactSidebar(compact);
      // Entering the narrow layout starts with the overlay sidebar folded.
      if (compact && !wasCompact.current) setSidebarCollapsed(true);
      wasCompact.current = compact;
      const nextSidebarOffset =
        compact || (sidebarCollapsed && !isMac)
          ? SIDEBAR_COLLAPSED_OFFSET
          : SIDEBAR_EXPANDED_OFFSET;
      if (window.innerWidth - nextSidebarOffset < FULL_PLAYER_MIN_WIDTH) setIsQueueOpen(false);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [sidebarCollapsed]);

  // macOS only hides the sidebar in a narrow window, where the compact navigation replaces it.
  const isSidebarFolded = sidebarCollapsed && !isMac;
  const isCompactNavigation = isMac && isSidebarOverlay;
  const sidebarOffset =
    isSidebarOverlay || isSidebarFolded ? SIDEBAR_COLLAPSED_OFFSET : SIDEBAR_EXPANDED_OFFSET;
  const mainContentWidth = windowWidth - sidebarOffset;
  const canShowQueue = mainContentWidth >= FULL_PLAYER_MIN_WIDTH;
  const queueOffset = isQueueOpen && canShowQueue ? CONTENT_QUEUE_WIDTH : 0;
  const playerWidth = mainContentWidth - queueOffset;
  const playerMode =
    playerWidth < NARROW_CONTENT_WIDTH
      ? 'mini'
      : playerWidth < FULL_PLAYER_MIN_WIDTH
        ? 'compact'
        : 'full';

  // A selection belongs to the page it was made on.
  const currentTab = useNavigationStore((state) => state.currentTab);
  const activeOverlay = useNavigationStore((state) => state.activeOverlay);
  const activePlaylistDetail = useNavigationStore((state) => state.activePlaylistDetail);
  useEffect(
    () => useSelectionStore.getState().clearSelection(),
    [currentPage, currentTab, activeOverlay, activePlaylistDetail],
  );

  const handleNavigate = (page: string, tab?: string, query?: string): void => {
    const target = page as PageId;
    useNavigationStore.getState().navigate(target, tab, query, true);
    useSelectionStore.getState().clearSelection();
    if (isFullScreen) void closeFullScreenPlayer();
  };

  const handleBack = (): void => {
    useNavigationStore.getState().goBack(() => {
      if (isFullScreen) {
        void closeFullScreenPlayer();
        return true;
      }
      return false;
    });
  };

  const openSearch = async () => {
    const { currentPage: page, hasOverlay } = useNavigationStore.getState();
    if (page !== 'search' || hasOverlay)
      useNavigationStore.getState().navigate('search', undefined, undefined, true);
    useSelectionStore.getState().clearSelection();
    // 播放页关闭前，下面的页面不能获得焦点。
    if (isFullScreen) await closeFullScreenPlayer();
    requestAnimationFrame(() => window.dispatchEvent(new Event('focus-search')));
  };

  const toggleQueue = () => setIsQueueOpen((open) => !open);

  const shortcutActions = {
    isPlayerOpen: isFullScreen,
    onBack: handleBack,
    onOpenSearch: () => void openSearch(),
    onOpenSettings: () => handleNavigate('settings'),
    onTogglePlayer: toggleFullScreenPlayer,
    onToggleQueue: () => {
      if (canShowQueue) toggleQueue();
    },
  };
  useKeyboardShortcuts(shortcutActions);
  useAppMenu({ ...shortcutActions, isQueueOpen, canShowQueue });

  const mainContent = (
    <div
      data-main-content-query
      style={
        {
          '--navigation-inset': `${sidebarOffset}px`,
          '--queue-inset': `${queueOffset}px`,
        } as CSSProperties
      }
      className="main-content-query flex flex-1 flex-col min-w-0 overflow-hidden relative z-0"
      role="presentation"
      onClick={clearSelectionOnBackgroundClick}
    >
      {!isCompactNavigation && <ContentBackButton left={sidebarOffset - 6} onBack={handleBack} />}
      <div
        data-tauri-drag-region
        className={clsx(
          'pointer-events-none absolute top-0 left-0 h-8 z-40 bg-transparent',
          isMac ? 'right-0' : 'right-36',
        )}
      />

      <div className="flex-1 min-h-0 relative z-0 overflow-hidden">
        <RetainedHomePage
          active={currentPage === 'home' && displayedPage === 'home'}
          upcoming={currentPage === 'home' && displayedPage !== 'home'}
          playerFrozen={isBaseLayerFrozen}
          onExitComplete={() => completePageExit('home')}
          scrollKey={currentPage === 'home' ? scrollKey : undefined}
        />
        <RetainedMediaPage
          active={currentPage === 'library' && displayedPage === 'library'}
          upcoming={currentPage === 'library' && displayedPage !== 'library'}
          onExitComplete={() => completePageExit('library')}
          scrollKey={currentPage === 'library' ? scrollKey : undefined}
        >
          {pageContent.library}
        </RetainedMediaPage>
        <RetainedMediaPage
          active={currentPage === 'playlists' && displayedPage === 'playlists'}
          upcoming={currentPage === 'playlists' && displayedPage !== 'playlists'}
          onExitComplete={() => completePageExit('playlists')}
          scrollKey={currentPage === 'playlists' ? scrollKey : undefined}
        >
          <RetainedPlaylistsRoot
            isPageVisible={currentPage === 'playlists' && !isBaseLayerFrozen}
          />
        </RetainedMediaPage>
        <AnimatePresence mode="wait" onExitComplete={() => completePageExit(displayedPage)}>
          {currentPage === displayedPage &&
            (currentPage === 'settings' ||
              currentPage === 'search' ||
              currentPage === 'online-music') && (
              <RoutedPage key={currentPage}>
                <ScrollArea className="h-full" topOffset={48} navigationScrollKey={scrollKey}>
                  <div className="relative">
                    <DetailScrollHeader className="-mb-8" />
                    <div className="pt-6 min-h-full transition-colors duration-300">
                      {pageContent[currentPage]}
                    </div>
                  </div>
                </ScrollArea>
              </RoutedPage>
            )}
        </AnimatePresence>
      </div>

      <PlaylistDetailOverlay
        isVisible={!isBaseLayerFrozen}
        pageEntered={currentPage === displayedPage}
      />
      <GlobalDetailStack
        suspendAlbumVideo={isBaseLayerFrozen}
        pageEntered={currentPage === displayedPage}
      />
      {/* After the drag regions above, which would otherwise cover it. */}
      {isCompactNavigation && (
        <CompactNavigation
          isSidebarOpen={!sidebarCollapsed}
          onNavigate={handleNavigate}
          onOpenSidebar={() => setSidebarCollapsed(false)}
          onBack={handleBack}
        />
      )}
    </div>
  );

  return (
    // Positioned so it clips the closed player below the window; `clip` also keeps a drag or focus from scrolling to it.
    <div className="relative flex h-screen w-screen flex-col overflow-clip bg-background text-on-surface font-sans">
      <PlaybackRuntime />

      <div
        className={`flex min-h-0 flex-1 flex-col ${isFullScreen ? 'base-layer-paused' : ''} ${isBaseLayerFrozen ? 'base-layer-frozen' : ''}`}
        inert={isFullScreen}
      >
        <ContentTheme>
          <div className="app-shell-background absolute inset-0 flex">
            <ContentSurface>
              {isSidebarOverlay && (isMac || !sidebarCollapsed) && (
                <div
                  role="presentation"
                  className={clsx(
                    'absolute inset-0 z-96',
                    isMac && 'bg-black/15 motion-safe:transition-opacity motion-safe:duration-300',
                    sidebarCollapsed && 'pointer-events-none opacity-0',
                  )}
                  onClick={() => setSidebarCollapsed(true)}
                />
              )}

              <Sidebar
                activeId={currentPage}
                onNavigate={handleNavigate}
                collapsed={isSidebarFolded}
                hidden={isCompactNavigation && sidebarCollapsed}
                onToggle={() => {
                  setSidebarCollapsed((prev) => !prev);
                  if (windowWidth - SIDEBAR_EXPANDED_OFFSET < FULL_PLAYER_MIN_WIDTH)
                    setIsQueueOpen(false);
                }}
                isOverlay={isSidebarOverlay}
                onRequestClose={() => setSidebarCollapsed(true)}
              />

              {mainContent}

              <AnimatePresence initial={false}>
                {isQueueOpen && canShowQueue && (
                  <motion.aside
                    data-glass-tone={pageAppearance}
                    id="content-play-queue"
                    aria-label={t('common.queue')}
                    initial={{ x: CONTENT_QUEUE_WIDTH + 24 }}
                    animate={{ x: 0 }}
                    exit={{ x: CONTENT_QUEUE_WIDTH + 24 }}
                    transition={{ duration: 0.3, ease: [0.2, 0, 0, 1] }}
                    className="content-queue-shell absolute right-0 inset-y-0 z-80 isolate w-75 min-h-0 overflow-hidden border-l border-on-surface/10"
                  >
                    <LiquidGlassSurface
                      lens={false}
                      blur={10}
                      tone={pageGlassTone(pageAppearance)}
                    />
                    <div className="relative h-full w-full overflow-hidden">
                      <div className="absolute inset-y-0 left-0 flex flex-col w-75 pt-10">
                        <div
                          data-tauri-drag-region
                          className={clsx(
                            'absolute left-0 top-0 h-8',
                            isMac ? 'right-0' : 'right-36',
                          )}
                        />
                        <Activity mode={isBaseLayerFrozen ? 'hidden' : 'visible'}>
                          <NowPlayingQueue
                            variant="content"
                            isOpen={isQueueOpen}
                            onClose={() => setIsQueueOpen(false)}
                            onNavigate={() => setIsQueueOpen(false)}
                          />
                        </Activity>
                      </div>
                    </div>
                  </motion.aside>
                )}
              </AnimatePresence>
              <div className="relative z-70">
                <PlayerControl
                  isRestoringPlayback={isRestoringPlayback}
                  isSuspended={isFullScreen}
                  isCovered={isFullScreenCovering}
                  onToggleFullScreen={toggleFullScreenPlayer}
                  sidebarOffset={sidebarOffset}
                  rightOffset={queueOffset}
                  mode={playerMode}
                  isQueueOpen={isQueueOpen}
                  canShowQueue={canShowQueue}
                  onToggleQueue={toggleQueue}
                />
              </div>
            </ContentSurface>
          </div>
        </ContentTheme>
      </div>
      <AddToPlaylistSheet />
      <GlobalDialogLayer />
      <EditableContextMenu />
      <OverflowTooltip />
      <CoverTransitionOverlay />

      <NowPlayingView
        isOpen={isFullScreen}
        isCovering={isFullScreenCovering}
        onClose={() => void closeFullScreenPlayer()}
        onOpened={handleFullScreenPlayerOpened}
        onClosed={handleFullScreenPlayerClosed}
        mainContentWidth={mainContentWidth}
      />
      {!isFullScreen && !isMac && <TitleBar />}
      <Toaster
        position="bottom-center"
        // Above dialogs, which stay open when an action in them fails.
        containerStyle={{ bottom: isFullScreen ? 16 : 96, zIndex: 10000 }}
        toastOptions={{
          style: {
            background: 'var(--md-sys-color-surface-container-high)',
            color: 'var(--md-sys-color-on-surface)',
            borderRadius: '10px',
            padding: '10px 18px',
            boxShadow: '0 8px 24px -4px rgb(0 0 0 / 0.18)',
            fontSize: '13px',
            fontWeight: 500,
          },
          className: 'border border-outline-variant/30',
        }}
      />
    </div>
  );
}

export default App;
