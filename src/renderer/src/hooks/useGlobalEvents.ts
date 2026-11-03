import { useEffect } from 'react';
import { listenDesktopEvent } from '@/services/eventService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tagName = target.tagName;
  if (tagName === 'INPUT' || tagName === 'TEXTAREA' || tagName === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return false;
}

export function useGlobalEvents() {
  const { refreshFavorites, refreshRecentHistory, triggerLibraryUpdate } = useLibraryStore();
  const { togglePlayback } = usePlaybackActions();

  useEffect(() => {
    let disposed = false;
    let unlistenLibrary: (() => void) | undefined;

    const setupListeners = async () => {
      try {
        unlistenLibrary = await listenDesktopEvent('library_scan_complete', () => {
          if (disposed) return;
          void refreshFavorites().catch(console.error);
          void refreshRecentHistory().catch(console.error);
          triggerLibraryUpdate();
        });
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
  }, [refreshFavorites, refreshRecentHistory, triggerLibraryUpdate]);

  useEffect(() => {
    const handleGlobalSpace = (event: KeyboardEvent) => {
      if (event.code !== 'Space') return;
      if (event.repeat) return;
      if (isEditableTarget(event.target)) return;

      const { metadata } = usePlayerStore.getState();
      if (!metadata) return;

      event.preventDefault();
      event.stopPropagation();
      void togglePlayback();
    };

    window.addEventListener('keydown', handleGlobalSpace, { capture: true });
    return () => window.removeEventListener('keydown', handleGlobalSpace, { capture: true });
  }, [togglePlayback]);
}
