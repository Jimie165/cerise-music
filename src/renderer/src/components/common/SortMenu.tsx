import { useTranslation } from 'react-i18next';
import { useCallback, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { IoChevronUp, IoChevronDown, IoChevronForward, IoSwapVertical } from 'react-icons/io5';
import type { IconType } from 'react-icons';
import clsx from 'clsx';
import { circleButtonClassName } from '@/components/common/circleButton';
import CustomTooltip from '@/components/common/CustomTooltip';
import MenuDismiss from '@/components/common/MenuDismiss';
import ResetSubmenuOnOpen from '@/components/common/ResetSubmenuOnOpen';
import { useSelectionStore } from '@/store/useSelectionStore';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  dropdownTriggerClassName,
  MenuCheckmark,
  MenuGlass,
} from '@/components/common/MenuSurface';
import { openOnRelease } from '@/hooks/menu/openOnRelease';

const sources = [
  { value: 'all', label: 'sort.allMusic' },
  { value: 'local', label: 'sort.localMusic' },
  { value: 'online', label: 'common.onlineMusic' },
] as const;
type Source = (typeof sources)[number]['value'];

interface SortMenuProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string; directional?: boolean }[];
  onChange: (value: T) => void;
  order?: { value: 'asc' | 'desc'; onChange: (value: 'asc' | 'desc') => void };
  source?: { value: Source; onChange: (value: Source) => void };
  favoritesOnly?: { value: boolean; onChange: (value: boolean) => void };
  icon?: IconType;
  /** Draws the trigger as a tinted circle, beside other circle buttons. */
  circleSize?: 'size-7' | 'size-8';
  className?: string;
}

export default function SortMenu<T extends string>({
  value,
  options,
  onChange,
  order,
  source,
  favoritesOnly,
  icon: Icon = IoSwapVertical,
  circleSize,
  className,
}: SortMenuProps<T>) {
  const { t } = useTranslation();
  const disabled = useSelectionStore((state) => state.isSelectionMode);
  const [suppressTooltip, setSuppressTooltip] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [showSort, setShowSort] = useState(false);
  const [menuSession, setMenuSession] = useState(0);
  const resetSubmenu = useCallback(() => {
    setShowSort(false);
    setMenuSession((session) => session + 1);
  }, []);
  const reducedMotion = useReducedMotion();
  const sortButton = useRef<HTMLButtonElement>(null);
  const submenu = useRef<HTMLDivElement>(null);
  // With filters in the menu, sorting moves into a submenu.
  const hasFilters = Boolean(source || favoritesOnly);
  const label = hasFilters ? t('sort.filterAndSort') : t('sort.sortBy');

  const sortOptions = (
    <>
      {options.map((option) => (
        <MenuItem key={option.value}>
          <button
            type="button"
            aria-pressed={value === option.value}
            aria-label={
              !hasFilters && value === option.value && order && option.directional !== false
                ? t('sort.toggle', {
                    option: option.label,
                    order: order.value === 'asc' ? t('sort.ascending') : t('sort.descending'),
                  })
                : option.label
            }
            onClick={() => {
              if (!hasFilters && value === option.value && order && option.directional !== false) {
                order.onChange(order.value === 'asc' ? 'desc' : 'asc');
              } else if (!hasFilters || option.value !== value) {
                onChange(option.value);
              }
            }}
            className={clsx(dropdownItemClassName, 'ps-1.5')}
          >
            <span className="flex flex-1 items-center gap-1 text-left">
              <MenuCheckmark checked={value === option.value} />
              <span>{option.label}</span>
            </span>
            {!hasFilters &&
              value === option.value &&
              order &&
              option.directional !== false &&
              (order.value === 'asc' ? (
                <IoChevronUp aria-hidden="true" className="shrink-0 text-base" />
              ) : (
                <IoChevronDown aria-hidden="true" className="shrink-0 text-base" />
              ))}
          </button>
        </MenuItem>
      ))}
      {hasFilters && order && (
        <>
          <div className="my-1 h-px bg-on-surface/10" />
          {(['asc', 'desc'] as const).map((direction) => (
            <MenuItem key={direction}>
              <button
                type="button"
                aria-pressed={order.value === direction}
                onClick={() => order.onChange(direction)}
                className={clsx(dropdownItemClassName, 'justify-start! gap-1! ps-1.5')}
              >
                <MenuCheckmark checked={order.value === direction} />
                {direction === 'asc' ? t('sort.ascending') : t('sort.descending')}
              </button>
            </MenuItem>
          ))}
        </>
      )}
    </>
  );

  return (
    <Menu
      key={disabled ? 'disabled' : 'enabled'}
      as="div"
      className={clsx('relative', disabled && 'opacity-40 pointer-events-none', className)}
    >
      {({ open, close }) => (
        <>
          <ResetSubmenuOnOpen open={open} reset={resetSubmenu} />
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <CustomTooltip
            text={label}
            placement="bottom"
            disabled={open || disabled}
            show={suppressTooltip ? false : undefined}
          >
            <MenuButton
              {...openOnRelease}
              disabled={disabled}
              ref={triggerRef}
              aria-label={label}
              onClick={() => setSuppressTooltip(true)}
              onMouseLeave={() => setSuppressTooltip(false)}
              className={clsx(
                circleSize
                  ? [circleButtonClassName, circleSize, '[&_svg]:size-4.5']
                  : dropdownTriggerClassName,
                circleSize && open && 'bg-black/10! dark:bg-white/16!',
                !circleSize &&
                  (open
                    ? 'bg-menu-highlight text-on-surface shadow-sm'
                    : 'text-on-surface-variant hover:bg-menu-hover hover:text-on-surface'),
              )}
            >
              <Icon
                className={clsx(
                  'text-[18px] transition-[scale] duration-200 motion-reduce:transition-none',
                  open && Icon === IoSwapVertical && 'scale-110',
                )}
              />
            </MenuButton>
          </CustomTooltip>
          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-44', dropdownPanelClassName, hasFilters && 'overflow-visible!')}
            onKeyDownCapture={(event) => {
              if (!hasFilters) return;
              const active = menuRef.current?.querySelector('[data-focus]');
              if (
                active === sortButton.current &&
                ['ArrowRight', 'Enter', ' '].includes(event.key)
              ) {
                event.preventDefault();
                event.stopPropagation();
                setShowSort(true);
                requestAnimationFrame(() => submenu.current?.querySelector('button')?.focus());
              } else if (showSort && (event.key === 'ArrowLeft' || event.key === 'Escape')) {
                event.preventDefault();
                event.stopPropagation();
                setShowSort(false);
                sortButton.current?.focus();
              }
            }}
          >
            <MenuGlass />
            {hasFilters ? (
              <>
                {source &&
                  sources.map((item) => (
                    <MenuItem key={item.value}>
                      <button
                        type="button"
                        aria-pressed={source.value === item.value}
                        onPointerEnter={() => setShowSort(false)}
                        onClick={() => source.onChange(item.value)}
                        className={clsx(dropdownItemClassName, 'justify-start! gap-1! ps-1.5')}
                      >
                        <MenuCheckmark checked={source.value === item.value} />
                        {t(item.label)}
                      </button>
                    </MenuItem>
                  ))}
                {source && favoritesOnly && <div className="my-1 h-px bg-on-surface/10" />}
                {favoritesOnly && (
                  <MenuItem>
                    <button
                      type="button"
                      aria-pressed={favoritesOnly.value}
                      onPointerEnter={() => setShowSort(false)}
                      onClick={() => favoritesOnly.onChange(!favoritesOnly.value)}
                      className={clsx(dropdownItemClassName, 'justify-start! gap-1! ps-1.5')}
                    >
                      <MenuCheckmark checked={favoritesOnly.value} />
                      {t('sort.onlyFavorites')}
                    </button>
                  </MenuItem>
                )}
                <div className="my-1 h-px bg-on-surface/10" />
                <div className="relative" onPointerEnter={() => setShowSort(true)}>
                  <MenuItem>
                    <button
                      type="button"
                      ref={sortButton}
                      aria-haspopup="menu"
                      aria-expanded={showSort}
                      onClick={(event) => {
                        event.preventDefault();
                        setShowSort(true);
                      }}
                      className={clsx(dropdownItemClassName, 'ps-5.5', showSort && 'bg-menu-hover')}
                    >
                      {t('sort.sortBy')}
                      <IoChevronForward aria-hidden="true" />
                    </button>
                  </MenuItem>
                  <AnimatePresence key={menuSession}>
                    {showSort && (
                      <motion.div
                        ref={submenu}
                        role="menu"
                        aria-label={t('sort.sortBy')}
                        initial={{ opacity: 0, scale: reducedMotion ? 1 : 0.9 }}
                        animate={{ opacity: 1, scale: 1, pointerEvents: 'auto' }}
                        exit={{ opacity: 0, scale: reducedMotion ? 1 : 0.9, pointerEvents: 'none' }}
                        transition={{ duration: reducedMotion ? 0 : 0.16, ease: 'easeOut' }}
                        className="absolute origin-top-right right-full -top-1 w-36 max-h-[calc(100vh-11rem)] overflow-y-auto rounded-xl border border-outline-variant/40 bg-surface p-1 shadow-xl"
                      >
                        {sortOptions}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </>
            ) : (
              sortOptions
            )}
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
