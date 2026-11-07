import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { IoPlay, IoShuffle } from 'react-icons/io5';
import clsx from 'clsx';
import CoverImage from '@/components/common/CoverImage';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/utils/grouping';
import { buildAlbums } from '@/features/library/utils/grouping';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { useNavigationStore } from '@/store/useNavigationStore';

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

const actionButtonClassName =
  'flex h-8 items-center justify-center gap-1 rounded-full bg-primary px-4 text-[13px] font-semibold text-on-primary transition-[opacity,scale] hover:opacity-90 active:scale-97';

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
  const selectArtist = (name: string) => {
    paneStates.set(paneKey, { listTop: paneStates.get(paneKey)?.listTop ?? 0, selectedName: name });
    setSelectedName(name);
  };
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    artist: ArtistData;
  } | null>(null);

  const selected = artists.find((artist) => artist.name === selectedName) ?? artists[0];

  const albums = useMemo(() => {
    if (!selected) return [];
    return buildAlbums(selected.songs, 'name').sort((a, b) => albumYear(b) - albumYear(a));
  }, [selected]);

  const listRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (listRef.current) listRef.current.scrollTop = paneStates.get(paneKey)?.listTop ?? 0;
  }, [paneKey]);

  if (!selected) return null;

  return (
    <div className="flex items-start">
      <div
        className={clsx(
          isNarrow
            ? 'w-full'
            : 'sticky top-[84px] h-[calc(100vh-84px)] w-[clamp(200px,26%,264px)] shrink-0 border-r border-black/[0.08] dark:border-white/[0.08]',
        )}
      >
        <nav
          ref={listRef}
          aria-label="艺人"
          onScroll={(e) => {
            paneStates.set(paneKey, { selectedName, listTop: e.currentTarget.scrollTop });
          }}
          className={clsx(
            !isNarrow && 'h-full overflow-y-auto overscroll-contain pr-2 pb-24 scrollbar-hidden',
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
                onClick={() => (isNarrow ? onOpenArtist(artist) : selectArtist(artist.name))}
                onDoubleClick={() => onOpenArtist(artist)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  setContextMenu({ x: e.clientX, y: e.clientY, artist });
                }}
                className={clsx(
                  'flex w-full items-center gap-3 rounded-[6px] pl-2 text-left transition-colors',
                  isNarrow ? 'h-16' : 'h-[52px]',
                  isActive
                    ? 'bg-black/[0.07] dark:bg-white/[0.09]'
                    : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]',
                )}
              >
                <span
                  className={clsx(
                    'shrink-0 overflow-hidden rounded-full bg-surface-container ring-1 ring-black/[0.06] dark:ring-white/[0.08]',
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
                    !isActive && 'border-b border-black/[0.06] dark:border-white/[0.06]',
                  )}
                >
                  <span className="truncate">{artist.name}</span>
                </span>
              </button>
            );
          })}
        </nav>
        {!isNarrow && (
          <OverlayScrollbar viewportRef={listRef} appearance="content" smoothWheel={false} />
        )}
      </div>

      {!isNarrow && (
        <section aria-label={selected.name} className="main-content-query min-w-0 flex-1 pl-6">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 pb-4">
            <button
              type="button"
              onClick={() => onOpenArtist(selected)}
              className="-my-[0.15em] min-w-0 truncate py-[0.15em] text-left text-[26px] leading-[30px] font-bold tracking-[-0.02em] text-on-surface hover:underline"
            >
              {selected.name}
            </button>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPlayArtist(selected)}
                className={actionButtonClassName}
              >
                <IoPlay className="text-[18px]" />
                播放
              </button>
              <button
                type="button"
                onClick={() => onShuffleArtist(selected)}
                className={actionButtonClassName}
              >
                <IoShuffle className="text-[16px]" />
                随机播放
              </button>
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

      {contextMenu && (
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
