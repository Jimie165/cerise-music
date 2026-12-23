import type { AudioQualityId } from '@shared/music-catalog';

const labels: Record<AudioQualityId, string> = {
  hires: '高解析度无损 · FLAC',
  lossless: '无损 · FLAC',
  dolbyAtmos: 'Dolby Atmos 输出',
  dolbyAudio: 'Dolby Audio 输出',
  unknown: '平台未提供音质信息',
};

/** Lossy formats arrive as display text already, such as "MP3 · 320 kbps". */
export const audioQualityLabel = (quality: string): string =>
  Object.hasOwn(labels, quality) ? labels[quality as AudioQualityId] : quality;

export const dolbyName = (quality: string | null | undefined) =>
  quality === 'dolbyAtmos' ? 'Dolby Atmos' : quality === 'dolbyAudio' ? 'Dolby Audio' : undefined;
