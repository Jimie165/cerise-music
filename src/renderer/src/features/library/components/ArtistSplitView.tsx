import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IoPlay, IoRadio, IoStar } from 'react-icons/io5';
import { toast } from 'react-hot-toast';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import clsx from 'clsx';
import { circleButtonClassName } from '@/components/common/circleButton';
import CoverImage from '@/components/common/CoverImage';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import CustomTooltip from '@/components/common/CustomTooltip';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import SectionChevron from '@/components/common/SectionChevron';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';
import { artistNameKey, buildAlbums } from '@/features/library/utils/grouping';
import { playArtistStation } from '@/features/home/artistStation';
import { findOnlineArtist } from '@/features/online-music/findOnlineArtist';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import type { FavoriteArtist } from '@/types';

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

const actionButtonClassName = clsx(circleButtonClassName, 'size-7');

const showError = (error: unknown) => {
  console.error(error);
  toast.error(error instanceof Error ? error.message : '加载失败，请重试');
};

/** A loved artist with no songs in the library opens online instead. */
async function openLovedArtist(artist: FavoriteArtist) {
  const { activeOverlay } = useNavigationStore.getState();
  const target = await findOnlineArtist(artist);
  if (useNavigationStore.getState().activeOverlay === activeOverlay)
    openOnlineDetail('artist', target);
}

/**
 * Selected artist and artist-list scroll per navigation scroll key, so returning to the same
 * view (sidebar with keepScrollPosition, or going back) restores both panes like the page scroll.
 */
const paneStates = new Map<number, { selectedName: string | null; listTop: number }>();

const albumYear = (album: AlbumData) =>
  album.songs.reduce((max, song) => Math.max(max, song.year ?? 0), 0);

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

  const albums = useMemo(() => {
    if (!selected) return [];
    return buildAlbums(selected.songs, 'name').sort((a, b) => albumYear(b) - albumYear(a));
  }, [selected]);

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
            : 'sticky top-21 -ml-2 h-[calc(100vh-84px)] w-[clamp(200px,26%,264px)] shrink-0 border-r border-black/8 dark:border-white/8',
        )}
      >
        <nav
          ref={listRef}
          aria-label="艺人"
          onScroll={(e) => {
            paneStates.set(paneKey, { selectedName, listTop: e.currentTarget.scrollTop });
          }}
          className={clsx(
            // Positioned, so the rows' visually hidden text scrolls here and not in the page.
            !isNarrow &&
              'relative h-full overflow-y-auto overscroll-contain pr-2 pb-24 scrollbar-hidden',
          )}
        >
          {artists.map((artist) => {
            const isActive = !isNarrow && artist.name === selected.name;
            return (
              <button
                data-history-target={`artist:${artist.name}`}
                key={artist.name}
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
                  'flex w-full items-center gap-3 rounded-md pl-2 text-left transition-colors',
                  isNarrow ? 'h-16' : 'h-13',
                  isActive
                    ? 'bg-black/[0.07] dark:bg-white/9'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/5',
                )}
              >
                <span
                  className={clsx(
                    'shrink-0 overflow-hidden rounded-full bg-surface-container ring-1 ring-black/6 dark:ring-white/8',
                    isNarrow ? 'size-12' : 'size-10',
                  )}
                >
                  <CoverImage
                    fallback="artist"
                    song={artist.songs[0]}
                    src={artist.cover}
                    className="h-full w-full object-cover"
                    iconClassName="text-xl opacity-40"
                  />
                </span>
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
                      <span className="sr-only">已喜爱</span>
                    </>
                  )}
                </span>
              </button>
            );
          })}
        </nav>
        {!isNarrow && <OverlayScrollbar viewportRef={listRef} appearance="content" />}
      </div>

      {!isNarrow && !selected.songs.length && (
        <section
          aria-label={selected.name}
          className="flex min-w-0 flex-1 flex-col items-center pt-3 pb-24 pl-6 text-center"
        >
          <div className="self-end">
            <FavoriteArtistButton artist={selectedFavorite} className="size-7 text-[14px]" />
          </div>
          <div className="size-36 overflow-hidden rounded-full bg-surface-container ring-1 ring-black/6 dark:ring-white/8">
            <CoverImage
              fallback="artist"
              src={selected.cover}
              className="h-full w-full object-cover"
              iconClassName="opacity-40"
            />
          </div>
          <button
            type="button"
            onClick={() => openArtist(selected)}
            className="mt-4 flex max-w-full items-center gap-2 text-[26px] leading-8 font-bold tracking-[-0.02em] text-on-surface"
          >
            <span className="truncate">{selected.name}</span>
            <SectionChevron className="h-4 w-2.5 shrink-0 text-on-surface-variant" />
          </button>
          <button
            type="button"
            aria-busy={startingStation}
            disabled={startingStation}
            onClick={() => void startStation(selectedFavorite)}
            className="mt-5 flex h-9 items-center justify-center gap-1.5 rounded-full bg-primary px-5 text-[14px] font-semibold text-on-primary transition-[opacity,scale] hover:opacity-90 active:scale-97 disabled:opacity-40"
          >
            <IoRadio className="text-[18px]" />
            播放电台
          </button>
          <p className="mt-4 max-w-sm text-[13px] leading-5 text-on-surface-variant">
            添加 {selected.name} 的音乐后会显示在这里，也可以播放电台，欣赏类似音乐。
          </p>
        </section>
      )}

      {!isNarrow && selected.songs.length > 0 && (
        <section
          aria-label={selected.name}
          className="main-content-query min-w-0 flex-1 pb-24 pl-6"
        >
          <div
            data-artist-header
            className="sticky top-21 z-45 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 pb-4"
          >
            {/* Reaches up behind the page title, so the albums pass under a single blur. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-21 -right-5 bottom-0 -left-6 -z-10 bg-background/70 backdrop-blur-xl"
            />
            <button
              type="button"
              onClick={() => onOpenArtist(selected)}
              className="my-[-0.15em] min-w-0 truncate py-[0.15em] text-left text-[26px] leading-7.5 font-bold tracking-[-0.02em] text-on-surface hover:underline"
            >
              {selected.name}
            </button>
            <div className="flex items-center gap-2">
              <CustomTooltip text="播放">
                <button
                  type="button"
                  aria-label={`播放 ${selected.name}`}
                  onClick={() => onPlayArtist(selected)}
                  className={actionButtonClassName}
                >
                  <IoPlay className="text-[14px]" />
                </button>
              </CustomTooltip>
              <CustomTooltip text="随机播放">
                <button
                  type="button"
                  aria-label={`随机播放 ${selected.name}`}
                  onClick={() => onShuffleArtist(selected)}
                  className={actionButtonClassName}
                >
                  <ShuffleIcon className="text-[15px]" />
                </button>
              </CustomTooltip>
              <FavoriteArtistButton artist={selectedFavorite} className="size-7 text-[14px]" />
              <SmartMusicContextMenu
                variant="clean"
                buttonClassName={clsx(actionButtonClassName, 'text-primary! [&_svg]:size-4')}
                tooltipText="更多"
                items={selected}
                context="library"
                onPlay={() => onPlayArtist(selected)}
                onShuffle={() => onShuffleArtist(selected)}
                hideSelect
              />
            </div>
          </div>
          <AlbumGridView
            key={selected.name}
            coverScope="library-artist-albums"
            albums={albums}
            hideArtist
            onPlayAlbum={onPlayAlbum}
            onShuffleAlbum={onShuffleAlbum}
            onOpenAlbum={onOpenAlbum}
          />
        </section>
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
                label: '播放电台',
                icon: IoRadio,
                onClick: () => void startStation(contextMenu.loved!),
              },
              {
                id: 'favorite',
                label: '取消喜爱',
                icon: IoStar,
                onClick: () =>
                  void useLibraryStore.getState().toggleFavoriteArtist(contextMenu.loved!),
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
