import { create } from 'zustand';

type SelectionType = 'song' | 'album' | 'artist' | 'folder' | 'file' | 'recent' | 'playlist' | null;
type SelectionData = unknown;

interface SelectionState {
  isSelectionMode: boolean;
  selectedIds: Set<string>;
  selectedItemsMap: Map<string, SelectionData>;
  selectionType: SelectionType;
  selectableIds: Set<string>;

  toggleSelectionMode: (initialItem?: {
    id: string;
    type: SelectionType;
    data: SelectionData;
  }) => void;
  setSelectionMode: (active: boolean) => void;
  selectItem: (id: string, type: SelectionType, data: SelectionData) => void;
  deselectItem: (id: string) => void;
  toggleSelection: (id: string, type: SelectionType, data: SelectionData) => void;
  clearSelection: () => void;
  selectAll: (items: { id: string; data: SelectionData }[], type: SelectionType) => void;
  setSelectableIds: (ids: string[]) => void;

  selectAllRequested: boolean;
  setSelectAllRequested: (requested: boolean) => void;
}

const areTypesCompatible = (type1: SelectionType, type2: SelectionType): boolean => {
  const recentTypes: SelectionType[] = ['file', 'folder', 'album', 'recent', 'playlist'];
  if (recentTypes.includes(type1) && recentTypes.includes(type2)) {
    return true;
  }
  return type1 === type2;
};

export const useSelectionStore = create<SelectionState>((set, get) => ({
  isSelectionMode: false,
  selectedIds: new Set(),
  selectedItemsMap: new Map(),
  selectionType: null,
  selectableIds: new Set(),

  toggleSelectionMode: (initialItem) => {
    const { isSelectionMode, clearSelection } = get();
    if (isSelectionMode) {
      clearSelection();
      set({ isSelectionMode: false, selectionType: null });
    } else {
      set({
        isSelectionMode: true,
        selectionType: null,
        selectedIds: new Set(),
        selectedItemsMap: new Map(),
      });
      if (initialItem) {
        get().selectItem(initialItem.id, initialItem.type, initialItem.data);
      }
    }
  },

  setSelectionMode: (active: boolean) => {
    set({ isSelectionMode: active });
    if (!active) {
      get().clearSelection();
    }
  },

  selectItem: (id, type, data) => {
    set((state) => {
      if (state.selectionType && state.selectedIds.size > 0) {
        if (!areTypesCompatible(state.selectionType, type)) {
          const newMap = new Map<string, SelectionData>();
          newMap.set(id, data);
          return {
            selectionType: type,
            selectedIds: new Set([id]),
            selectedItemsMap: newMap,
          };
        }
      }

      const newSet = new Set(state.selectedIds);
      newSet.add(id);
      const newMap = new Map(state.selectedItemsMap);
      newMap.set(id, data);

      let finalType = type;
      if (
        state.selectionType &&
        areTypesCompatible(state.selectionType, type) &&
        state.selectionType !== type
      ) {
        const mixableTypes = ['file', 'folder', 'album', 'recent', 'playlist'];
        if (mixableTypes.includes(state.selectionType) && mixableTypes.includes(type as string)) {
          finalType = 'recent';
        }
      }

      return {
        selectedIds: newSet,
        selectedItemsMap: newMap,
        selectionType: finalType,
      };
    });
  },

  deselectItem: (id) => {
    set((state) => {
      const newSet = new Set(state.selectedIds);
      newSet.delete(id);
      const newMap = new Map(state.selectedItemsMap);
      newMap.delete(id);

      if (newSet.size === 0) {
        return {
          selectedIds: newSet,
          selectedItemsMap: newMap,
          selectionType: null,
          isSelectionMode: false,
        };
      }

      return { selectedIds: newSet, selectedItemsMap: newMap };
    });
  },

  toggleSelection: (id, type, data) => {
    const { selectedIds, selectItem, deselectItem } = get();
    if (selectedIds.has(id)) {
      deselectItem(id);
    } else {
      selectItem(id, type, data);
    }
  },

  clearSelection: () =>
    set((state) =>
      state.isSelectionMode ||
      state.selectionType !== null ||
      state.selectedIds.size ||
      state.selectedItemsMap.size ||
      state.selectableIds.size
        ? {
            selectedIds: new Set(),
            selectedItemsMap: new Map(),
            selectionType: null,
            isSelectionMode: false,
            selectableIds: new Set(),
          }
        : state,
    ),

  selectAll: (items, type) => {
    const ids = new Set(items.map((i) => i.id));
    const map = new Map<string, SelectionData>();
    items.forEach((i) => map.set(i.id, i.data));
    set({
      selectedIds: ids,
      selectedItemsMap: map,
      selectionType: type,
    });
  },

  setSelectableIds: (ids) => {
    set({ selectableIds: new Set(ids) });
  },

  selectAllRequested: false,
  setSelectAllRequested: (requested) => set({ selectAllRequested: requested }),
}));
