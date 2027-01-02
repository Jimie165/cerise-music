import { useEffect, useEffectEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { REPOSITORY_URL } from '@shared/desktop-api';
import type { AppMenuCommand } from '@shared/desktop-api';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useFullscreen } from '@/hooks/useFullscreen';
import { SEEK_STEP_SECONDS, VOLUME_STEP } from '@/hooks/useKeyboardShortcuts';
import type { KeyboardShortcutActions } from '@/hooks/useKeyboardShortcuts';
import { systemService } from '@/services/systemService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { selectCanGoBack, useNavigationStore } from '@/store/useNavigationStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useUpdateStore } from '@/store/useUpdateStore';
import { hasOpenOverlay } from '@/utils/keyboardShortcuts';
import { isMac } from '@/utils/platform';

const separator = { type: 'separator' } as const;

/** The macOS menu bar; what the player toggles while open is handled by NowPlayingView. */
export function useAppMenu({
  isQueueOpen,
  canShowQueue,
  ...actions
}: KeyboardShortcutActions & { isQueueOpen: boolean; canShowQueue: boolean }) {
  const { isPlayerOpen } = actions;
  const { t } = useTranslation();
  const isFullscreen = useFullscreen();
  const hasSong = usePlayerStore((state) => state.metadata !== null);
  const isPlaying = usePlayerStore((state) => state.isPlaying);
  const isShuffling = usePlayerStore((state) => state.isShuffling);
  const repeatMode = usePlayerStore((state) => state.repeatMode);
  const isPlayerQueueOpen = usePlayerStore((state) => state.isQueueOpen);
  const isLyricsOpen = usePlayerStore((state) => state.isLyricsOpen);
  const hasLyrics = usePlayerStore(
    (state) => state.lyricsStatus !== 'empty' && state.lyricsStatus !== 'error',
  );
  const isRadio = useLibraryStore((state) =>
    Boolean(state.queueContext?.radio || state.queueContext?.station),
  );
  const canGoBack = useNavigationStore(selectCanGoBack) || isPlayerOpen;
  const { playNext, playPrev, seek, setVolume, togglePlayback, toggleShuffle } =
    usePlaybackActions();

  useEffect(() => {
    if (!isMac) return;
    void window.cerise.menu
      .set([
        {
          label: 'Cerise Music',
          submenu: [
            { role: 'about', label: t('appMenu.about') },
            {
              command: 'check-updates',
              label: t('appMenu.checkUpdates'),
              showsWindow: true,
            },
            separator,
            {
              command: 'settings',
              label: t('appMenu.settings'),
              accelerator: 'Cmd+,',
              showsWindow: true,
            },
            separator,
            { role: 'services', label: t('appMenu.services') },
            separator,
            { role: 'hide', label: t('appMenu.hide') },
            { role: 'hideOthers', label: t('appMenu.hideOthers') },
            { role: 'unhide', label: t('appMenu.showAll') },
            separator,
            { role: 'quit', label: t('appMenu.quit') },
          ],
        },
        {
          label: t('appMenu.edit'),
          submenu: [
            { role: 'undo', label: t('menu.undo') },
            { role: 'redo', label: t('menu.redo') },
            separator,
            { role: 'cut', label: t('menu.cut') },
            { role: 'copy', label: t('menu.copy') },
            { role: 'paste', label: t('menu.paste') },
            { role: 'selectAll', label: t('common.selectAll') },
            separator,
            {
              command: 'search',
              label: t('common.search'),
              accelerator: 'Cmd+F',
              showsWindow: true,
            },
          ],
        },
        {
          label: t('appMenu.view'),
          submenu: [
            { command: 'back', label: t('common.back'), enabled: canGoBack, showsWindow: true },
            separator,
            {
              command: 'toggle-player',
              type: 'checkbox',
              label: t('appMenu.nowPlaying'),
              accelerator: 'Cmd+Shift+F',
              checked: isPlayerOpen,
              showsWindow: true,
            },
            {
              command: 'toggle-lyrics',
              type: 'checkbox',
              label: t('common.lyrics'),
              accelerator: 'Cmd+Shift+L',
              enabled: isPlayerOpen && (isLyricsOpen || hasLyrics),
              checked: isPlayerOpen && isLyricsOpen,
              showsWindow: true,
            },
            {
              command: 'toggle-queue',
              type: 'checkbox',
              label: t('common.queue'),
              accelerator: 'Cmd+Shift+U',
              enabled: isPlayerOpen || canShowQueue,
              checked: isPlayerOpen ? isPlayerQueueOpen : isQueueOpen,
              showsWindow: true,
            },
            separator,
            // Not the role: AppKit adds a hidden copy of that item, which Electron then shows.
            {
              command: 'toggle-fullscreen',
              label: isFullscreen ? t('player.exitFullScreen') : t('player.enterFullScreen'),
              accelerator: 'Ctrl+Cmd+F',
              showsWindow: true,
            },
          ],
        },
        {
          label: t('appMenu.controls'),
          submenu: [
            {
              command: 'toggle-playback',
              label: isPlaying ? t('common.pause') : t('common.play'),
              enabled: hasSong,
            },
            {
              command: 'next',
              label: t('common.next'),
              accelerator: 'Cmd+Right',
              enabled: hasSong,
            },
            {
              command: 'previous',
              label: t('common.previous'),
              accelerator: 'Cmd+Left',
              enabled: hasSong,
            },
            {
              command: 'seek-forward',
              label: t('appMenu.seekForward'),
              accelerator: 'Cmd+Alt+Right',
              enabled: hasSong,
            },
            {
              command: 'seek-backward',
              label: t('appMenu.seekBackward'),
              accelerator: 'Cmd+Alt+Left',
              enabled: hasSong,
            },
            separator,
            {
              command: 'toggle-shuffle',
              type: 'checkbox',
              label: t('common.shuffle'),
              enabled: !isRadio,
              checked: isShuffling && !isRadio,
            },
            {
              label: t('common.repeat'),
              submenu: (['off', 'all', 'one'] as const).map((mode) => ({
                command: `repeat-${mode}` as const,
                type: 'radio',
                label: t(
                  mode === 'off'
                    ? 'appMenu.repeatOff'
                    : mode === 'all'
                      ? 'appMenu.repeatAll'
                      : 'appMenu.repeatOne',
                ),
                enabled: !isRadio,
                checked: (isRadio ? 'off' : repeatMode) === mode,
              })),
            },
            separator,
            { command: 'volume-up', label: t('appMenu.volumeUp'), accelerator: 'Cmd+Up' },
            { command: 'volume-down', label: t('appMenu.volumeDown'), accelerator: 'Cmd+Down' },
          ],
        },
        {
          role: 'window',
          label: t('appMenu.window'),
          submenu: [
            { role: 'minimize', label: t('window.minimize') },
            { role: 'zoom', label: t('appMenu.zoom') },
            { role: 'close', label: t('window.close') },
            separator,
            {
              command: 'show-window',
              label: 'Cerise Music',
              accelerator: 'Cmd+0',
              showsWindow: true,
            },
            separator,
            { role: 'front', label: t('appMenu.bringAllToFront') },
          ],
        },
        {
          role: 'help',
          label: t('appMenu.help'),
          submenu: [{ command: 'repository', label: t('settings.about.repository') }],
        },
      ])
      .catch(console.error);
  }, [
    t,
    isFullscreen,
    hasSong,
    isPlaying,
    isShuffling,
    repeatMode,
    isRadio,
    isPlayerOpen,
    isPlayerQueueOpen,
    isLyricsOpen,
    hasLyrics,
    isQueueOpen,
    canShowQueue,
    canGoBack,
  ]);

  const handleCommand = useEffectEvent((command: AppMenuCommand) => {
    const player = usePlayerStore.getState();
    const playback: Partial<Record<AppMenuCommand, () => unknown>> = {
      'toggle-playback': togglePlayback,
      next: playNext,
      previous: () => playPrev(player.currentTime),
      'seek-forward': () => seek(player.currentTime + SEEK_STEP_SECONDS),
      'seek-backward': () => seek(player.currentTime - SEEK_STEP_SECONDS),
      'volume-up': () => setVolume(player.volume + VOLUME_STEP),
      'volume-down': () => setVolume(player.volume - VOLUME_STEP),
      'toggle-shuffle': toggleShuffle,
      'repeat-off': () => player.setRepeatState('off'),
      'repeat-all': () => player.setRepeatState('all'),
      'repeat-one': () => player.setRepeatState('one'),
      'toggle-fullscreen': () => systemService.setFullscreen(!isFullscreen),
      repository: () => window.open(REPOSITORY_URL),
    };
    const navigation: Partial<Record<AppMenuCommand, () => void>> = {
      settings: actions.onOpenSettings,
      'check-updates': () => {
        actions.onOpenSettings();
        useNavigationStore.getState().setTab('about');
        // The page shows a failure.
        useUpdateStore.getState().checkForUpdates().catch(console.error);
      },
      search: actions.onOpenSearch,
      back: actions.onBack,
      'toggle-player': actions.onTogglePlayer,
      'toggle-queue': isPlayerOpen ? undefined : actions.onToggleQueue,
    };
    const action = playback[command] ?? (hasOpenOverlay() ? undefined : navigation[command]);
    void Promise.resolve(action?.()).catch(console.error);
  });
  useEffect(() => (isMac ? window.cerise.menu.onCommand(handleCommand) : undefined), []);
}
