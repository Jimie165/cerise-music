import { useState, useEffect, useRef, useContext } from 'react';
import { IoMusicalNote, IoPerson, IoVideocamOutline } from 'react-icons/io5';
import clsx from 'clsx';
import {
  getCoverThumbnailPath,
  isVideoArtwork,
  resolveCover,
  resolveMediaPath,
} from '@/utils/mediaPath';
import type { CoverThumbnailSize } from '@/utils/mediaPath';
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
  const [fallbackSrc, setFallbackSrc] = useState<string | null>(null);
  const [imageIdentity, setImageIdentity] = useState<{ path: string; version: number } | null>(
    null,
  );
  /** The cover path whose lookup finished, so a pending lookup is told apart from "no cover". */
  const [resolvedPath, setResolvedPath] = useState<string | null>(null);
  /** The image source that finished decoding; until then the card underneath shows through. */
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const blobUrlRef = useRef<string | null>(null);
  const artworkCache = useContext(ArtworkColorCacheContext);
  const artworkBackgroundEnabled = useThemeStore((state) => state.artworkBackgroundEnabled);
  const coverPath = src || (fallbackToSongCover ? song?.cover_path : null);
  const originalPath = isVideoArtwork(coverPath) ? song?.embedded_cover_path : coverPath;
  const { ref: coverRef, revision: retryRevision } = useOnlineCoverRetry(
    originalPath,
    imageSrc !== null,
  );

  useEffect(() => {
    let isMounted = true;

    const loadCover = async () => {
      // Clean up previous blob
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }

      if (originalPath) {
        const thumbnailPath = thumbnail ? getCoverThumbnailPath(originalPath, thumbnail) : null;
        const [url, originalUrl] = await Promise.all([
          resolveMediaPath(thumbnailPath ?? originalPath),
          thumbnailPath ? resolveMediaPath(originalPath) : Promise.resolve(null),
        ]);
        if (isMounted) {
          if (url && url.startsWith('blob:')) blobUrlRef.current = url;
          setImageIdentity({ path: originalPath, version: libraryVersion });
          setFallbackSrc(originalUrl);
          setImageSrc(url);
          setResolvedPath(originalPath);
        }
        return;
      }

      // 2. Try song metadata
      if (!song) {
        if (isMounted) {
          setImageIdentity(null);
          setImageSrc(null);
        }
        return;
      }

      const url = await resolveCover(song);
      if (isMounted) {
        if (url && url.startsWith('blob:')) blobUrlRef.current = url;
        setImageIdentity(null);
        setImageSrc(url);
      }
    };

    void loadCover().catch((error: unknown) => {
      console.error(error);
      // A failed lookup falls back to the placeholder icon instead of staying blank.
      if (isMounted && originalPath) setResolvedPath(originalPath);
    });

    return () => {
      isMounted = false;
      if (blobUrlRef.current) {
        URL.revokeObjectURL(blobUrlRef.current);
        blobUrlRef.current = null;
      }
    };
  }, [song, originalPath, libraryVersion, thumbnail, retryRevision]);

  if (imageSrc) {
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
          if (fallbackSrc && imageSrc !== fallbackSrc) {
            setImageSrc(fallbackSrc);
            setFallbackSrc(null);
          }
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
