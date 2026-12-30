import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Menu, MenuButton, MenuItems, Portal, Transition } from '@headlessui/react';
import { IoEllipsisHorizontal } from 'react-icons/io5';
import { MenuSurface, MenuEntries } from '@/components/common/MenuSurface';
import { snapToDevicePixel } from '@/hooks/menu/menuPosition';
import MoreIcon from '@/components/common/MoreIcon';
import CustomTooltip from '@/components/common/CustomTooltip';
import type { MenuItemData } from '@/hooks/menu/useSongOperations';
import { useMenuDismiss, useMenuScrollLock } from '@/hooks/menu/useMenuDismiss';
import CursorContextMenu from '@/components/common/CursorContextMenu';
import { shelfContextMenus } from '@/hooks/menu/shelfContextMenus';
import { openOnRelease } from '@/hooks/menu/openOnRelease';
import '@/components/common/MusicContextMenu.css';

export interface MusicContextMenuProps {
  groups?: MenuItemData[][];
  renderGroups?: (render: (groups: MenuItemData[][]) => React.ReactNode) => React.ReactNode;
  className?: string; // Wrapper class configuration
  buttonClassName?: string; // Button class configuration
  variant?: 'glass' | 'clean' | 'cover'; // Visual variant
  onOpen?: () => void; // Callback when menu is opened
  suppressCloseEvent?: boolean; // Prevent dispatching global close event on open
  tooltipText?: string; // Optional trigger tooltip
  children?: React.ReactNode; // Custom trigger content
}

/**
 * 纯 UI 组件：渲染菜单。
 * 不包含任何业务逻辑，仅根据传入的 groups 渲染项目。
 */
function MenuContent({
  open,
  close,
  children,
  menuRef,
  menuPosition,
  updateMenuPosition,
}: {
  open: boolean;
  close: () => void;
  children: React.ReactNode;
  menuRef: React.RefObject<HTMLDivElement | null>;
  menuPosition: { top: number; left: number; origin: string } | null;
  updateMenuPosition: () => void;
}) {
  const attachMenu = useCallback(
    (node: HTMLDivElement | null) => {
      menuRef.current = node;
      if (!node) return;
      updateMenuPosition();
      const observer = new ResizeObserver(updateMenuPosition);
      observer.observe(node);
      return () => {
        observer.disconnect();
        menuRef.current = null;
      };
    },
    [menuRef, updateMenuPosition],
  );
  useLayoutEffect(() => {
    if (!open) return;
    updateMenuPosition();
    let raf = 0;
    const handleViewportChange = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => updateMenuPosition());
    };

    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('scroll', handleViewportChange, true);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', handleViewportChange);
      window.removeEventListener('scroll', handleViewportChange, true);
    };
  }, [open, updateMenuPosition]);

  const positionedStyle = menuPosition
    ? { top: menuPosition.top, left: menuPosition.left, transformOrigin: menuPosition.origin }
    : { top: 0, left: 0, opacity: 0, pointerEvents: 'none' as const };

  return (
    <>
      {open && (
        <Portal>
          <div
            data-tauri-drag-region="false"
            className="fixed inset-0 z-9998"
            style={{ touchAction: 'none' }}
            onPointerDown={(e) => {
              e.preventDefault();
              close();
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              close();
            }}
            onWheel={(e) => {
              e.preventDefault();
            }}
          />
        </Portal>
      )}
      {/* MenuItems skips its leave transition when the trigger moves, as queue rows do. */}
      <Transition show={open}>
        <MenuItems
          as={MenuSurface}
          modal={false}
          portal
          static
          inert={!open}
          ref={attachMenu}
          data-menu-portal="true"
          className="menu-dropdown w-max min-w-48 max-w-80"
          style={positionedStyle}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        >
          {children}
        </MenuItems>
      </Transition>
    </>
  );
}

function MenuLifecycleEffects({
  open,
  close,
  buttonRef,
  menuRef,
}: {
  open: boolean;
  close: () => void;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
  menuRef: React.RefObject<HTMLDivElement | null>;
}) {
  const wasOpenRef = useRef(false);
  useMenuDismiss(open, menuRef, close, buttonRef);
  useMenuScrollLock(open, menuRef);

  useEffect(() => {
    if (!open) {
      if (wasOpenRef.current) {
        requestAnimationFrame(() => {
          buttonRef.current?.blur();
        });
      }
      wasOpenRef.current = false;
      return;
    }

    wasOpenRef.current = true;
    return;
  }, [open, buttonRef]);

  return null;
}

export default function MusicContextMenu(props: MusicContextMenuProps) {
  const {
    groups = [],
    renderGroups,
    className,
    buttonClassName,
    variant = 'glass',
    onOpen,
    suppressCloseEvent,
    tooltipText,
  } = props;
  const buttonRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [cursorPosition, setCursorPosition] = useState<{ x: number; y: number } | null>(null);
  const closeCursor = useCallback(() => setCursorPosition(null), []);
  // Every card and row has this menu, so until it is about to be used only its button exists.
  const [armed, setArmed] = useState(false);
  const arm = () => flushSync(() => setArmed(true));
  const hasItems = !!renderGroups || groups.some((group) => group.length > 0);
  const withGroups = (render: (groups: MenuItemData[][]) => React.ReactNode) =>
    renderGroups ? renderGroups(render) : render(groups);
  const openCursor = useCallback(
    (event: {
      preventDefault: () => void;
      stopPropagation: () => void;
      clientX: number;
      clientY: number;
    }) => {
      event.preventDefault();
      event.stopPropagation();
      if (!suppressCloseEvent) window.dispatchEvent(new CustomEvent('app:close-cursor-menus'));
      onOpen?.();
      setCursorPosition({ x: event.clientX, y: event.clientY });
    },
    [onOpen, suppressCloseEvent],
  );
  useEffect(() => {
    if (!hasItems) return;
    const target = rootRef.current?.closest<HTMLElement>('[data-music-context-target]');
    if (!target) return;
    if (target.closest('.horizontal-shelf-viewport')) {
      shelfContextMenus.set(target, openCursor);
      return () => {
        if (shelfContextMenus.get(target) === openCursor) shelfContextMenus.delete(target);
      };
    }
    const handleContextMenu = (event: MouseEvent) => {
      if (
        !(event.target instanceof Element) ||
        event.target.closest('[data-music-context-target]') !== target
      )
        return;
      openCursor(event);
    };
    target.addEventListener('contextmenu', handleContextMenu);
    return () => target.removeEventListener('contextmenu', handleContextMenu);
  }, [hasItems, openCursor]);
  const [menuPosition, setMenuPosition] = useState<{
    top: number;
    left: number;
    origin: string;
  } | null>(null);

  const getButtonClass = () => {
    if (variant === 'cover') return `cover-card-button z-20 ${buttonClassName || ''}`;
    const baseClass = `flex items-center justify-center transition-colors z-20 ${buttonClassName || 'w-8 h-8'}`;
    if (variant === 'clean') {
      return `${baseClass} text-primary dark:text-primary-light hover:opacity-80`;
    }
    return `${baseClass} rounded-full bg-white/20 backdrop-blur-md border border-white/20 text-white hover:bg-white/30`;
  };

  const updateMenuPosition = useCallback(() => {
    const buttonEl = buttonRef.current;
    const menuEl = menuRef.current;
    if (!buttonEl || !menuEl) return;

    const buttonRect = buttonEl.getBoundingClientRect();
    const menuRect = { width: menuEl.offsetWidth, height: menuEl.offsetHeight };
    const padding = 8;
    const gap = 6;

    let left = buttonRect.right - menuRect.width;
    let top = buttonRect.bottom + gap;

    if (left + menuRect.width > window.innerWidth - padding) {
      left = window.innerWidth - padding - menuRect.width;
    }
    if (left < padding) left = padding;

    let origin = 'top right';
    if (top + menuRect.height > window.innerHeight - padding) {
      // Below overflows: flip above when it fits there, otherwise rest on the bottom edge,
      // still growing out of the button.
      const above = buttonRect.top - menuRect.height - gap;
      if (above >= padding) {
        top = above;
        origin = 'bottom right';
      } else {
        top = window.innerHeight - padding - menuRect.height;
        origin = `right ${buttonRect.top + buttonRect.height / 2 - top}px`;
      }
    }
    if (top < padding) top = padding;
    top = snapToDevicePixel(top);
    left = snapToDevicePixel(left);

    setMenuPosition((prev) =>
      prev && prev.top === top && prev.left === left && prev.origin === origin
        ? prev
        : { top, left, origin },
    );
  }, []);

  // 只有当有内容时才渲染。放在 hooks 之后，避免条件调用 hooks。
  if (!hasItems) {
    return null;
  }

  const triggerProps = {
    ref: buttonRef,
    'aria-label': tooltipText,
    className: getButtonClass(),
    onDoubleClick: (event: React.MouseEvent) => event.stopPropagation(),
    onContextMenu: (event: React.MouseEvent) => {
      const target = event.currentTarget.closest<HTMLElement>('[data-music-context-target]');
      if (target && shelfContextMenus.has(target)) return;
      event.preventDefault();
      event.stopPropagation();
    },
    children:
      props.children ||
      (variant === 'cover' ? (
        <IoEllipsisHorizontal className="cover-card-menu-icon" />
      ) : (
        <MoreIcon />
      )),
  };
  const withTooltip = (trigger: React.ReactElement, open = false) =>
    tooltipText ? (
      <CustomTooltip text={tooltipText} disabled={open}>
        {trigger}
      </CustomTooltip>
    ) : (
      trigger
    );

  return (
    <div ref={rootRef} className={className}>
      {armed ? (
        <Menu as="div" className="relative">
          {({ open, close }) => (
            <>
              <MenuLifecycleEffects
                open={open}
                close={close}
                buttonRef={buttonRef}
                menuRef={menuRef}
              />
              {withTooltip(
                <MenuButton
                  {...triggerProps}
                  {...openOnRelease}
                  data-music-menu-open={open || cursorPosition !== null ? 'true' : undefined}
                  onClick={(e: React.MouseEvent) => {
                    // Stop propagation first to prevent event from triggering row click
                    e.stopPropagation();
                    setCursorPosition(null);

                    // Close any open right-click (cursor) context menus before opening this menu.
                    // Use a custom event so Headless UI's own outside-click listeners don't
                    // see a synthetic pointerdown and immediately close this menu again.
                    if (!suppressCloseEvent) {
                      window.dispatchEvent(
                        new CustomEvent('app:close-cursor-menus', { detail: buttonRef.current }),
                      );
                    }

                    // Notify parent component that menu is opening
                    // This should close the right-click menu via setContextMenu(null)
                    onOpen?.();
                  }}
                />,
                open,
              )}
              <MenuContent
                open={open}
                close={close}
                menuRef={menuRef}
                menuPosition={menuPosition}
                updateMenuPosition={updateMenuPosition}
              >
                {withGroups((items) => (
                  <MenuEntries groups={items} onClose={close} headless />
                ))}
              </MenuContent>
            </>
          )}
        </Menu>
      ) : (
        <div className="relative">
          {withTooltip(
            <button
              {...triggerProps}
              type="button"
              aria-haspopup="menu"
              aria-expanded={false}
              data-music-menu-open={cursorPosition !== null ? 'true' : undefined}
              // Swapped in on hover, so the button is not replaced in the middle of a click.
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') arm();
              }}
              onFocus={(event) => {
                if (!event.currentTarget.matches(':focus-visible')) return;
                arm();
                buttonRef.current?.focus({ preventScroll: true });
              }}
              // Touch and assistive technology come without either.
              onClick={(event) => {
                event.stopPropagation();
                arm();
                buttonRef.current?.click();
              }}
            />,
          )}
        </div>
      )}
      {cursorPosition &&
        withGroups((items) => (
          <CursorContextMenu
            x={cursorPosition.x}
            y={cursorPosition.y}
            menuGroups={items}
            onClose={closeCursor}
          />
        ))}
    </div>
  );
}
