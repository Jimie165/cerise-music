import { useEffect, useLayoutEffect, type RefObject } from 'react';
import { create } from 'zustand';
import { useCompactNavigation } from '@/hooks/useCompactNavigation';

interface ListSearch {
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

  useLayoutEffect(() => {
    if (searching) contentRef.current?.closest('[data-scroll-viewport]')?.scrollTo({ top: 0 });
  }, [searching, contentRef]);

  return searching;
}
