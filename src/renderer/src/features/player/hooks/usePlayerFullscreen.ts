import { useCallback, useEffect, useRef } from 'react';
import { useFullscreen } from '@/hooks/useFullscreen';
import { systemService } from '@/services/systemService';

export function usePlayerFullscreen(isOpen: boolean) {
  const isFullscreen = useFullscreen();
  // The player leaves fullscreen on closing only if it was the one to enter it.
  const enteredRef = useRef(false);
  const transitionRef = useRef<Promise<void> | null>(null);

  const changeFullscreen = useCallback((fullscreen: boolean) => {
    const change = async () => {
      enteredRef.current = fullscreen;
      await systemService.setFullscreen(fullscreen);
    };

    // Closing the player must wait for an in-flight entry before leaving fullscreen.
    const transition = (transitionRef.current ?? Promise.resolve())
      .catch(() => undefined)
      .then(change);
    transitionRef.current = transition;
    const clear = () => {
      if (transitionRef.current === transition) transitionRef.current = null;
    };
    void transition.then(clear, clear);
    return transition;
  }, []);

  const exitFullscreen = useCallback(() => changeFullscreen(false), [changeFullscreen]);
  const toggleFullscreen = useCallback(async () => {
    if (transitionRef.current) return;
    try {
      await changeFullscreen(!(await systemService.isFullscreen()));
    } catch (error) {
      console.error('Failed to toggle fullscreen', error);
    }
  }, [changeFullscreen]);

  useEffect(() => {
    if (!isFullscreen) enteredRef.current = false;
  }, [isFullscreen]);

  useEffect(() => {
    if (!isOpen && enteredRef.current) {
      void exitFullscreen().catch((error) => console.error('Failed to exit fullscreen', error));
    }
  }, [isOpen, exitFullscreen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !isFullscreen) return;
      event.preventDefault();
      event.stopPropagation();
      void exitFullscreen().catch((error) => console.error('Failed to exit fullscreen', error));
    };
    window.addEventListener('keydown', handleEscape, { capture: true });
    return () => window.removeEventListener('keydown', handleEscape, { capture: true });
  }, [isOpen, isFullscreen, exitFullscreen]);

  return { isFullscreen, toggleFullscreen, exitFullscreen };
}
