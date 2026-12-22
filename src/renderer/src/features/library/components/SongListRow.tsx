import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import { canOpenSongAlbum, canOpenSongArtist } from '@/utils/musicItemUtils';
import { openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import { getLoadedCoverPreview } from '@/utils/viewTransition';
import React from 'react';
import { IoStar, IoStarOutline } from 'react-icons/io5';
import clsx from 'clsx';

import type { SongMetadata } from '@/types';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import type { MusicMenuContext } from '@/hooks/menu/useSongOperations';
import CustomTooltip from '@/components/common/CustomTooltip';
import { getMusicItemId } from '@/utils/musicItemUtils';

function SongListRowImpl({
  index,
  isLast,
  song,
  gridStyle,
  gridGapClass,
  rowPaddingClass,
  isSelectionMode,
  selected,
  previousSelected = false,
  nextSelected = false,
  isFav,
  showFavoriteColumn,
  hideCover,
  hideArtist,
  showArtistUnderTitle,
  effectiveHideAlbum,
  context,
  enableDelete,
  onDelete,
  onPlay,
  formatDuration,
  toggleFavorite,
  onOpenArtist,
  onOpenAlbum,
  onContextMenu,
  onRowClick,
  onSelect,
}: {
  index: number;
  isLast: boolean;
  song: SongMetadata;
  gridStyle: React.CSSProperties;
  gridGapClass: string;
  rowPaddingClass: string;
  isSelectionMode: boolean;
  selected: boolean;
  previousSelected?: boolean;
  nextSelected?: boolean;
  isFav: boolean;
  showFavoriteColumn: boolean;
  hideCover: boolean;
  hideArtist: boolean;
  showArtistUnderTitle: boolean;
  effectiveHideAlbum: boolean;
  context: MusicMenuContext;
  enableDelete: boolean;
  onDelete?: (song: SongMetadata) => void;
  onPlay: (song: SongMetadata, index: number, options?: { restartIfCurrent?: boolean }) => void;
  formatDuration: (sec: number) => string;
  toggleFavorite: (song: SongMetadata) => void;
  onOpenArtist?: (artist: string) => void;
  onOpenAlbum?: (album: string) => void;
  onContextMenu: (e: React.MouseEvent, song: SongMetadata, index: number) => void;
  onRowClick: (e: React.MouseEvent, song: SongMetadata) => void;
  onSelect: (song: SongMetadata) => void;
}) {
  const id = getMusicItemId(song);
  const hasOnlineArtistLinks = Boolean(song.online?.artists?.length && !isSelectionMode);
  // Songs without artist / album info have no page to open, so their names are plain text.
  const artistLinked =
    !isSelectionMode && Boolean(onOpenArtist || song.online) && canOpenSongArtist(song);
  const albumLinked =
    !isSelectionMode && Boolean(onOpenAlbum || song.online) && canOpenSongAlbum(song);

  return (
    <div
      data-history-target={song.path}
      data-history-position={index}
      key={id || index}
      role="presentation"
      onDoubleClick={() => {
        if (!isSelectionMode) onPlay(song, index, { restartIfCurrent: true });
      }}
      onClick={(e) => onRowClick(e, song)}
      onContextMenu={(e) => onContextMenu(e, song, index)}
      style={gridStyle}
      className={clsx(
        'group isolate grid items-center relative before:absolute before:inset-y-0 before:-z-10 before:pointer-events-none before:transition-colors before:duration-150 after:absolute after:bottom-0 after:right-2 after:border-b after:border-outline-variant/40 after:pointer-events-none after:transition-opacity after:duration-150 hover:after:opacity-0',
        'h-13.5',
        'before:right-0',
        showFavoriteColumn ? 'before:left-6' : 'before:left-0',
        isLast
          ? showFavoriteColumn
            ? 'after:left-8'
            : 'after:left-2'
          : hideCover
            ? showFavoriteColumn
              ? 'after:left-18'
              : 'after:left-12'
            : showFavoriteColumn
              ? 'after:left-22'
              : 'after:left-16',
        gridGapClass,
        rowPaddingClass,
        selected
          ? 'before:bg-on-surface/12 base-theme:before:bg-secondary-container after:opacity-0'
          : 'hover:before:bg-on-surface/8 active:before:bg-on-surface/10',
        (!selected || !previousSelected) && 'before:rounded-t-xl',
        (!selected || !nextSelected) && 'before:rounded-b-xl',
        'cursor-default text-[14px]',
      )}
    >
      {showFavoriteColumn && (
        // Same position as the star in local playlists (SongListItem).
        <div className="flex items-center justify-center">
          <CustomTooltip text={isFav ? '取消喜爱' : '喜爱'} placement="top">
            <button
              onClick={(e) => {
                e.stopPropagation();
                toggleFavorite(song);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
              }}
              className={clsx(
                'flex items-center justify-center size-5 rounded-full transition-all active:scale-95',
                isFav
                  ? 'text-primary hover:bg-primary/10 opacity-100'
                  : 'text-on-surface-variant hover:text-primary hover:bg-on-surface/8 opacity-0 group-hover:opacity-100',
              )}
            >
              {isFav ? (
                <IoStar className="text-[11px]" />
              ) : (
                <IoStarOutline className="text-[11px]" />
              )}
            </button>
          </CustomTooltip>
        </div>
      )}

      <div className="flex items-center gap-3 overflow-hidden">
        {!hideCover && (
          <div className="w-11 h-11 rounded-cover-sm shrink-0 bg-neutral-200 dark:bg-neutral-800 overflow-hidden shadow-sm border border-neutral-200/10 relative group/cover cursor-pointer">
            <SongCoverOverlay
              song={song}
              className="w-full h-full"
              onPlay={() => onPlay(song, index, { restartIfCurrent: true })}
            />
          </div>
        )}
        {hideCover && (
          <SongCoverOverlay
            song={song}
            className="w-7 h-7"
            trackNumber={song.track_number || index + 1}
            onPlay={() => onPlay(song, index, { restartIfCurrent: true })}
          />
        )}
        <div className={clsx('min-w-0 flex-1', (!hideArtist || !effectiveHideAlbum) && 'pe-2')}>
          <span className="block truncate font-medium text-on-surface">{song.title}</span>
          {showArtistUnderTitle && song.artist && (
            <div className="truncate text-[12px] leading-4 text-on-surface-variant">
              {song.online?.artists?.length && !isSelectionMode ? (
                <OnlineArtistLinks
                  artists={song.online.artists}
                  provider={song.online.provider}
                  linkClassName="max-w-full truncate align-bottom hover:text-primary"
                />
              ) : artistLinked ? (
                <button
                  type="button"
                  className="max-w-full truncate align-bottom cursor-pointer text-left transition-colors hover:text-primary"
                  onClick={(event) => {
                    event.stopPropagation();
                    if (song.online) void openOnlineTrackDetail(song.online, 'artist');
                    else onOpenArtist?.(song.artist);
                  }}
                  onDoubleClick={(event) => event.stopPropagation()}
                >
                  {song.artist}
                </button>
              ) : (
                song.artist
              )}
            </div>
          )}
        </div>
      </div>

      {!hideArtist && (
        <div
          role="presentation"
          className={clsx(
            'truncate text-on-surface transition-colors',
            !effectiveHideAlbum && 'pe-2',
            !hasOnlineArtistLinks && artistLinked && 'hover:text-primary cursor-pointer',
          )}
          onClick={(e) => {
            if (e.detail !== 1) return;
            if (hasOnlineArtistLinks || !artistLinked) return;
            if (song.online && !song.online.artists?.length) {
              e.stopPropagation();
              void openOnlineTrackDetail(song.online, 'artist');
            } else if (onOpenArtist && song.artist) {
              e.stopPropagation();
              onOpenArtist(song.artist);
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
        >
          {song.online?.artists?.length && !isSelectionMode ? (
            <OnlineArtistLinks
              artists={song.online.artists}
              provider={song.online.provider}
              linkClassName="max-w-full truncate align-bottom hover:text-primary"
            />
          ) : (
            song.artist
          )}
        </div>
      )}

      {!effectiveHideAlbum && (
        <div
          role="presentation"
          className={clsx(
            'truncate text-on-surface transition-colors',
            albumLinked && 'hover:text-primary cursor-pointer',
          )}
          onClick={(e) => {
            if (e.detail !== 1) return;
            if (!albumLinked) return;
            if (song.online) {
              e.stopPropagation();
              const coverPreview = getLoadedCoverPreview(
                e.currentTarget.closest<HTMLElement>('[data-history-target]'),
              );
              void openOnlineTrackDetail(song.online, 'album', undefined, coverPreview);
            } else if (onOpenAlbum && song.album) {
              e.stopPropagation();
              onOpenAlbum(song.album);
            }
          }}
          onDoubleClick={(e) => {
            e.stopPropagation();
            e.preventDefault();
          }}
        >
          {song.album}
        </div>
      )}

      <div
        className={clsx(
          'ps-2 text-start text-[12px] tabular-nums transition-colors group-hover:text-on-surface',
          selected ? 'text-on-surface' : 'text-on-surface-variant',
        )}
      >
        {formatDuration(song.duration)}
      </div>

      <div
        role="presentation"
        className="flex items-center justify-end gap-2"
        onDoubleClick={(e) => e.stopPropagation()}
        onClick={(e) => e.stopPropagation()}
      >
        <SmartMusicContextMenu
          items={song}
          context={context}
          variant="clean"
          buttonClassName="w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!"
          onPlay={() => onPlay(song, index, { restartIfCurrent: true })}
          onDelete={enableDelete && onDelete ? () => onDelete(song) : undefined}
          isSelected={selected}
          onSelect={() => onSelect(song)}
        />
      </div>
    </div>
  );
}

export const SongListRow = React.memo(SongListRowImpl);
