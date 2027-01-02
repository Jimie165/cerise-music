import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { create } from 'zustand';
import { useThemeStore } from '@/store/useThemeStore';
import { useCompactNavigation } from '@/hooks/useCompactNavigation';

export interface ListSearch {
  isOpen: boolean;
  setIsOpen: (open: boolean) => void;
  query: string;
  setQuery: (query: string) => void;
  placeholder: string;
}

/** The search of the list on screen, while the compact navigation shows its field. */
export const useListSearchStore = create<{ search: ListSearch | null }>(() => ({ search: null }));

/**
 * Hands the page's list search to the compact navigation, whose field takes over the toolbar row.
 * Returns whether the page shows only its results.
 */
export function useListSearch({
  active,
  contentRef,
  isOpen,
  setIsOpen,
  query,
  setQuery,
  placeholder,
}: ListSearch & { active: boolean; contentRef: RefObject<HTMLElement | null> }) {
  const compact = useCompactNavigation();
  const searching = compact && isOpen;

  useEffect(() => {
    if (!compact || !active) return;
    useListSearchStore.setState({ search: { isOpen, setIsOpen, query, setQuery, placeholder } });
    return () => useListSearchStore.setState({ search: null });
  }, [compact, active, isOpen, setIsOpen, query, setQuery, placeholder]);

  const wasSearching = useRef(searching);
  useLayoutEffect(() => {
    if (searching) contentRef.current?.closest('[data-scroll-viewport]')?.scrollTo({ top: 0 });
    if (wasSearching.current === searching) return;
    wasSearching.current = searching;
    if (useThemeStore.getState().reducedMotion) return;
    // The header above the songs changes height, so they move in from the side they came from.
    for (const section of contentRef.current?.querySelectorAll(':scope > .page-content-inset') ??
      [])
      section.animate(
        { opacity: [0, 1], translate: [`0 ${searching ? 48 : -48}px`, '0 0'] },
        { duration: 300, easing: 'cubic-bezier(0.2, 0, 0, 1)' },
      );
  }, [searching, contentRef]);

  return searching;
}
