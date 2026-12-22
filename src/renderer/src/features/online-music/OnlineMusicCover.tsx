import { useCallback, useEffect, useRef, useState } from 'react';
import { IoMusicalNote } from 'react-icons/io5';
import clsx from 'clsx';
import { knownMediaPath, resolveMediaPath } from '@/utils/mediaPath';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import type { MusicProvider } from '@/features/online-music/types';
import useOnlineCoverRetry from '@/hooks/useOnlineCoverRetry';
import type { CoverThumbnailSize } from '@shared/online-artwork';

export default function OnlineMusicCover({
  path,
  provider,
  playlistId,
  className,
  thumbnail = 512,
  fallbackCover,
}: {
  path: string;
  provider: MusicProvider;
  playlistId: string;
  className?: string;
  thumbnail?: CoverThumbnailSize;
  /** Supplied by a detail page that already owns the track request. */
  fallbackCover?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const [image, setImage] = useState<{ source: string; url: string; fallback: boolean } | null>(
    () => {
      const url = knownMediaPath(path, thumbnail);
      return url ? { source: path, url, fallback: false } : null;
    },
  );
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const [loadedUrl, setLoadedUrl] = useState(image?.url ?? null);
  const [fallbackSource, setFallbackSource] = useState<{ source: string; path: string } | null>(
    null,
  );
  const { ref: retryRef, revision } = useOnlineCoverRetry(
    fallbackSource?.source === path ? fallbackSource.path : path,
    image?.source === path && Boolean(image.url),
    thumbnail,
  );
  const containerRef = useCallback(
    (node: HTMLDivElement | null) => {
      container.current = node;
      retryRef(node);
    },
    [retryRef],
  );

  useEffect(() => {
    const element = container.current;
    if (!element || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [visible]);

  useEffect(() => {
    if (!visible) return;
    let active = true;
    const load = async () => {
      let url = failedSource === path ? null : await resolveMediaPath(path, thumbnail);
      let fallback = false;
      if (!url) {
        const cover =
          fallbackCover ??
          (await onlineMusicService.tracks(provider, playlistId, 1)).items.find(
            (track) => track.cover,
          )?.cover;
        if (!active) return;
        if (cover) {
          setFallbackSource({ source: path, path: cover });
          url = await resolveMediaPath(cover, thumbnail);
        }
        fallback = true;
      }
      if (active) setImage(url ? { source: path, url, fallback } : null);
    };
    void load().catch(() => {
      if (active) setImage(null);
    });
    return () => {
      active = false;
    };
  }, [visible, path, provider, playlistId, failedSource, revision, thumbnail, fallbackCover]);

  const current = image?.source === path ? image : null;
  return (
    <div
      ref={containerRef}
      className={clsx(
        'relative flex shrink-0 items-center justify-center overflow-hidden bg-surface-container-high text-on-surface-variant',
        className,
      )}
    >
      <IoMusicalNote aria-hidden="true" className="text-5xl opacity-25" />
      {current && (
        <img
          src={current.url}
          alt=""
          onLoad={() => setLoadedUrl(current.url)}
          className={clsx(
            'absolute inset-0 h-full w-full object-cover transition-opacity duration-200 motion-reduce:transition-none',
            loadedUrl === current.url ? 'opacity-100' : 'opacity-0',
          )}
          onError={() => {
            if (current.fallback) setImage(null);
            else setFailedSource(path);
          }}
        />
      )}
    </div>
  );
}
