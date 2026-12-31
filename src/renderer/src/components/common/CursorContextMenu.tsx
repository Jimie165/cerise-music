import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { MenuItemData } from '@/hooks/menu/useSongOperations';
import { MenuSurface, MenuEntries } from '@/components/common/MenuSurface';
import { snapToDevicePixel } from '@/hooks/menu/menuPosition';
import { useMenuDismiss } from '@/hooks/menu/useMenuDismiss';

interface CursorContextMenuProps {
  x: number;
  y: number;
  menuGroups: MenuItemData[][];
  onClose: () => void;
  variant?: 'default' | 'apple';
  placement?: 'auto' | 'top' | 'bottom';
}

export default function CursorContextMenu({
  x,
  y,
  menuGroups,
  onClose,
  variant = 'default',
  placement = 'auto',
}: CursorContextMenuProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ top: y, left: x });
  // Closing shrinks the menu back first; the parent unmounts the menu once it ends.
  const [closing, setClosing] = useState(false);
  const close = () => setClosing(true);

  useMenuDismiss(true, ref, close);
  // Unlike the Headless UI menus, this one takes no focus and has to listen for Escape itself.
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setClosing(true);
    };
    document.addEventListener('keydown', handleKeyDown, true);
    return () => document.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  // Cards hide their hover controls until the menu has closed.
  useLayoutEffect(() => {
    document.body.setAttribute('data-cursor-menu-open', '');
    return () => document.body.removeAttribute('data-cursor-menu-open');
  }, []);

  // Smart Positioning Logic
  useLayoutEffect(() => {
    if (ref.current) {
      const menuRect = { width: ref.current.offsetWidth, height: ref.current.offsetHeight };
      const windowWidth = window.innerWidth;
      const windowHeight = window.innerHeight;

      let newTop = y;
      let newLeft = x;

      // Check horizontal overflow (right)
      if (x + menuRect.width > windowWidth) {
        newLeft = x - menuRect.width; // Flip to left
      }

      if (placement === 'top') {
        newTop = y - menuRect.height;
      } else if (placement === 'auto' && y + menuRect.height > windowHeight - 8) {
        // Below overflows: flip above when it fits there, otherwise rest on the bottom edge.
        newTop =
          y - menuRect.height >= 8 ? y - menuRect.height : windowHeight - menuRect.height - 8;
      }

      // Constrain left to 0 (don't go off-screen left)
      if (newLeft < 0) newLeft = 0;
      // Constrain top to 0 (don't go off-screen top)
      if (newTop < 0) newTop = 0;
      newTop = snapToDevicePixel(newTop);
      newLeft = snapToDevicePixel(newLeft);

      setPosition((previous) =>
        previous.top === newTop && previous.left === newLeft
          ? previous
          : { top: newTop, left: newLeft },
      );
    }
  }, [x, y, menuGroups, placement]);

  // Render using Portal to document.body. React still bubbles portal events to the
  // trigger's ancestors, so the overlay (which outlives the close animation) must not
  // let clicks reach rows that play on click.
  return createPortal(
    <>
      <div
        role="presentation"
        data-tauri-drag-region="false"
        className="fixed inset-0 z-9998"
        style={{ touchAction: 'none' }}
        onPointerDown={(e) => {
          // Let the browser clear focus on the underlying trigger without passing the click through.
          e.stopPropagation();
          close();
        }}
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => {
          e.preventDefault();
          e.stopPropagation();
          close();
        }}
        onWheel={(e) => {
          e.preventDefault();
        }}
      />
      <MenuSurface
        ref={ref}
        variant={variant}
        className="w-max min-w-48 max-w-80"
        data-menu-portal="true"
        data-menu-closing={closing || undefined}
        style={{
          top: position.top,
          left: position.left,
          transformOrigin: `${x - position.left}px ${y - position.top}px`,
        }}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onContextMenu={(event) => event.preventDefault()}
        onAnimationEnd={(event) => {
          if (event.animationName === 'menu-scale-out') onClose();
        }}
      >
        <MenuEntries groups={menuGroups} onClose={close} variant={variant} />
      </MenuSurface>
    </>,
    document.body,
  );
}
