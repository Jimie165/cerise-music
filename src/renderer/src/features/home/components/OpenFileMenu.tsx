import { useTranslation } from 'react-i18next';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { IoDocumentOutline, IoFolderOpenOutline, IoChevronDown } from 'react-icons/io5';
import clsx from 'clsx';
import { useRef } from 'react';
import MenuDismiss from '@/components/common/MenuDismiss';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';
import { useSelectionStore } from '@/store/useSelectionStore';
import { openOnRelease } from '@/hooks/menu/openOnRelease';

interface OpenFileMenuProps {
  onOpenFile: () => void;
  onOpenFolder: () => void;
}

export default function OpenFileMenu({ onOpenFile, onOpenFolder }: OpenFileMenuProps) {
  const { t } = useTranslation();
  const disabled = useSelectionStore((state) => state.isSelectionMode);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  return (
    <Menu
      key={disabled ? 'disabled' : 'enabled'}
      as="div"
      className={clsx('relative z-20 inline-flex', disabled && 'opacity-40 pointer-events-none')}
    >
      {({ open, close }) => (
        <>
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <div
            className={clsx(
              'inline-flex h-8 items-stretch overflow-hidden rounded-full text-on-surface transition-colors duration-150',
              open
                ? 'bg-on-surface/10 dark:bg-white/[0.14]'
                : 'bg-on-surface/5 dark:bg-white/[0.07] hover:bg-on-surface/8 dark:hover:bg-white/10',
            )}
          >
            <button
              disabled={disabled}
              type="button"
              onClick={onOpenFile}
              className="inline-flex items-center gap-1.5 rounded-l-full pl-3.5 pr-3 text-[13px] font-semibold transition-colors hover:bg-on-surface/4 focus-visible:-outline-offset-2"
            >
              <IoDocumentOutline className="text-[16px] text-primary" aria-hidden="true" />
              <span>{t('home.open')}</span>
            </button>

            <span className="my-1.5 w-px bg-on-surface/10 dark:bg-white/12" aria-hidden="true" />

            <MenuButton
              {...openOnRelease}
              disabled={disabled}
              ref={triggerRef}
              aria-label={t('home.chooseOpen')}
              className="group grid w-8 place-items-center rounded-r-full pr-0.5 text-on-surface-variant transition-colors hover:bg-on-surface/4 hover:text-on-surface focus-visible:-outline-offset-2"
            >
              <IoChevronDown
                className={clsx(
                  'text-[18px] transition-transform duration-200 ease-out',
                  open && 'rotate-180',
                )}
                aria-hidden="true"
              />
            </MenuButton>
          </div>

          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-max', dropdownPanelClassName)}
          >
            <MenuGlass />
            <MenuItem>
              <button
                type="button"
                onClick={onOpenFile}
                className={clsx(dropdownItemClassName, 'justify-start! gap-2.5!')}
              >
                <IoDocumentOutline className="text-[16px] text-primary" aria-hidden="true" />
                {t('home.openFile')}
              </button>
            </MenuItem>

            <MenuItem>
              <button
                type="button"
                onClick={onOpenFolder}
                className={clsx(dropdownItemClassName, 'justify-start! gap-2.5!')}
              >
                <IoFolderOpenOutline className="text-[16px] text-primary" aria-hidden="true" />
                {t('home.openFolder')}
              </button>
            </MenuItem>
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
