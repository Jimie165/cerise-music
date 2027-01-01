import { useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AnimatePresence, motion } from 'framer-motion';
import { Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { SiDolby } from 'react-icons/si';
import CustomTooltip from '@/components/common/CustomTooltip';
import { audioQualityLabel, badgeMotion, dolbyName } from '@/features/online-music/audioQuality';
import { LosslessIcon } from '@/features/online-music/OnlineAudioQuality';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { GlassBackdropContext } from '@/hooks/useBackdropLuminance';
import { fileService } from '@/services/fileService';
import { useDialogStore } from '@/store/useDialogStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { SongMetadata } from '@/types';
import { useThemeStore } from '@/store/useThemeStore';

/** Same curve as the tail in `.quality-bubble`, whose hairline it draws. */
const TAIL = 'M22 0c-3 0-4.5 1.5-6 3.5l-2.6 3.7c-1.1 1.9-3.7 1.9-4.8 0L6 3.5C4.5 1.5 3 0 0 0';

type AudioFormat = Pick<SongMetadata, 'bit_depth' | 'sample_rate' | 'bitrate'>;

function readFormat({ path, online }: SongMetadata): Promise<AudioFormat> {
  if (!online) return fileService.getMetadata(path!);
  const { qualityFor, preferDolbyAtmos } = useOnlineMusicSettings.getState();
  return onlineMusicService.audioDetails(online, qualityFor(path!), preferDolbyAtmos);
}

function QualityInfo({
  metadata,
  quality,
  onClose,
}: {
  metadata: SongMetadata;
  quality: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const openEditSong = useDialogStore((state) => state.openEditSong);
  const dolby = dolbyName(quality);
  // Undefined while loading; null when it could not be read.
  const [format, setFormat] = useState<AudioFormat | null>();

  useEffect(() => {
    let cancelled = false;
    readFormat(metadata)
      .then((next) => !cancelled && setFormat(next))
      .catch((error: unknown) => {
        console.error('Failed to read the audio format', error);
        if (!cancelled) setFormat(null);
      });
    return () => {
      cancelled = true;
    };
  }, [metadata]);

  const spec = format
    ? [
        format.bit_depth && t('online.bitDepth', { bits: format.bit_depth }),
        format.sample_rate && `${format.sample_rate / 1000} kHz`,
        dolby ? `${format.bitrate} kbps` : 'FLAC',
      ]
        .filter(Boolean)
        .join(' ')
    : format === null && t(metadata.online ? 'errors.loadSource' : 'errors.loadFileInfo');

  return (
    <div className="flex min-w-32.5 max-w-50 flex-col items-center px-2.75 pt-6 pb-4 text-center text-on-surface-variant">
      {dolby ? (
        <SiDolby aria-hidden="true" className="size-9 opacity-75" />
      ) : (
        <LosslessIcon className="h-8 w-13 opacity-75" />
      )}
      <p className="mt-2 text-[13px]/4.5 font-semibold">
        {dolby ??
          t(quality === 'hires' ? 'settings.online.hiResLossless' : 'settings.online.lossless')}
      </p>
      <p className="mt-1 min-h-4 text-[11px]/4">{spec}</p>
      {!dolby && (
        <button
          type="button"
          onClick={() => {
            onClose();
            openEditSong(metadata, 'quality');
          }}
          className="mt-2 h-5.5 rounded-full bg-primary px-2.5 text-[11px] font-semibold whitespace-nowrap text-on-primary transition-[scale,filter] hover:brightness-110 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
        >
          {t('online.qualitySettings')}
        </button>
      )}
    </div>
  );
}

/** Lossless or Dolby mark of the playing song; opens a bubble with its format. */
export default function AudioQualityButton({
  metadata,
  className,
}: {
  metadata: SongMetadata | null;
  className?: string;
}) {
  const { t } = useTranslation();
  const reducedMotion = useThemeStore((state) => state.reducedMotion);
  // The bubble leaves the bar's DOM, so it takes the bar's sampled appearance along.
  const tone = useContext(GlassBackdropContext)?.appearance;
  const quality = usePlayerStore((state) =>
    state.playbackPath === metadata?.path ? state.audioQuality : null,
  );
  const dolby = dolbyName(quality);
  const lossless = !!metadata?.online && (quality === 'lossless' || quality === 'hires');
  const label = quality ? audioQualityLabel(quality) : '';

  return (
    <AnimatePresence mode="wait" initial={false}>
      {metadata && quality && (dolby || lossless) && (
        <motion.div
          key={dolby ? 'dolby' : 'lossless'}
          {...badgeMotion(reducedMotion)}
          className={className}
        >
          <Popover>
            {({ open, close }) => (
              <>
                <CustomTooltip text={label} disabled={open}>
                  <PopoverButton
                    aria-label={t('online.currentQuality', { quality: label })}
                    className="group -m-1 grid h-6.5 w-7 place-items-center rounded-md text-on-surface/60 focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    {/* Only the mark is pressed: the bubble is placed by the button's box. */}
                    <span className="flex transition-[scale] group-active:scale-90">
                      {dolby ? (
                        <SiDolby aria-hidden="true" className="size-4.5" />
                      ) : (
                        <LosslessIcon className="h-3.5 w-5" />
                      )}
                    </span>
                  </PopoverButton>
                </CustomTooltip>
                <PopoverPanel
                  focus
                  transition
                  // Rests on the bar's top edge, with the tail pointing at the mark.
                  anchor={{ to: 'top', gap: '0.9375rem', padding: '0.25rem' }}
                  data-glass-tone={tone}
                  className="glass-panel isolate z-9999 origin-bottom overflow-visible! focus:outline-none"
                >
                  <div aria-hidden="true" className="quality-bubble liquid-glass-surface">
                    <span className="quality-bubble-shadow" />
                    <span className="quality-bubble-glass" />
                    <span className="quality-bubble-line" />
                    <svg viewBox="0 0 22 9" className="quality-bubble-tail">
                      <path d={TAIL} />
                      <path d={TAIL} />
                    </svg>
                  </div>
                  <QualityInfo
                    key={`${metadata.path}|${quality}`}
                    metadata={metadata}
                    quality={quality}
                    onClose={close}
                  />
                </PopoverPanel>
              </>
            )}
          </Popover>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
