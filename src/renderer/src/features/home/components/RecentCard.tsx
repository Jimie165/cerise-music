import LocalAlbumCardMenu, {
  LocalArtistCardMenu,
} from '@/features/library/components/LocalAlbumCardMenu';
import { updatePlaylistDetails } from '@/features/playlists/updatePlaylistDetails';
import EditPlaylistDialog from '@/features/playlists/dialogs/EditPlaylistDialog';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import { CollectionGroups } from '@/features/online-music/LibraryActions';
import { recommendationKey } from '@/utils/recommendation';
import type { PlayMode } from '@/features/online-music/OnlineRecommendations';
import { useMemo, useState } from 'react';
import clsx from 'clsx';
import { IoFolder, IoTrashOutline } from 'react-icons/io5';
import favoritesCover from '@/assets/favorites-cover.svg';
import { useLoad } from '@/hooks/useLoad';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { selectedCoverClassName, type useItemSelection } from '@/hooks/useItemSelection';
import { libraryService } from '@/services/libraryService';
import { useTranslation } from 'react-i18next';
import type { Playlist, RecentItem, SongMetadata } from '@/types';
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
  isSelected,
}: {
  item: RecentItem;
  playItem: RecentPlayback['playItem'];
  isSelected: boolean;
}) {
  const { menu, setHighlightMenu } = useHighlightMenu({
    onRemove: () => useLibraryStore.getState().removeFromRecent(item.id),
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
        selected={isSelected}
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

function RecentCollectionMenu({
  item,
  playItem,
  playlist,
  source,
}: {
  item: RecentItem;
  playlist?: Playlist;
  source: ReturnType<typeof onlinePlaylistSource>;
  playItem: RecentPlayback['playItem'];
}) {
  const { t } = useTranslation();
  const actions = useSongOperations({ items: [item], context: 'recent' });
  const album = getRecentOnlineAlbum(item);
  const [editing, setEditing] = useState(false);

  const className = 'absolute bottom-2.5 right-2.5';
  const extra = {
    id: 'delete-record',
    icon: IoTrashOutline,
    label: t('menu.deleteRecord'),
    onClick: actions.handleDeleteOrRemove,
    variant: 'danger' as const,
  };
  const play = (mode: PlayMode) => {
    if (mode === 'play') void playItem(item).catch(console.error);
    else if (mode === 'add') void actions.handleAddToPlaylist();
    else if (mode === 'queue') void actions.handleAddToQueue().catch(console.error);
    else void actions.handleShufflePlay().catch(console.error);
  };
  if (album) return <OnlineCardMenu className={className} target={album} extra={extra} />;
  if (item.type === 'album')
    return (
      <LocalAlbumCardMenu
        className={className}
        name={item.title}
        artist={item.artist}
        onPlay={() => play('play')}
        extra={extra}
      />
    );
  if (item.type === 'artist')
    return (
      <LocalArtistCardMenu
        className={className}
        name={item.title}
        onPlay={() => play('play')}
        onShuffle={() => play('shuffle')}
        extra={extra}
      />
    );
  const name = recentItemTitle(item);
  if (source)
    return (
      <OnlineCardMenu
        className={className}
        extra={extra}
        target={{
          provider: source.provider,
          playlist: {
            id: source.id,
            name,
            cover: item.cover_path ?? '',
            count: item.songCount ?? 0,
            owned: false,
          },
          play,
        }}
      />
    );
  if (item.songs?.length)
    return (
      <OnlineCardMenu
        className={className}
        extra={extra}
        target={{
          id: item.recommendation ? recommendationKey(item.recommendation) : item.id,
          name,
          cover: savedCoverArt(item.cover_path, item.recommendation) ?? undefined,
          songs: item.songs,
          play,
        }}
      />
    );
  return (
    <>
      <MusicContextMenu
        className={className}
        variant="cover"
        tooltipText={t('player.more')}
        renderGroups={(render) => (
          <CollectionGroups
            type="playlist"
            name={name}
            songs={[]}
            savedPlaylist={playlist}
            onEdit={playlist ? () => setEditing(true) : undefined}
            onPlay={() => play('play')}
            onShuffle={() => play('shuffle')}
            onQueue={() => play('queue')}
            onAddToPlaylist={() => play('add')}
            render={(groups) => render([...groups, [extra]])}
          />
        )}
      />
      {playlist && editing && (
        <EditPlaylistDialog
          isOpen
          onClose={() => setEditing(false)}
          initialName={playlist.name}
          initialDescription={playlist.description ?? ''}
          initialCover={playlist.cover_path ?? undefined}
          onConfirm={(...args) => updatePlaylistDetails(playlist, ...args)}
        />
      )}
    </>
  );
}

/** One recently played item, shared by the home shelf and the full recent history page. */
export default function RecentCard({
  item,
  index,
  playback,
  getCardHandlers,
}: {
  item: RecentItem;
  index: number;
  playback: RecentPlayback;
  /** The home shelf shows only part of the history, so selecting there is left to the full page. */
  getCardHandlers?: ReturnType<typeof useItemSelection>['getCardHandlers'];
}) {
  const { handleItemClick, handleContextMenu, playItem } = playback;
  const isSelected = useSelectionStore(
    (state) => !!getCardHandlers && state.selectedItems.has(item.id),
  );
  const selectionHandlers = getCardHandlers?.(item.id, (e) => handleContextMenu(e, item));
  const playlist = useLibraryStore((state) =>
    item.id.startsWith('playlist:')
      ? state.userPlaylists?.get(Number(item.id.slice('playlist:'.length)))
      : undefined,
  );
  const source = useMemo(() => {
    const url = item.id.startsWith('online-playlist://') ? URL.parse(item.id) : null;
    return onlinePlaylistSource(
      url ? url.hostname + '/' + decodeURIComponent(url.pathname.slice(1)) : playlist?.source,
    );
  }, [item.id, playlist?.source]);
  const sharedCover = item.type === 'album' || item.type === 'playlist';
  const localArtist = item.type === 'artist' && !item.id.startsWith('online-artist://');
  const collectionCard = sharedCover || localArtist;
  const Cover = sharedCover ? SharedCover : 'div';
  /** Files and folders have no page of their own: a click plays them. */
  const opensDetail = item.type !== 'file' && item.type !== 'folder';
  const { t } = useTranslation();
  const savedCount = useLibraryStore((state) =>
    item.id === 'playlist:favorites' && state.favoritesLoaded
      ? state.favoriteSet.size
      : playlist?.song_count,
  );
  // The library knows the current count of its playlists; the history only the one last played.
  const songCount = savedCount ?? item.songCount;
  const description =
    songCount === undefined
      ? `${item.description}${item.album ? ` · ${item.album}` : ''}`
      : t('common.songCount', { count: songCount });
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
      <div
        data-history-target={item.id}
        data-history-position={index}
        className="select-none"
        {...selectionHandlers}
      >
        <RecentStation item={item} playItem={playItem} isSelected={isSelected} />
      </div>
    );

  return (
    <div
      data-history-target={item.id}
      data-history-position={index}
      role="presentation"
      className={clsx(
        'group flex flex-col relative select-none min-w-0',
        opensDetail && 'cursor-pointer',
      )}
      {...selectionHandlers}
      onClick={(e) => {
        void handleItemClick(item, e).catch(console.error);
      }}
      data-music-context-target={collectionCard ? true : undefined}
      onContextMenu={collectionCard ? undefined : (e) => handleContextMenu(e, item)}
    >
      <Cover
        data-shelf-cover
        {...(sharedCover && { layoutId: `recent-cover-${item.id}` })}
        className={clsx(
          'aspect-square w-full rounded-cover apple-lockup-shadow bg-surface-container overflow-hidden relative flex items-center justify-center',
          isSelected && selectedCoverClassName,
        )}
      >
        {item.type === 'folder' ? (
          <IoFolder className="text-5xl text-primary/75" />
        ) : item.type === 'artist' ? (
          localArtist ? (
            <LibraryArtistCover item={item} />
          ) : (
            <ArtistPortrait src={item.cover_path} />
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

        <div className="cover-reveal absolute inset-0 group-hover:reveal-cover-actions">
          <CardPlayButton
            variant="cover"
            onClick={() => {
              void playItem(item).catch(console.error);
            }}
            className="bottom-2.5 left-2.5"
          />
          {collectionCard ? (
            <RecentCollectionMenu
              playlist={playlist}
              item={item}
              source={source}
              playItem={playItem}
            />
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
            />
          )}
        </div>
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
export function RecentContextMenu({ playback }: { playback: RecentPlayback }) {
  const { contextMenu, setContextMenu } = playback;
  const isBatch = useSelectionStore((state) => state.selectedItems.size > 1);
  if (!contextMenu) return null;
  return (
    <SmartCursorContextMenu
      x={contextMenu.x}
      y={contextMenu.y}
      item={contextMenu.item}
      context="recent"
      onPlay={
        isBatch ? undefined : () => void playback.playItem(contextMenu.item).catch(console.error)
      }
      onClose={() => setContextMenu(null)}
    />
  );
}
