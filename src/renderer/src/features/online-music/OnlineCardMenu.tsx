import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IoDiscOutline } from 'react-icons/io5';
import MusicContextMenu, { type MusicContextMenuProps } from '@/components/common/MusicContextMenu';
import { CollectionGroups } from '@/features/online-music/LibraryActions';
import {
  playlistLibrarySource,
  usePlaylistLibraryAction,
  useSongLibraryAction,
} from '@/features/online-music/addSongsToLibrary';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { loadOnlinePlaylistTracks } from '@/features/online-music/onlinePlaylistCache';
import { useCollectionActions } from '@/features/online-music/useRecommendationActions';
import type { PlayMode } from '@/features/online-music/OnlineRecommendations';
import type { MusicProvider, OnlinePlaylist, OnlineTrack } from '@/features/online-music/types';
import { onlineDetailSnapshot } from '@/features/online-music/onlineDetailCache';
import { useLoad } from '@/hooks/useLoad';
import type { MenuItemData } from '@/hooks/menu/useSongOperations';
import type { SongMetadata } from '@/types';
import { sortAlbumSongs } from '@/utils/songSort';

type AlbumTarget = { provider: MusicProvider; id: string; name: string; onInteract?: () => void };
type PlaylistTarget = {
  provider: MusicProvider;
  playlist: OnlinePlaylist;
  tracks?: OnlineTrack[];
  play: (mode: PlayMode) => void;
};
export type OnlineCardTarget = AlbumTarget | PlaylistTarget;
type Render = (groups: MenuItemData[][]) => ReactNode;

function AlbumGroups({ target, render }: { target: AlbumTarget; render: Render }) {
  const { provider, id, name, onInteract } = target;
  const { t } = useTranslation();
  const [songs, setSongs] = useState<SongMetadata[] | null>(() => {
    const cached = onlineDetailSnapshot(provider + '/album/' + id + '/')?.album;
    return cached ? sortAlbumSongs(cached.tracks.map(onlineTrackMetadata)) : null;
  });
  useLoad(
    songs ? null : provider + '/' + id,
    () => onlineMusicService.album(provider, id),
    (detail) => setSongs(sortAlbumSongs(detail.tracks.map(onlineTrackMetadata))),
    { onError: () => setSongs([]) },
  );
  const libraryAction = useSongLibraryAction(songs ?? []);
  const act = useCollectionActions();
  if (!songs?.length)
    return render([
      [
        {
          id: 'loading',
          label: songs ? t('errors.loadAlbum') : t('menu.loadingSongs'),
          icon: IoDiscOutline,
          disabled: true,
          onClick: () => {},
        },
      ],
    ]);
  const play = (mode: PlayMode) => {
    onInteract?.();
    act(songs, { type: 'online_album', name, id: provider + '/' + id }, mode);
  };
  return (
    <CollectionGroups
      type="album"
      name={name}
      songs={songs}
      libraryAction={libraryAction}
      onPlay={() => play('play')}
      onShuffle={() => play('shuffle')}
      onQueue={() => play('queue')}
      onAddToPlaylist={() => play('add')}
      render={render}
    />
  );
}

function PlaylistGroups({ target, render }: { target: PlaylistTarget; render: Render }) {
  const { provider, playlist, tracks, play } = target;
  const source = playlistLibrarySource(provider, playlist.id, tracks?.map(onlineTrackMetadata));
  const action = usePlaylistLibraryAction(playlist.name, playlist.cover, source, async () =>
    (tracks ?? (await loadOnlinePlaylistTracks(provider, playlist).all)).map(onlineTrackMetadata),
  );
  return (
    <CollectionGroups
      type="playlist"
      name={playlist.name}
      songs={[]}
      {...action}
      onPlay={() => play('play')}
      onShuffle={() => play('shuffle')}
      onQueue={() => play('queue')}
      onAddToPlaylist={() => play('add')}
      render={render}
    />
  );
}

export default function OnlineCardMenu({
  target,
  extra,
  ...props
}: {
  target: OnlineCardTarget;
  extra?: MenuItemData;
} & Pick<MusicContextMenuProps, 'className' | 'buttonClassName' | 'variant'>) {
  const { t } = useTranslation();
  return (
    <MusicContextMenu
      variant="cover"
      tooltipText={t('player.more')}
      {...props}
      renderGroups={(render) => {
        const display: Render = (groups) => render(extra ? [...groups, [extra]] : groups);
        return 'playlist' in target ? (
          <PlaylistGroups target={target} render={display} />
        ) : (
          <AlbumGroups key={target.provider + '/' + target.id} target={target} render={display} />
        );
      }}
    />
  );
}
