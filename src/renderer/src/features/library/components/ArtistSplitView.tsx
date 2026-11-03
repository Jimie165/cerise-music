import { useMemo, useState } from 'react';
import { IoPlay, IoShuffle } from 'react-icons/io5';
import clsx from 'clsx';
import CoverImage from '@/components/common/CoverImage';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { ArtistData } from '@/features/library/components/ArtistGridView';
import { buildAlbums } from '@/features/library/utils/grouping';
import type { CoverTransitionSource } from '@/utils/viewTransition';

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
  const [selectedName, setSelectedName] = useState<string | null>(null);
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

  if (!selected) return null;

  return (
    <div className="flex items-start">
      <nav
        aria-label="艺人"
        className="sticky top-[84px] h-[calc(100vh-84px)] w-[clamp(200px,26%,264px)] shrink-0 overflow-y-auto overscroll-contain border-r border-black/[0.08] pr-2 pb-28 scrollbar-hidden dark:border-white/[0.08]"
      >
        {artists.map((artist) => {
          const isActive = artist.name === selected.name;
          return (
            <button
              key={artist.name}
              type="button"
              aria-current={isActive ? 'true' : undefined}
              onClick={() => setSelectedName(artist.name)}
              onDoubleClick={() => onOpenArtist(artist)}
              onContextMenu={(e) => {
                e.preventDefault();
                setContextMenu({ x: e.clientX, y: e.clientY, artist });
              }}
              className={clsx(
                'flex h-[52px] w-full items-center gap-3 rounded-[6px] pl-2 text-left transition-colors',
                isActive
                  ? 'bg-black/[0.07] dark:bg-white/[0.09]'
                  : 'hover:bg-black/[0.035] dark:hover:bg-white/[0.05]',
              )}
            >
              <span className="size-10 shrink-0 overflow-hidden rounded-full bg-surface-container ring-1 ring-black/[0.06] dark:ring-white/[0.08]">
                <CoverImage
                  song={artist.songs[0]}
                  src={artist.cover}
                  className="h-full w-full object-cover"
                  iconClassName="text-xl opacity-40"
                />
              </span>
              <span
                className={clsx(
                  'flex h-full min-w-0 flex-1 items-center pr-2 text-[13px] text-on-surface',
                  !isActive && 'border-b border-black/[0.06] dark:border-white/[0.06]',
                )}
              >
                <span className="truncate">{artist.name}</span>
              </span>
            </button>
          );
        })}
      </nav>

      <section aria-label={selected.name} className="main-content-query min-w-0 flex-1 pl-6">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 pt-3 pb-4">
          <button
            type="button"
            onClick={() => onOpenArtist(selected)}
            className="min-w-0 truncate text-left text-[26px] leading-[30px] font-bold tracking-[-0.02em] text-on-surface hover:underline"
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
