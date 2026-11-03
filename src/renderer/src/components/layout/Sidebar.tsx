import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import AppLogo from '@/components/common/AppLogo';
import {
  IoAlbumsOutline,
  IoAppsOutline,
  IoChevronBack,
  IoGridOutline,
  IoHeartOutline,
  IoHomeOutline,
  IoListOutline,
  IoMenu,
  IoMicOutline,
  IoMusicalNoteOutline,
  IoSearch,
  IoSettingsOutline,
} from 'react-icons/io5';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import { libraryService } from '@/services/libraryService';
import type { Playlist } from '@/types';

interface SidebarProps {
  activeId: string;
  onNavigate: (id: string, tab?: string) => void;
  collapsed: boolean;
  onToggle: () => void;
  canGoBack: boolean;
  onBack: () => void;
  isOverlay?: boolean;
  onRequestClose?: () => void;
}

interface SidebarEntryProps {
  icon: ReactNode;
  label: string;
  isActive: boolean;
  collapsed: boolean;
  onClick: () => void;
}

function SidebarEntry({ icon, label, isActive, collapsed, onClick }: SidebarEntryProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={collapsed ? label : undefined}
      className={clsx(
        'group flex items-center w-full h-9 rounded-[8px] transition-colors duration-150 select-none mb-1',
        collapsed ? 'justify-center px-0' : 'px-2 gap-2',
        isActive
          ? 'bg-[#1f1f1f]/[0.07] dark:bg-white/[0.08] text-on-surface font-semibold'
          : 'text-on-surface hover:bg-black/[0.035] dark:hover:bg-white/[0.05] font-normal',
      )}
    >
      <span className="flex size-6 shrink-0 items-center justify-center text-primary [&_svg]:size-[20px]">
        {icon}
      </span>
      {!collapsed && (
        <span className="truncate text-[14px] leading-[1.25] tracking-[-0.01em]">{label}</span>
      )}
    </button>
  );
}

export default function Sidebar({
  activeId,
  onNavigate,
  collapsed,
  onToggle,
  canGoBack,
  onBack,
  isOverlay = false,
  onRequestClose,
}: SidebarProps) {
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const currentTab = useNavigationStore((state) => state.currentTab);
  const activePlaylistDetail = useNavigationStore((state) => state.activePlaylistDetail);
  const openPlaylistDetail = useNavigationStore((state) => state.openPlaylistDetail);
  const playlistVersion = useLibraryStore((state) => state.playlistVersion);

  const [userPlaylists, setUserPlaylists] = useState<Playlist[]>([]);

  useEffect(() => {
    let cancelled = false;
    void libraryService
      .getPlaylists()
      .then((list) => {
        if (!cancelled) setUserPlaylists(list);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [playlistVersion]);

  const handleNavigate = (id: string, tab?: string): void => {
    onNavigate(id, tab);
    if (isOverlay) {
      onRequestClose?.();
    }
  };

  const handleOpenPlaylist = (id: number | 'favorites', name: string): void => {
    openPlaylistDetail({ id, name });
    if (isOverlay) {
      onRequestClose?.();
    }
  };

  const layoutWidth = isOverlay ? 'w-[64px]' : collapsed ? 'w-[64px]' : 'w-[260px]';

  return (
    <div
      className={clsx(
        'relative shrink-0 h-full select-none',
        isOverlay && !collapsed ? 'z-97' : 'z-80',
        'transition-[width] duration-250 ease-[cubic-bezier(0.2,0,0,1)]',
        layoutWidth,
      )}
    >
      <aside
        aria-label="主导航侧栏"
        className={clsx(
          'relative flex flex-col h-full overflow-hidden transition-all duration-250 ease-[cubic-bezier(0.2,0,0,1)] border-r border-black/[0.06] dark:border-white/[0.06]',
          isOverlay
            ? [
                'absolute left-0 top-0 bottom-0 z-50',
                collapsed
                  ? 'w-[64px] bg-[#f5f5f7]/80 dark:bg-[#262628]/85 backdrop-blur-2xl backdrop-saturate-[220%]'
                  : 'w-[260px] bg-[#f5f5f7]/92 dark:bg-[#262628]/92 backdrop-blur-2xl backdrop-saturate-[220%] shadow-2xl',
              ]
            : [
                'relative w-full bg-[#f5f5f7]/65 dark:bg-[#262628]/65 backdrop-blur-2xl backdrop-saturate-[220%]',
              ],
        )}
      >
        {/* 应用标识与窗口导航 */}
        <div
          data-tauri-drag-region
          className={clsx(
            'flex items-center shrink-0',
            collapsed
              ? 'justify-center px-2 pt-3 pb-2 flex-col gap-1.5'
              : 'justify-between h-[52px] mt-1 pl-5 pr-3',
          )}
        >
          {!collapsed ? (
            <>
              <button
                type="button"
                onClick={() => handleNavigate('home')}
                aria-label="Cerise Music 主页"
                className="flex min-w-0 items-center gap-2 px-2 py-1 text-left rounded-md focus-visible:outline-2 focus-visible:outline-primary"
              >
                <span className="flex size-6 shrink-0 items-center justify-center">
                  <AppLogo alt="" className="size-5 object-contain" />
                </span>
                <span className="truncate text-[14px] font-medium tracking-tight text-on-surface">
                  Cerise Music
                </span>
              </button>
              <div className="flex items-center gap-0.5">
                {canGoBack && (
                  <button
                    type="button"
                    onClick={onBack}
                    aria-label="返回"
                    title="返回"
                    className="flex size-7 items-center justify-center rounded-full text-on-surface/75 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-on-surface transition-colors"
                  >
                    <IoChevronBack className="text-[20px]" />
                  </button>
                )}
                {isOverlay && (
                  <button
                    type="button"
                    onClick={onToggle}
                    aria-label="收起侧边栏"
                    className="flex size-7 items-center justify-center rounded-full text-on-surface/70 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-on-surface transition-colors"
                  >
                    <IoMenu className="text-[18px]" />
                  </button>
                )}
              </div>
            </>
          ) : (
            <div className="flex flex-col items-center gap-1">
              <button
                type="button"
                onClick={onToggle}
                aria-label="展开侧边栏"
                className="flex size-8 items-center justify-center rounded-[8px] text-on-surface/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
              >
                <IoMenu className="text-[20px]" />
              </button>
              {canGoBack && (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="返回"
                  className="flex size-8 items-center justify-center rounded-[8px] text-on-surface/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <IoChevronBack className="text-[20px]" />
                </button>
              )}
            </div>
          )}
        </div>

        {/* Navigation List (.navigation__scrollable-container) */}
        <div
          className={clsx(
            'flex-1 min-h-0 overflow-y-auto overflow-x-hidden scrollbar-hidden pb-3',
            collapsed ? 'px-2.5' : 'pl-5 pr-3',
          )}
        >
          <div className="flex flex-col">
            <SidebarEntry
              icon={<IoSearch />}
              label="搜索"
              isActive={activeId === 'search'}
              collapsed={collapsed}
              onClick={() => handleNavigate('search')}
            />
            <SidebarEntry
              icon={<IoHomeOutline />}
              label="主页"
              isActive={activeId === 'home'}
              collapsed={collapsed}
              onClick={() => handleNavigate('home')}
            />
            {onlineEnabled && (
              <SidebarEntry
                icon={<IoGridOutline />}
                label="在线音乐"
                isActive={activeId === 'online-music'}
                collapsed={collapsed}
                onClick={() => handleNavigate('online-music')}
              />
            )}
          </div>

          {/* Library Section (.navigation-items__header) */}
          {!collapsed && (
            <div className="flex h-8 items-end px-2 pb-1 text-[12px] font-semibold text-on-surface-variant">
              资料库
            </div>
          )}
          <div
            className={clsx(
              'flex flex-col',
              collapsed && 'mt-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]',
            )}
          >
            <SidebarEntry
              icon={<IoMusicalNoteOutline />}
              label="歌曲"
              isActive={activeId === 'library' && currentTab === 'songs'}
              collapsed={collapsed}
              onClick={() => handleNavigate('library', 'songs')}
            />
            <SidebarEntry
              icon={<IoAlbumsOutline />}
              label="专辑"
              isActive={activeId === 'library' && currentTab === 'albums'}
              collapsed={collapsed}
              onClick={() => handleNavigate('library', 'albums')}
            />
            <SidebarEntry
              icon={<IoMicOutline />}
              label="艺人"
              isActive={activeId === 'library' && currentTab === 'artists'}
              collapsed={collapsed}
              onClick={() => handleNavigate('library', 'artists')}
            />
          </div>

          {/* Playlists Section (.navigation-items__header) */}
          {!collapsed && (
            <div className="flex h-8 items-end px-2 pb-1 text-[12px] font-semibold text-on-surface-variant">
              播放列表
            </div>
          )}
          <div
            className={clsx(
              'flex flex-col',
              collapsed && 'mt-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.06]',
            )}
          >
            <SidebarEntry
              icon={<IoAppsOutline />}
              label="所有播放列表"
              isActive={activeId === 'playlists' && activePlaylistDetail === null}
              collapsed={collapsed}
              onClick={() => handleNavigate('playlists')}
            />
            <SidebarEntry
              icon={<IoHeartOutline />}
              label="喜爱歌曲"
              isActive={activeId === 'playlists' && activePlaylistDetail?.id === 'favorites'}
              collapsed={collapsed}
              onClick={() => handleOpenPlaylist('favorites', '喜爱歌曲')}
            />
            {!collapsed &&
              userPlaylists.map((playlist) => (
                <SidebarEntry
                  key={playlist.id}
                  icon={<IoListOutline />}
                  label={playlist.name}
                  isActive={activeId === 'playlists' && activePlaylistDetail?.id === playlist.id}
                  collapsed={collapsed}
                  onClick={() => handleOpenPlaylist(playlist.id, playlist.name)}
                />
              ))}
          </div>
        </div>

        {/* Bottom Settings */}
        <div
          className={clsx(
            'shrink-0 border-t border-black/[0.06] dark:border-white/[0.06] py-2',
            collapsed ? 'px-2.5' : 'pl-5 pr-3',
          )}
        >
          <SidebarEntry
            icon={<IoSettingsOutline />}
            label="设置"
            isActive={activeId === 'settings'}
            collapsed={collapsed}
            onClick={() => handleNavigate('settings')}
          />
        </div>
      </aside>
    </div>
  );
}
