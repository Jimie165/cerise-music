import { useState } from 'react';
import { useNavigationStore } from '@/store/useNavigationStore';

/**
 * Whether a detail covers the page. Leaving closes the detail in the same update, so a page that
 * is no longer shown keeps what applied until then.
 */
export function useCoveredPage(shown: boolean): boolean {
  const covered = useNavigationStore((state) => state.hasOverlay || !!state.activePlaylistDetail);
  const [lastCovered, setLastCovered] = useState(covered);
  if (shown && covered !== lastCovered) setLastCovered(covered);
  return shown ? covered : lastCovered;
}
