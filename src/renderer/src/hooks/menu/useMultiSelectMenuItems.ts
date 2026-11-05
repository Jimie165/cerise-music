import type { MusicItem } from '@/utils/musicItemUtils';
import type { MenuItemData, MusicMenuContext } from '@/hooks/menu/useSongOperations';

function getRecord(item: MusicItem): Record<string, unknown> {
  return item as unknown as Record<string, unknown>;
}

export function filterMenuGroupsByContext(
  groups: MenuItemData[][],
  context: MusicMenuContext,
  items: MusicItem[],
): MenuItemData[][] {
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
