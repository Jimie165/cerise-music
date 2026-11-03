import { useState, useEffect } from 'react';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import AppLogo from '@/components/common/AppLogo';
import {
  MdMusicNote,
  MdAlbum,
  MdPeople,
  MdQueueMusic,
  MdFavoriteBorder,
  MdFeaturedPlayList,
  MdSettings,
  MdChevronLeft,
  MdMenu,
} from 'react-icons/md';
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

const AppleHomeIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="fill-current">
    <path d="M5.93 20.16a1.94 1.94 0 0 1-1.43-.502c-.334-.335-.502-.794-.502-1.393v-7.142c0-.362.062-.688.177-.953.123-.264.326-.529.6-.75l6.145-5.157c.176-.141.344-.247.52-.318q.263-.105.564-.105c.194 0 .388.035.565.105s.352.177.52.318l6.146 5.158c.273.23.467.476.59.75.124.264.177.59.177.96v7.134c0 .59-.159 1.058-.503 1.393q-.503.503-1.428.503zm12.14-1.172q.334 0 .547-.212a.69.69 0 0 0 .22-.511v-7.142c0-.177-.026-.344-.087-.459a1 1 0 0 0-.265-.353l-6.154-5.149a.8.8 0 0 0-.177-.115.4.4 0 0 0-.15-.035.4.4 0 0 0-.158.035l-.177.115-6.145 5.15a1 1 0 0 0-.274.352 1.1 1.1 0 0 0-.088.468v7.133c0 .203.08.379.23.511a.74.74 0 0 0 .546.212zm-8.323-4.7c0-.176.062-.326.177-.432a.6.6 0 0 1 .423-.159h3.315c.176 0 .326.053.432.16s.159.255.159.431v4.973H9.756v-4.973Z" />
  </svg>
);

const AppleBrowseGridIcon = () => (
  <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true" className="fill-current">
    <path d="M9.92 11.354c.966 0 1.453-.487 1.453-1.49v-3.4c0-1.004-.487-1.483-1.453-1.483H6.452C5.487 4.981 5 5.46 5 6.464v3.4c0 1.003.487 1.49 1.452 1.49zm7.628 0c.965 0 1.452-.487 1.452-1.49v-3.4c0-1.004-.487-1.483-1.452-1.483h-3.46c-.974 0-1.46.479-1.46 1.483v3.4c0 1.003.486 1.49 1.46 1.49zm-7.65-1.073h-3.43q-.397.002-.396-.418v-3.4q-.002-.41.396-.41h3.43c.265 0 .402.137.402.41v3.4c0 .281-.137.418-.403.418m7.634 0h-3.43c-.273 0-.402-.137-.402-.418v-3.4c0-.273.129-.41.403-.41h3.43q.396 0 .395.41v3.4q.002.42-.396.418m-7.612 8.7c.966 0 1.453-.48 1.453-1.483v-3.407c0-.996-.487-1.483-1.453-1.483H6.452c-.965 0-1.452.487-1.452 1.483v3.407c0 1.004.487 1.483 1.452 1.483zm7.628 0c.965 0 1.452-.48 1.452-1.483v-3.407c0-.996-.487-1.483-1.452-1.483h-3.46c-.974 0-1.46.487-1.46 1.483v3.407c0 1.004.486 1.483 1.46 1.483zm-7.65-1.072h-3.43q-.397 0-.396-.41v-3.4c0-.282.13-.418.396-.418h3.43c.265 0 .402.136.402.418v3.4c0 .273-.137.41-.403.41m7.634 0h-3.43c-.273 0-.402-.137-.402-.41v-3.4c0-.282.129-.418.403-.418h3.43c.265 0 .395.136.395.418v3.4q.002.41-.396.41" />
  </svg>
);

const AppleSearchSvg = () => (
  <svg width="24" height="24" viewBox="-4 -4 24 24" aria-hidden="true" className="fill-current">
    <path d="M11.87 10.835q.027.022.051.047l3.864 3.863a.735.735 0 1 1-1.04 1.04l-3.863-3.864-.047-.051a6.667 6.667 0 1 1 1.035-1.035M6.667 12a5.333 5.333 0 1 0 0-10.667 5.333 5.333 0 0 0 0 10.667" />
  </svg>
);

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
                    <MdChevronLeft className="text-[20px]" />
                  </button>
                )}
                {isOverlay && (
                  <button
                    type="button"
                    onClick={onToggle}
                    aria-label="收起侧边栏"
                    className="flex size-7 items-center justify-center rounded-full text-on-surface/70 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-on-surface transition-colors"
                  >
                    <MdMenu className="text-[18px]" />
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
                <MdMenu className="text-[20px]" />
              </button>
              {canGoBack && (
                <button
                  type="button"
                  onClick={onBack}
                  aria-label="返回"
                  className="flex size-8 items-center justify-center rounded-[8px] text-on-surface/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] transition-colors"
                >
                  <MdChevronLeft className="text-[20px]" />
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
              icon={<AppleSearchSvg />}
              label="搜索"
              isActive={activeId === 'search'}
              collapsed={collapsed}
              onClick={() => handleNavigate('search')}
            />
            <SidebarEntry
              icon={<AppleHomeIcon />}
              label="主页"
              isActive={activeId === 'home'}
              collapsed={collapsed}
              onClick={() => handleNavigate('home')}
            />
            {onlineEnabled && (
              <SidebarEntry
                icon={<AppleBrowseGridIcon />}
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
              icon={<MdMusicNote />}
              label="歌曲"
              isActive={activeId === 'library' && currentTab === 'songs'}
              collapsed={collapsed}
              onClick={() => handleNavigate('library', 'songs')}
            />
            <SidebarEntry
              icon={<MdAlbum />}
              label="专辑"
              isActive={activeId === 'library' && currentTab === 'albums'}
              collapsed={collapsed}
              onClick={() => handleNavigate('library', 'albums')}
            />
            <SidebarEntry
              icon={<MdPeople />}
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
              icon={<MdQueueMusic />}
              label="所有播放列表"
              isActive={activeId === 'playlists' && activePlaylistDetail === null}
              collapsed={collapsed}
              onClick={() => handleNavigate('playlists')}
            />
            <SidebarEntry
              icon={<MdFavoriteBorder />}
              label="喜爱歌曲"
              isActive={activeId === 'playlists' && activePlaylistDetail?.id === 'favorites'}
              collapsed={collapsed}
              onClick={() => handleOpenPlaylist('favorites', '喜爱歌曲')}
            />
            {!collapsed &&
              userPlaylists.map((playlist) => (
                <SidebarEntry
                  key={playlist.id}
                  icon={<MdFeaturedPlayList />}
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
            icon={<MdSettings />}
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
