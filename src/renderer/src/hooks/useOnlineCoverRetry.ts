import { useCallback, useEffect, useRef, useState } from 'react';
import { canRetryOnlineCover } from '@/utils/mediaPath';
import { onlineArtworkUrl } from '@shared/online-artwork';
import type { CoverThumbnailSize } from '@shared/online-artwork';

/** Cooldowns have no timer: only visibility, reconnection or an explicit refresh resumes a failed cover. */
export default function useOnlineCoverRetry(
  path: string | null | undefined,
  loaded: boolean,
  size: CoverThumbnailSize | undefined,
) {
  const element = useRef<HTMLElement | null>(null);
  const [revision, setRevision] = useState(0);
  const ref = useCallback((node: HTMLElement | null) => {
    element.current = node;
  }, []);
  useEffect(() => {
    const target = element.current;
    if (!target || loaded || !onlineArtworkUrl(path)) return;
    let visible = false;
    const retry = () => {
      if (visible && canRetryOnlineCover(path, size)) setRevision((value) => value + 1);
    };
    const observer = new IntersectionObserver((entries) => {
      const next = entries.some((entry) => entry.isIntersecting);
      if (next && !visible) {
        visible = true;
        retry();
      } else visible = next;
    });
    observer.observe(target);
    window.addEventListener('online', retry);
    window.addEventListener('app:retry-online-covers', retry);
    return () => {
      observer.disconnect();
      window.removeEventListener('online', retry);
      window.removeEventListener('app:retry-online-covers', retry);
    };
  }, [path, loaded, size]);
  return { ref, element, revision };
}
