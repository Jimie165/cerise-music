import { usePlayerStore } from '@/store/usePlayerStore';
import clsx from 'clsx';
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
  if (!path?.startsWith('online://') || !quality) return null;
  const label = badgeLabel(quality);
  if (variant === 'badge' && !label) return null;
  return (
    <span
      aria-label={`当前播放音质：${quality}`}
      className={clsx(
        variant === 'badge' &&
          'inline-flex rounded-[5px] bg-white/10 px-2 py-0.5 text-[11px] font-medium leading-4 whitespace-nowrap mix-blend-plus-lighter',
        className,
      )}
    >
      <span
        className={
          variant === 'badge' ? 'inline-flex items-center gap-1 text-white opacity-45' : undefined
        }
      >
        {variant === 'badge' && (label === '无损' || label === '高解析度无损') && (
          <span
            aria-hidden="true"
            className="h-3 w-4 shrink-0 bg-current mask-contain mask-no-repeat mask-center"
            style={{ maskImage: `url(${losslessIcon})` }}
          />
        )}
        {variant === 'badge' && label === '高品质' && (
          <span aria-hidden="true" className="text-[10px] font-bold tracking-tight">
            HQ
          </span>
        )}
        {variant === 'badge' ? label : quality}
      </span>
    </span>
  );
}
