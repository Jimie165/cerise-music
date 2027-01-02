import { useSyncExternalStore } from 'react';
import { isMac } from '@/utils/platform';
import { COMPACT_SIDEBAR_BREAKPOINT } from '@/utils/sidebarLayout';

const subscribe = (onChange: () => void) => {
  window.addEventListener('resize', onChange);
  return () => window.removeEventListener('resize', onChange);
};
const isCompact = () => isMac && window.innerWidth < COMPACT_SIDEBAR_BREAKPOINT;

/** Whether the navigation capsule stands in for the sidebar: in a narrow window on macOS. */
export const useCompactNavigation = () => useSyncExternalStore(subscribe, isCompact);
