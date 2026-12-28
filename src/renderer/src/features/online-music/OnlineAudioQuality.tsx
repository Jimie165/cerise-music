import { useTranslation } from 'react-i18next';
import { usePlayerStore } from '@/store/usePlayerStore';
import clsx from 'clsx';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { SiDolby } from 'react-icons/si';
import { audioQualityLabel, dolbyName } from '@/features/online-music/audioQuality';
import losslessIcon from '@/assets/lossless-icon.png';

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
  const { t } = useTranslation();
  const reducedMotion = useReducedMotion();
  const quality = usePlayerStore((state) =>
    state.playbackPath === path ? state.audioQuality : null,
  );
  const channels = usePlayerStore((state) =>
    state.playbackPath === path ? state.surroundChannels : 0,
  );
  const virtual = usePlayerStore((state) => state.virtualSurround);
  const dolby = dolbyName(quality);
  const surround =
    !path || channels <= 2 || dolby
      ? null
      : (channels === 6 ? '5.1 ' : '7.1 ') +
        t(virtual ? 'properties.virtualSurround' : 'properties.surround');
  const shown = !!path && !!quality && (path.startsWith('online://') || !!dolby);
  if (variant === 'text')
    return surround ? (
      <span className={className}>{surround}</span>
    ) : shown ? (
      <span
        aria-label={t('online.currentQuality', { quality: audioQualityLabel(quality) })}
        className={className}
      >
        {audioQualityLabel(quality)}
      </span>
    ) : null;

  const label = !shown
    ? null
    : quality === 'hires'
      ? t('settings.online.hiResLossless')
      : quality === 'lossless'
        ? t('settings.online.lossless')
        : null;
  const key = dolby ?? surround ?? label;
  const fullLabel = quality ? audioQualityLabel(quality) : '';
  return (
    <AnimatePresence mode="wait" initial={false}>
      {key && (
        <motion.span
          key={key}
          {...badgeMotion(reducedMotion)}
          aria-label={
            surround ?? (dolby ? fullLabel : t('online.currentQuality', { quality: fullLabel }))
          }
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
            {label && !surround && (
              <span
                aria-hidden="true"
                // PNG ink spans 90% of its height to match time digit cap height.
                className="h-[0.89em] w-[1.27em] shrink-0 bg-current mask-contain mask-no-repeat mask-center"
                style={{ maskImage: `url(${losslessIcon})` }}
              />
            )}
            {key}
          </span>
        </motion.span>
      )}
    </AnimatePresence>
  );
}
