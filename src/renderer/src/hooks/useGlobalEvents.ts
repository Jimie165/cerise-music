import { useEffect } from 'react';
import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import i18n from '@/i18n/index';
import toast from 'react-hot-toast';

export function useGlobalEvents() {
  // Select the actions alone: the whole store would re-render App on every library change.
  const refreshFavorites = useLibraryStore((state) => state.refreshFavorites);
  const refreshLibrarySnapshots = useLibraryStore((state) => state.refreshLibrarySnapshots);
  const triggerLibraryUpdate = useLibraryStore((state) => state.triggerLibraryUpdate);

  useEffect(() => {
    let disposed = false;
    let unlistenLibrary: (() => void) | undefined;

    const setupListeners = async () => {
      try {
        unlistenLibrary = await listenDesktopEvent<{ failed: number }>(
          'library_scan_complete',
          ({ payload }) => {
            if (disposed) return;
            if (payload.failed > 0)
              toast.error(i18n.t('app.scanFailures', { count: payload.failed }), {
                id: 'library-scan-errors',
              });
            void refreshFavorites().catch(console.error);
            void refreshLibrarySnapshots().catch(console.error);
            triggerLibraryUpdate();
          },
        );
        if (disposed) {
          unlistenLibrary();
        }
      } catch (err) {
        console.error('Failed to listen to global events:', err);
      }
    };

    void setupListeners().catch(console.error);

    return () => {
      disposed = true;
      if (unlistenLibrary) unlistenLibrary();
    };
  }, [refreshFavorites, refreshLibrarySnapshots, triggerLibraryUpdate]);
}
