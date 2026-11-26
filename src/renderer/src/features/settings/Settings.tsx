import { viewMotion } from '@/utils/viewTransition';
import { useNavigationStore } from '@/store/useNavigationStore';
import { AnimatePresence, motion } from 'framer-motion';
import type { IconType } from 'react-icons';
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
import { ContentBackground } from '@/components/layout/ContentSurface';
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

type SettingsTab = 'general' | 'appearance' | 'files' | 'personalization' | 'online' | 'about';

const TABS: { id: SettingsTab; label: string; icon: IconType }[] = [
  { id: 'general', label: '通用', icon: IoOptionsOutline },
  { id: 'appearance', label: '外观', icon: IoColorPaletteOutline },
  { id: 'files', label: '资料库', icon: IoFolder },
  { id: 'personalization', label: '个性化', icon: IoSparklesOutline },
  { id: 'online', label: '在线', icon: IoCloudOutline },
  { id: 'about', label: '关于', icon: IoInformationCircleOutline },
];

export default function Settings() {
  const currentTab = useNavigationStore((state) =>
    state.currentPage === 'settings' ? state.currentTab : state.lastSettingsTab,
  );
  const setActiveTab = useNavigationStore((state) => state.setTab);
  const activeTab = TABS.find((tab) => tab.id === currentTab)?.id ?? 'general';

  return (
    <PageContainer title="设置">
      {/* Light mode: a grey page so the white option cards (and the glass on them) stand out. */}
      <ContentBackground>
        <div className="absolute inset-0 bg-surface-container dark:bg-transparent" />
      </ContentBackground>
      <div className="w-full">
        <div className="@container/settings-tabs mb-7 flex justify-center">
          <div
            role="tablist"
            aria-label="设置分类"
            className="inline-flex max-w-full items-center gap-1.5 overflow-x-auto scrollbar-hidden rounded-full p-1 bg-black/5 @min-[35rem]/settings-tabs:gap-1 dark:bg-white/8"
          >
            {TABS.map((tab) => {
              const Icon = tab.icon;
              const selected = tab.id === activeTab;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  aria-label={tab.label}
                  title={tab.label}
                  onClick={() => setActiveTab(tab.id)}
                  className={clsx(
                    'relative flex h-8 w-11 shrink-0 items-center justify-center gap-1.5 rounded-full text-[13px] transition-colors select-none @min-[35rem]/settings-tabs:w-auto @min-[35rem]/settings-tabs:px-4',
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
                      'relative z-10 shrink-0 text-[22px] @min-[35rem]/settings-tabs:text-[17px]',
                      selected ? 'text-primary' : 'text-on-surface-variant',
                    )}
                  />
                  <span className="relative z-10 hidden whitespace-nowrap @min-[35rem]/settings-tabs:inline">
                    {tab.label}
                  </span>
                </button>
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
