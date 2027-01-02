import { useCallback, useEffect } from 'react';
import type { MouseEvent, RefObject } from 'react';
import { useSelectionStore } from '@/store/useSelectionStore';
import type { SelectableItem } from '@/store/useSelectionStore';
import { hasPrimaryModifier } from '@/utils/keyboardShortcuts';
import type { MusicItem } from '@/utils/musicItemUtils';

interface SelectableList {
  ref: RefObject<HTMLElement | null>;
  getItems: () => SelectableItem[];
}

const mountedLists = new Set<SelectableList>();

export function clearSelectionOnBackgroundClick({ currentTarget, target }: MouseEvent) {
  // Releasing the scrollbar thumb also produces a click. Keep the Shift anchor across scrolling.
  if (
    target instanceof Element &&
    currentTarget.contains(target) &&
    !target.closest('button, a, input, .overlay-scrollbar')
  )
    useSelectionStore.getState().clearSelection();
}

/** Ctrl+A for the list on screen. Undefined without one. */
export function getSelectAll(): (() => void) | undefined {
  // Even a detail with no selectable list blocks selection on the page behind it.
  const layer = [...document.querySelectorAll('[data-detail-layer]:not([inert])')].at(-1);
  const visible = [...mountedLists].filter(({ ref }) => {
    const element = ref.current;
    return (
      element &&
      (!layer || layer.contains(element)) &&
      !element.closest('[inert], [aria-hidden="true"]') &&
      element.checkVisibility({ opacityProperty: true, visibilityProperty: true })
    );
  });
  if (!visible.length) return;
  const top = visible.reduce((list, other) =>
    list.ref.current!.compareDocumentPosition(other.ref.current!) & Node.DOCUMENT_POSITION_FOLLOWING
      ? other
      : list,
  );
  const items = top.getItems();
  return items.length ? () => useSelectionStore.getState().replaceSelection(items) : undefined;
}

/**
 * Selecting in a list as on the desktop: Ctrl (Command on macOS) adds or removes an item, Shift selects up to it.
 * `getId` must be stable.
 */
export function useItemSelection<T extends MusicItem>(
  data: T[],
  getId: (item: T, index: number) => string,
  ref: RefObject<HTMLElement | null>,
) {
  const getItems = useCallback(
    () => data.map((item, index) => ({ id: getId(item, index), data: item })),
    [data, getId],
  );

  useEffect(() => {
    const list = { ref, getItems };
    mountedLists.add(list);
    return () => {
      mountedLists.delete(list);
    };
  }, [ref, getItems]);

  const select = useCallback(
    (id: string, item: T) => useSelectionStore.getState().replaceSelection([{ id, data: item }]),
    [],
  );

  // Items filtered out or removed since they were selected are not acted on.
  const keepMenuSelection = useCallback(
    (id: string) => {
      const { selectedItems, keepOnly } = useSelectionStore.getState();
      if (selectedItems.size < 2 || !selectedItems.has(id)) return false;
      keepOnly(getItems());
      return useSelectionStore.getState().selectedItems.size > 1;
    },
    [getItems],
  );

  const selectForMenu = useCallback(
    (id: string, item: T) => {
      if (!keepMenuSelection(id)) select(id, item);
    },
    [keepMenuSelection, select],
  );

  /** For `onClickCapture`, so links and buttons in the item select it as well. Song covers play. */
  const selectWithModifiers = useCallback(
    (event: MouseEvent, id: string) => {
      // Menus opened from the item are in a portal, whose events React also passes through here.
      if (!event.currentTarget.contains(event.target as Node)) return;
      const adding = hasPrimaryModifier(event);
      if (!adding && !event.shiftKey) return;
      if ((event.target as Element).closest('[data-song-cover]')) return;
      event.preventDefault();
      event.stopPropagation();
      useSelectionStore.getState().select(getItems(), id, { adding, shiftKey: event.shiftKey });
    },
    [getItems],
  );

  /** A click on a card opens it, so cards are only selected with Ctrl or Shift. */
  const getCardHandlers = (id: string, openSelectionMenu: (event: MouseEvent) => void) => ({
    'data-selectable': true,
    onClickCapture: (event: MouseEvent) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      if (hasPrimaryModifier(event) || event.shiftKey) selectWithModifiers(event, id);
      else useSelectionStore.getState().clearSelection();
    },
    onContextMenuCapture: (event: MouseEvent) => {
      if (!event.currentTarget.contains(event.target as Node)) return;
      // A single card keeps its own menu.
      if (!keepMenuSelection(id)) {
        useSelectionStore.getState().clearSelection();
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      openSelectionMenu(event);
    },
  });

  return { select, selectForMenu, selectWithModifiers, getCardHandlers };
}

export const selectedCoverClassName = 'outline-3 outline-offset-2 outline-primary';
