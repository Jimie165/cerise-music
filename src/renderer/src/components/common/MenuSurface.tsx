import { forwardRef } from 'react';
import type { ComponentPropsWithoutRef } from 'react';
import { MenuItem } from '@headlessui/react';
import { IoCheckmark } from 'react-icons/io5';
import type { MenuItemData } from '@/hooks/menu/useSongOperations';
import LiquidGlassSurface from '@/components/common/LiquidGlassSurface';
import { useThemeStore } from '@/store/useThemeStore';
import { menuGlassTone, type GlassAppearance } from '@/utils/liquidGlass';

export const dropdownPanelClassName =
  'glass-panel isolate z-9999 origin-top-right rounded-xl p-1 text-on-surface [--anchor-gap:8px] focus:outline-none';
export const dropdownItemClassName =
  'flex w-full items-center justify-between gap-3 rounded-lg px-3 py-1.5 text-sm text-on-surface transition-colors hover:bg-menu-hover data-focus:bg-menu-hover aria-pressed:bg-menu-highlight';
export const dropdownTriggerClassName =
  'flex size-8 items-center justify-center rounded-full transition-[background-color,color,scale,box-shadow] duration-200 active:scale-95 motion-reduce:transition-none';

export function MenuCheckmark({
  checked,
  className = '',
  icon: Icon = IoCheckmark,
}: {
  checked: boolean;
  className?: string;
  icon?: MenuItemData['icon'];
}) {
  return (
    <span
      aria-hidden="true"
      className={`flex h-[1em] w-3 shrink-0 items-center justify-center ${checked ? '' : 'invisible'} ${className}`}
    >
      <Icon className="size-[1em] shrink-0 [&_path]:stroke-44" />
    </span>
  );
}

/** Liquid glass backing for a menu panel; the panel must be positioned and `isolate`. */
export function MenuGlass({
  radius = 12,
  appearance,
}: {
  radius?: number;
  appearance?: GlassAppearance;
}) {
  const isDark = useThemeStore((state) => state.isDark);
  return (
    <LiquidGlassSurface
      radius={radius}
      refraction={14}
      maxBezel={16}
      blur={8}
      tone={menuGlassTone(appearance ?? (isDark ? 'dark' : 'light'))}
    />
  );
}

export const MenuSurface = forwardRef<
  HTMLDivElement,
  ComponentPropsWithoutRef<'div'> & { variant?: 'default' | 'apple' }
>(function MenuSurface({ variant = 'default', className = '', children, ...props }, ref) {
  const apple = variant === 'apple';
  return (
    <div
      {...props}
      ref={ref}
      className={`glass-panel menu-surface fixed isolate z-9999 rounded-xl p-1 text-sm focus:outline-none pointer-events-auto ${
        apple ? 'text-white' : 'text-on-surface'
      } ${className}`}
    >
      <MenuGlass appearance={apple ? 'dark' : undefined} />
      {children}
    </div>
  );
});

export function MenuEntries({
  groups,
  onClose,
  headless = false,
  variant = 'default',
}: {
  groups: MenuItemData[][];
  onClose: () => void;
  headless?: boolean;
  variant?: 'default' | 'apple';
}) {
  const apple = variant === 'apple';
  return groups.map((group, index) => (
    <div key={index}>
      {index > 0 && <div className={`my-1 h-px ${apple ? 'bg-white/10' : 'bg-on-surface/10'}`} />}
      {group.map((item) => {
        const checkable = item.checked !== undefined;
        const button = (
          <button
            type="button"
            disabled={item.disabled}
            aria-pressed={item.checked}
            onClick={(event) => {
              event.stopPropagation();
              if (item.keepOpen) event.preventDefault();
              item.onClick();
              if (!item.keepOpen) onClose();
            }}
            className={`group flex w-full items-center gap-3 rounded-lg py-1.5 pe-3 text-left transition-colors enabled:hover:bg-menu-hover data-focus:bg-menu-hover disabled:opacity-30 disabled:cursor-default ${checkable ? 'ps-1.5' : 'ps-3'} ${apple ? 'font-medium' : ''} ${item.variant === 'danger' ? (apple ? 'text-red-400' : 'text-red-600 dark:text-red-400') : ''}`}
          >
            <div className={`flex min-w-0 flex-1 items-center ${checkable ? 'gap-1' : 'gap-2.5'}`}>
              {checkable ? (
                <MenuCheckmark checked={item.checked === true} icon={item.icon} />
              ) : (
                item.icon && (
                  <item.icon
                    aria-hidden="true"
                    // Outline icons are drawn thinner than the others, which makes them look paler.
                    className={`shrink-0 text-base [&_[stroke-width='32']]:stroke-44 ${apple ? '' : 'opacity-70'}`}
                  />
                )
              )}
              <span className="truncate">{item.label}</span>
            </div>
            {!apple && item.suffix}
          </button>
        );
        return headless ? (
          <MenuItem key={item.id} disabled={item.disabled}>
            {button}
          </MenuItem>
        ) : (
          <div key={item.id}>{button}</div>
        );
      })}
    </div>
  ));
}
