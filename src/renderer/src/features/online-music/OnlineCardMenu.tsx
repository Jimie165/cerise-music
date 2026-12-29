import { useMemo, useState, type ReactNode } from 'react';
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
import {
  isOnlineDetailTarget,
  openOnlineAlbum,
  openOnlineDetail,
} from '@/features/online-music/onlineNavigation';
import { useNavigationStore } from '@/store/useNavigationStore';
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
type PersonalTarget = {
  songs: SongMetadata[];
  name: string;
  cover?: string;
  id: string;
  play: (mode: PlayMode) => void;
};
export type OnlineCardTarget = AlbumTarget | PlaylistTarget | PersonalTarget;
type Render = (groups: MenuItemData[][]) => ReactNode;

function AlbumGroups({
  target,
  onSelect,
  render,
}: {
  target: AlbumTarget;
  onSelect?: () => void;
  render: Render;
}) {
  const { provider, id, name, onInteract } = target;
  const { t } = useTranslation();
  const [detail, setDetail] = useState(
    () => onlineDetailSnapshot(provider + '/album/' + id + '/')?.album,
  );
  const [failed, setFailed] = useState(false);
  useLoad(
    detail ? null : provider + '/' + id,
    () => onlineMusicService.album(provider, id),
    setDetail,
    { onError: () => setFailed(true) },
  );
  const songs = useMemo(
    () => detail && sortAlbumSongs(detail.tracks.map(onlineTrackMetadata)),
    [detail],
  );
  const artist = detail?.album.artists.find((item) => item.id);
  const onArtistPage = useNavigationStore(({ activeOverlay }) => {
    const page = activeOverlay?.type === 'online_artist_detail' ? activeOverlay.data : undefined;
    return isOnlineDetailTarget(page) && page.provider === provider && page.id === artist?.id;
  });
  const libraryAction = useSongLibraryAction(songs ?? []);
  const act = useCollectionActions();
  if (!detail || !songs?.length)
    return render([
      [
        {
          id: 'loading',
          label: songs || failed ? t('errors.loadAlbum') : t('menu.loadingSongs'),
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
      onShowAlbum={() => {
        onInteract?.();
        openOnlineAlbum(provider, detail.album);
      }}
      onShowArtist={
        artist && !onArtistPage
          ? () => openOnlineDetail('artist', { provider, ...artist })
          : undefined
      }
      onSelect={onSelect}
      render={render}
    />
  );
}

function PlaylistGroups({
  target,
  onSelect,
  render,
}: {
  target: PlaylistTarget | PersonalTarget;
  onSelect?: () => void;
  render: Render;
}) {
  const { play } = target;
  const local = 'songs' in target;
  const { name, cover, id } = local ? target : target.playlist;
  const source = local
    ? playlistLibrarySource(undefined, id, target.songs)
    : playlistLibrarySource(target.provider, id, target.tracks?.map(onlineTrackMetadata));
  const action = usePlaylistLibraryAction(name, cover, source, async () =>
    local
      ? target.songs
      : (
          target.tracks ?? (await loadOnlinePlaylistTracks(target.provider, target.playlist).all)
        ).map(onlineTrackMetadata),
  );
  return (
    <CollectionGroups
      type="playlist"
      name={name}
      songs={[]}
      {...action}
      onPlay={() => play('play')}
      onShuffle={() => play('shuffle')}
      onQueue={() => play('queue')}
      onAddToPlaylist={() => play('add')}
      onSelect={onSelect}
      render={render}
    />
  );
}

export default function OnlineCardMenu({
  target,
  onSelect,
  extra,
  ...props
}: {
  target: OnlineCardTarget;
  onSelect?: () => void;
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
        return 'playlist' in target || 'songs' in target ? (
          <PlaylistGroups target={target} onSelect={onSelect} render={display} />
        ) : (
          <AlbumGroups
            key={target.provider + '/' + target.id}
            target={target}
            onSelect={onSelect}
            render={display}
          />
        );
      }}
    />
  );
}
