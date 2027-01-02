import { useTranslation } from 'react-i18next';
import i18n from '@/i18n/index';
import { clearPersonalHome } from '@/features/home/usePersonalHome';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  IoCheckmark,
  IoClose,
  IoCloudOutline,
  IoLogInOutline,
  IoLogOutOutline,
  IoQrCodeOutline,
} from 'react-icons/io5';
import { Dialog, DialogTitle, Popover, PopoverButton, PopoverPanel } from '@headlessui/react';
import { DialogPanel } from '@/components/common/DialogSurface';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import PageContainer from '@/components/layout/PageContainer';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';
import { getCoverTransitionSource, pageMotion } from '@/utils/viewTransition';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { useLibraryStore } from '@/store/useLibraryStore';
import OnlinePlaylistGrid from '@/features/online-music/OnlinePlaylistGrid';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import {
  onlineMusicService,
  onlinePlaylistItem,
  onlineTrackMetadata,
  playlistQueueFromSelection,
} from '@/features/online-music/onlineMusicService';
import {
  clearOnlinePlaylistCache,
  loadOnlinePlaylistTracks,
} from '@/features/online-music/onlinePlaylistCache';
import { openOnlinePlaylist } from '@/features/online-music/onlineNavigation';
import { musicProviders } from '@/features/online-music/types';
import type {
  MusicProvider,
  OnlineAccount,
  OnlineLogin,
  OnlinePlaylist,
} from '@/features/online-music/types';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import { listenDesktopEvent } from '@/services/eventService';
import MusicPlatformIcon from '@/features/online-music/MusicPlatformIcon';
import LoadingRing from '@/components/common/LoadingRing';
import RefreshButton from '@/components/common/RefreshButton';
import { errorMessage } from '@/utils/errorMessage';
import { useThemeStore } from '@/store/useThemeStore';
import ToolbarGroup from '@/components/layout/ToolbarGroup';

function PlatformPanel({
  provider,
  account,
  refreshAccounts,
  accounts,
  onProviderChange,
  animateContent,
}: {
  animateContent: boolean;
  provider: MusicProvider;
  account?: OnlineAccount;
  refreshAccounts: () => Promise<void>;
  accounts: OnlineAccount[];
  onProviderChange: (provider: MusicProvider) => void;
}) {
  const { t } = useTranslation();
  const reducedMotion = useThemeStore((state) => state.reducedMotion);
  const [playlists, setPlaylists] = useState<OnlinePlaylist[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [login, setLogin] = useState<OnlineLogin | null>(null);
  const [loginStatus, setLoginStatus] = useState('');
  const [loginRetry, setLoginRetry] = useState(0);
  const [connecting, setConnecting] = useState(false);
  const [playing, setPlaying] = useState<string | null>(null);
  const request = useRef(0);
  const alive = useRef(true);
  const loginRequest = useRef(0);
  const loginKey = useRef<string | null>(null);

  const { playList, shufflePlay } = usePlaybackActions();

  const providerName = t(`providers.${provider}`);
  const connected = Boolean(account?.connected);

  const load = useCallback(
    async (nextPage = 1, refresh = false) => {
      if (refresh) {
        refreshFailedOnlineCovers();
        clearOnlinePlaylistCache(provider);
      }
      const id = ++request.current;
      setError('');
      if (nextPage === 1) {
        useSelectionStore.getState().clearSelection();
        setPlaylists([]);
        setHasMore(false);
      }
      if (!connected) {
        setLoading(false);
        return;
      }
      setLoading(true);
      try {
        const result = await onlineMusicService.playlists(provider, nextPage);
        if (!alive.current || id !== request.current) return;
        setPlaylists((previous) =>
          nextPage === 1
            ? result.items
            : [
                ...previous,
                ...result.items.filter((item) => !previous.some((p) => p.id === item.id)),
              ],
        );
        setHasMore(result.has_more);
        setPage(nextPage);
      } catch (err) {
        if (alive.current && id === request.current) setError(errorMessage(err));
      } finally {
        if (alive.current && id === request.current) setLoading(false);
      }
    },
    [provider, connected],
  );

  useEffect(() => {
    let disposed = false;
    void Promise.resolve().then(() => {
      if (!disposed) void load();
    });
    return () => {
      disposed = true;
    };
  }, [load]);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (loginKey.current)
        void onlineMusicService.cancelLogin(provider, loginKey.current).catch(() => {});
    };
  }, [provider]);

  useEffect(() => {
    if (!login) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const status = await onlineMusicService.checkLogin(provider, login.key);
        if (disposed) return;
        setLoginStatus(status);
        if (status === 'success') {
          clearOnlinePlaylistCache(provider);
          setLogin(null);
          await refreshAccounts();
          toast.success(i18n.t('online.signIn.connected'));
          return;
        }
        if (status === 'expired' || status === 'cancelled' || status === 'web_required') return;
      } catch (err) {
        if (disposed) return;
        setLoginStatus('error');
        setError(errorMessage(err));
        return;
      }
      if (!disposed)
        timer = setTimeout(() => {
          void poll();
        }, 2500);
    };
    timer = setTimeout(() => {
      void poll();
    }, 1500);
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [login, loginRetry, provider, refreshAccounts]);

  const connect = async (web = false) => {
    const id = ++loginRequest.current;
    setConnecting(true);
    setError('');
    try {
      const result = await onlineMusicService.login(provider, web);
      if (!alive.current || id !== loginRequest.current) {
        void onlineMusicService.cancelLogin(provider, result.key);
        return;
      }
      loginKey.current = result.key;
      setLogin(result);
      setLoginStatus('waiting');
    } catch (err) {
      if (alive.current) setError(errorMessage(err));
    } finally {
      if (alive.current) setConnecting(false);
    }
  };

  const cancelLogin = () => {
    loginRequest.current++;
    setLogin(null);
    setConnecting(false);
    if (loginKey.current)
      void onlineMusicService
        .cancelLogin(provider, loginKey.current)
        .catch((err) => toast.error(errorMessage(err)));
    loginKey.current = null;
  };

  const retryLogin = () => {
    setError('');
    setLoginStatus('checking');
    setLoginRetry((value) => value + 1);
  };

  const disconnect = async () => {
    try {
      cancelLogin();
      await onlineMusicService.disconnect(provider);
      clearPersonalHome();
      request.current++;
      clearOnlinePlaylistCache(provider);
      setLoading(false);
      setPlaylists([]);
      setHasMore(false);
      await refreshAccounts();
      toast.success(t('online.signIn.disconnected'));
    } catch (err) {
      toast.error(errorMessage(err));
    }
  };

  const quickPlayPlaylist = async (targetPlaylist: OnlinePlaylist, shuffle = false) => {
    if (loading || playing) return;
    setPlaying(targetPlaylist.id);
    try {
      const entry = loadOnlinePlaylistTracks(provider, targetPlaylist);
      const first = entry.complete ? entry.tracks : (await entry.first).items;
      const items = await entry.all;
      if (!alive.current) return;
      if (!items.length) {
        toast.error(t('online.noPlaylistSongs'));
        return;
      }
      const selection = first.length
        ? playlistQueueFromSelection(first.map(onlineTrackMetadata), 0, items)
        : { songs: items.map(onlineTrackMetadata), startIndex: 0 };
      const context = {
        type: 'online_playlist',
        name: targetPlaylist.name,
        id: `${provider}/${targetPlaylist.id}`,
      };
      const recentItem = onlinePlaylistItem(provider, { ...targetPlaylist, count: items.length });
      if (shuffle) {
        await shufflePlay({
          songs: selection.songs,
          options: { restartIfCurrent: true, recentItem },
          context,
        });
      } else {
        await playList({
          songs: selection.songs,
          startIndex: selection.startIndex,
          options: { restartIfCurrent: true, recentItem },
          context,
        });
      }
    } catch (err) {
      if (alive.current) toast.error(errorMessage(err));
    } finally {
      if (alive.current) setPlaying(null);
    }
  };

  const addPlaylistToQueue = async (playlist: OnlinePlaylist) => {
    if (loading || playing) return;
    setPlaying(playlist.id);
    try {
      const tracks = await loadOnlinePlaylistTracks(provider, playlist).all;
      if (!alive.current) return;
      if (!tracks.length) {
        toast.error(t('online.noPlaylistSongs'));
        return;
      }
      useLibraryStore.getState().addMultipleToNext(tracks.map(onlineTrackMetadata), true, {
        type: 'online_playlist',
        name: playlist.name,
        id: `${provider}/${playlist.id}`,
      });
      toast.success(t('online.songsAdded', { count: tracks.length }));
    } catch (error) {
      if (alive.current) toast.error(errorMessage(error));
    } finally {
      if (alive.current) setPlaying(null);
    }
  };

  const actions = (
    <div className="flex items-center gap-2.5">
      <RefreshButton
        label={t('online.refreshPlaylists')}
        refreshing={loading}
        disabled={!connected}
        onClick={() => void load(1, true)}
      />
      <Popover className="relative">
        <PopoverButton
          aria-label={t('online.accountAndService')}
          className="grid size-8 place-items-center rounded-full text-primary transition-colors hover:bg-primary/10 focus-visible:outline-2 focus-visible:outline-primary"
        >
          <MusicPlatformIcon provider={provider} className="size-7" />
        </PopoverButton>
        <PopoverPanel
          anchor="bottom end"
          transition
          className={clsx('w-72', dropdownPanelClassName)}
        >
          {({ close }) => (
            <>
              <MenuGlass />
              <p className="px-2 pt-1 text-xs font-medium text-on-surface-variant">
                {t('online.services')}
              </p>
              <div className="my-2 space-y-1">
                {musicProviders.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={provider === item}
                    onClick={() => {
                      if (provider !== item) onProviderChange(item);
                      close();
                    }}
                    className={clsx(dropdownItemClassName, 'text-left')}
                  >
                    <MusicPlatformIcon provider={item} className="size-8 shrink-0 text-primary" />
                    <span className="flex-1">
                      {t(`providers.${item}`)}
                      <span className="mt-0.5 block text-[11px] text-on-surface-variant">
                        {accounts.find((acc) => acc.provider === item && acc.connected)?.nickname ||
                          (accounts.some((acc) => acc.provider === item && acc.connected)
                            ? t('online.connected')
                            : t('online.notSignedIn'))}
                      </span>
                    </span>
                    {provider === item && <IoCheckmark aria-hidden="true" className="text-lg" />}
                  </button>
                ))}
              </div>
              <div className="border-t border-outline-variant/30 pt-2">
                <p className="truncate px-2 py-1 text-xs text-on-surface-variant">
                  {account?.expired
                    ? t('online.sessionExpired')
                    : account?.connected
                      ? account.nickname || t('online.user', { id: account.user_id })
                      : t('online.signInInfo', { provider: providerName })}
                </p>
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => {
                    close();
                    if (account?.connected) void disconnect();
                    else void connect();
                  }}
                  className={clsx(dropdownItemClassName, 'justify-start disabled:opacity-40')}
                >
                  {account?.connected ? <IoLogOutOutline /> : <IoLogInOutline />}
                  {account?.connected
                    ? t('online.signIn.out')
                    : connecting
                      ? t('online.signIn.connecting')
                      : account?.expired
                        ? t('online.signIn.again')
                        : provider === 'qq'
                          ? t('online.signIn.web')
                          : t('online.signIn.qr')}
                </button>
                {provider === 'netease' && !account?.connected && (
                  <button
                    type="button"
                    disabled={connecting}
                    onClick={() => {
                      close();
                      void connect(true);
                    }}
                    className={clsx(dropdownItemClassName, 'disabled:opacity-40')}
                  >
                    {t('online.signIn.official')}
                  </button>
                )}
              </div>
            </>
          )}
        </PopoverPanel>
      </Popover>
    </div>
  );

  return (
    <PageContainer
      title={t('common.onlineMusic')}
      compactHeader
      actions={<ToolbarGroup>{actions}</ToolbarGroup>}
      className="library-inset text-on-surface"
    >
      <AnimatePresence>
        {login && (
          <Dialog static open onClose={cancelLogin} className="relative z-10000">
            <motion.div
              key="online-login"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: reducedMotion ? 0 : 0.16 }}
              className="fixed inset-0 z-10000 flex items-center justify-center bg-black/50 backdrop-blur-md p-4"
            >
              <DialogPanel className="relative w-full max-w-sm rounded-3xl border border-(--dialog-outline-color) bg-surface p-7 shadow-2xl flex flex-col items-center text-center">
                <button
                  type="button"
                  onClick={cancelLogin}
                  className="absolute top-4 right-4 p-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-on-surface/5 transition-colors"
                  aria-label={t('common.close')}
                >
                  <IoClose className="text-xl" />
                </button>

                <div className="size-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center text-2xl mb-3">
                  <IoQrCodeOutline />
                </div>
                <DialogTitle as="h3" className="text-lg font-bold text-on-surface">
                  {login.web ? t('online.signIn.webTitle') : t('online.signIn.qrTitle')}
                </DialogTitle>
                <p className="mt-1 text-xs text-on-surface-variant max-w-xs">
                  {login.web
                    ? t('online.signIn.webInfo')
                    : t('online.signIn.qrInfo', { provider: providerName })}
                </p>

                {login.image && (
                  <div className="relative my-5 p-3 rounded-2xl bg-white shadow-md border border-black/5">
                    <img
                      src={login.image}
                      alt={t('online.signIn.qrCode')}
                      className="size-48 rounded-xl object-contain"
                    />
                  </div>
                )}

                <div className="mb-5 text-xs font-medium text-on-surface-variant flex items-center gap-2">
                  {loginStatus === 'waiting' && (
                    <span className="size-2 rounded-full bg-amber-500 animate-pulse" />
                  )}
                  {loginStatus === 'confirm' && (
                    <span className="size-2 rounded-full bg-blue-500 animate-pulse" />
                  )}
                  {loginStatus === 'checking' && (
                    <span className="size-2 rounded-full bg-primary animate-pulse" />
                  )}
                  {(loginStatus === 'error' || loginStatus === 'web_required') && (
                    <span className="size-2 rounded-full bg-error" />
                  )}
                  <span>
                    {loginStatus === 'web_required'
                      ? t('online.signIn.status.webRequired')
                      : loginStatus === 'error'
                        ? t('online.signIn.status.failed')
                        : loginStatus === 'checking'
                          ? t('online.signIn.status.checking')
                          : loginStatus === 'expired'
                            ? t('online.signIn.status.expired')
                            : loginStatus === 'cancelled'
                              ? t('online.signIn.status.cancelled')
                              : loginStatus === 'confirm'
                                ? t('online.signIn.status.confirm')
                                : login.web
                                  ? t('online.signIn.status.waitingWeb')
                                  : t('online.signIn.status.waiting')}
                  </span>
                </div>

                <div className="w-full flex flex-col gap-2">
                  {loginStatus === 'web_required' && (
                    <button
                      type="button"
                      onClick={() => void connect(true)}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      {t('online.signIn.openOfficial')}
                    </button>
                  )}
                  {loginStatus === 'error' && (
                    <button
                      type="button"
                      onClick={retryLogin}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      {t('online.signIn.retry')}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelLogin}
                    className="w-full py-2.5 rounded-full bg-on-surface/5 hover:bg-on-surface/10 text-xs font-medium text-on-surface transition-colors"
                  >
                    {t('common.cancel')}
                  </button>
                </div>
              </DialogPanel>
            </motion.div>
          </Dialog>
        )}
      </AnimatePresence>

      <motion.div
        className="pt-4"
        initial={animateContent && !reducedMotion ? pageMotion.initial : false}
        animate={pageMotion.animate}
        transition={pageMotion.transition}
      >
        {error && (
          <div
            role="alert"
            className="mb-6 flex items-center justify-between gap-3 rounded-2xl bg-error-container/80 px-4 py-3 text-xs text-on-error-container backdrop-blur-sm"
          >
            <span>{error}</span>
            <button
              type="button"
              onClick={() => {
                if (login && loginStatus === 'error') retryLogin();
                else void load(1, true);
              }}
              disabled={loading || connecting}
              className="shrink-0 font-semibold underline hover:opacity-80"
            >
              {t('common.retry')}
            </button>
          </div>
        )}

        {!connected ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl bg-surface-container-high/40 px-6 text-center">
            <IoCloudOutline aria-hidden="true" className="text-4xl text-primary/70" />
            <h2 className="text-xl font-semibold text-on-surface">{t('online.introTitle')}</h2>
            <p className="max-w-sm text-sm leading-6 text-on-surface-variant">
              {t('online.introInfo')}
            </p>
          </div>
        ) : (
          <>
            {!playlists.length && !loading && !error && (
              <p className="py-12 text-center text-sm text-on-surface-variant">
                {t('online.noPlaylists')}
              </p>
            )}
            <OnlinePlaylistGrid
              playlists={playlists}
              provider={provider}
              busy={loading || !!playing}
              onOpen={(playlist, card) => {
                const source = getCoverTransitionSource(card);
                openOnlinePlaylist(
                  { provider, id: playlist.id, name: playlist.name, playlist },
                  source?.images?.length ? source : undefined,
                );
              }}
              onPlay={(playlist, shuffle) => {
                void quickPlayPlaylist(playlist, shuffle);
              }}
              onAddToQueue={(playlist) => {
                void addPlaylistToQueue(playlist);
              }}
            />
          </>
        )}

        {loading && (
          <p aria-live="polite" className="py-6 text-center text-sm text-on-surface-variant">
            <LoadingRing label={t('online.loading')} />
          </p>
        )}

        {hasMore && (
          <div className="flex justify-center pt-6">
            <button
              type="button"
              disabled={loading}
              aria-busy={loading}
              onClick={() => void load(page + 1)}
              className="inline-flex items-center gap-2 px-6 py-2 rounded-full border border-black/10 dark:border-white/10 bg-surface-container-high hover:bg-surface-container-highest text-xs font-semibold text-on-surface transition-all disabled:opacity-40 select-none shadow-xs"
            >
              {loading && <LoadingRing className="size-4" />}
              {t('online.loadMore')}
            </button>
          </div>
        )}
      </motion.div>
    </PageContainer>
  );
}

export default function OnlineMusicPage() {
  const provider = useOnlineMusicSettings((state) => state.provider);
  const setProvider = useOnlineMusicSettings((state) => state.setProvider);
  const [accounts, setAccounts] = useState<OnlineAccount[]>([]);
  const accountRequest = useRef(0);
  const [providerSwitched, setProviderSwitched] = useState(false);

  const refreshAccounts = useCallback(async () => {
    const request = ++accountRequest.current;
    const result = await onlineMusicService.accounts();
    if (request === accountRequest.current) setAccounts(result);
  }, []);

  useEffect(() => {
    const refresh = () => {
      void refreshAccounts().catch(console.error);
    };
    window.addEventListener('focus', refresh);
    const unlisten = listenDesktopEvent('online-music:account-changed', refresh);
    return () => {
      window.removeEventListener('focus', refresh);
      void unlisten.then((stop) => stop()).catch(console.error);
    };
  }, [refreshAccounts]);

  useEffect(() => {
    let active = true;
    const request = ++accountRequest.current;
    void onlineMusicService
      .accounts()
      .then((accs) => {
        if (active && request === accountRequest.current) setAccounts(accs);
      })
      .catch((err) => toast.error(errorMessage(err)));
    return () => {
      active = false;
    };
  }, []);

  return (
    // Remount per platform to reset its state; only the content below the header animates.
    <PlatformPanel
      key={provider}
      animateContent={providerSwitched}
      provider={provider}
      accounts={accounts}
      account={accounts.find((account) => account.provider === provider)}
      onProviderChange={(value) => {
        useSelectionStore.getState().clearSelection();
        useNavigationStore.getState().reset();
        setProviderSwitched(true);
        setProvider(value);
      }}
      refreshAccounts={refreshAccounts}
    />
  );
}
