import type { AudioQualityId } from '@shared/music-catalog';
import i18n from '@/i18n/index';
import zhCN from '@/i18n/zh-CN';

export const dolbyName = (quality: string | null | undefined) =>
  quality === 'dolbyAtmos' ? 'Dolby Atmos' : quality === 'dolbyAudio' ? 'Dolby Audio' : undefined;

/** Lossy formats arrive as display text already, such as "MP3 · 320 kbps". */
export const audioQualityLabel = (quality: string): string =>
  dolbyName(quality) ??
  (Object.hasOwn(zhCN.online.quality, quality)
    ? i18n.t(`online.quality.${quality as AudioQualityId}`)
    : quality);
