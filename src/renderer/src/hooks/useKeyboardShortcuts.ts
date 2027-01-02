import { useEffect, useInsertionEffect, useRef } from 'react';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { selectCanGoBack, useNavigationStore } from '@/store/useNavigationStore';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useSelectionStore } from '@/store/useSelectionStore';
import { getSelectAll } from '@/hooks/useItemSelection';
import {
  getShortcut,
  hasOpenOverlay,
  hasPrimaryModifier,
  isTextInput,
} from '@/utils/keyboardShortcuts';

export const SEEK_STEP_SECONDS = 1;
export const VOLUME_STEP = 5;

export interface KeyboardShortcutActions {
  isPlayerOpen: boolean;
  onBack: () => void;
  onOpenSearch: () => void;
  onOpenSettings: () => void;
  onTogglePlayer: () => void;
  onToggleQueue: () => void;
}

/** 主窗口的快捷键；全屏、歌词和播放页内的队列由 NowPlayingView 处理。 */
export function useKeyboardShortcuts(actions: KeyboardShortcutActions) {
  const { playNext, playPrev, seek, setVolume, togglePlayback } = usePlaybackActions();
  const actionsRef = useRef(actions);
  useInsertionEffect(() => {
    actionsRef.current = actions;
  });

  useEffect(() => {
    // 按键会让鼠标点过的控件也匹配 :focus-visible，因此自行记录焦点来源，焦点框样式也用它。
    const root = document.documentElement;
    const handlePointerDown = () => {
      root.toggleAttribute('data-pointer-focus', true);
    };

    const getPlaybackAction = (shortcut: string | null, event: KeyboardEvent) => {
      const { currentTime, metadata, volume } = usePlayerStore.getState();
      const isTyping = isTextInput(event.target);
      switch (shortcut) {
        case 'Ctrl+ArrowUp':
        case 'Ctrl+ArrowDown':
          if (isTyping) return;
          return () => setVolume(volume + (event.key === 'ArrowUp' ? VOLUME_STEP : -VOLUME_STEP));
      }
      if (!metadata) return;
      switch (shortcut) {
        case 'Space':
          // 勾选框、下拉框、键盘选中的按钮以及打开的菜单和对话框用空格操作自身。
          if (
            isTyping ||
            hasOpenOverlay() ||
            (event.target instanceof Element &&
              (event.target.matches('select, input:not([type="range"])') ||
                (!root.hasAttribute('data-pointer-focus') &&
                  event.target.matches('button, [role="button"], summary'))))
          )
            return;
          return togglePlayback;
        case 'Ctrl+Space':
          // 输入文字时留给中文输入法切换。
          return isTyping ? undefined : togglePlayback;
        case 'Ctrl+ArrowLeft':
          return isTyping ? undefined : () => playPrev(currentTime);
        case 'Ctrl+ArrowRight':
          return isTyping ? undefined : playNext;
        case 'Ctrl+Alt+ArrowLeft':
          return () => seek(currentTime - SEEK_STEP_SECONDS);
        case 'Ctrl+Alt+ArrowRight':
          return () => seek(currentTime + SEEK_STEP_SECONDS);
      }
    };

    const getNavigationAction = (shortcut: string | null, event: KeyboardEvent) => {
      const { isPlayerOpen, onBack, onOpenSearch, onOpenSettings, onTogglePlayer, onToggleQueue } =
        actionsRef.current;
      switch (shortcut) {
        case 'Alt+ArrowLeft':
          return isPlayerOpen || selectCanGoBack(useNavigationStore.getState())
            ? onBack
            : undefined;
        case 'Ctrl+F':
          return onOpenSearch;
        case 'Ctrl+,':
          return onOpenSettings;
        case 'Ctrl+Shift+F':
          return onTogglePlayer;
        case 'Ctrl+Shift+U':
          return isPlayerOpen ? undefined : onToggleQueue;
        case 'Ctrl+A':
          return isPlayerOpen || isTextInput(event.target) ? undefined : getSelectAll();
      }
    };

    // 按住 Ctrl 或 Shift 时点击只会选中，样式据此去掉项目内链接的悬停效果。
    const updateSelecting = (event: KeyboardEvent) => {
      root.toggleAttribute('data-selecting', hasPrimaryModifier(event) || event.shiftKey);
    };
    const stopSelecting = () => root.removeAttribute('data-selecting');

    const handleKeyDown = (event: KeyboardEvent) => {
      updateSelecting(event);
      // 方向键只在滑块和菜单内算键盘操作；在别处用来滚动页面，不改变焦点来源。
      if (
        !hasPrimaryModifier(event) &&
        !event.altKey &&
        (event.key === 'Tab' ||
          (event.key.startsWith('Arrow') &&
            event.target instanceof Element &&
            event.target.closest('input[type="range"], [role="menu"]')))
      )
        root.removeAttribute('data-pointer-focus');
      const shortcut = getShortcut(event);
      if (shortcut === 'Escape') {
        // 拖动传感器和音量条也需要收到同一次 Escape。
        if (
          !event.repeat &&
          !actionsRef.current.isPlayerOpen &&
          !isTextInput(event.target) &&
          !hasOpenOverlay()
        )
          useSelectionStore.getState().clearSelection();
        return;
      }
      const playbackAction = getPlaybackAction(shortcut, event);
      const navigationAction = playbackAction ? undefined : getNavigationAction(shortcut, event);
      if (!playbackAction && (!navigationAction || hasOpenOverlay())) return;
      event.preventDefault();
      event.stopPropagation();

      if (playbackAction) {
        // 长按只连续调节音量和进度。
        const repeatable = shortcut?.startsWith('Ctrl+Alt+') || /Arrow(Up|Down)$/.test(event.key);
        if (!event.repeat || repeatable) void playbackAction().catch(console.error);
      } else if (navigationAction && !event.repeat) {
        navigationAction();
      }
    };

    window.addEventListener('pointerdown', handlePointerDown, { capture: true });
    window.addEventListener('keydown', handleKeyDown, { capture: true });
    window.addEventListener('keyup', updateSelecting, { capture: true });
    window.addEventListener('blur', stopSelecting);
    return () => {
      stopSelecting();
      window.removeEventListener('pointerdown', handlePointerDown, { capture: true });
      window.removeEventListener('keydown', handleKeyDown, { capture: true });
      window.removeEventListener('keyup', updateSelecting, { capture: true });
      window.removeEventListener('blur', stopSelecting);
    };
  }, [playNext, playPrev, seek, setVolume, togglePlayback]);
}
