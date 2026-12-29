import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { IoFolder, IoCheckmarkCircle, IoEllipseOutline, IoTrashOutline } from 'react-icons/io5';
import favoritesCover from '@/assets/favorites-cover.svg';
import { useLoad } from '@/hooks/useLoad';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { libraryService } from '@/services/libraryService';
import { useTranslation } from 'react-i18next';
import type { RecentItem, SongMetadata } from '@/types';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import SmartCursorContextMenu from '@/components/common/SmartCursorContextMenu';
import CoverImage from '@/components/common/CoverImage';
import ArtistPortrait from '@/components/common/ArtistPortrait';
import { StationCard } from '@/features/online-music/OnlineRecommendations';
import OnlineCardMenu from '@/features/online-music/OnlineCardMenu';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import { getRecentOnlineAlbum, recentItemTitle } from '@/utils/recentCollections';
import { savedCoverArt } from '@/features/home/personalCoverArt';
import { useArtistPhoto } from '@/features/library/useArtistPortraits';
import { useHighlightMenu } from '@/features/online-music/useRecommendationActions';
import PlaylistCoverCollage from '@/components/common/PlaylistCoverCollage';
import CardPlayButton from '@/components/common/CardPlayButton';
import SharedCover from '@/components/common/SharedCover';
import type { useRecentPlayback } from '@/features/home/hooks/useRecentPlayback';

type RecentPlayback = ReturnType<typeof useRecentPlayback>;

function RecentStation({
  item,
  playItem,
  selectable,
  isSelectionMode,
  isSelected,
  onToggleSelect,
  onSelect,
  onContextMenu,
}: {
  item: RecentItem;
  playItem: RecentPlayback['playItem'];
  selectable: boolean;
  isSelectionMode: boolean;
  isSelected: boolean;
  onToggleSelect: () => void;
  onSelect: () => void;
  onContextMenu: (e: React.MouseEvent, item: RecentItem) => void;
}) {
  const { menu, setHighlightMenu } = useHighlightMenu({
    onRemove: () => useLibraryStore.getState().removeFromRecent(item.id),
    onSelect: selectable ? onSelect : undefined,
    isSelected,
  });
  const play = () => void playItem(item).catch(console.error);
  const station = item.station!;
  return (
    <>
      <StationCard
        item={{
          key: item.id,
          title: recentItemTitle(item),
          reason: '',
          subtitle: '',
          station: true,
          cover: station.art,
          portraits: station.portraits,
          open: play,
          play,
        }}
        setHighlightMenu={setHighlightMenu}
        selection={
          selectable
            ? { mode: isSelectionMode, selected: isSelected, onToggle: onToggleSelect }
            : undefined
        }
        onContextMenu={isSelectionMode && isSelected ? (e) => onContextMenu(e, item) : undefined}
      />
      {menu}
    </>
  );
}

/** Covers last loaded per playlist, so a reopened page shows them before they load again. */
const playlistCoverPaths = new Map<number, string[]>();
const noCoverPaths: string[] = [];

function PlaylistGridCover({ item }: { item: RecentItem }) {
  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const playlistVersion = useLibraryStore((state) => state.playlistVersion);

  const playlistId = Number.parseInt(item.id.replace('playlist:', ''), 10);
  const [coverPaths, setCoverPaths] = useState(
    () => playlistCoverPaths.get(playlistId) ?? noCoverPaths,
  );
  useLoad(
    Number.isInteger(playlistId) ? `${playlistId}:${libraryVersion}:${playlistVersion}` : null,
    () =>
      libraryService.getPlaylistCoverPaths(
        playlistId,
        useLibraryStore.getState().getPlaylistSettings(playlistId.toString()),
      ),
    (paths) => {
      playlistCoverPaths.set(playlistId, paths);
      setCoverPaths(paths);
    },
  );

  return <PlaylistCoverCollage songs={[]} coverPaths={coverPaths} className="w-full h-full" />;
}

const noSongs: SongMetadata[] = [];

/** An artist played from the library is recorded with a song cover instead of a photo. */
function LibraryArtistCover({ item }: { item: RecentItem }) {
  const { ref, photo } = useArtistPhoto<HTMLDivElement>(item.title, item.songs ?? noSongs);
  return (
    <div ref={ref} className="absolute inset-0">
      <ArtistPortrait src={photo || item.cover_path} />
    </div>
  );
}

function RecentOnlineMenu({
  item,
  playItem,
  source,
}: {
  item: RecentItem;
  source: ReturnType<typeof onlinePlaylistSource>;
  playItem: RecentPlayback['playItem'];
}) {
  const { t } = useTranslation();
  const actions = useSongOperations({ items: [item], context: 'recent' });
  const album = getRecentOnlineAlbum(item);
  if (!album && !source) return null;
  return (
    <OnlineCardMenu
      className="absolute bottom-2.5 right-2.5"
      target={
        album ?? {
          provider: source!.provider,
          playlist: {
            id: source!.id,
            name: item.title,
            cover: item.cover_path ?? '',
            count: item.songCount ?? 0,
            owned: false,
          },
          play: (mode) => {
            if (mode === 'play') void playItem(item).catch(console.error);
            else if (mode === 'add') void actions.handleAddToPlaylist();
            else if (mode === 'queue') void actions.handleAddToQueue().catch(console.error);
            else void actions.handleShufflePlay().catch(console.error);
          },
        }
      }
      extra={{
        id: 'delete-record',
        icon: IoTrashOutline,
        label: t('menu.deleteRecord'),
        onClick: actions.handleDeleteOrRemove,
        variant: 'danger',
      }}
    />
  );
}

/** One recently played item, shared by the home shelf and the full recent history page. */
export default function RecentCard({
  item,
  index,
  playback,
  selectable,
}: {
  item: RecentItem;
  index: number;
  playback: RecentPlayback;
  /** The home shelf shows only part of the history, so selecting there is left to the full page. */
  selectable: boolean;
}) {
  const toggleSelection = useSelectionStore((state) => state.toggleSelection);
  const toggleSelectionMode = useSelectionStore((state) => state.toggleSelectionMode);
  const isSelectionMode = useSelectionStore((state) => selectable && state.isSelectionMode);
  const { handleItemClick, handleContextMenu, playItem } = playback;
  const isSelected = useSelectionStore((state) => selectable && state.selectedIds.has(item.id));
  const savedSource = useLibraryStore((state) =>
    item.id.startsWith('playlist:')
      ? state.userPlaylists?.get(Number(item.id.slice('playlist:'.length)))?.source
      : undefined,
  );
  const source = useMemo(() => {
    const url = item.id.startsWith('online-playlist://') ? URL.parse(item.id) : null;
    return onlinePlaylistSource(
      url ? url.hostname + '/' + decodeURIComponent(url.pathname.slice(1)) : savedSource,
    );
  }, [item.id, savedSource]);
  const onlineCard = !isSelectionMode && (item.id.startsWith('online-album://') || !!source);
  const sharedCover = item.type === 'album' || item.type === 'playlist';
  const Cover = sharedCover ? SharedCover : 'div';
  /** Files and folders have no page of their own: a click plays them. */
  const opensDetail = item.type !== 'file' && item.type !== 'folder';
  const { t } = useTranslation();
  const description =
    item.songCount === undefined
      ? `${item.description}${item.album ? ` · ${item.album}` : ''}`
      : t('common.songCount', { count: item.songCount });
  const coverSong = useMemo<SongMetadata>(
    () => ({
      title: item.title,
      artist: item.artist || '',
      album: '',
      duration: 0,
      path: item.path,
      cover: null,
      cover_path: item.cover_path,
    }),
    [item.title, item.artist, item.path, item.cover_path],
  );

  if (item.station)
    return (
      <div data-history-target={item.id} data-history-position={index}>
        <RecentStation
          item={item}
          playItem={playItem}
          selectable={selectable}
          isSelectionMode={isSelectionMode}
          isSelected={isSelected}
          onToggleSelect={() => toggleSelection(item.id, item.type, item)}
          onSelect={() =>
            isSelectionMode
              ? toggleSelection(item.id, item.type, item)
              : toggleSelectionMode({ id: item.id, type: item.type, data: item })
          }
          onContextMenu={handleContextMenu}
        />
      </div>
    );

  return (
    <div
      data-history-target={item.id}
      data-history-position={index}
      role="presentation"
      className={clsx(
        'group flex flex-col relative select-none min-w-0',
        opensDetail && !isSelectionMode && 'cursor-pointer',
      )}
      onClick={(e) => {
        void handleItemClick(item, e).catch(console.error);
      }}
      data-music-context-target={onlineCard ? true : undefined}
      onContextMenu={onlineCard ? undefined : (e) => handleContextMenu(e, item)}
    >
      <Cover
        data-shelf-cover
        {...(sharedCover && { layoutId: `recent-cover-${item.id}` })}
        className="aspect-square w-full rounded-cover apple-lockup-shadow bg-surface-container overflow-hidden relative flex items-center justify-center"
      >
        {item.type === 'folder' ? (
          <IoFolder className="text-5xl text-primary/75" />
        ) : item.type === 'artist' ? (
          item.id.startsWith('online-artist://') ? (
            <ArtistPortrait src={item.cover_path} />
          ) : (
            <LibraryArtistCover item={item} />
          )
        ) : item.type === 'playlist' ? (
          item.id === 'playlist:favorites' ? (
            <img
              src={favoritesCover}
              alt=""
              loading="eager"
              decoding="sync"
              className="w-full h-full object-cover"
            />
          ) : item.cover_path ? (
            <CoverImage
              src={savedCoverArt(item.cover_path, item.recommendation)}
              className="w-full h-full"
            />
          ) : (
            <PlaylistGridCover item={item} />
          )
        ) : (
          <CoverImage
            song={coverSong}
            className="w-full h-full"
            iconClassName="text-5xl opacity-40"
          />
        )}

        {isSelected && (
          <div className="absolute inset-0 bg-black/30 z-10 transition-opacity duration-150" />
        )}

        {isSelectionMode && (
          <div className="absolute top-2.5 left-2.5 z-20">
            <div
              role="presentation"
              onClick={(e) => {
                e.stopPropagation();
                toggleSelection(item.id, item.type, item);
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
              onClick={() => {
                void playItem(item).catch(console.error);
              }}
              className="bottom-2.5 left-2.5"
            />
            {onlineCard ? (
              <RecentOnlineMenu item={item} source={source} playItem={playItem} />
            ) : (
              <SmartMusicContextMenu
                className="absolute bottom-2.5 right-2.5"
                variant="cover"
                tooltipText={t('player.more')}
                items={item}
                context="recent"
                onPlay={() => {
                  void playItem(item).catch(console.error);
                }}
                isSelected={isSelected}
                hideSelect={!selectable}
                onSelect={() =>
                  isSelectionMode
                    ? toggleSelection(item.id, item.type, item)
                    : toggleSelectionMode({ id: item.id, type: item.type, data: item })
                }
              />
            )}
          </div>
        )}
      </Cover>

      <div className="mt-1.5 flex flex-col min-w-0">
        <span
          className={clsx(
            'block w-fit max-w-full truncate text-[13px] leading-[1.35]',
            isSelected ? 'text-primary font-medium' : 'text-on-surface font-normal',
          )}
        >
          {recentItemTitle(item)}
        </span>
        {description && (
          <span className="mt-px block w-fit max-w-full truncate text-[13px] leading-[1.35] text-on-surface-variant">
            {description}
          </span>
        )}
      </div>
    </div>
  );
}

/** The right-click menu opened from any recent card of the same playback instance. */
export function RecentContextMenu({
  playback,
  selectable,
}: {
  playback: RecentPlayback;
  selectable: boolean;
}) {
  const { contextMenu, setContextMenu } = playback;
  const isSelected = useSelectionStore((state) =>
    contextMenu ? state.selectedIds.has(contextMenu.item.id) : false,
  );
  if (!contextMenu) return null;
  return (
    <SmartCursorContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      item={contextMenu.item}
      context="recent"
      onClose={() => setContextMenu(null)}
      isSelected={isSelected}
      hideSelect={!selectable}
      onSelect={() => {
        const { isSelectionMode, toggleSelection, toggleSelectionMode } =
          useSelectionStore.getState();
        const { id, type } = contextMenu.item;
        if (isSelectionMode) {
          toggleSelection(id, type, contextMenu.item);
        } else {
          toggleSelectionMode({ id, type, data: contextMenu.item });
        }
        setContextMenu(null);
      }}
    />
  );
}
