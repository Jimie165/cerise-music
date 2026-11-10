import { useEffect, useEffectEvent, useRef } from 'react';

/**
 * Loads data whenever `key` changes and hands it to `apply`, unless a newer key or unmount has
 * superseded the load. A null key loads nothing, and coming back to the key whose data was
 * applied last does not load it again. Failed loads retry on the next key change (including
 * hiding and showing the view). Deferred loads are cancelled before they start on cleanup.
 */
export function useLoad<T>(
  key: string | number | null,
  load: () => Promise<T>,
  apply: (data: T) => void,
  { defer = false, onError }: { defer?: boolean; onError?: () => void } = {},
): void {
  const appliedKey = useRef<string | number | null>(null);
  // Keep each request's loader and result handlers bound to the same render.
  const getRequest = useEffectEvent(() => ({ load, apply, onError }));
  useEffect(() => {
    if (key === null || key === appliedKey.current) return;
    let cancelled = false;
    const request = getRequest();
    const run = async (): Promise<void> => {
      try {
        const data = await request.load();
        if (cancelled) return;
        request.apply(data);
        appliedKey.current = key;
      } catch (error) {
        console.error(error);
        if (!cancelled) request.onError?.();
      }
    };
    const frame = defer ? requestAnimationFrame(() => void run()) : null;
    if (!defer) void run();
    return () => {
      cancelled = true;
      if (frame !== null) cancelAnimationFrame(frame);
    };
  }, [key, defer]);
}
