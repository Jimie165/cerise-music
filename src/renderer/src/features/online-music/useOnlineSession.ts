import i18n from '@/i18n/index';
import { useEffect } from 'react';
import toast from 'react-hot-toast';
import { listenDesktopEvent } from '@/services/eventService';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import type { MusicProvider } from '@shared/music-catalog';

export function useOnlineSession(): void {
  useEffect(() => {
    let active = true;
    const notify = (provider: MusicProvider) => {
      if (!active) return;
      const names = { qq: 'QQ 音乐', netease: '网易云音乐', kugou: '酷狗音乐' };
      toast.error(i18n.t('online.sessionExpiredInfo', { provider: names[provider] }), {
        id: `session-expired-${provider}`,
        duration: 6000,
      });
    };
    const check = () => {
      void onlineMusicService.accounts().catch(console.error);
    };
    const listening = listenDesktopEvent<MusicProvider>('online-music:session-expired', (e) =>
      notify(e.payload),
    );
    // Register first so the startup check cannot finish before the listener exists.
    void listening
      .then(() => {
        if (active) check();
      })
      .catch(console.error);
    const timer = setInterval(check, 3_600_000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    return () => {
      active = false;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('online', check);
      void listening.then((unlisten) => unlisten()).catch(console.error);
    };
  }, []);
}
