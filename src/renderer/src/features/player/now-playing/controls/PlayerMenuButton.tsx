import { useMemo } from 'react';
import type { ReactNode } from 'react';

import type { SongMetadata } from '@/types';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import MusicContextMenu from '@/components/common/MusicContextMenu';
import { useDialogStore } from '@/store/useDialogStore';

export function PlayerMenuButton({
  metadata,
  onClose,
  sizeClassName = 'w-[clamp(1.5rem,3.8vmin,2.25rem)] h-[clamp(1.5rem,3.8vmin,2.25rem)]',
  buttonClassName = `group/player-menu ${sizeClassName} shrink-0 rounded-full flex items-center justify-center hover:opacity-100!`,
  tooltipText,
  children,
}: {
  metadata: SongMetadata;
  onClose?: () => void;
  sizeClassName?: string;
  buttonClassName?: string;
  tooltipText?: string;
  /** Replaces the round Now Playing trigger. */
  children?: ReactNode;
}) {
  const openEditSong = useDialogStore((state) => state.openEditSong);
  const ops = useSongOperations({
    items: [metadata],
    context: 'other',
    hideSelect: true,
    onNavigate: onClose,
    onEdit: metadata.online ? () => openEditSong(metadata) : undefined,
  });

  const filteredGroups = useMemo(() => {
    return ops.menuItems
      .map((group) => group.filter((item) => item.id !== 'play'))
      .filter((group) => group.length > 0);
  }, [ops.menuItems]);

  return (
    <MusicContextMenu
      groups={filteredGroups}
      variant="clean"
      buttonClassName={buttonClassName}
      tooltipText={tooltipText}
    >
      {children ?? (
        <svg
          viewBox="0 0 36 36"
          className="block h-full w-full shrink-0 overflow-visible text-white"
          fill="currentColor"
          aria-hidden="true"
        >
          <circle
            cx="18"
            cy="18"
            r="18"
            className="opacity-10 group-hover/player-menu:opacity-20"
          />
          <g className="opacity-80">
            <circle cx="10.5" cy="18" r="2.2" />
            <circle cx="18" cy="18" r="2.2" />
            <circle cx="25.5" cy="18" r="2.2" />
          </g>
        </svg>
      )}
    </MusicContextMenu>
  );
}

export function PlayerMenuWrapper({
  metadata,
  onClose,
  sizeClassName,
}: {
  metadata: SongMetadata | null;
  onClose: () => void;
  sizeClassName?: string;
}) {
  if (!metadata) return null;
  return <PlayerMenuButton metadata={metadata} onClose={onClose} sizeClassName={sizeClassName} />;
}
