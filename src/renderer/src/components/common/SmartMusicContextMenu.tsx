import MusicContextMenu from '@/components/common/MusicContextMenu';
import type { ReactNode } from 'react';
import { useSongOperations } from '@/hooks/menu/useSongOperations';
import type { MenuItemData, MusicMenuContext } from '@/hooks/menu/useSongOperations';
import type { MusicItem } from '@/utils/musicItemUtils';

interface SmartMusicContextMenuProps {
  children?: ReactNode;
  items: MusicItem[] | MusicItem; // 支持单个或数组，方便使用
  context: MusicMenuContext;
  playlistId?: number;
  className?: string;
  buttonClassName?: string;
  variant?: 'glass' | 'clean' | 'cover';
  tooltipText?: string;
  onOpen?: () => void;
  suppressCloseEvent?: boolean;
  onNavigate?: () => void;
  // 覆盖/额外回调
  onPlay?: () => void;
  onDelete?: () => void;
  onDeleted?: () => void;
  onEdit?: () => void;
  onShuffle?: () => void;
  onSelect?: () => void;
  onShowProperties?: () => void;
  hideSelect?: boolean;
  selectText?: string;
  isSelected?: boolean;
}

function SmartMenuGroups({
  menu: { items, ...options },
  render,
}: {
  menu: SmartMusicContextMenuProps;
  render: (groups: MenuItemData[][]) => ReactNode;
}) {
  const { menuItems } = useSongOperations({
    ...options,
    items: Array.isArray(items) ? items : [items],
  });
  return render(menuItems);
}

/**
 * 智能菜单组件 (Three Dots)
 * 自动集成所有业务逻辑 (播放、队列、收藏、删除等)，菜单打开时才计算选项。
 */
export default function SmartMusicContextMenu(props: SmartMusicContextMenuProps) {
  return (
    <MusicContextMenu
      {...props}
      renderGroups={(render) => <SmartMenuGroups menu={props} render={render} />}
    />
  );
}
