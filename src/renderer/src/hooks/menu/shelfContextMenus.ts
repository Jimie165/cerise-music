import type { MouseEvent } from 'react';

export const shelfContextMenus = new WeakMap<HTMLElement, (event: MouseEvent) => void>();
