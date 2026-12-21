import { useEffect, useState } from 'react';
import {
  isPersonalizedActive,
  useOnlineMusicSettings,
} from '@/features/online-music/useOnlineMusicSettings';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { clearRecommendationCache } from '@/features/online-music/onlineRecommendationCache';
import { listenDesktopEvent } from '@/services/eventService';
import type { OnlineAccount } from '@shared/music-catalog';

export function useHomeAccounts(enabled: boolean) {
  const [accounts, setAccounts] = useState<OnlineAccount[]>();
  const [revision, setRevision] = useState(0);
  if (!enabled && accounts) setAccounts(undefined);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let request = 0;
    const load = (refresh = false) => {
      const id = ++request;
      void onlineMusicService
        .accounts()
        .then((items) => {
          if (active && id === request) {
            if (refresh) clearRecommendationCache();
            setAccounts(items);
            if (refresh) setRevision((value) => value + 1);
          }
        })
        .catch((error: unknown) => {
          console.error(error);
          if (active && id === request && isPersonalizedActive(useOnlineMusicSettings.getState()))
            setAccounts([]);
        });
    };
    load();
    const listener = listenDesktopEvent('online-music:account-changed', () => {
      if (!active) return;
      if (isPersonalizedActive(useOnlineMusicSettings.getState())) setAccounts(undefined);
      load(true);
    });
    return () => {
      active = false;
      void listener.then((stop) => stop()).catch(console.error);
    };
  }, [enabled]);
  return { accounts, revision, setRevision };
}
