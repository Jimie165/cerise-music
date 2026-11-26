import { useState, useEffect, useContext } from 'react';
import { IoMusicalNote, IoPerson, IoVideocamOutline } from 'react-icons/io5';
import clsx from 'clsx';
import { resolveMediaPath } from '@/utils/mediaPath';
import type { CoverThumbnailSize } from '@shared/online-artwork';
import type { SongMetadata } from '@/types';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useThemeStore } from '@/store/useThemeStore';
import { ArtworkColorCacheContext } from '@/hooks/artworkThemeContexts';
import useOnlineCoverRetry from '@/hooks/useOnlineCoverRetry';
// Actually MusicGrid logic is not exported or complex. We can just check extension.
const VIDEO_EXTENSIONS = [
  'mp4',
  'mkv',
  'avi',
  'mov',
  'webm',
  'flv',
  'm4v',
  '3gp',
  'ts',
  'rmvb',
  'wmv',
  'asf',
  'ogv',
];
const isVideo = (song?: SongMetadata | null) => {
  if (!song) return false;
  const path = song.path || (typeof song.id === 'string' ? song.id : '');
  if (!path) return false;
  const ext = path.split('.').pop()?.toLowerCase() || '';
  return VIDEO_EXTENSIONS.includes(ext);
};

interface CoverImageProps {
  song?: SongMetadata | null;
  src?: string | null; // Allow direct src
  className?: string;
  iconClassName?: string;
  thumbnail?: CoverThumbnailSize | false;
  fallbackToSongCover?: boolean;
  fallback?: 'media' | 'artist';
  onImageLoad?: (image: HTMLImageElement) => void;
}

export default function CoverImage({
  song,
  src,
  className,
  iconClassName,
  thumbnail = 512,
  fallbackToSongCover = true,
  fallback = 'media',
  onImageLoad,
}: CoverImageProps) {
  const [imageSrc, setImageSrc] = useState<string | null>(null);
  const [imageIdentity, setImageIdentity] = useState<{ path: string; version: number } | null>(
    null,
  );
  /** The cover path whose lookup finished, so a pending lookup is told apart from "no cover". */
  const [resolvedPath, setResolvedPath] = useState<string | null>(null);
  /** The image source that finished decoding; until then the card underneath shows through. */
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const artworkCache = useContext(ArtworkColorCacheContext);
  const artworkBackgroundEnabled = useThemeStore((state) => state.artworkBackgroundEnabled);
  const originalPath = src || (fallbackToSongCover ? song?.cover_path : null);
  const { ref: coverRef, revision: retryRevision } = useOnlineCoverRetry(
    originalPath,
    imageSrc !== null && resolvedPath === originalPath,
    thumbnail || undefined,
  );

  useEffect(() => {
    let isMounted = true;

    const loadCover = async () => {
      const url = await resolveMediaPath(originalPath, thumbnail || undefined);
      if (isMounted) {
        setImageIdentity(originalPath ? { path: originalPath, version: libraryVersion } : null);
        setImageSrc(url);
        setResolvedPath(originalPath ?? null);
      }
    };

    void loadCover().catch((error: unknown) => {
      console.error(error);
      // A failed lookup falls back to the placeholder icon instead of staying blank.
      if (isMounted) {
        setImageSrc(null);
        setResolvedPath(originalPath ?? null);
      }
    });

    return () => {
      isMounted = false;
    };
  }, [originalPath, libraryVersion, thumbnail, retryRevision]);

  if (imageSrc && resolvedPath === originalPath) {
    return (
      <img
        ref={coverRef}
        crossOrigin={
          onImageLoad && imageSrc.startsWith('cerise-resource:') ? 'anonymous' : undefined
        }
        src={imageSrc}
        className={clsx('w-full h-full object-cover', className)}
        alt={song?.title || 'Cover'}
        loading="lazy"
        decoding="async"
        data-cover-image
        data-cover-loaded={loadedSrc === imageSrc ? '' : undefined}
        onLoad={(event) => {
          setLoadedSrc(imageSrc);
          if (imageIdentity?.path === originalPath && imageIdentity?.version === libraryVersion)
            onImageLoad?.(event.currentTarget);
          if (artworkBackgroundEnabled && imageIdentity) {
            artworkCache?.prime(imageIdentity.path, imageIdentity.version, event.currentTarget);
          }
        }}
        onError={() => {
          if (thumbnail && originalPath)
            void resolveMediaPath(originalPath)
              .then((url) => {
                if (url && url !== imageSrc)
                  setImageSrc((current) => (current === imageSrc ? url : current));
              })
              .catch(console.error);
        }}
      />
    );
  }

  // A cover that is still being looked up stays blank instead of flashing the placeholder icon.
  if (originalPath && resolvedPath !== originalPath)
    return <div ref={coverRef} data-cover-pending className={clsx('w-full h-full', className)} />;

  return (
    <div
      ref={coverRef}
      className={clsx(
        'w-full h-full flex items-center justify-center text-neutral-400 bg-neutral-200 dark:bg-neutral-800',
        className,
      )}
    >
      {fallback === 'artist' ? (
        <IoPerson className={clsx('w-1/2 h-1/2', iconClassName)} />
      ) : isVideo(song) ? (
        <IoVideocamOutline className={clsx('w-1/2 h-1/2', iconClassName)} />
      ) : (
        <IoMusicalNote className={clsx('w-1/2 h-1/2', iconClassName)} />
      )}
    </div>
  );
}
