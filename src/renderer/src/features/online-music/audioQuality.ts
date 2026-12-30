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

// Outgoing badge shrinks slightly on exit; incoming badge fades in at full size.
export function badgeMotion(reduced: boolean | null) {
  const scale = reduced ? 0 : 1;
  return {
    initial: { opacity: 0, scale: 1 },
    animate: { opacity: 1, scale: 1, transition: { duration: 0.42 * scale, ease: 'easeOut' } },
    exit: { opacity: 0, scale: 0.94, transition: { duration: 0.18 * scale, ease: 'easeIn' } },
  } as const;
}
