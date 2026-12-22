import SharedCover from '@/components/common/SharedCover';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { getCoverTransitionSource, pageMotion } from '@/utils/viewTransition';
import { memo, useId, useState, useMemo, useCallback, useRef, useEffect } from 'react';
import type { ReactNode } from 'react';
import { Virtuoso } from 'react-virtuoso';
import { useScrollViewport } from '@/hooks/useScrollViewport';
import { useViewportOverscan } from '@/hooks/useViewportOverscan';
import { IoPlay, IoPerson } from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import { AnimatePresence, motion } from 'framer-motion';
import CardPlayButton from '@/components/common/CardPlayButton';
import CoverImage from '@/components/common/CoverImage';
import FavoriteArtistButton from '@/components/common/FavoriteArtistButton';
import clsx from 'clsx';
import type { ArtistData } from '@/features/library/utils/grouping';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import SongListView from '@/features/library/components/SongListView';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import type { SongMetadata } from '@/types';
import { getMusicItemId } from '@/utils/musicItemUtils';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import DetailScrollHeader from '@/components/common/DetailScrollHeader';

interface ArtistDetailViewProps {
  initialTab?: string;
  artist: ArtistData;
  albums: AlbumData[];
  onShuffle: () => void;
  onPlayAlbum: (album: AlbumData) => void;
  onOpenAlbum: (album: AlbumData, source?: CoverTransitionSource) => void;
  transitionSource?: CoverTransitionSource;
  onPlaySong: (
    song: SongMetadata,
    index: number,
    options?: { restartIfCurrent?: boolean; disableShuffle?: boolean },
  ) => void;
  onDeleteSong?: (song: SongMetadata) => void;
  onDeleteAlbum?: (album: AlbumData) => void;
  onOpenArtistByName?: (name: string) => void;
  onOpenAlbumByName?: (name: string) => void;
}

const ArtistAlbumSection = memo(function ArtistAlbumSection({
  album,
  index,
  render,
}: {
  album: AlbumData;
  index: number;
  render: (album: AlbumData, index: number) => ReactNode;
}) {
  return render(album, index);
});

export default function ArtistDetailView({
  initialTab,
  artist,
  albums,
  onShuffle,
  onPlayAlbum,
  onOpenAlbum,
  onPlaySong,
  onDeleteSong,
  onDeleteAlbum,
  onOpenAlbumByName,
  transitionSource,
}: ArtistDetailViewProps) {
  // Helper to robustly handle album opening by name
  const handleOpenAlbumByName = useCallback(
    (name: string) => {
      if (onOpenAlbumByName) {
        onOpenAlbumByName(name);
        return;
      }
      // Fallback: search in local albums list
      const found = albums.find((a) => a.name === name);
      if (found) {
        onOpenAlbum(found);
      }
    },
    [onOpenAlbumByName, albums, onOpenAlbum],
  );

  const lastArtistDetailTab = useNavigationStore((state) => state.lastArtistDetailTab);
  const setArtistDetailTab = useNavigationStore((state) => state.setArtistDetailTab);
  const detailRef = useRef<HTMLDivElement>(null);
  const scrollParent = useScrollViewport(true, detailRef);
  const overscan = useViewportOverscan(scrollParent);

  // Use persistent tab state from store
  const tabIndicatorId = useId();
  const [activeTab, setActiveTab] = useState<'albums' | 'songs'>(() => {
    const tab = initialTab ?? lastArtistDetailTab;
    return tab === 'albums' || tab === 'songs' ? tab : 'songs';
  });

  const handleTabChange = (tab: 'albums' | 'songs') => {
    scrollParent?.scrollTo({ top: 0, behavior: 'instant' });
    useSelectionStore.getState().clearSelection();
    setActiveTab(tab);
    setArtistDetailTab(tab);
  };

  // 计算总时长
  const totalDuration = useMemo(() => {
    return artist.songs.reduce((acc, song) => acc + song.duration, 0);
  }, [artist.songs]);

  const formatDuration = (sec: number) => {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    if (h > 0) {
      return `${h} 小时 ${m} 分钟`;
    }
    return `${m} 分钟`;
  };

  const sortedAlbums = useMemo(() => {
    const list = albums.map((album, originalIndex) => {
      const year = album.songs.reduce((max, song) => Math.max(max, song.year ?? 0), 0);
      return { album, originalIndex, year: year > 0 ? year : null };
    });

    list.sort((a, b) => {
      if (a.year !== null && b.year !== null) {
        if (a.year !== b.year) return b.year - a.year;
        // Year matched, use original order
        return a.originalIndex - b.originalIndex;
      }
      if (a.year !== null && b.year === null) return -1;
      if (a.year === null && b.year !== null) return 1;
      return a.originalIndex - b.originalIndex;
    });

    return list.map((x) => x.album);
  }, [albums]);

  const sortedSongs = useMemo(() => {
    return sortedAlbums.flatMap((album) => album.songs);
  }, [sortedAlbums]);

  const isSelectionMode = useSelectionStore((state) => state.isSelectionMode);
  const selectAllRequested = useSelectionStore((state) => state.selectAllRequested);
  useEffect(() => {
    if (activeTab !== 'songs' || !isSelectionMode || detailRef.current?.closest('[inert]')) return;
    useSelectionStore.getState().setSelectableIds(sortedSongs.map(getMusicItemId).filter(Boolean));
  }, [activeTab, isSelectionMode, sortedSongs]);

  useEffect(() => {
    if (
      activeTab !== 'songs' ||
      !isSelectionMode ||
      !selectAllRequested ||
      detailRef.current?.closest('[inert]')
    )
      return;
    const selection = useSelectionStore.getState();
    selection.selectAll(
      sortedSongs
        .map((song) => ({ id: getMusicItemId(song), data: song }))
        .filter((item) => item.id !== ''),
      'song',
    );
    selection.setSelectAllRequested(false);
  }, [activeTab, isSelectionMode, selectAllRequested, sortedSongs]);

  const renderAlbum = useCallback(
    (album: AlbumData, index: number) => (
      <div
        key={`${album.name}::${album.artist}`}
        className={index === sortedAlbums.length - 1 ? '' : 'pb-12'}
      >
        <div className="flex flex-col md:flex-row gap-6 md:gap-8">
          <div className="w-55 shrink-0 flex flex-col gap-2.5 mx-auto md:mx-0">
            <SharedCover
              role="presentation"
              layoutId={`artist-album-${album.artist}-${album.name}`}
              className="aspect-square w-full rounded-cover apple-lockup-shadow bg-surface-container overflow-hidden cursor-pointer group relative"
              onClick={() => onPlayAlbum(album)}
            >
              {album.songs.length > 0 ? (
                <CoverImage
                  song={album.songs[0]}
                  className="w-full h-full object-cover"
                  iconClassName="text-6xl opacity-40"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-on-surface-variant/40">
                  <IoPerson className="text-6xl" />
                </div>
              )}
              <div className="cover-reveal absolute inset-0 group-hover:reveal-cover-actions flex items-center justify-center">
                <CardPlayButton
                  variant="cover"
                  onClick={(e) => {
                    e.stopPropagation();
                    onPlayAlbum(album);
                  }}
                  className="bottom-1/2! left-1/2! -translate-x-1/2 translate-y-1/2 [&_.cover-card-button]:size-12! [&_.cover-card-button>svg]:size-6!"
                />
              </div>
            </SharedCover>
            <div className="px-0.5 text-center md:text-left">
              <div
                role="presentation"
                className="font-semibold text-on-surface text-[15px] leading-snug cursor-pointer hover:text-primary hover:underline transition-colors"
                onClick={(event) =>
                  onOpenAlbum(
                    album,
                    getCoverTransitionSource(event.currentTarget.parentElement!.parentElement!),
                  )
                }
              >
                {album.name}
              </div>
              <div className="text-[12px] font-semibold uppercase tracking-[0.02em] text-on-surface-variant mt-1 flex items-center justify-center md:justify-start gap-1.5">
                <span>{album.songs[0]?.year ? `${album.songs[0].year}年` : '未知年份'}</span>
                {album.songs[0]?.genre && (
                  <>
                    <span>·</span>
                    <span>{album.songs[0]?.genre}</span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="flex-1 min-w-0">
            <SongListView
              songs={album.songs}
              onPlay={(song, _index, options) => {
                const globalIndex = sortedSongs.findIndex((s) => s.path === song.path);
                if (globalIndex !== -1) {
                  onPlaySong(song, globalIndex, { ...options, disableShuffle: true });
                }
              }}
              onDelete={onDeleteSong}
              hideCover={true}
              hideArtist={true}
              hideAlbum={true}
              disableSort={true}
              enableDelete={true}
              virtualize={false}
              manageSelection={false}
              onOpenAlbum={handleOpenAlbumByName}
              context="artist_detail"
            />
          </div>
        </div>
      </div>
    ),
    [
      sortedAlbums.length,
      sortedSongs,
      onPlayAlbum,
      onOpenAlbum,
      onPlaySong,
      onDeleteSong,
      handleOpenAlbumByName,
    ],
  );

  return (
    <div ref={detailRef} className="page-content-inset flex flex-col h-full relative isolate">
      <DetailScrollHeader />

      {/* Header Section */}
      <div className="flex flex-col md:flex-row items-center md:items-stretch gap-5 md:gap-7 mb-7 pt-6 relative z-10">
        {/* Artist Cover */}
        <SharedCover
          source={transitionSource}
          className="w-55 h-55 rounded-full shadow-[0_10px_24px_rgba(0,0,0,0.2)] ring-1 ring-black/8 dark:ring-white/8 bg-surface-container overflow-hidden shrink-0 mx-auto md:mx-0"
        >
          {artist.songs.length > 0 ? (
            <CoverImage
              fallback="artist"
              song={artist.songs[0]}
              className="w-full h-full object-cover"
              iconClassName="text-6xl opacity-40"
            />
          ) : (
            <div className="w-full h-full flex items-center justify-center text-on-surface-variant/40">
              <IoPerson className="text-6xl" />
            </div>
          )}
        </SharedCover>

        {/* Info & Actions */}
        <div className="flex flex-col gap-4 md:gap-0 md:justify-between md:min-h-55 text-center md:text-left min-w-0 flex-1">
          <div className="flex flex-1 flex-col justify-center">
            <h2 className="text-[28px] md:text-[34px] font-bold tracking-[-0.022em] text-on-surface wrap-break-words leading-[1.15]">
              {artist.name}
            </h2>
            <div className="mt-2 text-[12px] font-semibold uppercase tracking-[0.02em] text-on-surface-variant flex flex-wrap items-center justify-center md:justify-start gap-1.5">
              <span>{artist.albumCount} 张专辑</span>
              <span>·</span>
              <span>{artist.count} 首歌曲</span>
              <span>·</span>
              <span>{formatDuration(totalDuration)}</span>
            </div>
          </div>

          {/* Actions */}
          <div className="flex items-center justify-center md:justify-start gap-2.5 md:pt-4">
            <button
              onClick={() => {
                if (sortedSongs.length > 0) {
                  onPlaySong(sortedSongs[0], 0, { restartIfCurrent: true, disableShuffle: true });
                }
              }}
              className="flex items-center justify-center gap-1.5 h-9 min-w-29 px-5 rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <IoPlay className="text-[18px]" />
              <span>播放</span>
            </button>
            <button
              onClick={onShuffle}
              className="flex items-center justify-center gap-1.5 h-9 min-w-29 px-4 whitespace-nowrap rounded-full bg-primary hover:opacity-90 text-on-primary text-[14px] font-semibold transition-all active:scale-97"
            >
              <ShuffleIcon className="text-[16px]" />
              <span>随机播放</span>
            </button>
            <FavoriteArtistButton
              artist={{ name: artist.name, provider: null, id: null, cover: null }}
              className="size-9 text-[18px]"
            />
          </div>
        </div>
      </div>

      {/* Tabs Navigation */}
      <div className="mb-5 flex items-center justify-center md:justify-start">
        <div
          role="tablist"
          aria-label="艺人详情分类"
          className="relative inline-flex items-center rounded-full p-0.75 bg-black/5 dark:bg-white/8"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'albums'}
            onClick={() => handleTabChange('albums')}
            className={clsx(
              'relative flex items-center justify-center h-7 px-4 rounded-full text-[13px] transition-colors select-none',
              activeTab === 'albums'
                ? 'text-on-surface font-semibold'
                : 'text-on-surface-variant font-medium hover:text-on-surface',
            )}
          >
            {activeTab === 'albums' && (
              <motion.div
                layoutId={tabIndicatorId}
                className="absolute inset-0 rounded-full bg-background dark:bg-surface-container-highest shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)] border border-black/4 dark:border-white/8"
                transition={{ type: 'spring', duration: 0.3, bounce: 0.15 }}
              />
            )}
            <span className="relative z-10">专辑 ({albums.length})</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'songs'}
            onClick={() => handleTabChange('songs')}
            className={clsx(
              'relative flex items-center justify-center h-7 px-4 rounded-full text-[13px] transition-colors select-none',
              activeTab === 'songs'
                ? 'text-on-surface font-semibold'
                : 'text-on-surface-variant font-medium hover:text-on-surface',
            )}
          >
            {activeTab === 'songs' && (
              <motion.div
                layoutId={tabIndicatorId}
                className="absolute inset-0 rounded-full bg-background dark:bg-surface-container-highest shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)] border border-black/4 dark:border-white/8"
                transition={{ type: 'spring', duration: 0.3, bounce: 0.15 }}
              />
            )}
            <span className="relative z-10">歌曲 ({artist.songs.length})</span>
          </button>
        </div>
      </div>

      {/* Content Area */}
      <div className="grid flex-1 min-h-[clamp(28rem,60vh,52rem)]">
        <AnimatePresence mode="wait" initial={false}>
          {activeTab === 'albums' ? (
            <motion.div
              key="albums"
              {...pageMotion}
              className="col-start-1 row-start-1 w-full min-w-0"
            >
              <AlbumGridView
                coverScope={`artist-albums-${getMusicItemId(artist)}`}
                albums={sortedAlbums}
                onPlayAlbum={onPlayAlbum}
                onOpenAlbum={onOpenAlbum}
                onDeleteAlbum={onDeleteAlbum}
                hideArtist={true}
              />
            </motion.div>
          ) : (
            <motion.div
              key="songs"
              {...pageMotion}
              className="col-start-1 row-start-1 w-full min-w-0"
            >
              <div className="mt-4">
                {scrollParent && (
                  <Virtuoso
                    data={sortedAlbums}
                    customScrollParent={scrollParent}
                    overscan={overscan}
                    computeItemKey={(_index, album) => `${album.name}::${album.artist}`}
                    itemContent={(index, album) => (
                      <ArtistAlbumSection album={album} index={index} render={renderAlbum} />
                    )}
                  />
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </div>
  );
}
