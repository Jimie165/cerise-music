import { Menu, MenuButton, MenuItems, MenuItem } from '@headlessui/react';
import { MdFileOpen, MdFolderOpen, MdKeyboardArrowDown } from 'react-icons/md';
import clsx from 'clsx';
import { useRef } from 'react';
import MenuDismiss from '@/components/common/MenuDismiss';
import { useSelectionStore } from '@/store/useSelectionStore';

interface OpenFileMenuProps {
  onOpenFile: () => void;
  onOpenFolder: () => void;
}

export default function OpenFileMenu({ onOpenFile, onOpenFolder }: OpenFileMenuProps) {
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
              'inline-flex h-8 items-stretch overflow-hidden rounded-[8px] border border-on-surface/[0.08] dark:border-white/[0.10] text-on-surface transition-colors duration-150',
              open
                ? 'bg-on-surface/[0.10] dark:bg-white/[0.14]'
                : 'bg-on-surface/[0.05] dark:bg-white/[0.07] hover:bg-on-surface/[0.08] dark:hover:bg-white/[0.10]',
            )}
          >
            <button
              disabled={disabled}
              type="button"
              onClick={onOpenFile}
              className="inline-flex items-center gap-1.5 px-3 text-[13px] font-medium transition-colors hover:bg-on-surface/[0.04] focus:outline-none"
            >
              <MdFileOpen className="text-[16px] text-primary" aria-hidden="true" />
              <span>打开</span>
            </button>

            <span
              className="my-1.5 w-px bg-on-surface/[0.10] dark:bg-white/[0.12]"
              aria-hidden="true"
            />

            <MenuButton
              disabled={disabled}
              ref={triggerRef}
              aria-label="选择打开方式"
              className="group grid w-7 place-items-center text-on-surface-variant transition-colors hover:bg-on-surface/[0.04] hover:text-on-surface focus:outline-none"
            >
              <MdKeyboardArrowDown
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
            className="z-9999 w-44 origin-top-right overflow-hidden rounded-[10px] border border-(--content-glass-edge) bg-(--content-glass-background) p-1 text-on-surface shadow-xl backdrop-blur-xl focus:outline-none transition duration-150 ease-out data-closed:-translate-y-1 data-closed:scale-[0.98] data-closed:opacity-0"
          >
            <MenuItem>
              <button
                type="button"
                onClick={onOpenFile}
                className="group flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-menu-hover data-focus:bg-menu-hover"
              >
                <MdFileOpen className="text-[16px] text-primary" aria-hidden="true" />
                <span className="font-medium">打开音乐文件</span>
              </button>
            </MenuItem>

            <MenuItem>
              <button
                type="button"
                onClick={onOpenFolder}
                className="group flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-1.5 text-left text-[13px] transition-colors hover:bg-menu-hover data-focus:bg-menu-hover"
              >
                <MdFolderOpen className="text-[16px] text-primary" aria-hidden="true" />
                <span className="font-medium">打开音乐文件夹</span>
              </button>
            </MenuItem>
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
