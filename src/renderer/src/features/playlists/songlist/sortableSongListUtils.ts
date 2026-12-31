import type { Modifier } from '@dnd-kit/core';
import { arrayMove } from '@dnd-kit/sortable';
import i18n from '@/i18n/index';
import type { SongMetadata } from '@/types';
import type { MusicProvider } from '@shared/music-catalog';

export function getSongId(song: SongMetadata): string {
  // Playlist entries can repeat a song. Favorites have one entry per song.
  return song.unique_id?.toString() ?? song.id?.toString() ?? song.path!;
}

export const songSourceName = (provider: MusicProvider | undefined): string =>
  i18n.t(provider ? `providers.${provider}` : 'library.localLibrary');

export function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function createRestrictToViewportModifier(viewport: HTMLElement | null): Modifier {
  return ({ transform, draggingNodeRect }) => {
    if (!draggingNodeRect || !viewport) return transform;

    const viewportRect = viewport.getBoundingClientRect();
    const draggedTop = draggingNodeRect.top + transform.y;
    const draggedBottom = draggingNodeRect.bottom + transform.y;

    let adjustedY = transform.y;

    if (draggedTop < viewportRect.top) {
      adjustedY = transform.y + (viewportRect.top - draggedTop);
    }

    if (draggedBottom > viewportRect.bottom) {
      adjustedY = transform.y - (draggedBottom - viewportRect.bottom);
    }

    return {
      ...transform,
      y: adjustedY,
    };
  };
}

interface BuildReorderedSongsArgs {
  songs: SongMetadata[];
  selectedIds: Pick<ReadonlySet<string>, 'has'>;
  activeIdStr: string;
  overIdStr: string;
}

export function buildReorderedSongs({
  songs,
  selectedIds,
  activeIdStr,
  overIdStr,
}: BuildReorderedSongsArgs): SongMetadata[] | null {
  const isDraggingSelection = selectedIds.has(activeIdStr);

  if (isDraggingSelection) {
    if (selectedIds.has(overIdStr)) return null;

    const activeIndex = songs.findIndex((s) => getSongId(s) === activeIdStr);
    const overIndex = songs.findIndex((s) => getSongId(s) === overIdStr);

    if (activeIndex === -1 || overIndex === -1) return null;

    const selectedItems: SongMetadata[] = [];
    const unselectedItems: SongMetadata[] = [];

    songs.forEach((s) => {
      if (selectedIds.has(getSongId(s))) {
        selectedItems.push(s);
      } else {
        unselectedItems.push(s);
      }
    });

    let insertAtIndex = unselectedItems.findIndex((s) => getSongId(s) === overIdStr);

    if (insertAtIndex === -1) return null;

    if (activeIndex < overIndex) {
      insertAtIndex += 1;
    }

    const newSongs = [...unselectedItems];
    newSongs.splice(insertAtIndex, 0, ...selectedItems);
    return newSongs;
  }

  if (activeIdStr !== overIdStr) {
    const oldIndex = songs.findIndex((s) => getSongId(s) === activeIdStr);
    const newIndex = songs.findIndex((s) => getSongId(s) === overIdStr);

    if (oldIndex !== -1 && newIndex !== -1) {
      return arrayMove(songs, oldIndex, newIndex);
    }
  }

  return null;
}
