import { useTranslation } from 'react-i18next';
import { useThemeStore } from '@/store/useThemeStore';
import { AnimatePresence, motion } from 'framer-motion';

import { useTheme } from '@/hooks/useTheme';
import {
  SettingsGroup,
  SettingsPopup,
  SettingsRow,
  SettingsSegmented,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';

export default function AppearanceSection() {
  const { t } = useTranslation();
  const {
    theme,
    setTheme,
    playerEffectMode,
    setPlayerEffectMode,
    lyricFloatMode,
    setLyricFloatMode,
    lyricFloatAmplitude,
    setLyricFloatAmplitude,
    reactiveBackgroundEnabled,
    setReactiveBackgroundEnabled,
    lyricLineBlendEnabled,
    setLyricLineBlendEnabled,
    artworkBackgroundEnabled,
    setArtworkBackgroundEnabled,
  } = useTheme();

  const reducedMotionMode = useThemeStore((state) => state.reducedMotionMode);
  const setReducedMotionMode = useThemeStore((state) => state.setReducedMotionMode);

  const lyricsScrollbarEnabled = useThemeStore((state) => state.lyricsScrollbarEnabled);
  const setLyricsScrollbarEnabled = useThemeStore((state) => state.setLyricsScrollbarEnabled);

  const lyricKerningEnabled = useThemeStore((state) => state.lyricKerningEnabled);
  const setLyricKerningEnabled = useThemeStore((state) => state.setLyricKerningEnabled);

  const lyricCjkCharSplit = useThemeStore((state) => state.lyricCjkCharSplit);
  const setLyricCjkCharSplit = useThemeStore((state) => state.setLyricCjkCharSplit);

  const gpuLyricsEnabled = useThemeStore((state) => state.gpuLyricsEnabled);
  const setGpuLyricsEnabled = useThemeStore((state) => state.setGpuLyricsEnabled);

  const videoCoversEnabled = useThemeStore((state) => state.videoCoversEnabled);
  const setVideoCoversEnabled = useThemeStore((state) => state.setVideoCoversEnabled);

  const backgroundPlaybackSync = useThemeStore((state) => state.backgroundPlaybackSync);
  const setBackgroundPlaybackSync = useThemeStore((state) => state.setBackgroundPlaybackSync);

  return (
    <>
      <SettingsGroup title={t('settings.appearance.app')}>
        <SettingsRow label={t('settings.appearance.theme')}>
          <SettingsSegmented
            label={t('settings.appearance.theme')}
            value={theme}
            onChange={setTheme}
            options={[
              { value: 'light', label: t('settings.appearance.light') },
              { value: 'dark', label: t('settings.appearance.dark') },
              { value: 'system', label: t('settings.appearance.system') },
            ]}
          />
        </SettingsRow>

        <SettingsRow
          label={t('settings.appearance.artworkBackground')}
          description={t('settings.appearance.artworkBackgroundInfo')}
        >
          <SettingsSwitch
            label={t('settings.appearance.artworkBackground')}
            checked={artworkBackgroundEnabled}
            onChange={setArtworkBackgroundEnabled}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.appearance.animatedArt')}>
          <SettingsSwitch
            label={t('settings.appearance.animatedArt')}
            checked={videoCoversEnabled}
            onChange={setVideoCoversEnabled}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.appearance.reduceMotion')}>
          <SettingsPopup
            label={t('settings.appearance.reduceMotion')}
            value={reducedMotionMode}
            onChange={setReducedMotionMode}
            options={[
              { value: 'system', label: t('settings.appearance.reduceMotionSystem') },
              { value: 'on', label: t('settings.appearance.reduceMotionOn') },
              { value: 'off', label: t('settings.appearance.reduceMotionOff') },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t('settings.appearance.nowPlaying')}>
        <SettingsRow
          label={t('settings.appearance.backgroundUpdates')}
          description={t('settings.appearance.backgroundUpdatesInfo')}
        >
          <SettingsSwitch
            label={t('settings.appearance.backgroundUpdates')}
            checked={backgroundPlaybackSync}
            onChange={setBackgroundPlaybackSync}
          />
        </SettingsRow>
        {/* Player Effect Selection */}
        <SettingsRow label={t('settings.appearance.effects')}>
          <SettingsPopup
            label={t('settings.appearance.effects')}
            value={playerEffectMode}
            onChange={setPlayerEffectMode}
            options={[
              { value: 'performance', label: t('settings.appearance.effectsPerformance') },
              { value: 'animation', label: t('settings.appearance.effectsAnimation') },
            ]}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {playerEffectMode === 'animation' && (
            <motion.div
              key="reactive-background"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow
                label={t('settings.appearance.reactiveBackground')}
                description={t('settings.appearance.reactiveBackgroundInfo')}
              >
                <SettingsSwitch
                  label={t('settings.appearance.reactiveBackground')}
                  checked={reactiveBackgroundEnabled}
                  onChange={setReactiveBackgroundEnabled}
                />
              </SettingsRow>
              <SettingsRow
                label={t('settings.appearance.gpuLyrics')}
                description={t('settings.appearance.gpuLyricsInfo')}
              >
                <SettingsSwitch
                  label={t('settings.appearance.gpuLyrics')}
                  checked={gpuLyricsEnabled}
                  onChange={setGpuLyricsEnabled}
                />
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow label={t('settings.appearance.floatAmount')}>
          <SettingsPopup
            label={t('settings.appearance.floatAmount')}
            value={lyricFloatAmplitude}
            onChange={setLyricFloatAmplitude}
            options={[
              { value: 'low', label: t('settings.appearance.low') },
              { value: 'medium', label: t('settings.appearance.medium') },
              { value: 'high', label: t('settings.appearance.high') },
            ]}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.appearance.floatMode')}>
          <SettingsPopup
            label={t('settings.appearance.floatMode')}
            value={lyricFloatMode}
            onChange={setLyricFloatMode}
            options={[
              { value: 'word', label: t('settings.appearance.floatByWord') },
              { value: 'character', label: t('settings.appearance.floatByCharacter') },
            ]}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {lyricFloatMode === 'word' && (
            <motion.div
              key="cjk-char-split"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow
                label={t('settings.appearance.splitCjk')}
                description={t('settings.appearance.splitCjkInfo')}
              >
                <SettingsSwitch
                  label={t('settings.appearance.splitCjk')}
                  checked={lyricCjkCharSplit}
                  onChange={setLyricCjkCharSplit}
                />
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow
          label={t('settings.appearance.kerning')}
          description={t('settings.appearance.kerningInfo')}
        >
          <SettingsSwitch
            label={t('settings.appearance.kerning')}
            checked={lyricKerningEnabled}
            onChange={setLyricKerningEnabled}
          />
        </SettingsRow>
        <SettingsRow label={t('settings.appearance.lyricsScrollBar')}>
          <SettingsSwitch
            label={t('settings.appearance.lyricsScrollBar')}
            checked={lyricsScrollbarEnabled}
            onChange={setLyricsScrollbarEnabled}
          />
        </SettingsRow>
        <SettingsRow
          label={t('settings.appearance.blendLyrics')}
          description={t('settings.appearance.blendLyricsInfo')}
        >
          <SettingsSwitch
            label={t('settings.appearance.blendLyrics')}
            checked={lyricLineBlendEnabled}
            onChange={setLyricLineBlendEnabled}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
