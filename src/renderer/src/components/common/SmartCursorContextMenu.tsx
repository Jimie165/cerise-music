import { useMemo } from 'react';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import type { MusicMenuContext, MenuItemData } from '@/hooks/menu/useSongOperations';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import type { MusicItem } from '@/utils/musicItemUtils';
import { useSelectionStore } from '@/store/useSelectionStore';

interface SmartCursorContextMenuProps {
  x: number;
  y: number;
  item?: MusicItem; // The item that triggered the right-click
  context?: MusicMenuContext;
  playlistId?: number;
  onClose: () => void;
  onPlay?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onShuffle?: () => void;
  onShowProperties?: () => void;
  onNavigate?: () => void;
  menuGroups?: MenuItemData[][];
  extraGroups?: MenuItemData[][];
  variant?: 'default' | 'apple';
  placement?: 'auto' | 'top' | 'bottom';
}

/**
 * Smart Right-Click Context Menu
 * Acts on all selected items when `item` is one of them, otherwise on `item` alone.
 * Uses Portal and viewport boundary detection.
 */
export default function SmartCursorContextMenu(props: SmartCursorContextMenuProps) {
  const {
    x,
    y,
    item,
    context = 'other',
    playlistId,
    onClose,
    onPlay,
    onEdit,
    onDelete,
    onShuffle,
    onShowProperties,
    onNavigate,
    menuGroups,
    extraGroups,
    variant = 'default',
    placement = 'auto',
  } = props;

  const selectedItems = useSelectionStore((state) => state.selectedItems);
  const targetItems = useMemo(() => {
    if (!item) return [];
    const selected = [...selectedItems.values()];
    return selected.includes(item) ? selected : [item];
  }, [selectedItems, item]);

  // Hook to get menu items
  const { menuItems } = useSongOperations({
    items: targetItems,
    context,
    playlistId,
    onPlay,
    onEdit,
    onDelete,
    onShuffle,
    onNavigate,
    onShowProperties,
  });

  const baseGroups = menuGroups ?? menuItems;
  const resolvedGroups =
    extraGroups && extraGroups.length > 0 ? [...baseGroups, ...extraGroups] : baseGroups;

  if (!resolvedGroups || resolvedGroups.length === 0) return null;

  return (
    <CursorContextMenu
      x={x}
      y={y}
      menuGroups={resolvedGroups}
      onClose={onClose}
      variant={variant}
      placement={placement}
    />
  );
}
