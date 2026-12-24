import { useState, useEffect, useMemo, useRef } from 'react';
import { IoMusicalNote } from 'react-icons/io5';
import clsx from 'clsx';
import { knownMediaPath, resolveMediaPath } from '@/utils/mediaPath';
import type { SongMetadata } from '@/types';
import { useLibraryStore } from '@/store/useLibraryStore';
import i18n from '@/i18n/index';

interface PlaylistCoverCollageProps {
  songs: SongMetadata[];
  className?: string;
  iconClassName?: string;
  coverPaths?: string[];
}

/**
 * 播放列表封面拼接组件
 * - 4首及以上歌曲: 显示2x2拼接封面
 * - 少于4首歌曲: 显示第一首歌曲封面
 * - 无歌曲: 显示默认图标
 */
export default function PlaylistCoverCollage({
  songs,
  className,
  iconClassName,
  coverPaths,
}: PlaylistCoverCollageProps) {
  const [resolved, setResolved] = useState<{ paths: string[]; urls: (string | null)[] }>({
    paths: [],
    urls: [],
  });
  const libraryVersion = useLibraryStore((s) => s.libraryVersion);
  const blobUrlsRef = useRef<string[]>([]);

  const paths = useMemo(() => {
    const unique = Array.from(
      new Set(
        coverPaths?.length
          ? coverPaths
          : songs.map((song) => song.cover_path).filter((path): path is string => !!path),
      ),
    ).slice(0, 4);
    return unique.length < 4 ? unique.slice(0, 1) : unique;
  }, [songs, coverPaths]);
  // Covers shown before render at once while their lookup checks them again.
  const known = resolved.paths === paths ? [] : paths.map((path) => knownMediaPath(path, 512));
  const coverUrls = known.length > 0 && known.every(Boolean) ? known : resolved.urls;

  useEffect(() => {
    let isMounted = true;

    const loadCovers = async () => {
      const urls = await Promise.all(paths.map((path) => resolveMediaPath(path, 512)));
      if (isMounted) setResolved({ paths, urls });
    };
    void loadCovers().catch(console.error);

    return () => {
      isMounted = false;
      blobUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      blobUrlsRef.current = [];
    };
  }, [paths, libraryVersion]);

  useEffect(() => {
    const nextBlobUrls = resolved.urls.filter((u): u is string => !!u && u.startsWith('blob:'));
    const prev = blobUrlsRef.current;
    prev.forEach((u) => {
      if (!nextBlobUrls.includes(u)) URL.revokeObjectURL(u);
    });
    blobUrlsRef.current = nextBlobUrls;
  }, [resolved.urls]);

  // 无封面：显示默认图标
  if (coverUrls.length === 0) {
    return (
      <div
        className={clsx(
          'w-full h-full flex items-center justify-center bg-neutral-200 dark:bg-neutral-800',
          className,
        )}
      >
        <IoMusicalNote className={clsx('text-4xl text-neutral-400', iconClassName)} />
      </div>
    );
  }

  // 单封面（少于4首歌曲）
  if (coverUrls.length === 1 && coverUrls[0]) {
    return (
      <img
        src={coverUrls[0]}
        className={clsx('w-full h-full object-cover', className)}
        alt={i18n.t('artwork.title')}
      />
    );
  }

  // 4封面拼接
  return (
    <div className={clsx('w-full h-full grid grid-cols-2 grid-rows-2', className)}>
      {coverUrls.slice(0, 4).map((url, index) =>
        url ? (
          <img key={index} src={url} className="w-full h-full object-cover" alt="" />
        ) : (
          <div
            key={index}
            className="w-full h-full bg-neutral-300 dark:bg-neutral-700 flex items-center justify-center"
          >
            <IoMusicalNote className="text-neutral-400" />
          </div>
        ),
      )}
    </div>
  );
}
