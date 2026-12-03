import { useEffect, useState } from 'react';
import type { VideoCoverShape } from '@shared/online-api';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useThemeStore } from '@/store/useThemeStore';
import type { SongMetadata } from '@/types';
import { resolveLocalPath, resolveMediaPath } from '@/utils/mediaPath';

export function useVideoCover(
  metadata: SongMetadata | null,
  active: boolean,
  shape: VideoCoverShape,
): string | null {
  const videoCoversEnabled = useThemeStore((state) => state.videoCoversEnabled);
  const onlineEnabled = useOnlineMusicSettings((state) => state.enabled);
  const track = metadata?.online;
  // 本地歌曲优先用对应形状的动态封面，缺少时用另一种代替。
  const square = metadata?.video_artwork_path;
  const portrait = metadata?.portrait_video_artwork_path;
  const localVideo =
    !videoCoversEnabled || track
      ? null
      : shape === 'portrait'
        ? (portrait ?? square)
        : (square ?? portrait);
  const provider =
    videoCoversEnabled &&
    onlineEnabled &&
    (track?.provider === 'netease' || track?.provider === 'qq' || track?.provider === 'kugou')
      ? track.provider
      : null;
  const songId = provider === 'netease' ? track?.id : undefined;
  // QQ and Kugou dynamic covers belong to the album; only QQ has a portrait version.
  const albumId = provider === 'qq' || provider === 'kugou' ? track?.album_id : undefined;
  const key =
    localVideo ||
    (songId && `netease:${songId}`) ||
    (albumId && (provider === 'qq' ? `qq:${albumId}:${shape}` : `kugou:${albumId}`));
  const [result, setResult] = useState<{ key: string; src: string | null } | null>(null);

  useEffect(() => {
    if (!active || !key) return;
    let cancelled = false;
    const load = async () => {
      if (localVideo) return resolveMediaPath(localVideo);
      if (!provider) return null;
      const path = await window.cerise.online.videoCover(
        provider,
        songId ?? '',
        albumId ?? '',
        shape,
      );
      return path ? resolveLocalPath(path) : null;
    };
    void load()
      .then((src) => {
        if (!cancelled) setResult({ key, src });
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setResult({ key, src: null });
          console.error('Failed to load video cover', error);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [active, key, localVideo, provider, songId, albumId, shape]);

  return key && result?.key === key ? result.src : null;
}
