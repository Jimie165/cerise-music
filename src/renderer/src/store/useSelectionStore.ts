import { create } from 'zustand';
import type { MusicItem } from '@/utils/musicItemUtils';

export interface SelectableItem {
  id: string;
  data: MusicItem;
}

interface SelectionState {
  selectedItems: ReadonlyMap<string, MusicItem>;
  /** Where a Shift click starts its range; without one, at the top of the list. */
  anchorId: string | null;

  /** Applies a click on `id`; `items` is the list it is in, in the order shown. */
  select: (
    items: SelectableItem[],
    id: string,
    modifiers: { ctrlKey: boolean; shiftKey: boolean },
  ) => void;
  replaceSelection: (items: SelectableItem[]) => void;
  /** Drops selected items that are not in `items` and puts the rest in its order. */
  keepOnly: (items: SelectableItem[]) => void;
  clearSelection: () => void;
}

const toMap = (items: SelectableItem[]) => new Map(items.map(({ id, data }) => [id, data]));

export const useSelectionStore = create<SelectionState>((set, get) => ({
  selectedItems: new Map(),
  anchorId: null,

  select: (items, id, { ctrlKey, shiftKey }) => {
    const { selectedItems, anchorId } = get();
    // Ctrl adds to what is selected in this list; songs since filtered out or removed drop out.
    const isKept = (item: SelectableItem) => ctrlKey && selectedItems.has(item.id);
    if (shiftKey) {
      const clicked = items.findIndex((item) => item.id === id);
      const anchor = items.findIndex((item) => item.id === anchorId);
      // With nothing clicked before, the range starts at the top of the list.
      const from = Math.max(anchor, 0);
      const [first, last] = from < clicked ? [from, clicked] : [clicked, from];
      set({
        selectedItems: toMap(
          items.filter((item, index) => (index >= first && index <= last) || isKept(item)),
        ),
        anchorId: items[from].id,
      });
      return;
    }
    set({
      selectedItems: toMap(items.filter((item) => (item.id === id ? !isKept(item) : isKept(item)))),
      anchorId: id,
    });
  },

  replaceSelection: (items) => set({ selectedItems: toMap(items), anchorId: items[0].id }),

  keepOnly: (items) =>
    set(({ selectedItems }) => ({
      selectedItems: toMap(items.filter((item) => selectedItems.has(item.id))),
    })),

  clearSelection: () => {
    if (get().selectedItems.size || get().anchorId !== null)
      set({ selectedItems: new Map(), anchorId: null });
  },
}));
