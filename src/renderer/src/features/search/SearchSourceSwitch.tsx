import { useTranslation } from 'react-i18next';
import { useId, useRef } from 'react';
import clsx from 'clsx';
import { AnimatePresence, motion } from 'framer-motion';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { IoCheckmark } from 'react-icons/io5';
import CustomTooltip from '@/components/common/CustomTooltip';
import MenuDismiss from '@/components/common/MenuDismiss';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';
import MusicPlatformIcon from '@/features/online-music/MusicPlatformIcon';
import { musicProviders } from '@/features/online-music/types';
import type { MusicProvider } from '@/features/online-music/types';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { openOnRelease } from '@/hooks/menu/openOnRelease';
import { useThemeStore } from '@/store/useThemeStore';

const sources = [
  { value: 'online', label: 'common.onlineMusic' },
  { value: 'library', label: 'search.yourLibrary' },
] as const;

export function PlatformMenu({
  provider: activeProvider,
  providers,
  label,
}: {
  provider?: MusicProvider;
  providers?: MusicProvider[];
  label?: string;
}) {
  const { t } = useTranslation();
  const storedProvider = useOnlineMusicSettings((state) => state.provider);
  const setProvider = useOnlineMusicSettings((state) => state.setProvider);
  const provider = activeProvider ?? storedProvider;
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const items = providers
    ? musicProviders.filter((item) => providers.includes(item))
    : musicProviders;
  const name = t(`providers.${provider}`);

  return (
    <Menu as="div" className="relative">
      {({ open, close }) => (
        <>
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <CustomTooltip text={name} disabled={open} placement="bottom">
            <MenuButton
              {...openOnRelease}
              ref={triggerRef}
              aria-label={t('search.currentService', {
                label: label ?? t('search.service'),
                service: name,
              })}
              className={clsx(
                'grid size-8 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary',
                open && 'bg-primary/10',
              )}
            >
              <MusicPlatformIcon provider={provider} className="size-7" />
            </MenuButton>
          </CustomTooltip>
          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-max min-w-52', dropdownPanelClassName)}
          >
            <MenuGlass />
            {items.map((item) => (
              <MenuItem key={item}>
                <button
                  type="button"
                  aria-pressed={provider === item}
                  onClick={() => setProvider(item)}
                  className={dropdownItemClassName}
                >
                  <span className="flex items-center gap-2.5">
                    <MusicPlatformIcon provider={item} className="size-5 text-primary" />
                    {t(`providers.${item}`)}
                  </span>
                  {provider === item && <IoCheckmark className="text-sm shrink-0" />}
                </button>
              </MenuItem>
            ))}
          </MenuItems>
        </>
      )}
    </Menu>
  );
}

export default function SearchSourceSwitch() {
  const { t } = useTranslation();
  const source = useNavigationStore((state) => state.searchSource);
  const setSource = useNavigationStore((state) => state.setSearchSource);
  const reducedMotion = useThemeStore((state) => state.reducedMotion);
  const id = useId();

  return (
    <div className="flex items-center gap-2">
      <AnimatePresence initial={false}>
        {source === 'online' && (
          <motion.div
            key="platform"
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ duration: reducedMotion ? 0 : 0.15 }}
          >
            <PlatformMenu />
          </motion.div>
        )}
      </AnimatePresence>
      <div className="flex h-8 items-center gap-0.5 rounded-full bg-surface-container-lowest p-0.5 shadow-[0_1px_3px_rgba(0,0,0,0.12),0_0_0_0.5px_rgba(0,0,0,0.06)] dark:bg-white/[0.1] dark:shadow-[inset_0_0_0_0.5px_rgba(255,255,255,0.1)]">
        {sources.map((item) => {
          const active = source === item.value;
          return (
            <button
              key={item.value}
              type="button"
              aria-pressed={active}
              onClick={() => {
                if (active) return;
                useSelectionStore.getState().clearSelection();
                setSource(item.value);
              }}
              className={clsx(
                'relative h-7 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors focus-visible:outline-2 focus-visible:outline-primary motion-reduce:transition-none',
                active ? 'text-on-surface' : 'text-on-surface-variant hover:text-on-surface',
              )}
            >
              {active && (
                <motion.span
                  layoutId={`${id}-active`}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-full bg-on-surface/8 dark:bg-white/12"
                  transition={
                    reducedMotion
                      ? { duration: 0 }
                      : { type: 'spring', stiffness: 450, damping: 38 }
                  }
                />
              )}
              <span className="relative">{t(item.label)}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
