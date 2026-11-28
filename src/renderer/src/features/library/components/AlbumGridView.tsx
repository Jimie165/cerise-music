import { useShallow } from 'zustand/react/shallow';
import SharedCover from '@/components/common/SharedCover';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useState, useEffect, useRef } from 'react';
import { IoCheckmarkCircle, IoEllipseOutline } from 'react-icons/io5';
import clsx from 'clsx';

import CoverImage from '@/components/common/CoverImage';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useDialogStore } from '@/store/useDialogStore';
import type { SongMetadata } from '@/types';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import CardPlayButton from '@/components/common/CardPlayButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import { getMusicItemId } from '@/utils/musicItemUtils';

export interface AlbumData {
  name: string;
  artist: string;
  cover: string | null;
  cover_path: string | null;
  coverPreview?: string;
  songs: SongMetadata[];
}

interface AlbumGridViewProps {
  coverScope?: string;
  albums: AlbumData[];
  onPlayAlbum: (album: AlbumData) => void;
  onShuffleAlbum?: (album: AlbumData) => void;
  onOpenAlbum: (album: AlbumData, source?: CoverTransitionSource) => void;
  onOpenArtist?: (artistName: string) => void;
  onDeleteAlbum?: (album: AlbumData) => void;
  hideArtist?: boolean;
  hideYear?: boolean;
}

export default function AlbumGridView({
  albums,
  onPlayAlbum,
  onShuffleAlbum,
  onOpenAlbum,
  onOpenArtist,
  onDeleteAlbum,
  hideArtist = false,
  hideYear = false,
  coverScope = 'library-albums',
}: AlbumGridViewProps) {
  const gridHostRef = useRef<HTMLDivElement>(null);
  const mainContentWidth = useMainContentWidth(
    getSparseGridBreakpoints(albums.length, 'large'),
    gridHostRef,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [albumToDelete, setAlbumToDelete] = useState<AlbumData | null>(null);
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);

  const {
    isSelectionMode,
    selectedIds,
    toggleSelectionMode,
    toggleSelection,
    selectAllRequested,
    setSelectAllRequested,
    selectAll,
    selectionType,
    setSelectableIds,
  } = useSelectionStore(
    useShallow((state) => ({
      isSelectionMode: state.isSelectionMode,
      selectedIds: state.selectedIds,
      toggleSelectionMode: state.toggleSelectionMode,
      toggleSelection: state.toggleSelection,
      selectAllRequested: state.selectAllRequested,
      setSelectAllRequested: state.setSelectAllRequested,
      selectAll: state.selectAll,
      selectionType: state.selectionType,
      setSelectableIds: state.setSelectableIds,
    })),
  );

  useEffect(() => {
    if (selectAllRequested && isSelectionMode && (selectionType === 'album' || !selectionType)) {
      const items = albums.map((album) => ({
        id: getMusicItemId(album),
        data: album,
      }));
      selectAll(items, 'album');
      setSelectAllRequested(false);
    }
  }, [
    selectAllRequested,
    isSelectionMode,
    selectionType,
    albums,
    selectAll,
    setSelectAllRequested,
  ]);

  useEffect(() => {
    if (!isSelectionMode) return;
    setSelectableIds(albums.map((album) => getMusicItemId(album)).filter((id) => id !== ''));
  }, [isSelectionMode, albums, setSelectableIds]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    album: AlbumData;
  } | null>(null);

  const handleContextMenu = (e: React.MouseEvent, album: AlbumData): void => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, album });
  };

  const handleDeleteClick = (album: AlbumData): void => {
    setAlbumToDelete(album);
    setConfirmOpen(true);
  };

  const confirmDelete = (): void => {
    if (albumToDelete && onDeleteAlbum) {
      onDeleteAlbum(albumToDelete);
    }
    setConfirmOpen(false);
  };

  const getAlbumId = (album: AlbumData): string => getMusicItemId(album);

  const handleItemClick = (album: AlbumData, e: React.MouseEvent<HTMLDivElement>): void => {
    if (isSelectionMode) {
      e.stopPropagation();
      toggleSelection(getAlbumId(album), 'album', album);
      return;
    }
    onOpenAlbum(album, getCoverTransitionSource(e.currentTarget));
  };

  return (
    <>
      <ConfirmDialog
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={confirmDelete}
        title="删除专辑"
        description={`确定要删除专辑 "${albumToDelete?.name}" 及其所有歌曲吗？此操作将从音乐库中移除，不会删除本地文件。`}
        confirmText="删除"
        type="danger"
      />

      <div ref={gridHostRef} className="content-grid-large-host">
        <VirtualizedGrid
          data={albums}
          itemKey={(_index, album) => getAlbumId(album)}
          listClassName="grid content-grid-large pt-2"
          listStyle={getSparseGridStyle(mainContentWidth, albums.length, 24, 'large')}
          itemContent={(_index, album) => {
            const id = getAlbumId(album);
            const isSelected = selectedIds.has(id);
            const canEditAlbum = !isSelected || selectedIds.size <= 1;
            const canOpenArtist =
              !!onOpenArtist && album.songs.some((song) => song.artist === album.artist);

            return (
              <div
                role="presentation"
                className="group flex flex-col cursor-pointer relative select-none min-w-0"
                onClick={(e) => handleItemClick(album, e)}
                onContextMenu={(e) => handleContextMenu(e, album)}
              >
                <SharedCover
                  data-history-target={`album:${id}`}
                  data-transition-cover={`${coverScope}-${id}`}
                  layoutId={`${coverScope}-${id}`}
                  className={clsx(
                    'aspect-square w-full rounded-cover apple-lockup-shadow bg-surface-container overflow-hidden relative',
                    isSelected && 'ring-2 ring-primary',
                  )}
                >
                  <CoverImage
                    song={album.songs[0]}
                    src={album.cover}
                    className="w-full h-full"
                    iconClassName="text-5xl opacity-40"
                  />

                  {isSelected && (
                    <div className="absolute inset-0 bg-black/30 z-10 pointer-events-none" />
                  )}

                  {isSelectionMode && (
                    <div className="absolute top-2.5 left-2.5 z-20">
                      <div
                        role="presentation"
                        onClick={(e) => {
                          e.stopPropagation();
                          toggleSelection(id, 'album', album);
                        }}
                        className="size-6 rounded-md bg-white/80 dark:bg-black/65 backdrop-blur-md flex items-center justify-center transition-colors"
                      >
                        {isSelected ? (
                          <IoCheckmarkCircle className="selection-accent text-primary text-xl" />
                        ) : (
                          <IoEllipseOutline className="text-on-surface/75 text-xl" />
                        )}
                      </div>
                    </div>
                  )}

                  {!isSelectionMode && (
                    <div className="cover-reveal absolute inset-0 group-hover:reveal-cover-actions">
                      <CardPlayButton
                        variant="cover"
                        onClick={() => onPlayAlbum(album)}
                        className="bottom-2.5 left-2.5"
                      />

                      <SmartMusicContextMenu
                        className="absolute bottom-2.5 right-2.5"
                        variant="cover"
                        tooltipText="更多"
                        items={album}
                        context={hideArtist ? 'artist_detail' : 'library'}
                        onPlay={() => onPlayAlbum(album)}
                        onShuffle={onShuffleAlbum ? () => onShuffleAlbum(album) : undefined}
                        onDelete={onDeleteAlbum ? () => handleDeleteClick(album) : undefined}
                        onEdit={canEditAlbum ? () => openEditAlbum(album) : undefined}
                        onOpen={() => setContextMenu(null)}
                        isSelected={isSelected}
                        onSelect={() =>
                          isSelectionMode
                            ? toggleSelection(id, 'album', album)
                            : toggleSelectionMode({ id, type: 'album', data: album })
                        }
                      />
                    </div>
                  )}
                </SharedCover>

                <div className="mt-1.5 flex flex-col min-w-0">
                  <CustomTooltip
                    text={album.name}
                    onlyWhenOverflow
                    className="inline-block w-fit max-w-full min-w-0 align-top"
                  >
                    <span
                      className={clsx(
                        'block truncate text-[13px] leading-[1.35]',
                        isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal',
                      )}
                    >
                      {album.name}
                    </span>
                  </CustomTooltip>
                  {!hideArtist && (
                    <CustomTooltip
                      text={album.artist}
                      onlyWhenOverflow
                      className="inline-block w-fit max-w-full min-w-0 align-top"
                    >
                      <span
                        role="presentation"
                        className={clsx(
                          'mt-px block truncate text-[13px] leading-[1.35] text-on-surface-variant',
                          canOpenArtist && 'hover:text-primary hover:underline transition-colors',
                        )}
                        onClick={(e) => {
                          if (canOpenArtist) {
                            e.stopPropagation();
                            onOpenArtist?.(album.artist);
                          }
                        }}
                      >
                        {album.artist}
                      </span>
                    </CustomTooltip>
                  )}
                  {!hideYear && (
                    <span className="mt-0.5 truncate text-[11px] font-medium text-on-surface-variant/75">
                      {album.songs[0]?.year || 'Unknown Year'}
                    </span>
                  )}
                </div>
              </div>
            );
          }}
        />
      </div>
      {contextMenu && (
        <SmartCursorContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          item={contextMenu.album}
          context={hideArtist ? 'artist_detail' : 'library'}
          onClose={() => setContextMenu(null)}
          onPlay={() => onPlayAlbum(contextMenu.album)}
          onShuffle={onShuffleAlbum ? () => onShuffleAlbum(contextMenu.album) : undefined}
          onDelete={onDeleteAlbum ? () => handleDeleteClick(contextMenu.album) : undefined}
          onEdit={
            selectedIds.has(getAlbumId(contextMenu.album)) && selectedIds.size > 1
              ? undefined
              : () => openEditAlbum(contextMenu.album)
          }
        />
      )}
    </>
  );
}
