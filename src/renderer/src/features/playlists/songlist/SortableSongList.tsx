import { useTranslation } from 'react-i18next';
import { useState, useEffect, useMemo, useRef } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { IoTimeOutline } from 'react-icons/io5';
import clsx from 'clsx';
import { Virtuoso } from 'react-virtuoso';
import type { SongMetadata } from '@/types';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useItemSelection } from '@/hooks/useItemSelection';
import type { MusicMenuContext } from '@/hooks/menu/useSongOperations';
import { SongListItem } from '@/features/playlists/songlist/SongListItem';
import {
  SortableSongListContextMenu,
  type ContextMenuState,
} from '@/features/playlists/songlist/SortableSongListContextMenu';

import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
  DragOverlay,
} from '@dnd-kit/core';

import { restrictToVerticalAxis } from '@dnd-kit/modifiers';

import {
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  buildReorderedSongs,
  createRestrictToViewportModifier,
  formatDuration,
  getSongId,
  songSourceName,
} from '@/features/playlists/songlist/sortableSongListUtils';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { useScrollViewport } from '@/hooks/useScrollViewport';
import StickySongListHeader from '@/components/common/StickySongListHeader';
import VirtualizedItem from '@/components/common/VirtualizedItem';
import { useViewportOverscan } from '@/hooks/useViewportOverscan';
import { useThemeStore } from '@/store/useThemeStore';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import {
  getSongListGridColumns,
  HIDE_ALBUM_BREAKPOINT,
  HIDE_ARTIST_BREAKPOINT,
  SONG_LIST_BREAKPOINTS,
} from '@/utils/songListLayout';

export type SortKey = 'manual' | 'title' | 'artist' | 'album' | 'duration';
export type SortOrder = 'asc' | 'desc';

const renderHeaderCell = (label: ReactNode, className?: string) => (
  <div className={clsx('flex h-4 items-center gap-1 select-none transition-colors', className)}>
    {label}
  </div>
);

interface SortableSongListProps {
  songs: SongMetadata[];
  onPlay: (song: SongMetadata, index: number, options?: { restartIfCurrent?: boolean }) => void;
  onReorder: (newOrder: SongMetadata[]) => void;
  disableReorder?: boolean;
  sortKey?: SortKey;
  sortOrder?: SortOrder;
}
type SortableItemProps = {
  song: SongMetadata;
  index: number;
  isLast: boolean;
  style: CSSProperties;
  isDraggingGroup?: boolean;
  selected: boolean;
  previousSelected: boolean;
  nextSelected: boolean;
  onPlay: (song: SongMetadata, index: number, options?: { restartIfCurrent?: boolean }) => void;
  onSelect: () => void;
  onModifiedClick: (e: React.MouseEvent) => void;
  handleContextMenu: (e: React.MouseEvent, song: SongMetadata, index: number) => void;
  hideAlbum: boolean;
  hideArtist: boolean;
  showSource: boolean;
  formatDuration: (sec: number) => string;
  toggleFavorite: (song: SongMetadata) => void;
  isFav: boolean;
  onMenuOpen: () => void;
  playlistId?: number;
  context: MusicMenuContext;
};

const SortableItem = (props: SortableItemProps) => {
  const { song, isDraggingGroup = false } = props;
  const uniqueId = getSongId(song);

  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: uniqueId,
  });

  const style = {
    transform: isDragging ? undefined : CSS.Transform.toString(transform),
    transition: isDragging ? undefined : transition,
    ...props.style,
    zIndex: isDragging ? 0 : 'auto',
  };

  // If I am being dragged OR I am part of the dragged group
  const effectivelyDragging = isDragging || isDraggingGroup;

  return (
    <div
      ref={setNodeRef}
      style={style}
      className={clsx('rounded-xl focus-visible:-outline-offset-2', isDragging && 'opacity-0')}
      {...attributes}
      {...listeners}
    >
      <SongListItem {...props} isDragging={effectivelyDragging} />
    </div>
  );
};

export default function SortableSongList({
  songs,
  onPlay,
  onReorder,
  disableReorder = false,
  sortKey = 'manual',
  playlistId,
  context = 'playlist', // Default to playlist
}: SortableSongListProps & { playlistId?: number; context?: MusicMenuContext }) {
  const { t } = useTranslation();
  const listRef = useRef<HTMLDivElement>(null);
  const listWidth = useMainContentWidth(SONG_LIST_BREAKPOINTS, listRef);
  const scrollParent = useScrollViewport(true, listRef);
  const overscan = useViewportOverscan(scrollParent);
  const shouldHideAlbum = listWidth < HIDE_ALBUM_BREAKPOINT;
  const shouldHideArtist = listWidth < HIDE_ARTIST_BREAKPOINT;
  // Song sources only matter once online songs can be in a playlist.
  const sourceColumn = useThemeStore((state) => state.playlistSourceColumn);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const showSource = sourceColumn && onlineEnabled;

  // Use the songs prop directly as sorting is now handled by the parent component
  const optimisticallyDeletedSongIds = useLibraryStore((s) => s.optimisticallyDeletedSongIds);
  const displaySongs = useMemo(() => {
    if (optimisticallyDeletedSongIds.size === 0) return songs;
    return songs.filter(
      (song) => !(typeof song.id === 'number' && optimisticallyDeletedSongIds.has(song.id)),
    );
  }, [songs, optimisticallyDeletedSongIds]);
  const songProviders = useMemo(
    () => [...new Set(displaySongs.map((song) => song.online?.provider))],
    [displaySongs],
  );
  const sourceLabelsRef = useRef<HTMLDivElement>(null);
  const sourceWidth = useMainContentWidth(undefined, sourceLabelsRef);

  // Use LibraryStore for Favorites
  const toggleFavorite = useLibraryStore((state) => state.toggleFavorite);
  const favoriteSet = useLibraryStore((state) => state.favoriteSet);
  const favoritesLoaded = useLibraryStore((state) => state.favoritesLoaded);
  const isFavoriteStoreFn = useLibraryStore((state) => state.isFavorite);

  const selectedItems = useSelectionStore((state) => state.selectedItems);
  const { select, selectForMenu, selectWithModifiers } = useItemSelection(
    displaySongs,
    getSongId,
    listRef,
  );

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const [activeId, setActiveId] = useState<string | null>(null);

  const restrictToScrollViewport = useMemo(
    () => createRestrictToViewportModifier(scrollParent),
    [scrollParent],
  );

  // Prevent body scroll during drag, only allow viewport scroll
  useEffect(() => {
    if (!activeId) return;

    const style = document.createElement('style');
    style.textContent = `
            body, html {
                overflow: hidden !important;
            }
        `;
    document.head.appendChild(style);

    return () => {
      document.head.removeChild(style);
    };
  }, [activeId]);

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  const handleDragStart = (event: DragStartEvent) => {
    setActiveId(event.active.id.toString());
  };

  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    setActiveId(null);
    if (!over) return;

    const activeIdStr = active.id.toString();
    const overIdStr = over.id.toString();

    const reorderedSongs = buildReorderedSongs({
      songs,
      selectedIds: selectedItems,
      activeIdStr,
      overIdStr,
    });

    if (reorderedSongs) {
      onReorder(reorderedSongs);
    }
  };

  const handleContextMenu = (e: React.MouseEvent, song: SongMetadata, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    selectForMenu(getSongId(song), song);
    const songs = [...useSelectionStore.getState().selectedItems.values()] as SongMetadata[];
    setContextMenu({ x: e.clientX, y: e.clientY, songs, index });
  };

  const gridStyle = {
    gridTemplateColumns: getSongListGridColumns({
      hideAlbum: shouldHideAlbum,
      hideArtist: shouldHideArtist,
      ...(showSource && { sourceWidth }),
    }),
  };

  // Filter valid items for SortableContext using SORTED songs
  const sortableItems = useMemo(() => displaySongs.map(getSongId), [displaySongs]);

  // Derived state for dragging to show proper visuals
  const isDraggingSelection = !!(activeId && selectedItems.has(activeId));

  const renderItem = (index: number, song: SongMetadata) => {
    const uniqueId = sortableItems[index];
    const isFav =
      song.id !== undefined && typeof song.id === 'number'
        ? favoritesLoaded
          ? favoriteSet.has(song.id)
          : (song.is_favorite ?? false)
        : isFavoriteStoreFn(song);

    return (
      <SortableItem
        key={uniqueId}
        song={song}
        index={index}
        style={gridStyle}
        selected={selectedItems.has(uniqueId)}
        previousSelected={index > 0 && selectedItems.has(sortableItems[index - 1])}
        nextSelected={
          index + 1 < displaySongs.length && selectedItems.has(sortableItems[index + 1])
        }
        isLast={index === displaySongs.length - 1}
        onPlay={onPlay}
        onSelect={() => select(uniqueId, song)}
        onModifiedClick={(e: React.MouseEvent) => selectWithModifiers(e, uniqueId)}
        handleContextMenu={handleContextMenu}
        hideAlbum={shouldHideAlbum}
        hideArtist={shouldHideArtist}
        showSource={showSource}
        formatDuration={formatDuration}
        toggleFavorite={(song) => {
          void toggleFavorite(song).catch(console.error);
        }}
        isFav={isFav}
        onMenuOpen={() => {
          setContextMenu(null);
        }}
        playlistId={playlistId}
        context={context}
      />
    );
  };

  return (
    <div ref={listRef} className="-ml-8 w-[calc(100%+40px)] relative select-none">
      {/* The header and rows are separate grids, so they share the width measured here. */}
      <div
        ref={sourceLabelsRef}
        aria-hidden
        className="pointer-events-none invisible absolute w-max text-[14px]"
      >
        {[t('properties.source'), ...songProviders.map(songSourceName)].map((label) => (
          <div key={label} className="pe-1">
            {label}
          </div>
        ))}
      </div>
      <StickySongListHeader
        scrollParent={scrollParent}
        style={gridStyle}
        className="relative grid select-none gap-2 pr-2 pt-2 pb-3 text-[13px] text-on-surface-variant font-medium after:absolute after:bottom-0 after:left-8 after:right-2 after:border-b after:border-on-surface/10 after:pointer-events-none"
      >
        {/* Removed Index Header */}
        <div></div>
        {/* Favorite */}
        {renderHeaderCell(t('properties.title'))}
        {!shouldHideArtist &&
          renderHeaderCell(showSource ? t('properties.album') : t('properties.artist'))}
        {!shouldHideAlbum &&
          renderHeaderCell(showSource ? t('properties.source') : t('properties.album'))}
        {renderHeaderCell(<IoTimeOutline className="text-base inline" />, 'ps-2')}
        <div></div>
      </StickySongListHeader>

      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        onDragCancel={() => setActiveId(null)}
        modifiers={[restrictToVerticalAxis, restrictToScrollViewport]}
        autoScroll={{
          enabled: true,
          threshold: { x: 0, y: 0.2 },
          acceleration: 10,
          canScroll(element) {
            // Only allow scrolling the viewport element
            return element.hasAttribute('data-scroll-viewport');
          },
        }}
      >
        <SortableContext
          items={sortableItems}
          strategy={verticalListSortingStrategy}
          disabled={disableReorder || sortKey !== 'manual'}
        >
          {scrollParent ? (
            <Virtuoso
              useWindowScroll={false}
              customScrollParent={scrollParent}
              data={displaySongs}
              computeItemKey={(index) => sortableItems[index]}
              itemContent={(index, song) => (
                <VirtualizedItem index={index} item={song} renderItem={renderItem} />
              )}
              {...overscan}
              className="w-full"
            />
          ) : (
            <div className="w-full opacity-0" />
          )}
        </SortableContext>

        {typeof document !== 'undefined' &&
          createPortal(
            // Let wheel events reach the scroll viewport under the cursor while dragging.
            <DragOverlay adjustScale={true} className="pointer-events-none">
              {activeId
                ? (() => {
                    const activeSong = songs.find((s) => getSongId(s) === activeId);
                    if (!activeSong) return null;
                    const showStack = isDraggingSelection && selectedItems.size > 1;
                    return (
                      <div className="relative" style={gridStyle}>
                        {showStack && (
                          <>
                            <div className="absolute inset-0 translate-y-2 scale-[0.99] rounded-lg bg-(--content-glass-background) opacity-60 shadow-md backdrop-blur-lg pointer-events-none" />
                            <div className="absolute inset-0 translate-y-4 scale-[0.98] rounded-lg bg-(--content-glass-background) opacity-40 shadow-sm backdrop-blur-lg pointer-events-none" />
                          </>
                        )}
                        <SongListItem
                          song={activeSong}
                          index={0}
                          style={gridStyle}
                          selected={true} // Always appear selected in overlay
                          isOverlay={true}
                          hideAlbum={shouldHideAlbum}
                          hideArtist={shouldHideArtist}
                          showSource={showSource}
                          formatDuration={formatDuration}
                          dragCount={isDraggingSelection ? selectedItems.size : 1}
                        />
                      </div>
                    );
                  })()
                : null}
            </DragOverlay>,
            document.body,
          )}
      </DndContext>

      {contextMenu && (
        <SortableSongListContextMenu
          contextMenu={contextMenu}
          onClose={() => setContextMenu(null)}
          onPlay={onPlay}
          playlistId={playlistId} // Pass down
          context={context}
        />
      )}
    </div>
  );
}
