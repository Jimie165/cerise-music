import { usePlayerStore } from '@/store/usePlayerStore';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { SiDolby } from 'react-icons/si';
import losslessIcon from '@/assets/lossless-icon.png';

function badgeLabel(quality: string): string | null {
  if (quality.startsWith('高解析度无损')) return '高解析度无损';
  if (quality.startsWith('无损')) return '无损';
  const bitrate = /([\d.]+)\s*kbps/i.exec(quality);
  if (bitrate && Number(bitrate[1]) >= 256) return '高品质';
  return null;
}

// Outgoing badge shrinks slightly on exit; incoming badge fades in at full size.
function badgeMotion(reduced: boolean | null) {
  const scale = reduced ? 0 : 1;
  return {
    initial: { opacity: 0, scale: 1 },
    animate: { opacity: 1, scale: 1, transition: { duration: 0.42 * scale, ease: 'easeOut' } },
    exit: { opacity: 0, scale: 0.94, transition: { duration: 0.18 * scale, ease: 'easeIn' } },
  } as const;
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
  const reducedMotion = useReducedMotion();
  const quality = usePlayerStore((state) =>
    state.playbackPath === path ? state.audioQuality : null,
  );
  const dolby = quality ? /^Dolby (?:Atmos|Audio)(?= 输出$)/.exec(quality)?.[0] : undefined;
  const shown = !!path && !!quality && (path.startsWith('online://') || !!dolby);
  if (variant === 'text')
    return shown ? (
      <span aria-label={`当前播放音质：${quality}`} className={className}>
        {quality}
      </span>
    ) : null;

  const label = shown && !dolby ? badgeLabel(quality) : null;
  const key = dolby ?? label;
  return (
    <AnimatePresence mode="wait" initial={false}>
      {key && (
        <motion.span
          key={key}
          {...badgeMotion(reducedMotion)}
          aria-label={dolby ? quality! : `当前播放音质：${quality}`}
          // Sized in em relative to surrounding time labels.
          className={clsx(
            'inline-flex font-medium leading-[1.45] whitespace-nowrap',
            dolby
              ? 'text-[1.05em]'
              : 'rounded-[0.4em] bg-white/10 px-[0.74em] py-[0.18em] text-[0.88em] mix-blend-plus-lighter',
            className,
          )}
        >
          {/* Animated opacity lives on the outer element; keep dimmed tint here. */}
          <span
            className={clsx(
              'inline-flex items-center text-white opacity-45',
              dolby ? 'gap-[0.28em]' : 'gap-[0.45em]',
            )}
          >
            {/* Logo fills 70% of its viewBox height, matching cap height. */}
            {dolby && <SiDolby aria-hidden="true" className="size-[1em] shrink-0" />}
            {(label === '无损' || label === '高解析度无损') && (
              <span
                aria-hidden="true"
                // PNG ink spans 90% of its height to match time digit cap height.
                className="h-[0.89em] w-[1.27em] shrink-0 bg-current mask-contain mask-no-repeat mask-center"
                style={{ maskImage: `url(${losslessIcon})` }}
              />
            )}
            {label === '高品质' && (
              <span aria-hidden="true" className="text-[0.9em] font-bold tracking-tight">
                HQ
              </span>
            )}
            {key}
          </span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}
