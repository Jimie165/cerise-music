import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  IoCheckmark,
  IoClose,
  IoCloudOutline,
  IoLogInOutline,
  IoLogOutOutline,
  IoQrCodeOutline,
  IoRefresh,
  IoOptionsOutline,
} from 'react-icons/io5';
import {
  Dialog,
  DialogPanel,
  DialogTitle,
  Menu,
  MenuButton,
  MenuItem,
  MenuItems,
  Popover,
  PopoverButton,
  PopoverPanel,
} from '@headlessui/react';
import clsx from 'clsx';
import { toast } from 'react-hot-toast';
import PageContainer from '@/components/layout/PageContainer';
import MenuDismiss from '@/components/common/MenuDismiss';
import {
  dropdownItemClassName,
  dropdownPanelClassName,
  MenuGlass,
} from '@/components/common/MenuSurface';
import { getCoverTransitionSource, pageMotion } from '@/utils/viewTransition';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { usePlayerStore } from '@/store/usePlayerStore';
import { useLibraryStore } from '@/store/useLibraryStore';
import OnlinePlaylistGrid from '@/features/online-music/OnlinePlaylistGrid';
import { useSelectionStore } from '@/store/useSelectionStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import {
  onlineMusicService,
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
  OnlineQuality,
} from '@/features/online-music/types';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { switchCurrentOnlineQuality } from '@/features/online-music/switchCurrentOnlineQuality';
import { refreshFailedOnlineCovers } from '@/utils/mediaPath';
import MusicPlatformIcon from '@/features/online-music/MusicPlatformIcon';

const qualityNames: Record<OnlineQuality, string> = {
  standard: '标准音质',
  high: '高品质优先',
  lossless: '无损优先',
  hires: '高解析度无损',
};
const errorMessage = (error: unknown) =>
  typeof error === 'string' ? error : error instanceof Error ? error.message : '请求失败，请重试';
const circleButtonClass =
  'grid size-8 place-items-center rounded-full bg-on-surface/6 text-lg text-primary transition-[background-color,scale] duration-150 hover:bg-on-surface/10 active:scale-95 disabled:opacity-40 disabled:pointer-events-none motion-reduce:transition-none';

function QualitySelector({
  quality,
  changingQuality,
  onChange,
}: {
  quality: OnlineQuality;
  changingQuality: boolean;
  onChange: (q: OnlineQuality) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const options: { value: OnlineQuality; label: string; badge: string }[] = [
    { value: 'hires', label: '高解析度无损', badge: 'Hi-Res' },
    { value: 'lossless', label: '无损优先', badge: 'Lossless' },
    { value: 'high', label: '高品质优先', badge: 'HQ' },
    { value: 'standard', label: '标准音质', badge: 'Standard' },
  ];

  return (
    <Menu as="div" className="relative">
      {({ open, close }) => (
        <>
          <MenuDismiss open={open} menuRef={menuRef} triggerRef={triggerRef} onClose={close} />
          <MenuButton
            ref={triggerRef}
            disabled={changingQuality}
            aria-label={`偏好音质：${qualityNames[quality]}`}
            title={qualityNames[quality]}
            className={clsx(circleButtonClass, open && 'bg-on-surface/12')}
          >
            <IoOptionsOutline />
          </MenuButton>
          <MenuItems
            ref={menuRef}
            modal={false}
            transition
            anchor="bottom end"
            className={clsx('w-64', dropdownPanelClassName)}
          >
            <MenuGlass />
            <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-on-surface-variant/60">
              播放音质偏好
            </div>
            {options.map((option) => (
              <MenuItem key={option.value}>
                <button
                  type="button"
                  aria-pressed={quality === option.value}
                  onClick={() => onChange(option.value)}
                  className={dropdownItemClassName}
                >
                  <span className="flex items-center gap-2">
                    <span>{option.label}</span>
                    <span className="text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded border border-outline-variant/40 text-on-surface-variant/70">
                      {option.badge}
                    </span>
                  </span>
                  {quality === option.value && <IoCheckmark className="text-sm shrink-0" />}
                </button>
              </MenuItem>
            ))}
          </MenuItems>
        </>
      )}
    </Menu>
  );
}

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
  const reducedMotion = useReducedMotion();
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
  const [changingQuality, setChangingQuality] = useState(false);
  const request = useRef(0);
  const alive = useRef(true);
  const loginRequest = useRef(0);
  const loginKey = useRef<string | null>(null);

  const { playSong, shufflePlay } = usePlaybackActions();
  const quality = useOnlineMusicSettings((state) => state.quality);
  const setQuality = useOnlineMusicSettings((state) => state.setQuality);

  const providerMeta = musicProviders.find((item) => item.id === provider);
  const connected = Boolean(account?.connected);

  const changeDefaultQuality = async (value: OnlineQuality) => {
    if (changingQuality || value === quality) return;
    setChangingQuality(true);
    setError('');
    try {
      const track = usePlayerStore.getState().metadata?.online;
      if (
        track &&
        !useOnlineMusicSettings.getState().trackQualities[`online://${track.provider}/${track.id}`]
      ) {
        await switchCurrentOnlineQuality(track, value);
      }
      setQuality(value);
    } catch (err) {
      if (alive.current) setError(errorMessage(err));
    } finally {
      if (alive.current) setChangingQuality(false);
    }
  };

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
          toast.success('账号已连接');
          return;
        }
        if (status === 'expired' || status === 'cancelled') return;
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
      request.current++;
      clearOnlinePlaylistCache(provider);
      setLoading(false);
      setPlaylists([]);
      setHasMore(false);
      await refreshAccounts();
      toast.success('已断开账号连接');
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
        toast.error('歌单中暂无歌曲');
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
      if (shuffle) {
        await shufflePlay({ songs: selection.songs, options: { restartIfCurrent: true }, context });
      } else {
        await playSong({
          song: selection.songs[selection.startIndex],
          playlist: selection.songs,
          index: selection.startIndex,
          options: { restartIfCurrent: true },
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
        toast.error('歌单中暂无歌曲');
        return;
      }
      useLibraryStore.getState().addMultipleToNext(tracks.map(onlineTrackMetadata), true);
      toast.success(`已加入 ${tracks.length} 首歌曲`);
    } catch (error) {
      if (alive.current) toast.error(errorMessage(error));
    } finally {
      if (alive.current) setPlaying(null);
    }
  };

  const actions = (
    <div className="flex items-center gap-2.5">
      <button
        type="button"
        aria-label="刷新"
        title="刷新"
        disabled={loading || !connected}
        onClick={() => void load(1, true)}
        className={circleButtonClass}
      >
        <IoRefresh className={loading ? 'animate-spin' : undefined} />
      </button>
      <QualitySelector
        quality={quality}
        changingQuality={changingQuality}
        onChange={(value) => void changeDefaultQuality(value)}
      />
      <Popover className="relative">
        <PopoverButton
          aria-label="账号与音乐平台"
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
              <p className="px-2 pt-1 text-xs font-medium text-on-surface-variant">音乐平台</p>
              <div className="my-2 space-y-1">
                {musicProviders.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={provider === item.id}
                    onClick={() => {
                      if (provider !== item.id) onProviderChange(item.id);
                      close();
                    }}
                    className={clsx(dropdownItemClassName, 'text-left')}
                  >
                    <MusicPlatformIcon
                      provider={item.id}
                      className="size-8 shrink-0 text-primary"
                    />
                    <span className="flex-1">
                      {item.name}
                      <span className="mt-0.5 block text-[11px] text-on-surface-variant">
                        {accounts.find((acc) => acc.provider === item.id && acc.connected)
                          ?.nickname ||
                          (accounts.some((acc) => acc.provider === item.id && acc.connected)
                            ? '已连接'
                            : '未登录')}
                      </span>
                    </span>
                    {provider === item.id && <IoCheckmark aria-hidden="true" className="text-lg" />}
                  </button>
                ))}
              </div>
              <div className="border-t border-outline-variant/30 pt-2">
                <p className="truncate px-2 py-1 text-xs text-on-surface-variant">
                  {account?.expired
                    ? '登录已过期，请重新登录'
                    : account?.connected
                      ? account.nickname || `用户 ${account.user_id}`
                      : `登录${providerMeta?.name}，查看个人歌单`}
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
                    ? '退出当前账号'
                    : connecting
                      ? '连接中…'
                      : account?.expired
                        ? '重新登录'
                        : provider === 'qq'
                          ? '网页登录'
                          : '扫码登录'}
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
                    官网授权登录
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
    <PageContainer title="在线音乐" compactHeader actions={actions} className="text-on-surface">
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
              <DialogPanel className="relative w-full max-w-sm rounded-3xl border border-black/10 dark:border-white/10 bg-surface dark:bg-surface-container-high p-7 shadow-2xl flex flex-col items-center text-center">
                <button
                  type="button"
                  onClick={cancelLogin}
                  className="absolute top-4 right-4 p-2 rounded-full text-on-surface-variant hover:text-on-surface hover:bg-on-surface/5 transition-colors"
                  aria-label="关闭"
                >
                  <IoClose className="text-xl" />
                </button>

                <div className="size-12 rounded-2xl bg-primary/10 text-primary flex items-center justify-center text-2xl mb-3">
                  <IoQrCodeOutline />
                </div>
                <DialogTitle as="h3" className="text-lg font-bold text-on-surface">
                  {login.web ? '网页授权登录' : '扫码授权登录'}
                </DialogTitle>
                <p className="mt-1 text-xs text-on-surface-variant max-w-xs">
                  {login.web
                    ? '请在弹出的官方网页窗口中登录你的音乐账号完成授权'
                    : `使用${providerMeta?.name ?? '音乐平台'}手机客户端扫描二维码登录`}
                </p>

                {login.image && (
                  <div className="relative my-5 p-3 rounded-2xl bg-white shadow-md border border-black/5">
                    <img
                      src={login.image}
                      alt="扫码登录二维码"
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
                  {loginStatus === 'error' && <span className="size-2 rounded-full bg-error" />}
                  <span>
                    {loginStatus === 'error'
                      ? error.includes('8821')
                        ? '平台安全限制，请使用官网窗口授权登录'
                        : '登录授权失败，请重试'
                      : loginStatus === 'checking'
                        ? '正在确认登录授权…'
                        : loginStatus === 'expired'
                          ? '二维码已失效，请重新生成'
                          : loginStatus === 'cancelled'
                            ? '登录窗口已关闭'
                            : loginStatus === 'confirm'
                              ? '手机已扫码，请在手机端点击确认登录'
                              : login.web
                                ? '等待网页端登录完成…'
                                : '等待扫描中，请勿关闭窗口'}
                  </span>
                </div>

                <div className="w-full flex flex-col gap-2">
                  {loginStatus === 'error' && error.includes('8821') && (
                    <button
                      type="button"
                      onClick={() => void connect(true)}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      打开官网授权
                    </button>
                  )}
                  {loginStatus === 'error' && !error.includes('8821') && (
                    <button
                      type="button"
                      onClick={retryLogin}
                      className="w-full py-2.5 rounded-full bg-primary text-on-primary text-xs font-semibold shadow-sm hover:scale-[1.01] transition-transform"
                    >
                      重试登录确认
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={cancelLogin}
                    className="w-full py-2.5 rounded-full bg-on-surface/5 hover:bg-on-surface/10 text-xs font-medium text-on-surface transition-colors"
                  >
                    取消
                  </button>
                </div>
              </DialogPanel>
            </motion.div>
          </Dialog>
        )}
      </AnimatePresence>

      <motion.div
        className="pt-4 pb-20"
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
                if (login && error.includes('8821')) void connect(true);
                else if (login && loginStatus === 'error') retryLogin();
                else void load(1, true);
              }}
              disabled={loading || connecting}
              className="shrink-0 font-semibold underline hover:opacity-80"
            >
              {login && error.includes('8821') ? '官网登录' : '重试'}
            </button>
          </div>
        )}

        {!connected ? (
          <div className="flex min-h-48 flex-col items-center justify-center gap-3 rounded-2xl bg-surface-container-high/40 px-6 text-center">
            <IoCloudOutline aria-hidden="true" className="text-4xl text-primary/70" />
            <h2 className="text-xl font-semibold text-on-surface">你的音乐，在这里继续</h2>
            <p className="max-w-sm text-sm leading-6 text-on-surface-variant">
              点击右上角的平台图标连接音乐账号，查看自建和收藏歌单。
            </p>
          </div>
        ) : (
          <>
            {!playlists.length && !loading && !error && (
              <p className="py-12 text-center text-sm text-on-surface-variant">
                账号中暂时没有可读取的歌单
              </p>
            )}
            <OnlinePlaylistGrid
              playlists={playlists}
              provider={provider}
              busy={loading || !!playing}
              onOpen={(playlist, card) =>
                openOnlinePlaylist(
                  { provider, id: playlist.id, name: playlist.name, playlist },
                  getCoverTransitionSource(card),
                )
              }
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
            正在加载…
          </p>
        )}

        {hasMore && (
          <div className="flex justify-center pt-6">
            <button
              type="button"
              disabled={loading}
              onClick={() => void load(page + 1)}
              className="inline-flex items-center gap-2 px-6 py-2 rounded-full border border-black/10 dark:border-white/10 bg-surface-container-high hover:bg-surface-container-highest text-xs font-semibold text-on-surface transition-all disabled:opacity-40 select-none shadow-xs"
            >
              {loading && <IoRefresh className="animate-spin text-sm" />}
              <span>{loading ? '正在加载…' : '加载更多'}</span>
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
    return () => window.removeEventListener('focus', refresh);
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
