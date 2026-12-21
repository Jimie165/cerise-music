import type { MusicItem } from '@/utils/musicItemUtils';
import type { MenuItemData, MusicMenuContext } from '@/hooks/menu/useSongOperations';
import type { useNavigationStore } from '@/store/useNavigationStore';
import type { useSelectionStore } from '@/store/useSelectionStore';

export function getSelectionMenuContext({
  activeOverlay,
  activePlaylistDetail,
  currentPage,
  selectionType,
}: Pick<
  ReturnType<typeof useNavigationStore.getState>,
  'activeOverlay' | 'activePlaylistDetail' | 'currentPage'
> &
  Pick<ReturnType<typeof useSelectionStore.getState>, 'selectionType'>): MusicMenuContext {
  if (activeOverlay?.type === 'online_album_detail') return 'album_detail';
  if (activeOverlay?.type === 'online_artist_detail') return 'artist_detail';
  if (activeOverlay?.type === 'playlist_detail') return 'playlist';
  if (
    activeOverlay?.type === 'personal_playlist' ||
    activeOverlay?.type === 'online_playlist_detail' ||
    activeOverlay?.type === 'online_search_detail'
  )
    return 'other';
  if (currentPage === 'home') return 'recent';
  if (selectionType === 'playlist') return 'playlist_list';
  if (activeOverlay?.type === 'album_detail') return 'album_detail';
  if (activeOverlay?.type === 'artist_detail') return 'artist_detail';
  if (activePlaylistDetail) return 'playlist';
  if (currentPage === 'library') return 'library';
  return 'other';
}

function getRecord(item: MusicItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

export function filterMenuGroupsByContext(
  groups: MenuItemData[][],
  context: MusicMenuContext,
  items: MusicItem[],
): MenuItemData[][] {
  if (context === 'recent' && items.some((item) => Boolean(getRecord(item).station))) {
    return groups
      .map((group) => group.filter((item) => item.id === 'delete'))
      .filter((group) => group.length > 0);
  }
  // Online items have no library entry to delete, but in recent playback "delete" only removes
  // the record, which works for any item.
  const recordDelete = context === 'recent' ? ['delete'] : [];
  if (items.some((item) => String(getRecord(item).id).startsWith('online-playlist://'))) {
    const allowedIds = ['play', 'shuffle', 'queue', 'add-to', 'select', ...recordDelete];
    return groups
      .map((group) => group.filter((item) => allowedIds.includes(item.id)))
      .filter((group) => group.length > 0);
  }
  if (items.some((item) => Boolean(getRecord(item).online))) {
    const allowedIds = [
      'play',
      'shuffle',
      'queue',
      'properties',
      'edit',
      'album',
      'artist',
      'favorite',
      'dislike',
      'add-to',
      'remove',
      'remove_queue',
      'select',
      ...recordDelete,
    ];
    return groups
      .map((group) => group.filter((item) => allowedIds.includes(item.id)))
      .filter((group) => group.length > 0);
  }

  if (
    context === 'playlist_list' &&
    items.some((item) => {
      const id = getRecord(item).id;
      return id === 'favorites' || id === 'playlist:favorites';
    })
  ) {
    return groups.filter((group) => !group.some((menuItem) => menuItem.id === 'delete'));
  }

  return groups;
}
