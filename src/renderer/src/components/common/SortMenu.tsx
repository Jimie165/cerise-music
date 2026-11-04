import { useRef, useState } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { IoCheckmark, IoSwapVertical } from 'react-icons/io5';
import clsx from 'clsx';
import CustomTooltip from '@/components/common/CustomTooltip';
import MenuDismiss from '@/components/common/MenuDismiss';
import { useSelectionStore } from '@/store/useSelectionStore';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  dropdownTriggerClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';

interface SortMenuProps<T extends string> {
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  order?: { value: 'asc' | 'desc'; onChange: (value: 'asc' | 'desc') => void };
  className?: string;
}

export default function SortMenu<T extends string>({
  value,
  options,
  onChange,
  order,
  className,
}: SortMenuProps<T>) {
  const disabled = useSelectionStore((state) => state.isSelectionMode);
  const [suppressTooltip, setSuppressTooltip] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const itemClassName = dropdownItemClassName;

  return (
    <Menu
      key={disabled ? 'disabled' : 'enabled'}
      as="div"
      className={clsx('relative', disabled && 'opacity-40 pointer-events-none', className)}
    >
      {({ open, close }) => (
        <>
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <CustomTooltip
            text="排序方式"
            placement="bottom"
            disabled={open || disabled}
            show={suppressTooltip ? false : undefined}
          >
            <MenuButton
              disabled={disabled}
              ref={triggerRef}
              aria-label="排序方式"
              onClick={() => setSuppressTooltip(true)}
              onMouseLeave={() => setSuppressTooltip(false)}
              className={clsx(
                dropdownTriggerClassName,
                open
                  ? 'bg-menu-highlight text-on-surface shadow-sm'
                  : 'text-on-surface-variant hover:bg-menu-hover hover:text-on-surface',
              )}
            >
              <IoSwapVertical
                className={clsx(
                  'text-[18px] transition-[scale] duration-200 motion-reduce:transition-none',
                  open && 'scale-110',
                )}
              />
            </MenuButton>
          </CustomTooltip>
          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-56', dropdownPanelClassName)}
          >
            <MenuGlass />
            {options.map((option) => (
              <MenuItem key={option.value}>
                <button
                  type="button"
                  aria-pressed={value === option.value}
                  onClick={() => onChange(option.value)}
                  className={itemClassName}
                >
                  {option.label}
                  {value === option.value && <IoCheckmark className="shrink-0 text-lg" />}
                </button>
              </MenuItem>
            ))}
            {order && (
              <>
                <div className="my-1 border-t border-outline-variant/40" />
                {(['asc', 'desc'] as const).map((direction) => (
                  <MenuItem key={direction}>
                    <button
                      type="button"
                      aria-pressed={order.value === direction}
                      onClick={() => order.onChange(direction)}
                      className={itemClassName}
                    >
                      {direction === 'asc' ? '升序' : '降序'}
                      {order.value === direction && <IoCheckmark className="shrink-0 text-lg" />}
                    </button>
                  </MenuItem>
                ))}
              </>
            )}
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
