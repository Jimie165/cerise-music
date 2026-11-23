import { usePlayerStore } from '@/store/usePlayerStore';
import clsx from 'clsx';
import { SiDolby } from 'react-icons/si';
import losslessIcon from '@/assets/lossless-icon.png';

function badgeLabel(quality: string): string | null {
  if (quality.startsWith('高解析度无损')) return '高解析度无损';
  if (quality.startsWith('无损')) return '无损';
  const bitrate = /([\d.]+)\s*kbps/i.exec(quality);
  if (bitrate && Number(bitrate[1]) >= 256) return '高品质';
  return null;
}

export default function OnlineAudioQuality({
  path,
  className,
  variant = 'text',
}: {
  path?: string;
  className?: string;
  variant?: 'text' | 'badge';
}) {
  const quality = usePlayerStore((state) =>
    state.playbackPath === path ? state.audioQuality : null,
  );
  if (!path || !quality) return null;
  const dolby = /^Dolby (?:Atmos|Audio)(?= 输出$)/.exec(quality)?.[0];
  if (!path.startsWith('online://') && !dolby) return null;
  if (variant === 'badge' && dolby) {
    return (
      <span
        aria-label={quality}
        className={clsx(
          'inline-flex items-center gap-[0.25em] whitespace-nowrap text-[length:var(--np-quality-font-size,0.6875rem)] leading-[1.45] font-medium text-white opacity-45',
          className,
        )}
      >
        <SiDolby aria-hidden="true" className="size-[1.1em] shrink-0" />
        {dolby}
      </span>
    );
  }
  const label = badgeLabel(quality);
  if (variant === 'badge' && !label) return null;
  return (
    <span
      aria-label={`当前播放音质：${quality}`}
      className={clsx(
        variant === 'badge' &&
          'inline-flex rounded-[0.45em] bg-white/10 px-[0.75em] py-[0.1875em] text-[length:var(--np-quality-font-size,clamp(0.5625rem,calc(var(--np-play-button-size)*0.171875),0.6875rem))] font-medium leading-[1.45] whitespace-nowrap mix-blend-plus-lighter',
        className,
      )}
    >
      <span
        className={
          variant === 'badge'
            ? 'inline-flex items-center gap-[0.375em] text-white opacity-45'
            : undefined
        }
      >
        {variant === 'badge' && (label === '无损' || label === '高解析度无损') && (
          <span
            aria-hidden="true"
            className="h-[1.1em] w-[1.45em] shrink-0 bg-current mask-contain mask-no-repeat mask-center"
            style={{ maskImage: `url(${losslessIcon})` }}
          />
        )}
        {variant === 'badge' && label === '高品质' && (
          <span aria-hidden="true" className="text-[0.9em] font-bold tracking-tight">
            HQ
          </span>
        )}
        {variant === 'badge' ? label : quality}
      </span>
    </span>
  );
}
