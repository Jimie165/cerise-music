import { useTranslation } from 'react-i18next';
import clsx from 'clsx';
import { IoSearch, IoClose } from 'react-icons/io5';
import { circleButtonSurface } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import { useSelectionStore } from '@/store/useSelectionStore';

interface PlaylistSearchControlProps {
  isSearchOpen: boolean;
  setIsSearchOpen: (value: boolean) => void;
  searchQuery: string;
  setSearchQuery: (value: string) => void;
  suppressTooltip: boolean;
  setSuppressTooltip: (value: boolean) => void;
  /** In a detail page's toolbar: a tinted circle that opens across the whole row when narrow. */
  circle?: boolean;
  /** How many songs match, shown in the field. */
  resultCount?: number;
  placeholder?: string;
}

export default function PlaylistSearchControl({
  isSearchOpen,
  setIsSearchOpen,
  searchQuery,
  setSearchQuery,
  suppressTooltip,
  setSuppressTooltip,
  circle = false,
  resultCount,
  placeholder,
}: PlaylistSearchControlProps) {
  const { t } = useTranslation();
  const disabled = useSelectionStore((state) => state.isSelectionMode);
  return (
    <CustomTooltip
      text={t('common.search')}
      placement="bottom"
      show={suppressTooltip ? false : undefined}
      disabled={isSearchOpen || disabled}
      className={clsx(
        'min-w-0 transition-all duration-300 ease-[cubic-bezier(0.2,0,0,1)]',
        !isSearchOpen ? 'w-8' : circle ? 'w-64 @max-[720px]:w-full' : 'mr-1 w-56',
      )}
    >
      <div
        role="presentation"
        inert={disabled}
        onMouseLeave={() => setSuppressTooltip(false)}
        className={clsx(
          disabled && 'opacity-40 pointer-events-none',
          'flex h-8 w-full items-center transition-all duration-300 ease-[cubic-bezier(0.2,0,0,1)] overflow-hidden rounded-full',
          isSearchOpen
            ? 'bg-on-surface/6 focus-within:bg-on-surface/9'
            : circle
              ? circleButtonSurface
              : 'text-on-surface-variant hover:bg-menu-hover hover:text-on-surface',
        )}
        onClick={() => !disabled && !isSearchOpen && setIsSearchOpen(true)}
      >
        <div className="flex items-center w-full px-1.75 h-full">
          <IoSearch
            className={clsx(
              'text-[18px] shrink-0 transition-colors',
              isSearchOpen && 'text-on-surface-variant',
            )}
          />
          <input
            disabled={disabled}
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={placeholder ?? t('playlists.searchIn')}
            className={clsx(
              'bg-transparent border-none focus:outline-none text-sm text-on-surface ml-2 placeholder:text-on-surface-variant/50 transition-all duration-300',
              isSearchOpen ? 'w-full opacity-100' : 'w-0 opacity-0 pointer-events-none',
            )}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSearchQuery('');
                setIsSearchOpen(false);
              }
            }}
          />
          {isSearchOpen && resultCount !== undefined && (
            <span
              aria-live="polite"
              className="mx-1.5 shrink-0 whitespace-nowrap text-xs tabular-nums text-on-surface-variant"
            >
              {searchQuery && t('common.songCount', { count: resultCount })}
            </span>
          )}
          {isSearchOpen && (
            <button
              disabled={disabled}
              onClick={(e) => {
                e.stopPropagation();
                setSearchQuery('');
                setIsSearchOpen(false);
                setSuppressTooltip(true);
              }}
              className="p-1 hover:bg-on-surface/10 rounded-full text-on-surface-variant transition-colors shrink-0"
            >
              <IoClose />
            </button>
          )}
        </div>
      </div>
    </CustomTooltip>
  );
}
