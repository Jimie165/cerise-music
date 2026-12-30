import type { PointerEvent } from 'react';

/**
 * Headless UI's menu buttons toggle as soon as the mouse goes down. With the press handled here,
 * they toggle on the click instead. Pop-up selects keep opening on the press, as on macOS.
 */
export const openOnRelease = {
  onPointerDown: (event: PointerEvent) => event.preventDefault(),
};
