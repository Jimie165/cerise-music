import { useTranslation } from 'react-i18next';
import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { IoMicOutline, IoRadio, IoStar } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import clsx from 'clsx';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import SectionTitleButton from '@/components/common/SectionTitleButton';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import ArtistAlbums from '@/features/library/components/ArtistAlbums';
import ArtistPortrait from '@/features/library/components/ArtistPortrait';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';
import { artistNameKey } from '@/features/library/utils/grouping';
import { playArtistStation } from '@/features/home/artistStation';
import { openLovedArtist } from '@/features/library/libraryNavigation';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { useViewportOverscan } from '@/hooks/useViewportOverscan';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import type { FavoriteArtist } from '@/types';
import { errorMessage } from '@/utils/errorMessage';
import { isMac } from '@/utils/platform';

// Below this width the artist list takes the whole page and an artist opens on its own page.
const SPLIT_MIN_WIDTH = 700;
const SPLIT_BREAKPOINTS = [SPLIT_MIN_WIDTH];

interface ArtistSplitViewProps {
  artists: ArtistData[];
  onPlayArtist: (artist: ArtistData) => void;
  onShuffleArtist: (artist: ArtistData) => void;
  onOpenArtist: (artist: ArtistData) => void;
  onPlayAlbum: (album: AlbumData) => void;
  onShuffleAlbum: (album: AlbumData) => void;
  onOpenAlbum: (album: AlbumData, source?: CoverTransitionSource) => void;
}

const showError = (error: unknown) => {
  console.error(error);
  toast.error(errorMessage(error, 'load'));
};

/**
 * Selected artist and artist-list scroll per navigation scroll key, so returning to the same
 * view (sidebar with keepScrollPosition, or going back) restores both panes like the page scroll.
 */
const paneStates = new Map<number, { selectedName: string | null; listTop: number }>();

/** Virtual rows that scroll with the artist list, or with the page where the list fills it. */
function ArtistRows({
  artists,
  isNarrow,
  renderRow,
}: {
  artists: ArtistData[];
  isNarrow: boolean;
  renderRow: (artist: ArtistData) => ReactNode;
}) {
  const rowHeight = isNarrow ? 64 : 52;
  const [scrollParent, setScrollParent] = useState<HTMLElement | null>(null);
  const overscan = useViewportOverscan(scrollParent);
  const attach = useCallback(
    (element: HTMLDivElement | null) =>
      setScrollParent(
        element?.closest<HTMLElement>(isNarrow ? '[data-scroll-viewport]' : 'nav') ?? null,
      ),
    [isNarrow],
  );
  return (
    // At its full height from the start, so a saved scroll position fits before any row exists.
    <div ref={attach} style={{ height: artists.length * rowHeight }}>
      {scrollParent && (
        <Virtuoso
          key={rowHeight}
          customScrollParent={scrollParent}
          data={artists}
          computeItemKey={(_, artist) => artist.name}
          fixedItemHeight={rowHeight}
          {...overscan}
          itemContent={(_, artist) => <div style={{ height: rowHeight }}>{renderRow(artist)}</div>}
        />
      )}
    </div>
  );
}

// 左侧艺人列表单独滚动，右侧随页面滚动展示所选艺人的专辑。
export default function ArtistSplitView({
  artists,
  onPlayArtist,
  onShuffleArtist,
  onOpenArtist,
  onPlayAlbum,
  onShuffleAlbum,
  onOpenAlbum,
}: ArtistSplitViewProps) {
  const { t } = useTranslation();
  const contentWidth = useMainContentWidth(SPLIT_BREAKPOINTS);
  const isNarrow = contentWidth > 0 && contentWidth < SPLIT_MIN_WIDTH;
  const [paneKey] = useState(() => useNavigationStore.getState().scrollKey);
  const [selectedName, setSelectedName] = useState(
    () => paneStates.get(paneKey)?.selectedName ?? null,
  );
  const selected = artists.find((artist) => artist.name === selectedName) ?? artists[0];
  const listRef = useRef<HTMLElement>(null);
  const selectArtist = (name: string) => {
    paneStates.set(paneKey, { listTop: paneStates.get(paneKey)?.listTop ?? 0, selectedName: name });
    setSelectedName(name);
    // The page scrolls the selected artist's albums, and another artist starts at the top.
    const page = listRef.current?.closest('[data-scroll-viewport]');
    if (page && name !== selected?.name) page.scrollTop = 0;
  };
  const favoriteArtists = useLibraryStore((state) => state.favoriteArtists);
  const [startingStation, setStartingStation] = useState(false);
  const startStation = async (artist: FavoriteArtist) => {
    if (startingStation) return;
    setStartingStation(true);
    try {
      await playArtistStation(artist);
    } catch (error) {
      showError(error);
    } finally {
      setStartingStation(false);
    }
  };
  const openArtist = (artist: ArtistData) => {
    const loved = favoriteArtists.get(artistNameKey(artist.name));
    if (!artist.songs.length && loved) void openLovedArtist(loved).catch(showError);
    else onOpenArtist(artist);
  };
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    artist: ArtistData;
    /** Set for a loved artist without library songs, which has a menu of its own. */
    loved?: FavoriteArtist;
  } | null>(null);

  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = paneStates.get(paneKey)?.listTop ?? 0;
  }, [paneKey]);

  if (!selected) return null;

  const selectedFavorite = favoriteArtists.get(artistNameKey(selected.name)) ?? {
    name: selected.name,
    provider: null,
    id: null,
    cover: null,
  };

  return (
    // The page's bottom padding moves into the panes: below them it would push the list upwards.
    <div className={clsx('flex items-start', !isNarrow && '-mb-24')}>
      <div
        className={clsx(
          // Portraits line up with the page title; the rows' highlight reaches past them.
          isNarrow
            ? '-mx-2 min-w-0 flex-1'
            : clsx(
                'sticky -ml-2 w-[clamp(200px,26%,264px)] shrink-0 border-r border-black/8 dark:border-white/8',
                isMac ? 'top-13 h-[calc(100vh-52px)]' : 'top-21 h-[calc(100vh-84px)]',
              ),
        )}
      >
        <nav
          ref={listRef}
          aria-label={t('common.artists')}
          onScroll={(e) => {
            paneStates.set(paneKey, { selectedName, listTop: e.currentTarget.scrollTop });
          }}
          className={clsx(
            // Positioned, so the rows' visually hidden text scrolls here and not in the page.
            !isNarrow &&
              'relative h-full scroll-pb-24 overflow-y-auto overscroll-contain pr-2 pb-24 scrollbar-hidden',
          )}
        >
          <ArtistRows
            artists={artists}
            isNarrow={isNarrow}
            renderRow={(artist) => {
              const isActive = !isNarrow && artist.name === selected.name;
              return (
                <button
                  data-history-target={`artist:${artist.name}`}
                  type="button"
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => (isNarrow ? openArtist(artist) : selectArtist(artist.name))}
                  onDoubleClick={() => openArtist(artist)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    const loved = artist.songs.length
                      ? undefined
                      : favoriteArtists.get(artistNameKey(artist.name));
                    setContextMenu({ x: e.clientX, y: e.clientY, artist, loved });
                  }}
                  className={clsx(
                    'flex h-full w-full items-center gap-3 rounded-md pl-2 text-left transition-colors focus-visible:-outline-offset-2',
                    isNarrow && 'cursor-pointer',
                    isActive
                      ? 'bg-black/[0.07] dark:bg-white/9'
                      : 'hover:bg-black/[0.035] dark:hover:bg-white/5',
                  )}
                >
                  <ArtistPortrait
                    artist={artist}
                    className={clsx(
                      'ring-1 ring-black/6 dark:ring-white/8',
                      isNarrow ? 'size-12' : 'size-10',
                    )}
                    iconClassName="text-xl opacity-40"
                  />
                  <span
                    className={clsx(
                      'flex h-full min-w-0 flex-1 items-center pr-2 text-on-surface',
                      isNarrow ? 'text-[15px]' : 'text-[13px]',
                      !isActive && 'border-b border-black/6 dark:border-white/6',
                    )}
                  >
                    <span className="truncate">{artist.name}</span>
                    {favoriteArtists.has(artistNameKey(artist.name)) && (
                      <>
                        <IoStar
                          aria-hidden="true"
                          className="ml-1.5 shrink-0 text-[11px] text-primary"
                        />
                        <span className="sr-only">{t('library.favorited')}</span>
                      </>
                    )}
                  </span>
                </button>
              );
            }}
          />
        </nav>
        {!isNarrow && <OverlayScrollbar viewportRef={listRef} appearance="content" />}
      </div>

      {!isNarrow && !selected.songs.length && (
        <section
          aria-label={selected.name}
          className="flex min-w-0 flex-1 flex-col items-center pt-3 pb-24 pl-6 text-center"
        >
          <div className="self-end">
            <FavoriteArtistButton artist={selectedFavorite} className="size-7" />
          </div>
          <ArtistPortrait
            artist={selected}
            className="size-36 ring-1 ring-black/6 dark:ring-white/8"
            iconClassName="opacity-40"
          />
          <SectionTitleButton
            onClick={() => openArtist(selected)}
            className="mt-4 text-[26px] leading-8 font-bold tracking-[-0.02em] text-on-surface"
          >
            {selected.name}
          </SectionTitleButton>
          <button
            type="button"
            aria-busy={startingStation}
            disabled={startingStation}
            onClick={() => void startStation(selectedFavorite)}
            className="mt-5 flex h-9 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-[14px] font-semibold text-on-primary transition-[opacity,scale] hover:opacity-90 active:scale-97 disabled:opacity-40"
          >
            <IoRadio className="text-[18px]" />
            {t('library.startStation')}
          </button>
          <p className="mt-4 max-w-sm text-[13px] leading-5 text-on-surface-variant">
            {t('library.startStationInfo', { artist: selected.name })}
          </p>
        </section>
      )}

      {!isNarrow && selected.songs.length > 0 && (
        <ArtistAlbums
          artist={selected}
          onPlay={() => onPlayArtist(selected)}
          onShuffle={() => onShuffleArtist(selected)}
          onPlayAlbum={onPlayAlbum}
          onShuffleAlbum={onShuffleAlbum}
          onOpenAlbum={onOpenAlbum}
        />
      )}

      {contextMenu?.loved && (
        <CursorContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          onClose={() => setContextMenu(null)}
          menuGroups={[
            [
              {
                id: 'station',
                label: t('library.startStation'),
                icon: IoRadio,
                onClick: () => void startStation(contextMenu.loved!),
              },
              {
                id: 'favorite',
                label: t('common.undoFavorite'),
                icon: IoStar,
                onClick: () =>
                  void useLibraryStore.getState().toggleFavoriteArtist(contextMenu.loved!),
              },
            ],
            [
              {
                id: 'artist',
                label: t('menu.goToArtist'),
                icon: IoMicOutline,
                onClick: () => openArtist(contextMenu.artist),
              },
            ],
          ]}
        />
      )}
      {contextMenu && !contextMenu.loved && (
        <SmartCursorContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          item={contextMenu.artist}
          context="library"
          onClose={() => setContextMenu(null)}
          onPlay={() => onPlayArtist(contextMenu.artist)}
          onShuffle={() => onShuffleArtist(contextMenu.artist)}
        />
      )}
    </div>
  );
}
