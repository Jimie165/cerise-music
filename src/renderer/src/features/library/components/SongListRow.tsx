import OnlineArtistLinks from '@/features/online-music/OnlineArtistLinks';
import { openOnlineTrackDetail } from '@/features/online-music/onlineNavigation';
import React from 'react';
import { MdFavorite, MdFavoriteBorder } from 'react-icons/md';
import clsx from 'clsx';

import type { SongMetadata } from '@/types';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import type { MusicMenuContext } from '@/hooks/menu/useSongOperations';
import CustomTooltip from '@/components/common/CustomTooltip';
import { getMusicItemId } from '@/utils/musicItemUtils';
import { usePlayerStore } from '@/store/usePlayerStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';

function SongListRowImpl({
  index,
  isLast: _isLast,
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
  const { togglePlayback } = usePlaybackActions();
  const hasOnlineArtistLinks = Boolean(song.online?.artists?.length && !isSelectionMode);

  return (
    <div
      key={id || index}
      role="presentation"
      onDoubleClick={() => {
        if (!isSelectionMode) {
          const { metadata } = usePlayerStore.getState();
          const isCurrent =
            metadata &&
            ((song.id !== undefined && song.id === metadata.id) || song.path === metadata.path);
          if (isCurrent && !song.online) {
            void togglePlayback();
          } else {
            onPlay(song, index);
          }
        }
      }}
      onClick={(e) => onRowClick(e, song)}
      onContextMenu={(e) => onContextMenu(e, song, index)}
      style={gridStyle}
      className={clsx(
        'group isolate grid items-center relative before:absolute before:inset-y-0 before:-z-10 before:pointer-events-none before:transition-colors before:duration-100',
        hideCover ? 'h-[46px]' : 'h-[54px]',
        'before:right-0',
        showFavoriteColumn ? 'before:left-6' : 'before:left-0',
        gridGapClass,
        rowPaddingClass,
        selected
          ? 'before:bg-primary/14'
          : [
              index % 2 === 0 && 'before:bg-black/[0.025] dark:before:bg-white/[0.03]',
              'hover:before:bg-black/[0.06] dark:hover:before:bg-white/[0.06] active:before:bg-black/[0.09] dark:active:before:bg-white/[0.09]',
            ],
        (!selected || !previousSelected) && 'before:rounded-t-[7px]',
        (!selected || !nextSelected) && 'before:rounded-b-[7px]',
        'cursor-default text-[13px]',
      )}
    >
      {showFavoriteColumn && (
        <div className="flex items-center justify-center">
          {!song.online && (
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
                  <MdFavorite className="text-[14px]" />
                ) : (
                  <MdFavoriteBorder className="text-[14px]" />
                )}
              </button>
            </CustomTooltip>
          )}
        </div>
      )}

      <div className="flex items-center gap-3 overflow-hidden">
        {!hideCover && (
          <div className="size-10 rounded-[5px] shrink-0 bg-surface-container overflow-hidden shadow-[0_1px_3px_rgba(0,0,0,0.1)] ring-1 ring-black/[0.08] dark:ring-white/[0.08] relative group/cover cursor-pointer">
            <SongCoverOverlay
              song={song}
              className="w-full h-full"
              onPlay={() => onPlay(song, index, { restartIfCurrent: true })}
              restartOnPlay
            />
          </div>
        )}
        {hideCover && (
          <SongCoverOverlay
            song={song}
            className="w-7 h-7"
            trackNumber={song.track_number || index + 1}
            onPlay={() => onPlay(song, index, { restartIfCurrent: true })}
            restartOnPlay
          />
        )}
        <div className="min-w-0 pr-4">
          <span className="block truncate font-normal text-on-surface">{song.title}</span>
          {showArtistUnderTitle && song.artist && (
            <div className="truncate text-[12px] leading-4 text-on-surface-variant">
              {song.online?.artists?.length && !isSelectionMode ? (
                <OnlineArtistLinks artists={song.online.artists} provider={song.online.provider} />
              ) : onOpenArtist && !isSelectionMode ? (
                <button
                  type="button"
                  className="cursor-pointer text-left transition-colors hover:text-primary"
                  onClick={(event) => {
                    event.stopPropagation();
                    onOpenArtist(song.artist);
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
            'truncate transition-colors',
            selected ? 'text-on-surface' : 'text-on-surface-variant',
            !hasOnlineArtistLinks &&
              !isSelectionMode &&
              (onOpenArtist || song.online) &&
              song.artist &&
              'hover:text-primary cursor-pointer',
          )}
          onClick={(e) => {
            if (e.detail !== 1) return;
            if (isSelectionMode) return;
            if (hasOnlineArtistLinks) return;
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
            <OnlineArtistLinks artists={song.online.artists} provider={song.online.provider} />
          ) : (
            song.artist
          )}
        </div>
      )}

      {!effectiveHideAlbum && (
        <div
          role="presentation"
          className={clsx(
            'truncate transition-colors',
            selected ? 'text-on-surface' : 'text-on-surface-variant',
            !isSelectionMode &&
              (onOpenAlbum || song.online?.album_id) &&
              song.album &&
              'hover:text-primary cursor-pointer',
          )}
          onClick={(e) => {
            if (e.detail !== 1) return;
            if (isSelectionMode) return;
            if (song.online?.album_id) {
              e.stopPropagation();
              void openOnlineTrackDetail(song.online, 'album');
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
          'text-right pr-2 text-[12px] font-variant-numeric transition-colors group-hover:text-on-surface',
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
