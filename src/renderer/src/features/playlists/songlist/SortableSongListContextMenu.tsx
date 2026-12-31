import type { SongMetadata } from '@/types';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import type { MusicMenuContext } from '@/hooks/menu/useSongOperations';
import CursorContextMenu from '@/components/common/CursorContextMenu';

export type ContextMenuState = {
  x: number;
  y: number;
  songs: SongMetadata[];
  /** The row that was right-clicked. */
  index: number;
};

interface SortableSongListContextMenuProps {
  contextMenu: ContextMenuState;
  onClose: () => void;
  onPlay: (song: SongMetadata, index: number, options?: { restartIfCurrent?: boolean }) => void;
  playlistId?: number;
  context?: MusicMenuContext;
}

export function SortableSongListContextMenu({
  contextMenu: { x, y, songs, index },
  onClose,
  onPlay,
  playlistId,
  context = 'playlist',
}: SortableSongListContextMenuProps) {
  const { menuItems } = useSongOperations({
    items: songs,
    context,
    playlistId,
    // Like the row's own menu, a single song starts the list from there.
    onPlay:
      songs.length === 1 ? () => onPlay(songs[0], index, { restartIfCurrent: true }) : undefined,
  });

  return <CursorContextMenu x={x} y={y} onClose={onClose} menuGroups={menuItems} />;
}
