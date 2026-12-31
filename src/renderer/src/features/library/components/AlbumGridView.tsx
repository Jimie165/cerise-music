import { useTranslation } from 'react-i18next';
import SharedCover from '@/components/common/SharedCover';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import { useState, useRef } from 'react';
import clsx from 'clsx';

import CoverImage from '@/components/common/CoverImage';
import { useSelectionStore } from '@/store/useSelectionStore';
import { selectedCoverClassName, useItemSelection } from '@/hooks/useItemSelection';
import { useDialogStore } from '@/store/useDialogStore';
import type { SongMetadata } from '@/types';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import CardPlayButton from '@/components/common/CardPlayButton';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { getSparseGridBreakpoints, getSparseGridStyle } from '@/utils/gridLayout';
import { getMusicItemId } from '@/utils/musicItemUtils';
import { getLibraryDeleteMessage } from '@/hooks/menu/menuActions';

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
  onOpenArtist?: (album: AlbumData) => void;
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
  const { t } = useTranslation();
  const gridHostRef = useRef<HTMLDivElement>(null);
  const mainContentWidth = useMainContentWidth(
    getSparseGridBreakpoints(albums.length, 'large'),
    gridHostRef,
  );
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [albumToDelete, setAlbumToDelete] = useState<AlbumData | null>(null);
  const openEditAlbum = useDialogStore((state) => state.openEditAlbum);

  const selectedItems = useSelectionStore((state) => state.selectedItems);
  const { getCardHandlers } = useItemSelection(albums, getMusicItemId, gridHostRef);

  /** The menu of several selected albums. */
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    album: AlbumData;
  } | null>(null);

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

  return (
    <>
      <ConfirmDialog
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={confirmDelete}
        title={t('menu.deleteFromLibrary')}
        description={albumToDelete ? getLibraryDeleteMessage([albumToDelete]) : ''}
        confirmText={t('common.delete')}
        type="danger"
      />

      <div ref={gridHostRef} className="content-grid-large-host">
        <VirtualizedGrid
          data={albums}
          itemKey={(_index, album) => getMusicItemId(album)}
          listClassName="grid content-grid-large pt-2"
          listStyle={getSparseGridStyle(mainContentWidth, albums.length, 24, 'large')}
          itemContent={(_index, album) => {
            const id = getMusicItemId(album);
            const isSelected = selectedItems.has(id);
            const canOpenArtist =
              !!onOpenArtist && album.songs.some((song) => song.artist === album.artist);

            return (
              <div
                role="presentation"
                className="group flex flex-col relative select-none min-w-0 cursor-pointer"
                onClick={(e) => onOpenAlbum(album, getCoverTransitionSource(e.currentTarget))}
                data-music-context-target
                {...getCardHandlers(id, (e) =>
                  setContextMenu({ x: e.clientX, y: e.clientY, album }),
                )}
              >
                <SharedCover
                  data-history-target={`album:${id}`}
                  data-transition-cover={`${coverScope}-${id}`}
                  layoutId={`${coverScope}-${id}`}
                  className={clsx(
                    'aspect-square w-full rounded-cover apple-lockup-shadow bg-surface-container overflow-hidden relative',
                    isSelected && selectedCoverClassName,
                  )}
                >
                  <CoverImage
                    song={album.songs[0]}
                    src={album.cover}
                    className="w-full h-full"
                    iconClassName="text-5xl opacity-40"
                  />

                  <div className="cover-reveal absolute inset-0 group-hover:reveal-cover-actions">
                    <CardPlayButton
                      variant="cover"
                      onClick={() => onPlayAlbum(album)}
                      className="bottom-2.5 left-2.5"
                    />

                    <SmartMusicContextMenu
                      className="absolute bottom-2.5 right-2.5"
                      variant="cover"
                      tooltipText={t('player.more')}
                      items={album}
                      context={hideArtist ? 'artist_detail' : 'library'}
                      onPlay={() => onPlayAlbum(album)}
                      onShuffle={onShuffleAlbum ? () => onShuffleAlbum(album) : undefined}
                      onDelete={onDeleteAlbum ? () => handleDeleteClick(album) : undefined}
                      onEdit={() => openEditAlbum(album)}
                      onOpen={() => setContextMenu(null)}
                    />
                  </div>
                </SharedCover>

                <div className="mt-1.5 flex flex-col min-w-0">
                  <span
                    className={clsx(
                      'block w-fit max-w-full truncate text-[13px] leading-[1.35]',
                      isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal',
                    )}
                  >
                    {album.name}
                  </span>
                  {!hideArtist && (
                    <span
                      role="presentation"
                      className={clsx(
                        'mt-px block w-fit max-w-full truncate text-[13px] leading-[1.35] text-on-surface-variant',
                        canOpenArtist &&
                          'cursor-pointer item-link-hover:text-primary item-link-hover:underline transition-colors',
                      )}
                      onClick={(e) => {
                        if (canOpenArtist) {
                          e.stopPropagation();
                          onOpenArtist?.(album);
                        }
                      }}
                    >
                      {album.artist}
                    </span>
                  )}
                  {!hideYear && (
                    <span className="mt-0.5 truncate text-[11px] font-medium text-on-surface-variant/75">
                      {album.songs[0]?.year || t('common.unknown')}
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
        />
      )}
    </>
  );
}
