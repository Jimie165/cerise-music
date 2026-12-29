import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { IoDiscOutline } from 'react-icons/io5';
import MusicContextMenu, { type MusicContextMenuProps } from '@/components/common/MusicContextMenu';
import { useLoad } from '@/hooks/useLoad';
import { useSongOperations, type MenuItemData } from '@/hooks/menu/useSongOperations';
import { useDialogStore } from '@/store/useDialogStore';
import { libraryService } from '@/services/libraryService';
import {
  buildAlbums,
  buildArtists,
  songMatchesAlbum,
  type ArtistData,
} from '@/features/library/utils/grouping';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import type { SongMetadata } from '@/types';

interface CardActions {
  onPlay: () => void;
  onShuffle?: () => void;
  onSelect?: () => void;
  extra?: MenuItemData;
}

interface CardItem {
  key: string;
  find: (songs: SongMetadata[]) => AlbumData | ArtistData | undefined;
  onEdit?: (item: AlbumData) => void;
  missing: string;
}

type CardMenuProps = CardActions &
  Pick<MusicContextMenuProps, 'className' | 'buttonClassName' | 'variant'>;

// Shelf cards only carry a name. Resolve the album or artist when the menu opens.
function LibraryGroups({
  item: { key, find, onEdit, missing },
  extra,
  render,
  ...actions
}: CardActions & {
  item: CardItem;
  render: (groups: MenuItemData[][]) => ReactNode;
}) {
  const { t } = useTranslation();
  const [item, setItem] = useState<AlbumData | ArtistData | null>();
  useLoad(
    key,
    () => libraryService.getLibrarySongs(),
    (songs) => setItem(find(songs) ?? null),
    { onError: () => setItem(null) },
  );
  const { menuItems } = useSongOperations({
    ...actions,
    items: item ? [item] : [],
    context: 'library',
    onEdit: item && onEdit && 'artist' in item ? () => onEdit(item) : undefined,
    hideSelect: !actions.onSelect,
  });
  const groups = item
    ? menuItems
    : [
        [
          {
            id: 'loading',
            label: item === null ? missing : t('menu.loadingSongs'),
            icon: IoDiscOutline,
            disabled: true,
            onClick: () => {},
          },
        ],
      ];
  return render(extra ? [...groups, [extra]] : groups);
}

function LibraryCardMenu({
  item,
  className,
  variant = 'cover',
  buttonClassName,
  ...actions
}: CardMenuProps & { item: CardItem }) {
  const { t } = useTranslation();
  return (
    <MusicContextMenu
      className={className}
      variant={variant}
      buttonClassName={buttonClassName}
      tooltipText={t('player.more')}
      renderGroups={(render) => (
        <LibraryGroups key={item.key} item={item} {...actions} render={render} />
      )}
    />
  );
}

export default function LocalAlbumCardMenu({
  name,
  artist,
  ...props
}: CardMenuProps & { name: string; artist?: string }) {
  const { t } = useTranslation();
  return (
    <LibraryCardMenu
      {...props}
      item={{
        key: JSON.stringify([name, artist]),
        find: (songs) => {
          const albums = buildAlbums(
            songs.filter((song) => songMatchesAlbum(song, name, artist)),
            'name',
          );
          return albums.length === 1 ? albums[0] : undefined;
        },
        onEdit: (album) => useDialogStore.getState().openEditAlbum(album),
        missing: t('errors.loadAlbum'),
      }}
    />
  );
}

export function LocalArtistCardMenu({ name, ...props }: CardMenuProps & { name: string }) {
  const { t } = useTranslation();
  return (
    <LibraryCardMenu
      {...props}
      item={{
        key: name,
        find: (songs) => buildArtists(songs).find((artist) => artist.name === name),
        missing: t('search.artistRemoved'),
      }}
    />
  );
}
