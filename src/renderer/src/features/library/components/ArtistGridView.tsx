import SharedCover from '@/components/common/SharedCover';
import { getCoverTransitionSource } from '@/utils/viewTransition';
import type { CoverTransitionSource } from '@/utils/viewTransition';
import MoreIcon from '@/components/common/MoreIcon';
import { useState, useEffect } from 'react';
import { IoCheckmarkCircle, IoEllipseOutline } from 'react-icons/io5';

import CardPlayButton from '@/components/common/CardPlayButton';
import CoverImage from '@/components/common/CoverImage';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SongMetadata } from '@/types';
import ConfirmDialog from '@/components/common/ConfirmDialog';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import { getMusicItemId } from '@/utils/musicItemUtils';
import CustomTooltip from '@/components/common/CustomTooltip';
import VirtualizedGrid from '@/components/common/VirtualizedGrid';

export interface ArtistData {
  name: string;
  cover: string | null;
  count: number;
  albumCount: number;
  songs: SongMetadata[];
  includeAlbumArtistSongs?: boolean;
}

interface ArtistGridViewProps {
  coverScope?: string;
  artists: ArtistData[];
  onPlayArtist: (artist: ArtistData) => void;
  onShuffleArtist?: (artist: ArtistData) => void;
  onOpenArtist: (artist: ArtistData, source?: CoverTransitionSource) => void;
  onDeleteArtist?: (artist: ArtistData) => void;
}

export default function ArtistGridView({
  artists,
  onPlayArtist,
  onShuffleArtist,
  onOpenArtist,
  onDeleteArtist,
  coverScope = 'library-artists',
}: ArtistGridViewProps) {
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [artistToDelete, setArtistToDelete] = useState<ArtistData | null>(null);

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
  } = useSelectionStore();

  useEffect(() => {
    if (selectAllRequested && isSelectionMode && selectionType === 'artist') {
      const items = artists.map((artist) => ({
        id: getMusicItemId(artist),
        data: artist,
      }));
      selectAll(items, 'artist');
      setSelectAllRequested(false);
    }
  }, [
    selectAllRequested,
    isSelectionMode,
    selectionType,
    artists,
    selectAll,
    setSelectAllRequested,
  ]);

  useEffect(() => {
    if (!isSelectionMode) return;
    setSelectableIds(artists.map((artist) => getMusicItemId(artist)).filter((id) => id !== ''));
  }, [isSelectionMode, artists, setSelectableIds]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    artist: ArtistData;
  } | null>(null);

  const handleContextMenu = (e: React.MouseEvent, artist: ArtistData): void => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, artist });
  };

  const handleDeleteClick = (artist: ArtistData): void => {
    setArtistToDelete(artist);
    setConfirmOpen(true);
  };

  const confirmDelete = (): void => {
    if (artistToDelete && onDeleteArtist) {
      onDeleteArtist(artistToDelete);
    }
    setConfirmOpen(false);
    setArtistToDelete(null);
  };

  const handleItemClick = (artist: ArtistData, e: React.MouseEvent<HTMLDivElement>): void => {
    if (isSelectionMode) {
      e.stopPropagation();
      toggleSelection(getMusicItemId(artist), 'artist', artist);
      return;
    }
    onOpenArtist(artist, getCoverTransitionSource(e.currentTarget));
  };

  const renderArtistCard = (artist: ArtistData) => {
    const id = getMusicItemId(artist);
    const isSelected = selectedIds.has(id);

    return (
      <div
        key={id}
        role="presentation"
        className="group relative flex flex-col items-center cursor-pointer min-w-0 select-none"
        onClick={(e) => handleItemClick(artist, e)}
        onContextMenu={(e) => handleContextMenu(e, artist)}
      >
        <SharedCover
          data-transition-cover={`${coverScope}-${id}`}
          layoutId={`${coverScope}-${id}`}
          className="relative w-full aspect-square max-w-42 shrink-0 rounded-full"
        >
          <div
            className={`w-full h-full rounded-full apple-lockup-shadow bg-surface-container overflow-hidden relative z-10 ${isSelected ? 'ring-2 ring-primary' : ''}`}
          >
            <CoverImage
              song={artist.songs[0]}
              src={artist.cover}
              className="w-full h-full object-cover"
              iconClassName="text-5xl opacity-40"
            />

            {!isSelectionMode && (
              <div className="absolute inset-0 bg-[#333333]/30 opacity-0 group-hover:opacity-100 transition-opacity duration-100 ease-in pointer-events-none" />
            )}

            {isSelected && <div className="absolute inset-0 bg-black/25 pointer-events-none" />}
          </div>

          {(isSelectionMode || isSelected) && (
            <div className="absolute top-0 left-0 z-20 transition-opacity duration-200">
              <div
                role="presentation"
                onClick={(e) => {
                  e.stopPropagation();
                  toggleSelection(id, 'artist', artist);
                }}
                className="size-7 rounded-full bg-white/80 dark:bg-black/65 backdrop-blur-md flex items-center justify-center transition-colors shadow-sm"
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
            <div className="absolute inset-0 z-20 pointer-events-none">
              <CardPlayButton
                variant="cover"
                onClick={() => onPlayArtist(artist)}
                className="bottom-[4%]! left-[4.5%]! z-30! invisible group-hover:visible pointer-events-auto"
              />

              <SmartMusicContextMenu
                className="absolute bottom-[4%] right-[4.5%] z-30 invisible group-hover:visible pointer-events-auto"
                variant="cover"
                tooltipText="更多"
                items={artist}
                context="library"
                onPlay={() => onPlayArtist(artist)}
                onShuffle={onShuffleArtist ? () => onShuffleArtist(artist) : undefined}
                onDelete={onDeleteArtist ? () => handleDeleteClick(artist) : undefined}
                onOpen={() => setContextMenu(null)}
                isSelected={isSelected}
                onSelect={() =>
                  isSelectionMode
                    ? toggleSelection(id, 'artist', artist)
                    : toggleSelectionMode({ id, type: 'artist', data: artist })
                }
              >
                <MoreIcon />
              </SmartMusicContextMenu>
            </div>
          )}
        </SharedCover>

        <div className="mt-2.5 text-center w-full">
          <CustomTooltip
            text={artist.name}
            onlyWhenOverflow
            className="inline-block w-fit max-w-full min-w-0 align-top"
          >
            <h3
              className={`text-[13px] leading-[1.35] truncate w-full ${isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal'}`}
            >
              {artist.name}
            </h3>
          </CustomTooltip>
          <p className="mt-[1px] text-[12px] leading-[1.35] text-on-surface-variant truncate">
            {artist.count} 首歌曲
          </p>
        </div>
      </div>
    );
  };

  return (
    <>
      <ConfirmDialog
        isOpen={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        onConfirm={confirmDelete}
        title="删除艺人"
        description={`确定要删除艺人 "${artistToDelete?.name}" 及其所有歌曲吗？此操作将从音乐库中移除，不会删除本地文件。`}
        confirmText="删除"
        type="danger"
      />

      <VirtualizedGrid
        data={artists}
        itemKey={(_index, artist) => getMusicItemId(artist)}
        listClassName="grid content-grid-cover gap-4 pt-3 pb-24"
        itemContent={(_index, artist) => renderArtistCard(artist)}
      />
      {contextMenu && (
        <SmartCursorContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          item={contextMenu.artist}
          context="library"
          onClose={() => setContextMenu(null)}
          onPlay={() => onPlayArtist(contextMenu.artist)}
          onShuffle={onShuffleArtist ? () => onShuffleArtist(contextMenu.artist) : undefined}
          onDelete={onDeleteArtist ? () => handleDeleteClick(contextMenu.artist) : undefined}
        />
      )}
    </>
  );
}
