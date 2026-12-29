import { selectArtworkColor } from '@/utils/artworkTheme';

self.onmessage = ({ data }: MessageEvent<{ path: string; version: number; pixels: ImageData }>) => {
  const { path, version, pixels } = data;
  const color = selectArtworkColor(pixels.data, pixels.width);
  self.postMessage({ path, version, color });
};
