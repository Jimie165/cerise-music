import { AnimatePresence, motion } from 'framer-motion';
import { useTranslation } from 'react-i18next';
import {
  SettingsGroup,
  SettingsPopup,
  SettingsRow,
  SettingsSlider,
  SettingsSegmented,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { useThemeStore } from '@/store/useThemeStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { isMac } from '@/utils/platform';

export default function GeneralSettingsSection() {
  const { t } = useTranslation();
  const language = useThemeStore((s) => s.language);
  const setLanguage = useThemeStore((s) => s.setLanguage);
  const volumeBalanceEnabled = usePlayerStore((s) => s.volumeBalanceEnabled);
  const setVolumeBalanceEnabled = usePlayerStore((s) => s.setVolumeBalanceEnabled);
  const autoMixMode = usePlayerStore((s) => s.autoMixMode);
  const setAutoMixMode = usePlayerStore((s) => s.setAutoMixMode);
  const autoMixEnabled = usePlayerStore((s) => s.autoMixEnabled);
  const setAutoMixEnabled = usePlayerStore((s) => s.setAutoMixEnabled);
  const crossfadeEnabled = usePlayerStore((s) => s.crossfadeEnabled);
  const crossfadeSeconds = usePlayerStore((s) => s.crossfadeSeconds);
  const setCrossfadeEnabled = usePlayerStore((s) => s.setCrossfadeEnabled);
  const setCrossfadeSeconds = usePlayerStore((s) => s.setCrossfadeSeconds);
  const skipUnavailableAudio = usePlayerStore((s) => s.skipUnavailableAudio);
  const setSkipUnavailableAudio = usePlayerStore((s) => s.setSkipUnavailableAudio);
  const keepScrollPosition = useThemeStore((s) => s.keepScrollPosition);
  const setKeepScrollPosition = useThemeStore((s) => s.setKeepScrollPosition);

  return (
    <>
      <SettingsGroup>
        <SettingsRow label={t('settings.general.language')}>
          <SettingsPopup
            label={t('settings.general.language')}
            value={language}
            onChange={setLanguage}
            options={[
              { value: 'system', label: t('settings.general.systemLanguage') },
              { value: 'zh-CN', label: '简体中文' },
              { value: 'en', label: 'English' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('settings.general.playback')}>
        {/* 智能混音的分析目前只能在 Windows 上运行 */}
        {!isMac && (
          <>
            <SettingsRow label={t('settings.general.autoMix')}>
              <SettingsSwitch
                label={t('settings.general.autoMix')}
                checked={autoMixEnabled}
                onChange={setAutoMixEnabled}
              />
            </SettingsRow>
            <AnimatePresence initial={false}>
              {autoMixEnabled && (
                <motion.div
                  key="automix-style"
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  transition={{ duration: 0.22, ease: 'easeInOut' }}
                  className="overflow-hidden"
                >
                  <SettingsRow
                    label={t('settings.general.autoMixStyle')}
                    description={
                      {
                        conservative: t('settings.general.autoMixConservativeInfo'),
                        standard: t('settings.general.autoMixStandardInfo'),
                        aggressive: t('settings.general.autoMixAggressiveInfo'),
                      }[autoMixMode]
                    }
                  >
                    <SettingsSegmented
                      label={t('settings.general.autoMixStyle')}
                      value={autoMixMode}
                      onChange={setAutoMixMode}
                      options={[
                        { value: 'conservative', label: t('settings.general.autoMixConservative') },
                        { value: 'standard', label: t('settings.general.autoMixStandard') },
                        { value: 'aggressive', label: t('settings.general.autoMixAggressive') },
                      ]}
                    />
                  </SettingsRow>
                </motion.div>
              )}
            </AnimatePresence>
          </>
        )}
        <SettingsRow label={t('settings.general.crossfade')}>
          <SettingsSwitch
            label={t('settings.general.crossfade')}
            checked={crossfadeEnabled}
            onChange={setCrossfadeEnabled}
          />
        </SettingsRow>
        <AnimatePresence initial={false}>
          {crossfadeEnabled && (
            <motion.div
              key="crossfade-duration"
              initial={{ height: 0, opacity: 0 }}
              animate={{ height: 'auto', opacity: 1 }}
              exit={{ height: 0, opacity: 0 }}
              transition={{ duration: 0.22, ease: 'easeInOut' }}
              className="overflow-hidden"
            >
              <SettingsRow label={t('settings.general.crossfadeDuration')}>
                <SettingsSlider
                  label={t('settings.general.crossfadeSlider')}
                  min={1}
                  max={12}
                  value={crossfadeSeconds}
                  onChange={setCrossfadeSeconds}
                />
                <output className="w-12 text-right text-sm tabular-nums text-on-surface-variant">
                  {t('settings.general.seconds', { seconds: crossfadeSeconds })}
                </output>
              </SettingsRow>
            </motion.div>
          )}
        </AnimatePresence>
        <SettingsRow
          label={t('settings.general.soundCheck')}
          description={t('settings.general.soundCheckInfo')}
        >
          <SettingsSwitch
            label={t('settings.general.soundCheck')}
            checked={volumeBalanceEnabled}
            onChange={setVolumeBalanceEnabled}
          />
        </SettingsRow>
        <SettingsRow
          label={t('settings.general.skipUnavailable')}
          description={t('settings.general.skipUnavailableInfo')}
        >
          <SettingsSwitch
            label={t('settings.general.skipUnavailable')}
            checked={skipUnavailableAudio}
            onChange={setSkipUnavailableAudio}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup title={t('settings.general.browsing')}>
        <SettingsRow
          label={t('settings.general.keepPosition')}
          description={t('settings.general.keepPositionInfo')}
        >
          <SettingsSwitch
            label={t('settings.general.keepPosition')}
            checked={keepScrollPosition}
            onChange={setKeepScrollPosition}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  );
}
