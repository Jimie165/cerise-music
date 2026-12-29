import { useMemo, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  IoAdd,
  IoCheckmark,
  IoAlbumsOutline,
  IoEllipseOutline,
  IoPencil,
  IoMicOutline,
  IoPlay,
  IoRefresh,
  IoTrashOutline,
} from 'react-icons/io5';
import CustomTooltip from '@/components/common/CustomTooltip';
import { detailActionButtonClassName } from '@/components/common/DetailHeader';
import LoadingRing from '@/components/common/LoadingRing';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useSongOperations, type MenuItemData } from '@/hooks/menu/useSongOperations';
import {
  AddToLibraryIcon,
  AddToPlaylistIcon,
  AddToQueueIcon,
} from '@/components/common/PlaylistActionIcons';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import type { Playlist, SongMetadata } from '@/types';
import { albumRecentItem } from '@/utils/musicItemUtils';
import type { QueueContext } from '@/utils/historyContext';
import type { useLibraryAction } from '@/features/online-music/addSongsToLibrary';
import { useCollectionActions } from '@/features/online-music/useRecommendationActions';

type LibraryAction = ReturnType<typeof useLibraryAction>;

export function LibraryButton({ saved, disabled, adding, onClick }: LibraryAction) {
  const { t } = useTranslation();
  const label = t(saved ? 'menu.addedToLibrary' : 'menu.addToLibrary');
  const Icon = saved ? IoCheckmark : IoAdd;
  return (
    <CustomTooltip text={label}>
      <button
        type="button"
        aria-label={label}
        aria-busy={adding}
        disabled={disabled}
        onClick={onClick}
        className={
          detailActionButtonClassName + (saved ? ' disabled:opacity-100! text-primary!' : '')
        }
      >
        {adding ? (
          <LoadingRing className="size-4" />
        ) : (
          <Icon className="text-xl [&_path]:stroke-44" aria-hidden="true" />
        )}
      </button>
    </CustomTooltip>
  );
}

interface CollectionOptions {
  songs: SongMetadata[];
  type: 'album' | 'playlist';
  savedPlaylist?: Playlist;
  disabled?: boolean;
  libraryAction?: LibraryAction;
  onPlay: () => void;
  onShuffle: () => void;
  onEdit?: () => void;
  onDeleted?: () => void;
  /** Loads the songs, or what is missing of them, again. Only on the detail page. */
  refresh?: Pick<MenuItemData, 'label' | 'disabled' | 'onClick'>;
  /** Left out on the album's own page. */
  onShowAlbum?: () => void;
  /** Left out on the artist's own page. */
  onShowArtist?: () => void;
  /** Only cards can be selected, so detail pages leave it out. */
  onSelect?: () => void;
}

export function CollectionGroups({
  songs,
  type,
  savedPlaylist,
  disabled,
  libraryAction,
  onPlay,
  onShuffle,
  onEdit,
  onDeleted,
  refresh,
  onShowAlbum,
  onShowArtist,
  onSelect,
  name,
  onAddToPlaylist,
  onQueue,
  render,
}: CollectionOptions & {
  name: string;
  onAddToPlaylist?: () => void;
  onQueue: () => void;
  render: (groups: MenuItemData[][]) => ReactNode;
}) {
  const { t } = useTranslation();
  const libraryIds = useLibraryStore((state) => (type === 'album' ? state.onlineLibraryIds : null));
  const savedSongs = useMemo(
    () => (libraryIds ? songs.filter((song) => libraryIds.has(song.path!)) : []),
    [libraryIds, songs],
  );
  const { handleDeleteOrRemove, handleAddToPlaylist } = useSongOperations({
    items: savedPlaylist
      ? [savedPlaylist]
      : savedSongs.length
        ? [
            {
              ...albumRecentItem(name, savedSongs[0].artist, savedSongs),
              songs: savedSongs,
            },
          ]
        : [],
    context: type === 'album' ? 'album_detail' : 'playlist_list',
    onDeleted,
  });
  const groups: MenuItemData[][] = [
    [
      {
        id: 'add-to',
        disabled,
        label: t('menu.addToPlaylist'),
        icon: AddToPlaylistIcon,
        onClick: onAddToPlaylist ?? (() => void handleAddToPlaylist()),
      },
    ],
    [
      { id: 'play', disabled, label: t('common.play'), icon: IoPlay, onClick: onPlay },
      {
        id: 'shuffle',
        disabled,
        label: t('common.shuffle'),
        icon: ShuffleIcon,
        onClick: onShuffle,
      },
      {
        id: 'queue',
        disabled,
        label: t('menu.addToQueue'),
        icon: AddToQueueIcon,
        onClick: onQueue,
      },
    ],
  ];
  if (libraryAction && !libraryAction.saved) {
    groups[0].unshift({
      id: 'add-library',
      label: t('menu.addToLibrary'),
      icon: AddToLibraryIcon,
      disabled: libraryAction.disabled,
      onClick: libraryAction.onClick,
    });
  }
  if (onEdit) {
    if (!(savedPlaylist?.song_count ?? songs.length)) groups.length = 0;
    groups.unshift([{ id: 'edit', label: t('menu.editInfo'), icon: IoPencil, onClick: onEdit }]);
  }
  const navigation: MenuItemData[] = [];
  if (onShowAlbum)
    navigation.push({
      id: 'album',
      label: t('menu.goToAlbum'),
      icon: IoAlbumsOutline,
      onClick: onShowAlbum,
    });
  if (onShowArtist)
    navigation.push({
      id: 'artist',
      label: t('menu.goToArtist'),
      icon: IoMicOutline,
      onClick: onShowArtist,
    });
  if (navigation.length) groups.push(navigation);
  if (refresh) groups.push([{ id: 'refresh', icon: IoRefresh, ...refresh }]);
  if (onSelect)
    groups.push([
      { id: 'select', label: t('common.select'), icon: IoEllipseOutline, onClick: onSelect },
    ]);
  if (savedPlaylist || savedSongs.length)
    groups.push([
      {
        id: 'delete',
        label: onEdit ? t('menu.deletePlaylist') : t('menu.deleteFromLibrary'),
        icon: IoTrashOutline,
        variant: 'danger',
        onClick: handleDeleteOrRemove,
      },
    ]);
  return render(groups);
}

export function CollectionMenu({
  context,
  ...options
}: CollectionOptions & { context: QueueContext }) {
  const { t } = useTranslation();
  const act = useCollectionActions();
  return (
    <MusicContextMenu
      className="ml-auto"
      buttonClassName={detailActionButtonClassName + ' text-primary! [&_svg]:size-5'}
      variant="clean"
      tooltipText={t('player.more')}
      renderGroups={(render) => (
        <CollectionGroups
          {...options}
          disabled={options.disabled || !options.songs.length}
          name={context.name}
          onAddToPlaylist={() => act(options.songs, context, 'add')}
          onQueue={() => act(options.songs, context, 'queue')}
          render={render}
        />
      )}
    />
  );
}
