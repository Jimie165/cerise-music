import { useState, useEffect } from 'react';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import AppLogo from '@/components/common/AppLogo';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import {
  IoAlbumsOutline,
  IoAppsOutline,
  IoCloudOutline,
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

const SIDEBAR_TRANSITION_MS = 250;

function FavoritesIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="3.5" y="3.5" width="17" height="17" rx="4" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M12 7.4L13.41 10.66L16.95 10.99L14.28 13.34L15.06 16.81L12 15L8.94 16.81L9.72 13.34L7.05 10.99L10.59 10.66Z"
        fill="currentColor"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface SidebarProps {
  activeId: string;
  onNavigate: (id: string, tab?: string) => void;
  collapsed: boolean;
  onToggle: () => void;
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
        'group flex items-center w-full h-9 rounded-full transition-colors duration-150 select-none mb-1',
        collapsed ? 'justify-center px-0' : 'px-2 gap-2',
        isActive
          ? 'bg-on-surface/8 text-primary font-semibold'
          : 'text-on-surface hover:bg-on-surface/5 font-normal',
      )}
    >
      <span className="flex size-6 shrink-0 items-center justify-center [&_svg]:size-[20px]">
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
  collapsed: collapsedTarget,
  onToggle,
  isOverlay = false,
  onRequestClose,
}: SidebarProps) {
  // The collapsed layout follows the width animation: it applies only once folding has finished.
  const [folded, setFolded] = useState(collapsedTarget);
  const [previousTarget, setPreviousTarget] = useState(collapsedTarget);
  if (previousTarget !== collapsedTarget) {
    setPreviousTarget(collapsedTarget);
    if (!collapsedTarget) setFolded(false);
  }
  useEffect(() => {
    if (!collapsedTarget) return;
    const timer = window.setTimeout(() => setFolded(true), SIDEBAR_TRANSITION_MS);
    return () => window.clearTimeout(timer);
  }, [collapsedTarget]);
  const collapsed = collapsedTarget && folded;
  const appearance = usePageAppearance();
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
    // Already showing this playlist: reopening would replay the page transition.
    if (!(activeId === 'playlists' && activePlaylistDetail?.id === id))
      openPlaylistDetail({ id, name }, true);
    if (isOverlay) {
      onRequestClose?.();
    }
  };

  const layoutWidth = isOverlay || collapsedTarget ? 'w-[64px]' : 'w-[200px]';

  return (
    <div
      className={clsx(
        'absolute left-1.5 top-1.5 bottom-1.5 select-none',
        isOverlay && !collapsed ? 'z-97' : 'z-80',
        'transition-[width] duration-250 ease-[cubic-bezier(0.2,0,0,1)]',
        layoutWidth,
      )}
    >
      {/* Content scrolling past the sidebar's left edge stays frosted like the sidebar itself. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-1.5 -bottom-1.5 -left-1.5 w-[30px] backdrop-blur-[10px]"
      />
      <aside
        data-glass-tone={appearance}
        aria-label="主导航侧栏"
        className={clsx(
          'relative isolate flex flex-col h-full overflow-hidden rounded-[24px] transition-[width] duration-250 ease-[cubic-bezier(0.2,0,0,1)]',
          isOverlay && !collapsedTarget ? 'w-[200px]' : 'w-full',
        )}
      >
        <LiquidGlassSurface lens={false} blur={10} appearance={appearance} />
        {/* 应用标识与窗口导航 */}
        <div
          data-tauri-drag-region
          className={clsx(
            'flex items-center shrink-0',
            collapsed
              ? 'justify-center px-2 pt-3 pb-2 flex-col gap-1.5'
              : 'justify-between h-12 mt-1 pl-3 pr-3',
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
            </div>
          )}
        </div>

        {/* Navigation List (.navigation__scrollable-container) */}
        <div
          className={clsx(
            'flex-1 min-h-0 overflow-y-auto overflow-x-hidden scrollbar-hidden pb-3',
            collapsed ? 'px-2.5' : 'pl-3 pr-3',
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
                icon={<IoCloudOutline />}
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
              icon={<FavoritesIcon />}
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
            collapsed ? 'px-2.5' : 'pl-3 pr-3',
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
