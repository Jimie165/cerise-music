import { create } from 'zustand';
import { flushSync } from 'react-dom';
import type { PageId } from '@/types/index';
import type { CoverTransitionFrame, CoverTransitionSource } from '@/utils/viewTransition';
import { captureReturnCover } from '@/utils/viewTransition';
import { useThemeStore } from '@/store/useThemeStore';

export type ViewType =
  | 'personal_grid'
  | 'personal_playlist'
  | 'artist_detail'
  | 'album_detail'
  | 'playlist_detail'
  | 'online_album_detail'
  | 'online_artist_detail'
  | 'online_playlist_detail'
  | 'online_search_detail'
  | 'online_releases'
  | 'online_followed_artists'
  | 'recent_history'
  | 'listening_stats';

export interface PlaylistDetailTarget {
  id: number | 'favorites';
  name: string;
}

export interface PlaylistDetailState extends PlaylistDetailTarget {
  scrollKey?: number;
  transitionSource?: CoverTransitionSource;
  /** Opened from the sidebar: a top-level destination with no history to return to. */
  root?: boolean;
  /** Opened from another page whose state is already in the main history. */
  returnToPreviousPage?: boolean;
}

export interface ViewState {
  scrollKey?: number;
  tab?: string;
  type: ViewType;
  data?: unknown;
  transitionSource?: CoverTransitionSource;
}

export type SearchSource = 'library' | 'online';

interface MainState {
  scrollKey: number;
  searchQuery: string;
  page: PageId;
  tab?: string;
  overlayStack?: ViewState[];
  playlistDetail?: PlaylistDetailState | null;
}

interface NavigationState {
  scrollKey: number;
  nextScrollKey: number;
  /** Scroll keys of sidebar destinations, reused so switching back restores their position. */
  rootScrollKeys: Record<string, number>;
  scrollPositions: Record<number, number>;
  saveScrollPosition: (key: number, top: number) => void;
  searchQuery: string;
  setSearchQuery: (query: string) => void;
  searchSource: SearchSource;
  setSearchSource: (source: SearchSource) => void;
  currentPage: PageId;
  currentTab: string;
  mainHistory: MainState[];
  activePlaylistDetail: PlaylistDetailState | null;
  playlistDetailEntered: boolean;

  coverTransition: CoverTransitionSource | null;
  startCoverEnter: (
    source: CoverTransitionSource,
    target: CoverTransitionFrame,
    scroll: { top: number; left: number },
  ) => void;
  releaseCoverTransition: (coverId: string, from: CoverTransitionFrame) => void;
  completeCoverTransition: (coverId: string, from: CoverTransitionFrame) => void;
  finishCoverTransition: (coverId: string) => void;
  clearCoverTransition: () => void;

  overlayStack: ViewState[];
  homeOverlayEntered: boolean;
  completeHomeOverlayEnter: (overlay: ViewState) => void;

  lastLibraryTab: string;
  lastSettingsTab: string;
  lastArtistDetailTab: string;

  /** `resetHistory` makes the destination a top-level one, as when picked in the sidebar. */
  navigate: (page: PageId, tab?: string, query?: string, resetHistory?: boolean) => void;
  setTab: (tab: string) => void;
  setArtistDetailTab: (tab: string) => void;
  openPlaylistDetail: (detail: PlaylistDetailState, resetHistory?: boolean) => void;
  completePlaylistDetailEnter: (detail: PlaylistDetailState) => void;
  closePlaylistDetail: () => void;
  push: (view: ViewState) => void;
  pop: () => void;
  restoreOverlays: (views: ViewState[]) => void;
  goBack: (onPreBack?: () => boolean) => void;
  reset: () => void;

  activeOverlay: ViewState | null;
  hasOverlay: boolean;

  _lastPushedOverlayKey: string | null;
  _lastPushedAt: number;
}

export function getCurrentPlaylistDetail({
  activeOverlay,
  activePlaylistDetail,
}: Pick<NavigationState, 'activeOverlay' | 'activePlaylistDetail'>): PlaylistDetailTarget | null {
  return activeOverlay?.type === 'playlist_detail'
    ? (activeOverlay.data as PlaylistDetailTarget)
    : activePlaylistDetail;
}

const OVERLAY_PUSH_DEBOUNCE_MS = 260;

function captureScrollPositions(state: NavigationState): Record<number, number> {
  if (typeof document === 'undefined') return state.scrollPositions;
  const positions = { ...state.scrollPositions };
  for (const viewport of document.querySelectorAll<HTMLElement>('[data-navigation-scroll-key]')) {
    if (viewport.clientHeight === 0 || viewport.hasAttribute('data-navigation-scroll-restoring'))
      continue;
    positions[Number(viewport.dataset.navigationScrollKey)] = viewport.scrollTop;
  }
  return positions;
}

/**
 * Hands out scroll keys; with keepScrollPosition on, a root id reuses the key its sidebar
 * destination had last time.
 */
function scrollKeyAllocator(state: NavigationState) {
  const keep = useThemeStore.getState().keepScrollPosition;
  let nextScrollKey = state.nextScrollKey;
  let rootScrollKeys = state.rootScrollKeys;
  return {
    take(rootId?: string, fresh = false): number {
      if (!keep) return nextScrollKey++;
      const existing = rootId === undefined || fresh ? undefined : rootScrollKeys[rootId];
      if (existing !== undefined) return existing;
      const key = nextScrollKey++;
      if (rootId !== undefined) rootScrollKeys = { ...rootScrollKeys, [rootId]: key };
      return key;
    },
    updates: () => ({ nextScrollKey, rootScrollKeys }),
  };
}

function historyCover(source?: CoverTransitionSource): CoverTransitionSource | undefined {
  return source ? { ...source, images: undefined, flight: undefined } : undefined;
}

function appendMainHistory(state: NavigationState): MainState[] {
  return [
    ...state.mainHistory,
    {
      scrollKey: state.scrollKey,
      searchQuery: state.searchQuery,
      page: state.currentPage,
      tab: state.currentTab,
      overlayStack:
        state.overlayStack.length > 0
          ? state.overlayStack.map((view) => ({
              ...view,
              data:
                view.data && typeof view.data === 'object'
                  ? { ...view.data, songs: [] }
                  : view.data,
              transitionSource: historyCover(view.transitionSource),
            }))
          : undefined,
      playlistDetail: state.activePlaylistDetail
        ? {
            ...state.activePlaylistDetail,
            transitionSource: historyCover(state.activePlaylistDetail.transitionSource),
          }
        : null,
    },
  ];
}

function getOverlayKey(view: ViewState): string {
  const data =
    view.data && typeof view.data === 'object' ? (view.data as Record<string, unknown>) : undefined;
  const rawId = data?.id ?? data?.name;
  const idPart = typeof rawId === 'string' || typeof rawId === 'number' ? rawId : '';
  const artistPart = view.type.startsWith('online_')
    ? `:${typeof data?.provider === 'string' ? data.provider : ''}`
    : view.type === 'album_detail' && idPart === 'Unknown Album'
      ? `:${typeof data?.artist === 'string' ? data.artist : 'Unknown Artist'}`
      : '';
  return `${view.type}:${String(idPart)}${artistPart}${view.type.startsWith('online_') ? `:${view.tab ?? 'overview'}` : ''}`;
}

export const useNavigationStore = create<NavigationState>()((set, get) => ({
  scrollKey: 0,
  nextScrollKey: 1,
  // The startup page is a sidebar destination too.
  rootScrollKeys: { 'home:songs': 0 },
  scrollPositions: {},
  saveScrollPosition: (key, top) =>
    set((state) =>
      state.scrollPositions[key] === top
        ? state
        : { scrollPositions: { ...state.scrollPositions, [key]: top } },
    ),
  searchQuery: '',
  setSearchQuery: (query) => set({ searchQuery: query }),
  searchSource: 'online',
  setSearchSource: (source) => set({ searchSource: source }),
  currentPage: 'home',
  currentTab: 'songs',
  mainHistory: [],
  activePlaylistDetail: null,
  playlistDetailEntered: false,
  coverTransition: null,
  startCoverEnter: (source, target, scroll) =>
    set((state) => {
      const activeSource = state.hasOverlay
        ? state.activeOverlay?.transitionSource
        : state.activePlaylistDetail?.transitionSource;
      if (
        !useThemeStore.getState().moreTransitionsEnabled ||
        activeSource !== source ||
        !source.frame ||
        !source.images?.length ||
        state.coverTransition?.flight?.direction === 'return' ||
        state.coverTransition?.frame === source.frame
      ) {
        return state;
      }
      return {
        coverTransition: {
          ...source,
          flight: {
            direction: 'enter',
            from: source.frame,
            to: target,
            scroll,
          },
        },
      };
    }),
  releaseCoverTransition: (coverId, from) =>
    set((state) => {
      const source = state.coverTransition;
      if (!source || source.coverId !== coverId || !source.flight || source.flight.from !== from)
        return state;
      if (source.flight.ready) return state;
      return { coverTransition: { ...source, flight: { ...source.flight, ready: true } } };
    }),
  completeCoverTransition: (coverId, from) =>
    set((state) => {
      const source = state.coverTransition;
      if (!source || source.coverId !== coverId || !source.flight || source.flight.from !== from)
        return state;
      if (source.flight.completed) return state;
      return { coverTransition: { ...source, flight: { ...source.flight, completed: true } } };
    }),
  finishCoverTransition: (coverId) =>
    set((state) => {
      const source = state.coverTransition;
      return source?.coverId === coverId &&
        source.flight?.completed &&
        source.flight.ready &&
        !source.flight.handedOff
        ? {
            coverTransition: {
              ...source,
              images: source.flight.direction === 'enter' ? source.images : undefined,
              flight: { ...source.flight, handedOff: true },
            },
          }
        : state;
    }),
  clearCoverTransition: () => set({ coverTransition: null }),
  overlayStack: [],
  homeOverlayEntered: false,
  completeHomeOverlayEnter: (overlay) =>
    set((state) =>
      state.currentPage === 'home' &&
      state.activeOverlay &&
      state.activeOverlay.scrollKey === overlay.scrollKey &&
      !state.homeOverlayEntered
        ? { homeOverlayEntered: true }
        : state,
    ),
  activeOverlay: null,
  hasOverlay: false,
  _lastPushedOverlayKey: null,
  _lastPushedAt: 0,

  lastLibraryTab: 'songs',
  lastSettingsTab: 'general',
  lastArtistDetailTab: 'songs',

  navigate: (page, tab, query, resetHistory = false) =>
    set((state) => {
      if (
        state.currentPage === page &&
        (tab === undefined || state.currentTab === tab) &&
        (page !== 'search' || query === undefined || query === state.searchQuery) &&
        !state.hasOverlay &&
        !state.activePlaylistDetail
      ) {
        // Picking the current page again starts it over from the top.
        const keys = scrollKeyAllocator(state);
        return {
          scrollPositions: captureScrollPositions(state),
          scrollKey: keys.take(resetHistory ? `${page}:${state.currentTab}` : undefined, true),
          ...keys.updates(),
          activePlaylistDetail: null,
          playlistDetailEntered: false,
          overlayStack: [],
          homeOverlayEntered: false,
          activeOverlay: null,
          hasOverlay: false,
          coverTransition: null,
        };
      }

      const newHistory = resetHistory ? [] : appendMainHistory(state);

      let targetTab = tab || 'songs';
      if (page === 'library') {
        targetTab = tab || state.lastLibraryTab;
      } else if (page === 'settings') {
        targetTab = tab || state.lastSettingsTab || 'general';
      }

      const keys = scrollKeyAllocator(state);
      const updates: Partial<NavigationState> = {
        scrollPositions: captureScrollPositions(state),
        scrollKey: keys.take(resetHistory ? `${page}:${targetTab}` : undefined),
        ...keys.updates(),
        currentPage: page,
        searchQuery: page === 'search' ? (query ?? state.searchQuery) : state.searchQuery,
        currentTab: targetTab,
        mainHistory: newHistory,
        coverTransition: null,
        activePlaylistDetail: null,
        overlayStack: [],
        homeOverlayEntered: false,
        activeOverlay: null,
        hasOverlay: false,
      };

      if (page === 'library') updates.lastLibraryTab = targetTab;
      if (page === 'settings') updates.lastSettingsTab = targetTab;

      return updates;
    }),

  setTab: (tab) =>
    set((state) => {
      if (state.currentTab === tab && !state.hasOverlay) {
        return {
          scrollPositions: captureScrollPositions(state),
          scrollKey: state.nextScrollKey,
          nextScrollKey: state.nextScrollKey + 1,
        };
      }
      const newHistory =
        state.currentPage === 'settings' ? state.mainHistory : appendMainHistory(state);

      const updates: Partial<NavigationState> = {
        scrollPositions: captureScrollPositions(state),
        scrollKey: state.nextScrollKey,
        nextScrollKey: state.nextScrollKey + 1,
        currentTab: tab,
        mainHistory: newHistory,
        coverTransition: null,
        overlayStack: [],
        homeOverlayEntered: false,
        activeOverlay: null,
        hasOverlay: false,
      };

      if (state.currentPage === 'library') {
        updates.lastLibraryTab = tab;
      } else if (state.currentPage === 'settings') {
        updates.lastSettingsTab = tab;
      }

      return updates;
    }),

  setArtistDetailTab: (tab) =>
    set((state) => {
      if (state.activeOverlay?.type !== 'artist_detail') return { lastArtistDetailTab: tab };
      const view = { ...state.activeOverlay, tab };
      return {
        lastArtistDetailTab: tab,
        activeOverlay: view,
        overlayStack: [...state.overlayStack.slice(0, -1), view],
      };
    }),

  openPlaylistDetail: (detail, resetHistory = false) =>
    set((state) => {
      const root = resetHistory ? { root: true } : undefined;
      const keys = scrollKeyAllocator(state);
      if (state.currentPage === 'playlists') {
        const scrollKey = keys.take(resetHistory ? `playlist:${detail.id}` : undefined);
        return {
          ...(resetHistory ? { mainHistory: [] } : {}),
          activePlaylistDetail: { ...detail, ...root, scrollKey },
          scrollPositions: captureScrollPositions(state),
          ...keys.updates(),
          playlistDetailEntered: false,
          coverTransition: null,
          overlayStack: [],
          homeOverlayEntered: false,
          activeOverlay: null,
          hasOverlay: false,
        };
      }

      const scrollKey = keys.take(resetHistory ? 'playlists:songs' : undefined);
      const detailScrollKey = keys.take(resetHistory ? `playlist:${detail.id}` : undefined);
      return {
        currentPage: 'playlists',
        scrollPositions: captureScrollPositions(state),
        scrollKey,
        ...keys.updates(),
        currentTab: 'songs',
        mainHistory: resetHistory ? [] : appendMainHistory(state),
        activePlaylistDetail: {
          ...detail,
          ...root,
          scrollKey: detailScrollKey,
          returnToPreviousPage: !resetHistory,
        },
        playlistDetailEntered: false,
        coverTransition: null,
        overlayStack: [],
        homeOverlayEntered: false,
        activeOverlay: null,
        hasOverlay: false,
      };
    }),

  completePlaylistDetailEnter: (detail) =>
    set((state) =>
      state.activePlaylistDetail === detail && !state.playlistDetailEntered
        ? { playlistDetailEntered: true }
        : state,
    ),

  closePlaylistDetail: () => {
    const coverTransition = useThemeStore.getState().moreTransitionsEnabled
      ? captureReturnCover(get().activePlaylistDetail?.transitionSource)
      : null;
    set((state) => ({
      activePlaylistDetail: null,
      playlistDetailEntered: false,
      coverTransition,
      scrollPositions: captureScrollPositions(state),
    }));
  },

  push: (view) =>
    set((state) => {
      const now = Date.now();
      const incomingKey = getOverlayKey(view);
      const top = state.overlayStack[state.overlayStack.length - 1];
      const topKey = top ? getOverlayKey(top) : null;

      const isSameAsTop = topKey === incomingKey;
      const isRapidDuplicate =
        state._lastPushedOverlayKey === incomingKey &&
        now - state._lastPushedAt < OVERLAY_PUSH_DEBOUNCE_MS;

      if (isSameAsTop || isRapidDuplicate) {
        return {
          _lastPushedOverlayKey: incomingKey,
          _lastPushedAt: now,
        };
      }

      const destination = {
        ...view,
        scrollKey: state.nextScrollKey,
        tab: view.type === 'artist_detail' ? (view.tab ?? state.lastArtistDetailTab) : view.tab,
      };
      const newStack = [...state.overlayStack, destination];
      return {
        overlayStack: newStack,
        activeOverlay: destination,
        scrollPositions: captureScrollPositions(state),
        nextScrollKey: state.nextScrollKey + 1,
        hasOverlay: true,
        coverTransition: null,
        _lastPushedOverlayKey: incomingKey,
        _lastPushedAt: now,
      };
    }),

  pop: () => {
    const { overlayStack, homeOverlayEntered, activeOverlay } = get();
    if (overlayStack.length === 0) return;
    const useCoverMotion = useThemeStore.getState().moreTransitionsEnabled;
    if (
      homeOverlayEntered &&
      overlayStack.length === 1 &&
      useCoverMotion &&
      activeOverlay?.transitionSource
    ) {
      // The shared cover needs the restored viewport's live geometry, including after a resize.
      flushSync(() => set({ homeOverlayEntered: false }));
    }
    set((state) => {
      const coverTransition = useCoverMotion
        ? captureReturnCover(state.activeOverlay?.transitionSource)
        : null;
      const newStack = state.overlayStack.slice(0, -1);
      return {
        overlayStack: newStack,
        scrollPositions: captureScrollPositions(state),
        activeOverlay: newStack.length > 0 ? newStack[newStack.length - 1] : null,
        hasOverlay: newStack.length > 0,
        homeOverlayEntered: newStack.length > 0 && state.homeOverlayEntered,
        coverTransition,
      };
    });
  },

  goBack: (onPreBack) => {
    if (onPreBack && onPreBack()) return;

    const { overlayStack, mainHistory, currentPage, activePlaylistDetail, pop } = get();

    if (overlayStack.length > 0) {
      pop();
      return;
    }

    if (
      currentPage === 'playlists' &&
      activePlaylistDetail &&
      !activePlaylistDetail.root &&
      !activePlaylistDetail.returnToPreviousPage
    ) {
      get().closePlaylistDetail();
      return;
    }

    if (mainHistory.length > 0) {
      const newHistory = [...mainHistory];
      const prevState = newHistory.pop();
      if (prevState) {
        set({
          scrollPositions: captureScrollPositions(get()),
          scrollKey: prevState.scrollKey,
          searchQuery: prevState.searchQuery,
          currentPage: prevState.page,
          currentTab: prevState.tab || 'songs',
          ...(prevState.page === 'library' ? { lastLibraryTab: prevState.tab || 'songs' } : {}),
          ...(prevState.page === 'settings' ? { lastSettingsTab: prevState.tab || 'general' } : {}),
          mainHistory: newHistory,
          coverTransition: null,
          activePlaylistDetail: prevState.playlistDetail ?? null,
          playlistDetailEntered: false,
          overlayStack: prevState.overlayStack ?? [],
          homeOverlayEntered: false,
          activeOverlay:
            prevState.overlayStack && prevState.overlayStack.length > 0
              ? prevState.overlayStack[prevState.overlayStack.length - 1]
              : null,
          hasOverlay: !!(prevState.overlayStack && prevState.overlayStack.length > 0),
        });
      }
    }
  },

  restoreOverlays: (views) =>
    set((state) => ({
      scrollPositions: captureScrollPositions(state),
      overlayStack: views,
      homeOverlayEntered: false,
      activeOverlay: views.at(-1) ?? null,
      hasOverlay: views.length > 0,
      coverTransition: null,
      _lastPushedOverlayKey: null,
      _lastPushedAt: 0,
    })),

  reset: () =>
    set({
      coverTransition: null,
      overlayStack: [],
      homeOverlayEntered: false,
      activeOverlay: null,
      hasOverlay: false,
    }),
}));
