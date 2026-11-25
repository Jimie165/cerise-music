import { useShallow } from 'zustand/react/shallow';
import { useEffect } from 'react';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { RecentItem } from '@/types';

/**
 * Scopes the selection bar's "select all" to the recent items on screen. Only the visible view is
 * active, so the home shelf and the full history page underneath an overlay never both answer.
 */
export function useRecentSelection(items: RecentItem[], active: boolean) {
  const {
    isSelectionMode,
    selectAllRequested,
    setSelectAllRequested,
    selectAll,
    setSelectableIds,
  } = useSelectionStore(
    useShallow((state) => ({
      isSelectionMode: state.isSelectionMode,
      selectAllRequested: state.selectAllRequested,
      setSelectAllRequested: state.setSelectAllRequested,
      selectAll: state.selectAll,
      setSelectableIds: state.setSelectableIds,
    })),
  );
  useEffect(() => {
    if (!active || !selectAllRequested || !isSelectionMode) return;
    selectAll(
      items.map((item) => ({ id: item.id, data: item })),
      'recent',
    );
    setSelectAllRequested(false);
  }, [active, selectAllRequested, isSelectionMode, items, selectAll, setSelectAllRequested]);
  useEffect(() => {
    if (!active || !isSelectionMode) return;
    setSelectableIds(items.map((item) => item.id));
  }, [active, isSelectionMode, items, setSelectableIds]);
}
