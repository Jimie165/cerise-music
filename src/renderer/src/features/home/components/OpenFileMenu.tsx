import { useTranslation } from 'react-i18next';
import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { IoDocumentOutline, IoFolderOpenOutline, IoChevronDown } from 'react-icons/io5';
import clsx from 'clsx';
import { useRef } from 'react';
import MenuDismiss from '@/components/common/MenuDismiss';
import { MenuGlass } from '@/components/common/MenuSurface';
import { useSelectionStore } from '@/store/useSelectionStore';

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
              className="inline-flex items-center gap-1.5 pl-3.5 pr-3 text-[13px] font-semibold transition-colors hover:bg-on-surface/4 focus:outline-none"
            >
              <IoDocumentOutline className="text-[16px] text-primary" aria-hidden="true" />
              <span>{t('home.open')}</span>
            </button>

            <span className="my-1.5 w-px bg-on-surface/10 dark:bg-white/12" aria-hidden="true" />

            <MenuButton
              disabled={disabled}
              ref={triggerRef}
              aria-label={t('home.chooseOpen')}
              className="group grid w-8 place-items-center pr-0.5 text-on-surface-variant transition-colors hover:bg-on-surface/4 hover:text-on-surface focus:outline-none"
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
            anchor={{ to: 'bottom end', gap: 6 }}
            className="glass-panel isolate z-9999 w-44 origin-top-right rounded-[10px] p-1 text-on-surface focus:outline-none"
          >
            <MenuGlass radius={10} />
            <MenuItem>
              <button
                type="button"
                onClick={onOpenFile}
                className="group flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-menu-hover data-focus:bg-menu-hover"
              >
                <IoDocumentOutline className="text-[16px] text-primary" aria-hidden="true" />
                <span className="font-medium">{t('home.openFile')}</span>
              </button>
            </MenuItem>

            <MenuItem>
              <button
                type="button"
                onClick={onOpenFolder}
                className="group flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-menu-hover data-focus:bg-menu-hover"
              >
                <IoFolderOpenOutline className="text-[16px] text-primary" aria-hidden="true" />
                <span className="font-medium">{t('home.openFolder')}</span>
              </button>
            </MenuItem>
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
