import SuggestLessIcon, { FilledSuggestLessIcon } from '@/components/common/SuggestLessIcon';
import {
  AddToLibraryIcon,
  AddToQueueIcon,
  AddToPlaylistIcon,
} from '@/components/common/PlaylistActionIcons';
import {
  IoPlay,
  IoStar,
  IoStarOutline,
  IoTrashOutline,
  IoInformationCircleOutline,
  IoPencil,
  IoEllipseOutline,
  IoCheckmarkCircle,
  IoAlbumsOutline,
  IoMicOutline,
  IoRemoveCircleOutline,
} from 'react-icons/io5';
import { ShuffleIcon } from '@/features/player/now-playing/controls/NowPlayingToggleIcon';
import type { IconType } from 'react-icons';
import type { TFunction } from 'i18next';
import { findOnlineArtistTrack } from '@/features/library/utils/grouping';
import {
  canOpenSongAlbum,
  canOpenSongArtist,
  getMusicItemType,
  isOnlineArtistItem,
} from '@/utils/musicItemUtils';
import type { MusicItem } from '@/utils/musicItemUtils';
import type { SongMetadata } from '@/types';

interface MenuItemDataLike {
  id: string;
  label: string;
  icon: IconType;
  onClick: () => void;
  variant?: 'default' | 'danger';
}

interface BuildSongMenuGroupsParams {
  t: TFunction;
  items: MusicItem[];
  context: string;
  count: number;
  isSingle: boolean;
  firstItem?: MusicItem;
  hideSelect: boolean;
  selectText: string;
  isSelected: boolean;
  onSelect?: () => void;
  onEdit?: () => void;
  onShowProperties?: () => void;
  canAddToPlaylist: boolean;
  canRemoveFromPlaylist: boolean;
  canDeleteFromLibrary: boolean;
  /** A playlist saved from a platform, which is only taken out of the library. */
  isSavedOnlinePlaylist: boolean;
  /** The menu of one artist, whose love is the artist's own and not its songs'. */
  isFavoriteArtistMenu: boolean;
  isAllFavorited: boolean;
  /** Undefined when some selected song is not in the library and cannot be marked. */
  isAllDisliked?: boolean;
  handleDislike: () => void;
  handlePlay: () => void;
  handleShufflePlay: () => void;
  handleAddToQueue: () => void;
  handleAddToLibrary?: () => void;
  handleAddToPlaylist: () => void;
  handleFavorite: () => void;
  handleProperties: () => void;
  handleShowAlbum: () => void;
  handleShowArtist: () => void;
  handleDeleteOrRemove: () => void;
  handleDeleteFromLibrary: () => void;
}

export function buildSongMenuGroups({
  t,
  items,
  context,
  count,
  isSingle,
  firstItem,
  hideSelect,
  selectText,
  isSelected,
  onSelect,
  onEdit,
  onShowProperties,
  canAddToPlaylist,
  canRemoveFromPlaylist,
  canDeleteFromLibrary,
  isSavedOnlinePlaylist,
  isFavoriteArtistMenu,
  isAllFavorited,
  isAllDisliked,
  handleDislike,
  handlePlay,
  handleShufflePlay,
  handleAddToQueue,
  handleAddToLibrary,
  handleAddToPlaylist,
  handleFavorite,
  handleProperties,
  handleShowAlbum,
  handleShowArtist,
  handleDeleteOrRemove,
  handleDeleteFromLibrary,
}: BuildSongMenuGroupsParams): MenuItemDataLike[][] {
  const groups: MenuItemDataLike[][] = [];

  const group1: MenuItemDataLike[] = [];
  group1.push({ id: 'play', label: t('common.play'), icon: IoPlay, onClick: handlePlay });
  const firstType = firstItem ? getMusicItemType(firstItem) : 'song';
  const allowShuffle = !isSingle || ['playlist', 'album', 'artist', 'folder'].includes(firstType);
  if (allowShuffle) {
    group1.push({
      id: 'shuffle',
      label: t('common.shuffle'),
      icon: ShuffleIcon,
      onClick: handleShufflePlay,
    });
  }
  group1.push({
    id: 'queue',
    label: t('menu.addToQueue'),
    icon: AddToQueueIcon,
    onClick: handleAddToQueue,
  });

  const additions: MenuItemDataLike[] = [];
  if (handleAddToLibrary) {
    additions.push({
      id: 'add-library',
      label: t('menu.addToLibrary'),
      icon: AddToLibraryIcon,
      onClick: handleAddToLibrary,
    });
  }

  if (context !== 'folder' && canAddToPlaylist) {
    additions.push({
      id: 'add-to',
      label: t('menu.addToPlaylist'),
      icon: AddToPlaylistIcon,
      onClick: handleAddToPlaylist,
    });
  }

  if (additions.length) groups.push(additions);
  groups.push(group1);

  const group2: MenuItemDataLike[] = [];
  const navigation: MenuItemDataLike[] = [];
  const canFavorite =
    isFavoriteArtistMenu ||
    (items.length > 0 &&
      items.every((i) => {
        const t = getMusicItemType(i);
        return t === 'song' || t === 'file';
      }));

  if (canFavorite && canAddToPlaylist) {
    const isFav = isAllFavorited;
    group2.push({
      id: 'favorite',
      label: isFav ? t('common.undoFavorite') : t('common.favorite'),
      icon: isFav ? IoStar : IoStarOutline,
      onClick: handleFavorite,
    });
  }
  // Loved songs are never suggested less; the two marks exclude each other.
  if (canFavorite && isAllDisliked !== undefined && !isAllFavorited) {
    group2.push({
      id: 'dislike',
      label: isAllDisliked ? t('common.undoSuggestLess') : t('common.suggestLess'),
      icon: isAllDisliked ? FilledSuggestLessIcon : SuggestLessIcon,
      onClick: handleDislike,
    });
  }
  if (isSingle) {
    const type = firstType;
    const item = firstItem as Record<string, unknown> | undefined;

    let showProperties = true;
    if (context === 'folder' && type === 'folder') showProperties = false;

    const allowPropertiesType = ['song', 'file'].includes(type) || !!onShowProperties;

    if (showProperties && allowPropertiesType && type !== 'playlist') {
      group2.push({
        id: 'properties',
        label: t('menu.properties'),
        icon: IoInformationCircleOutline,
        onClick: handleProperties,
      });
    }

    if (onEdit) {
      const edit = { id: 'edit', label: t('menu.editInfo'), icon: IoPencil, onClick: onEdit };
      if (type === 'playlist') groups.unshift([edit]);
      else group2.push(edit);
    }

    const showAlbum = context !== 'album_detail';
    // An artist's own menu only leads on to the artist online.
    const showArtist =
      context !== 'artist_detail' &&
      (type !== 'artist' ||
        isOnlineArtistItem(item) ||
        (Array.isArray(item?.songs) &&
          Boolean(findOnlineArtistTrack(item.songs as SongMetadata[], String(item.name)))));

    const albumValue = item?.album || (type === 'album' ? item?.name || item?.title : undefined);
    const artistValue =
      item?.artist ||
      (type === 'artist' ? item?.name || item?.title : undefined) ||
      (type === 'album' ? item?.artist : undefined);

    const isSongFile = type === 'song' || type === 'file';
    // A song without album / artist info has no page to go to. (Such a song is typed 'file' above,
    // so recognise song metadata by its duration; recent items carry an explicit type instead.)
    const song =
      item?.type === undefined && typeof item?.duration === 'number'
        ? (firstItem as SongMetadata)
        : undefined;

    if (showAlbum && (albumValue || isSongFile) && (!song || canOpenSongAlbum(song))) {
      if (
        typeof item?.id === 'number' ||
        item?.isLibraryItem === true ||
        Boolean(item?.online) ||
        type === 'album' ||
        type === 'artist'
      ) {
        navigation.push({
          id: 'album',
          label: t('menu.goToAlbum'),
          icon: IoAlbumsOutline,
          onClick: handleShowAlbum,
        });
      }
    }
    if (showArtist && (artistValue || isSongFile) && (!song || canOpenSongArtist(song))) {
      if (
        typeof item?.id === 'number' ||
        item?.isLibraryItem === true ||
        Boolean(item?.online) ||
        type === 'album' ||
        type === 'artist'
      ) {
        navigation.push({
          id: 'artist',
          label: t('menu.goToArtist'),
          icon: IoMicOutline,
          onClick: handleShowArtist,
        });
      }
    }
  }

  if (!isSingle && onEdit) {
    group2.push({ id: 'edit', label: t('menu.editInfo'), icon: IoPencil, onClick: onEdit });
  }

  if (group2.length > 0) groups.push(group2);
  if (navigation.length > 0) groups.push(navigation);

  const group3: MenuItemDataLike[] = [];
  if (context === 'playlist' && canRemoveFromPlaylist) {
    const label =
      count > 1 ? t('menu.removeFromPlaylistCount', { count }) : t('menu.removeFromPlaylist');
    group3.push({
      id: 'remove',
      label,
      icon: IoRemoveCircleOutline,
      onClick: handleDeleteOrRemove,
      variant: 'default',
    });
  } else if (context === 'queue') {
    const label = count > 1 ? t('menu.removeFromQueueCount', { count }) : t('menu.removeFromQueue');
    group3.push({
      id: 'remove_queue',
      label,
      icon: IoRemoveCircleOutline,
      onClick: handleDeleteOrRemove,
      variant: 'default',
    });
  }
  if (canDeleteFromLibrary) {
    let label: string =
      count > 1 ? t('menu.deleteFromLibraryCount', { count }) : t('menu.deleteFromLibrary');
    if (context === 'playlist_list' && !isSavedOnlinePlaylist) {
      label = count > 1 ? t('menu.deletePlaylistCount', { count }) : t('menu.deletePlaylist');
    }

    group3.push({
      id: 'delete',
      label,
      icon: IoTrashOutline,
      // In these places the other handler takes the item out of the list instead.
      onClick: ['playlist', 'queue', 'recent'].includes(context)
        ? handleDeleteFromLibrary
        : handleDeleteOrRemove,
      variant: 'danger',
    });
  }

  if (!hideSelect && onSelect) {
    const label = isSelected ? t('menu.deselect') : selectText;
    const icon = isSelected ? IoCheckmarkCircle : IoEllipseOutline;
    groups.push([{ id: 'select', label, icon, onClick: onSelect }]);
  }

  if (group3.length > 0) groups.push(group3);
  if (context === 'recent') {
    groups.push([
      {
        id: 'delete-record',
        label: count > 1 ? t('menu.deleteRecordCount', { count }) : t('menu.deleteRecord'),
        icon: IoTrashOutline,
        onClick: handleDeleteOrRemove,
        variant: 'danger',
      },
    ]);
  }
  return groups;
}
