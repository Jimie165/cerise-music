import { useTranslation } from 'react-i18next';
import { viewMotion } from '@/utils/viewTransition';
import { useRef } from 'react';
import { useNavigationStore } from '@/store/useNavigationStore';
import { AnimatePresence, motion } from 'framer-motion';
import {
  IoFolder,
  IoInformationCircleOutline,
  IoCloudOutline,
  IoColorPaletteOutline,
  IoOptionsOutline,
  IoSparklesOutline,
} from 'react-icons/io5';
import clsx from 'clsx';

import PageContainer from '@/components/layout/PageContainer';
import CustomTooltip from '@/components/common/CustomTooltip';
import { ContentBackground } from '@/components/layout/ContentSurface';
import { useMainContentWidth } from '@/hooks/useMainContentWidth';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import AboutSection from '@/features/settings/components/AboutSection';
import AppearanceSection from '@/features/settings/components/AppearanceSection';
import AudioOutputSection from '@/features/settings/components/AudioOutputSection';
import GeneralSettingsSection from '@/features/settings/components/GeneralSettingsSection';
import OnlineLyricsSection from '@/features/settings/components/OnlineLyricsSection';
import OnlineMusicSection from '@/features/settings/components/OnlineMusicSection';
import IgnoredDirsSection from '@/features/settings/components/IgnoredDirsSection';
import LibraryRefreshSection from '@/features/settings/components/LibraryRefreshSection';
import MusicFoldersSection from '@/features/settings/components/MusicFoldersSection';
import PersonalizationSection from '@/features/settings/components/PersonalizationSection';

function AutoAddSettings() {
  const { t } = useTranslation();
  const favorites = useOnlineMusicSettings((s) => s.addFavoritesToLibrary);
  const playlists = useOnlineMusicSettings((s) => s.addPlaylistSongsToLibrary);
  const { setAddFavoritesToLibrary, setAddPlaylistSongsToLibrary } =
    useOnlineMusicSettings.getState();
  return (
    <SettingsGroup title={t('settings.library.autoAdd')}>
      <SettingsRow label={t('settings.library.autoAddFavorites')}>
        <SettingsSwitch
          label={t('settings.library.autoAddFavorites')}
          checked={favorites}
          onChange={setAddFavoritesToLibrary}
        />
      </SettingsRow>
      <SettingsRow label={t('settings.library.autoAddPlaylists')}>
        <SettingsSwitch
          label={t('settings.library.autoAddPlaylists')}
          checked={playlists}
          onChange={setAddPlaylistSongsToLibrary}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Room every tab needs beside its icon; the English titles are longer. */
const WIDE_TABS_WIDTH = { zh: 560, en: 680 };
const TAB_BREAKPOINTS = Object.values(WIDE_TABS_WIDTH);

const TABS = [
  { id: 'general', title: 'settings.general.title', icon: IoOptionsOutline },
  { id: 'appearance', title: 'settings.appearance.title', icon: IoColorPaletteOutline },
  { id: 'files', title: 'settings.library.title', icon: IoFolder },
  { id: 'personalization', title: 'settings.personalization.title', icon: IoSparklesOutline },
  { id: 'online', title: 'settings.online.title', icon: IoCloudOutline },
  { id: 'about', title: 'settings.about.title', icon: IoInformationCircleOutline },
] as const;

export default function Settings() {
  const { t, i18n } = useTranslation();
  const currentTab = useNavigationStore((state) =>
    state.currentPage === 'settings' ? state.currentTab : state.lastSettingsTab,
  );
  const setActiveTab = useNavigationStore((state) => state.setTab);
  const activeTab = TABS.find((tab) => tab.id === currentTab)?.id ?? 'general';
  const tabsContainer = useRef<HTMLDivElement>(null);
  const showTabLabels =
    useMainContentWidth(TAB_BREAKPOINTS, tabsContainer) >=
    WIDE_TABS_WIDTH[i18n.language === 'en' ? 'en' : 'zh'];

  return (
    <PageContainer title={t('settings.title')} className="even-inset">
      {/* Light mode: a grey page so the white option cards (and the glass on them) stand out. */}
      <ContentBackground>
        <div className="absolute inset-0 bg-surface-container dark:bg-transparent" />
      </ContentBackground>
      <div className="w-full">
        <div ref={tabsContainer} className="mb-7 flex justify-center">
          <div
            role="tablist"
            aria-label={t('settings.tabs')}
            className={clsx(
              'inline-flex max-w-full items-center overflow-x-auto scrollbar-hidden rounded-full p-1 bg-black/5 dark:bg-white/8',
              showTabLabels ? 'gap-1' : 'gap-1.5',
            )}
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const label = t(tab.title);
              const selected = tab.id === activeTab;
              return (
                <CustomTooltip
                  key={tab.id}
                  text={label}
                  disabled={showTabLabels}
                  className="shrink-0"
                >
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    aria-label={label}
                    onClick={() => setActiveTab(tab.id)}
                    className={clsx(
                      'relative flex h-8 items-center justify-center gap-1.5 rounded-full text-[13px] transition-colors select-none',
                      showTabLabels ? 'px-4' : 'w-11',
                      selected
                        ? 'text-on-surface font-semibold'
                        : 'text-on-surface-variant font-medium hover:text-on-surface',
                    )}
                  >
                    {selected && (
                      <motion.span
                        layoutId="settings-tab-indicator"
                        className="absolute inset-0 rounded-full bg-background dark:bg-surface-container-highest shadow-[0_1px_3px_rgba(0,0,0,0.1)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.3)] border border-black/4 dark:border-white/8"
                        transition={{ type: 'spring', duration: 0.3, bounce: 0.15 }}
                      />
                    )}
                    <Icon
                      className={clsx(
                        'relative z-10 shrink-0',
                        showTabLabels ? 'text-[17px]' : 'text-[22px]',
                        selected ? 'text-primary' : 'text-on-surface-variant',
                      )}
                    />
                    {showTabLabels && (
                      <span className="relative z-10 whitespace-nowrap">{label}</span>
                    )}
                  </button>
                </CustomTooltip>
              );
            })}
          </div>
        </div>

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            role="tabpanel"
            {...viewMotion}
            className="mx-auto w-full max-w-170 space-y-6"
          >
            {activeTab === 'general' && (
              <>
                <GeneralSettingsSection />
                <AudioOutputSection />
              </>
            )}
            {activeTab === 'appearance' && <AppearanceSection />}
            {activeTab === 'personalization' && <PersonalizationSection />}
            {activeTab === 'files' && (
              <>
                <AutoAddSettings />
                <MusicFoldersSection />
                <IgnoredDirsSection />
                <LibraryRefreshSection />
              </>
            )}
            {activeTab === 'online' && (
              <>
                <OnlineMusicSection />
                <OnlineLyricsSection />
              </>
            )}
            {activeTab === 'about' && <AboutSection />}
          </motion.div>
        </AnimatePresence>
      </div>
    </PageContainer>
  );
}
