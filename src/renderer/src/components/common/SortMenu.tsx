import { useRef, useState } from 'react';
import { Menu, MenuButton, MenuItem, MenuItems } from '@headlessui/react';
import { IoCheckmark, IoChevronUp, IoChevronDown, IoSwapVertical } from 'react-icons/io5';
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
  options: readonly { value: T; label: string; directional?: boolean }[];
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
                  aria-label={
                    value === option.value && order && option.directional !== false
                      ? `${option.label}，${order.value === 'asc' ? '升序' : '降序'}，点击切换`
                      : option.label
                  }
                  onClick={() => {
                    if (value === option.value && order && option.directional !== false) {
                      order.onChange(order.value === 'asc' ? 'desc' : 'asc');
                    } else {
                      onChange(option.value);
                    }
                  }}
                  className={itemClassName}
                >
                  <span
                    aria-hidden="true"
                    className="flex size-4 shrink-0 items-center justify-center"
                  >
                    {value === option.value && <IoCheckmark className="text-lg" />}
                  </span>
                  <span className="flex-1 text-left">{option.label}</span>
                  {value === option.value &&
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
          </MenuItems>
        </>
      )}
    </Menu>
  );
}
