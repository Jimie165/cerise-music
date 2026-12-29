import { useTranslation } from 'react-i18next';
import { CollectionGroups } from '@/features/online-music/LibraryActions';
import { onlinePlaylistSource } from '@/features/playlists/playlistSorting';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import type { Playlist } from '@/types';
type PlaylistContextMenu = { x: number; y: number; playlist: Playlist } | null;
type FavoritesContextMenu = { x: number; y: number } | null;

export function FavoritesCardMenu({
  count,
  handlePlayFavorites,
  handleAddFavorites,
  setFavoritesContextMenu,
  setContextMenu,
  onSelect,
}: {
  count: number;
  onSelect: () => void;
  handlePlayFavorites: (shuffle?: boolean) => void;
  handleAddFavorites: (target: 'queue' | 'playlist') => Promise<void>;
  setFavoritesContextMenu: (value: FavoritesContextMenu) => void;
  setContextMenu: (value: PlaylistContextMenu) => void;
}) {
  const { t } = useTranslation();
  return (
    <MusicContextMenu
      className="absolute bottom-3 right-3"
      variant="cover"
      tooltipText={t('player.more')}
      renderGroups={(render) => (
        <CollectionGroups
          type="playlist"
          name={t('common.favoriteSongs')}
          songs={[]}
          disabled={!count}
          onPlay={() => handlePlayFavorites()}
          onShuffle={() => handlePlayFavorites(true)}
          onQueue={() => void handleAddFavorites('queue')}
          onAddToPlaylist={() => void handleAddFavorites('playlist')}
          onSelect={onSelect}
          render={render}
        />
      )}
      onOpen={() => {
        setFavoritesContextMenu(null);
        setContextMenu(null);
      }}
    />
  );
}

export function PlaylistCardMenu({
  pl,
  handlePlayPlaylist,
  handleAddToQueue,
  setEditPlaylist,
  setContextMenu,
  setFavoritesContextMenu,
  onSelect,
}: {
  pl: Playlist;
  onSelect: () => void;
  handlePlayPlaylist: (pl: Playlist, shuffle?: boolean) => Promise<void>;
  handleAddToQueue: (pl: Playlist) => Promise<void>;
  setEditPlaylist: (pl: Playlist) => void;
  setContextMenu: (v: PlaylistContextMenu) => void;
  setFavoritesContextMenu: (v: FavoritesContextMenu) => void;
}) {
  const { t } = useTranslation();
  return (
    <MusicContextMenu
      className="absolute bottom-3 right-3"
      variant="cover"
      tooltipText={t('player.more')}
      renderGroups={(render) => (
        <CollectionGroups
          type="playlist"
          name={pl.name}
          songs={[]}
          savedPlaylist={pl}
          onEdit={onlinePlaylistSource(pl.source) ? undefined : () => setEditPlaylist(pl)}
          onPlay={() => void handlePlayPlaylist(pl).catch(console.error)}
          onShuffle={() => void handlePlayPlaylist(pl, true).catch(console.error)}
          onQueue={() => void handleAddToQueue(pl).catch(console.error)}
          onSelect={onSelect}
          render={render}
        />
      )}
      onOpen={() => {
        setContextMenu(null);
        setFavoritesContextMenu(null);
      }}
    />
  );
}
