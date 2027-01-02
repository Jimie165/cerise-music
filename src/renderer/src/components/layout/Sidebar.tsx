import { useFullscreen } from '@/hooks/useFullscreen';
import { useTranslation } from 'react-i18next';
import { useState, useEffect, useMemo, useRef } from 'react';
import { usePageAppearance } from '@/hooks/usePageAppearance';
import { pageGlassTone } from '@/utils/liquidGlass';
import { isMac } from '@/utils/platform';
import type { ReactNode } from 'react';
import clsx from 'clsx';
import AppLogo from '@/components/common/AppLogo';
import CustomTooltip from '@/components/common/CustomTooltip';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { useSidebarMorph } from '@/components/layout/useSidebarMorph';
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
import { onlinePlaylistSource, sortPlaylists } from '@/features/playlists/playlistSorting';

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
  /** Folded into the navigation capsule; macOS does this instead of folding to icons. */
  hidden?: boolean;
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
    <CustomTooltip text={label} placement="right" disabled={!collapsed} className="mb-1">
      <button
        type="button"
        onClick={onClick}
        className={clsx(
          'group flex items-center w-full h-9 rounded-full transition-colors duration-150 select-none focus-visible:-outline-offset-2',
          'overflow-hidden px-2 gap-2',
          isActive
            ? 'bg-on-surface/8 text-primary font-semibold'
            : 'text-on-surface hover:bg-on-surface/5 font-normal',
        )}
      >
        <span className="flex size-6 shrink-0 items-center justify-center [&_svg]:size-5">
          {icon}
        </span>
        <span
          className={clsx(
            'truncate text-[14px] leading-tight tracking-[-0.01em] motion-safe:transition-opacity motion-safe:duration-150',
            collapsed && 'opacity-0',
          )}
        >
          {label}
        </span>
      </button>
    </CustomTooltip>
  );
}

function SidebarSectionLabel({ collapsed, children }: { collapsed: boolean; children: string }) {
  return (
    <div
      aria-hidden={collapsed}
      className={clsx(
        'relative flex items-end overflow-hidden px-2 pb-1 motion-safe:transition-[height] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.2,0,0,1)]',
        collapsed ? 'h-4' : 'h-8',
      )}
    >
      <span
        className={clsx(
          'whitespace-nowrap text-[12px] font-semibold text-on-surface-variant motion-safe:transition-opacity',
          collapsed && 'opacity-0',
        )}
      >
        {children}
      </span>
      <span
        aria-hidden="true"
        className={clsx(
          'absolute inset-x-0 top-1/2 border-t border-black/6 dark:border-white/6 motion-safe:transition-opacity',
          !collapsed && 'opacity-0',
        )}
      />
    </div>
  );
}

export default function Sidebar({
  activeId,
  onNavigate,
  collapsed: collapsedTarget,
  hidden = false,
  onToggle,
  isOverlay = false,
  onRequestClose,
}: SidebarProps) {
  const { t } = useTranslation();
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
  const panelRef = useRef<HTMLElement>(null);
  useSidebarMorph(panelRef, hidden);
  const appearance = usePageAppearance();
  const isFullscreen = useFullscreen();
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const currentTab = useNavigationStore((state) => state.currentTab);
  const activePlaylistDetail = useNavigationStore((state) => state.activePlaylistDetail);
  const openPlaylistDetail = useNavigationStore((state) => state.openPlaylistDetail);
  const restoreOverlays = useNavigationStore((state) => state.restoreOverlays);
  const playlists = useLibraryStore((state) => state.userPlaylists);
  const userPlaylists = useMemo(
    () => sortPlaylists([...(playlists?.values() ?? [])], 'type', 'asc'),
    [playlists],
  );

  const handleNavigate = (id: string, tab?: string): void => {
    onNavigate(id, tab);
    if (isOverlay) {
      onRequestClose?.();
    }
  };

  const handleOpenPlaylist = (id: number | 'favorites', name: string): void => {
    // Already in this playlist: return to it from a covering detail. Reopening it would replay
    // the page transition.
    if (activeId === 'playlists' && activePlaylistDetail?.id === id) {
      if (useNavigationStore.getState().hasOverlay) restoreOverlays([]);
    } else {
      openPlaylistDetail({ id, name }, true);
    }
    if (isOverlay) {
      onRequestClose?.();
    }
  };

  const collapseButton = (
    <button
      type="button"
      onClick={onToggle}
      aria-label={t('sidebar.collapse')}
      disabled={collapsedTarget}
      className="flex size-7 items-center justify-center rounded-full text-on-surface/70 hover:bg-black/6 dark:hover:bg-white/8 hover:text-on-surface disabled:opacity-0 motion-safe:transition-[background-color,color,opacity] motion-safe:duration-150"
    >
      <IoMenu className="text-[18px]" />
    </button>
  );

  const brand = (
    <button
      type="button"
      onClick={() => handleNavigate('home')}
      aria-label={t('sidebar.appHome')}
      className="flex min-w-0 items-center gap-2 px-2 py-1 text-left rounded-md focus-visible:outline-2 focus-visible:outline-primary"
    >
      <span className="flex size-6 shrink-0 items-center justify-center">
        <AppLogo alt="" className="size-5 object-contain" />
      </span>
      <span
        className={clsx(
          'truncate text-[14px] font-medium tracking-tight text-on-surface motion-safe:transition-opacity motion-safe:duration-150',
          collapsedTarget && 'opacity-0',
        )}
      >
        Cerise Music
      </span>
    </button>
  );

  const layoutWidth = !isMac && (isOverlay || collapsedTarget) ? 'w-[64px]' : 'w-50';

  return (
    <div
      inert={hidden}
      className={clsx(
        'absolute left-1.5 top-1.5 bottom-1.5 select-none',
        isOverlay && !collapsed ? 'z-97' : 'z-80',
        // On macOS it stays visible until it has folded into the capsule.
        isMac
          ? 'motion-safe:transition-[visibility] motion-safe:duration-380'
          : 'transition-[width] duration-250 ease-[cubic-bezier(0.2,0,0,1)]',
        layoutWidth,
        hidden && 'invisible',
      )}
    >
      {/* Content scrolling past the sidebar's left edge stays frosted like the sidebar itself. */}
      <div
        aria-hidden="true"
        className={clsx(
          'pointer-events-none absolute -top-1.5 -bottom-1.5 -left-1.5 w-7.5 backdrop-blur-[10px]',
          isMac && 'motion-safe:transition-opacity motion-safe:duration-200',
          hidden && 'opacity-0',
        )}
      />
      <aside
        ref={panelRef}
        data-glass-tone={appearance}
        aria-label={t('sidebar.label')}
        className={clsx(
          'relative isolate h-full overflow-hidden rounded-[18px] data-morphing:overflow-visible transition-[width] duration-250 ease-[cubic-bezier(0.2,0,0,1)]',
          isOverlay && !collapsedTarget ? 'w-50' : 'w-full',
        )}
      >
        <LiquidGlassSurface lens={false} blur={10} tone={pageGlassTone(appearance)} />
        <div data-sidebar-content className="flex h-full flex-col">
          {isMac ? (
            // 与 macOS 自带应用一致：顶部只有窗口按钮；全屏时系统会隐藏它们，由应用标识代替。
            <div data-tauri-drag-region className="flex h-12 shrink-0 items-start pt-1.5 pr-3 pl-3">
              {isFullscreen && brand}
              {isOverlay && <div className="ml-auto">{collapseButton}</div>}
            </div>
          ) : (
            /* 应用标识与窗口导航 */
            <div
              data-tauri-drag-region
              className={clsx(
                'flex items-center shrink-0',
                isOverlay && !collapsed && 'w-50',
                collapsed
                  ? 'justify-center px-2 pt-3 pb-2 flex-col gap-1.5'
                  : 'justify-between h-12 mt-1 pl-3 pr-3',
              )}
            >
              {!collapsed ? (
                <>
                  {brand}
                  <div className="flex items-center gap-0.5">{isOverlay && collapseButton}</div>
                </>
              ) : (
                <div className="flex flex-col items-center gap-1">
                  <button
                    type="button"
                    onClick={onToggle}
                    aria-label={t('sidebar.expand')}
                    className="group grid size-8 place-items-center rounded-lg text-on-surface/80 hover:bg-black/6 dark:hover:bg-white/8 transition-colors"
                  >
                    <AppLogo
                      alt=""
                      className="col-start-1 row-start-1 size-5 object-contain group-hover:opacity-0 group-focus-visible:opacity-0 motion-safe:transition-opacity motion-safe:duration-150"
                    />
                    <IoMenu
                      aria-hidden="true"
                      className="col-start-1 row-start-1 text-[20px] opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100 motion-safe:transition-opacity motion-safe:duration-150"
                    />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Navigation List (.navigation__scrollable-container) */}
          <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden scrollbar-hidden px-3 pb-3">
            <div className="flex flex-col">
              <SidebarEntry
                icon={<IoSearch />}
                label={t('sidebar.search')}
                isActive={activeId === 'search'}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('search')}
              />
              <SidebarEntry
                icon={<IoHomeOutline />}
                label={t('sidebar.home')}
                isActive={activeId === 'home'}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('home')}
              />
              <div
                inert={!onlineEnabled}
                className={clsx(
                  'overflow-hidden motion-safe:transition-[height,opacity] motion-safe:duration-250 motion-safe:ease-[cubic-bezier(0.2,0,0,1)]',
                  onlineEnabled ? 'h-10' : 'h-0 opacity-0',
                )}
              >
                <SidebarEntry
                  icon={<IoCloudOutline />}
                  label={t('common.onlineMusic')}
                  isActive={activeId === 'online-music'}
                  collapsed={collapsedTarget}
                  onClick={() => handleNavigate('online-music')}
                />
              </div>
            </div>

            {/* Library Section (.navigation-items__header) */}
            <SidebarSectionLabel collapsed={collapsedTarget}>
              {t('common.library')}
            </SidebarSectionLabel>
            <div className="flex flex-col">
              <SidebarEntry
                icon={<IoMusicalNoteOutline />}
                label={t('common.songs')}
                isActive={activeId === 'library' && currentTab === 'songs'}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('library', 'songs')}
              />
              <SidebarEntry
                icon={<IoAlbumsOutline />}
                label={t('common.albums')}
                isActive={activeId === 'library' && currentTab === 'albums'}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('library', 'albums')}
              />
              <SidebarEntry
                icon={<IoMicOutline />}
                label={t('common.artists')}
                isActive={activeId === 'library' && currentTab === 'artists'}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('library', 'artists')}
              />
            </div>

            {/* Playlists Section (.navigation-items__header) */}
            <SidebarSectionLabel collapsed={collapsedTarget}>
              {t('common.playlists')}
            </SidebarSectionLabel>
            <div className="flex flex-col">
              <SidebarEntry
                icon={<IoAppsOutline />}
                label={t('sidebar.allPlaylists')}
                isActive={activeId === 'playlists' && activePlaylistDetail === null}
                collapsed={collapsedTarget}
                onClick={() => handleNavigate('playlists')}
              />
              <SidebarEntry
                icon={<FavoritesIcon />}
                label={t('common.favoriteSongs')}
                isActive={activeId === 'playlists' && activePlaylistDetail?.id === 'favorites'}
                collapsed={collapsedTarget}
                onClick={() => handleOpenPlaylist('favorites', t('common.favoriteSongs'))}
              />
              {!collapsed && (
                <div
                  inert={collapsedTarget}
                  className={clsx(
                    'flex flex-col motion-safe:transition-opacity motion-safe:duration-150',
                    collapsedTarget ? 'opacity-0' : 'opacity-100 motion-safe:starting:opacity-0',
                  )}
                >
                  {userPlaylists.map((playlist) => (
                    <SidebarEntry
                      key={playlist.id}
                      icon={
                        onlinePlaylistSource(playlist.source) ? (
                          <IoCloudOutline />
                        ) : (
                          <IoListOutline />
                        )
                      }
                      label={playlist.name}
                      isActive={
                        activeId === 'playlists' && activePlaylistDetail?.id === playlist.id
                      }
                      collapsed={collapsedTarget}
                      onClick={() => handleOpenPlaylist(playlist.id, playlist.name)}
                    />
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Bottom Settings */}
          <div className="shrink-0 border-t border-black/6 dark:border-white/6 px-3 py-2">
            <SidebarEntry
              icon={<IoSettingsOutline />}
              label={t('settings.title')}
              isActive={activeId === 'settings'}
              collapsed={collapsedTarget}
              onClick={() => handleNavigate('settings')}
            />
          </div>
        </div>
      </aside>
    </div>
  );
}
