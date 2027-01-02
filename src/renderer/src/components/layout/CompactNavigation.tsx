import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { IoClose, IoCloudOutline, IoHomeOutline, IoSearch } from 'react-icons/io5';
import { LuPanelLeft, LuTextSearch } from 'react-icons/lu';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import ContentBackButton from '@/components/layout/ContentBackButton';
import ToolbarGroup from '@/components/layout/ToolbarGroup';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useListSearchStore } from '@/hooks/useListSearch';
import { selectCanGoBack, useNavigationStore } from '@/store/useNavigationStore';

/** Opens the search of the list on the page, apart from the search of all music. */
export function ListSearchButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <CustomTooltip text={label} placement="bottom">
      <button type="button" aria-label={label} onClick={onClick} className={circleButtonClassName}>
        <LuTextSearch className="text-[18px]" />
      </button>
    </CustomTooltip>
  );
}

function NavigationTab({
  label,
  icon,
  isActive = false,
  iconOnly = false,
  onClick,
}: {
  label: string;
  /** Replaces the label where the window has no room for it. */
  icon?: ReactNode;
  isActive?: boolean;
  iconOnly?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-current={isActive ? 'page' : undefined}
      onClick={onClick}
      className={clsx(
        'flex h-7 items-center justify-center rounded-full text-[13px] font-medium text-on-surface transition-colors focus-visible:outline-2 focus-visible:outline-primary [&_svg]:size-4.5',
        icon ? 'shrink-0' : 'min-w-0',
        iconOnly ? 'w-9' : icon ? 'px-3 max-[600px]:w-9 max-[600px]:px-0' : 'px-3',
        isActive ? 'bg-on-surface/10' : 'hover:bg-on-surface/5',
      )}
    >
      {icon && <span className={clsx(!iconOnly && 'min-[600px]:hidden')}>{icon}</span>}
      {!iconOnly && <span className={clsx('truncate', icon && 'max-[600px]:hidden')}>{label}</span>}
    </button>
  );
}

function ListSearchField() {
  const { t } = useTranslation();
  const search = useListSearchStore((state) => state.search)!;
  // The page's own state arrives an effect later, too late for a controlled field.
  const [value, setValue] = useState(search.query);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => inputRef.current?.focus(), []);
  const change = (query: string) => {
    setValue(query);
    search.setQuery(query);
  };
  const cancel = () => {
    search.setQuery('');
    search.setIsOpen(false);
  };
  return (
    <div className="absolute top-2 right-5 left-21 z-95 flex gap-2">
      <ToolbarGroup className="min-w-0 flex-1 gap-1.5! px-3! focus-within:outline-2 focus-within:outline-on-surface/40">
        <IoSearch aria-hidden="true" className="shrink-0 text-[16px] text-on-surface-variant" />
        <input
          ref={inputRef}
          type="search"
          aria-label={search.placeholder}
          placeholder={search.placeholder}
          value={value}
          onChange={(event) => change(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && !event.nativeEvent.isComposing) cancel();
          }}
          className="h-full min-w-0 flex-1 bg-transparent text-[13px] text-on-surface outline-none placeholder:text-on-surface-variant [&::-webkit-search-cancel-button]:appearance-none"
        />
        {value && (
          <button
            type="button"
            aria-label={t('search.clear')}
            onClick={() => {
              change('');
              inputRef.current?.focus();
            }}
            className="-mr-1.5 flex size-6 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-on-surface/10 focus-visible:outline-2 focus-visible:outline-on-surface/40"
          >
            <IoClose aria-hidden="true" />
          </button>
        )}
      </ToolbarGroup>
      <ToolbarGroup>
        <NavigationTab label={t('common.cancel')} onClick={cancel} />
      </ToolbarGroup>
    </div>
  );
}

/**
 * Navigation of a narrow window on macOS, in the row of the window buttons: the main pages, and
 * before the search the page opened from the sidebar. It is centred in the window while the page's
 * own buttons leave room for that.
 */
export default function CompactNavigation({
  onNavigate,
  onOpenSidebar,
  onBack,
}: {
  onNavigate: (page: string, tab?: string) => void;
  onOpenSidebar: () => void;
  onBack: () => void;
}) {
  const { t } = useTranslation();
  const page = useNavigationStore((state) => state.currentPage);
  const tab = useNavigationStore((state) => state.currentTab);
  const playlist = useNavigationStore((state) => state.activePlaylistDetail);
  const overlay = useNavigationStore((state) => state.activeOverlay);
  const openPlaylistDetail = useNavigationStore((state) => state.openPlaylistDetail);
  const canGoBack = useNavigationStore(selectCanGoBack);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const searching = useListSearchStore((state) => !!state.search?.isOpen);
  if (searching) return <ListSearchField />;

  const root = playlist?.root ? playlist : null;
  const current =
    page === 'library'
      ? tab === 'albums'
        ? t('common.albums')
        : tab === 'artists'
          ? t('common.artists')
          : t('common.songs')
      : page === 'playlists'
        ? (root?.name ?? t('sidebar.allPlaylists'))
        : page === 'settings'
          ? t('settings.title')
          : null;

  return (
    <>
      <ContentBackButton left={82} onBack={onBack} />
      <div className="pointer-events-none absolute inset-x-0 top-2 z-95 flex">
        <div className={clsx('flex-1 basis-0', canGoBack ? 'min-w-29' : 'min-w-21')} />
        <ToolbarGroup className="pointer-events-auto min-w-0 shrink! gap-0.5!">
          <CustomTooltip text={t('sidebar.expand')} placement="bottom">
            <NavigationTab
              iconOnly
              label={t('sidebar.expand')}
              icon={<LuPanelLeft />}
              onClick={onOpenSidebar}
            />
          </CustomTooltip>
          <NavigationTab
            label={t('sidebar.home')}
            icon={<IoHomeOutline />}
            isActive={page === 'home'}
            onClick={() => onNavigate('home')}
          />
          {onlineEnabled && (
            <NavigationTab
              label={t('common.onlineMusic')}
              icon={<IoCloudOutline />}
              isActive={page === 'online-music'}
              onClick={() => onNavigate('online-music')}
            />
          )}
          {current && (
            <NavigationTab
              label={current}
              isActive
              onClick={() => {
                if (root) openPlaylistDetail({ id: root.id, name: root.name }, true);
                else onNavigate(page, page === 'library' ? tab : undefined);
              }}
            />
          )}
          <NavigationTab
            iconOnly
            label={t('sidebar.search')}
            icon={<IoSearch />}
            isActive={page === 'search'}
            onClick={() => onNavigate('search')}
          />
        </ToolbarGroup>
        {/* Room for the buttons of the page: one or two on a playlist, none on other details. */}
        <div
          className={clsx(
            'flex-1 basis-0',
            overlay
              ? overlay.type.endsWith('playlist_detail')
                ? 'min-w-27'
                : 'min-w-5'
              : playlist
                ? 'min-w-27'
                : 'min-w-38',
          )}
        />
      </div>
    </>
  );
}
