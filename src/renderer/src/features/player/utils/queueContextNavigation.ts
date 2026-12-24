import i18n from '@/i18n/index';
import { getCurrentPlaylistDetail, useNavigationStore } from '@/store/useNavigationStore';
import {
  isOnlineDetailTarget,
  openOnlineDetail,
  openOnlinePlaylist,
} from '@/features/online-music/onlineNavigation';

interface QueueContext {
  type?: string;
  id?: string;
  name?: string;
}

function onlineTarget(context: QueueContext) {
  const [provider, id, extra] = (context.id ?? '').split('/');
  const target = { provider, id, name: context.name ?? '' };
  return !extra && Boolean(id) && isOnlineDetailTarget(target) ? target : null;
}

export function canNavigateFromQueueContext(context?: QueueContext | null): boolean {
  if (!context) return false;
  const { type, id, name } = context;
  if (type === 'online_album' || type === 'online_artist' || type === 'online_playlist')
    return onlineTarget(context) !== null;
  if (id === 'favorites' || id === 'playlist:favorites') return true;
  if (type === 'playlist' || type === 'playlist_detail')
    return /^[1-9]\d*$/.test(id ?? '') && Number.isSafeInteger(Number(id));
  if (type === 'artist' || type === 'artist_detail' || type === 'album' || type === 'album_detail')
    return Boolean(name?.trim());
  return type === 'library';
}

export function navigateFromQueueContext(
  queueContext?: QueueContext | null,
  onNavigate?: () => void,
) {
  if (!queueContext || !onNavigate || !canNavigateFromQueueContext(queueContext)) return;

  const navigationStore = useNavigationStore.getState();
  const { type, id, name } = queueContext;

  if (type === 'online_playlist') {
    const target = onlineTarget(queueContext);
    if (target) {
      openOnlinePlaylist(target);
      onNavigate();
    }
    return;
  }

  if (type === 'online_album' || type === 'online_artist') {
    const target = onlineTarget(queueContext);
    if (target) {
      openOnlineDetail(type === 'online_album' ? 'album' : 'artist', target);
      onNavigate();
    }
    return;
  }

  // Opening a playlist or the library again restarts it (the sidebar relies on that), so a link
  // to the page already on screen must only close the queue.
  const showingPlaylist = (playlistId: number | 'favorites') =>
    getCurrentPlaylistDetail(navigationStore)?.id === playlistId &&
    (!navigationStore.hasOverlay || navigationStore.activeOverlay?.type === 'playlist_detail');

  if (id === 'favorites' || id === 'playlist:favorites') {
    if (!showingPlaylist('favorites'))
      navigationStore.openPlaylistDetail({ id: 'favorites', name: i18n.t('common.favoriteSongs') });
    onNavigate();
    return;
  }

  if (type === 'playlist' || type === 'playlist_detail') {
    const pid = parseInt(id || '0');
    if (pid) {
      if (!showingPlaylist(pid))
        navigationStore.openPlaylistDetail({ id: pid, name: name || i18n.t('common.playlist') });
      onNavigate();
    }
    return;
  }

  if (type === 'artist' || type === 'artist_detail') {
    navigationStore.push({
      type: 'artist_detail',
      data: { name, count: 0, albumCount: 0, songs: [], cover: null },
    });
    onNavigate();
    return;
  }

  if (type === 'album' || type === 'album_detail') {
    navigationStore.push({
      type: 'album_detail',
      data: { name, artist: undefined, songs: [], cover: null, count: 0 },
    });
    onNavigate();
    return;
  }

  if (type === 'library') {
    const showingLibrary =
      navigationStore.currentPage === 'library' &&
      !navigationStore.hasOverlay &&
      !navigationStore.activePlaylistDetail;
    if (!showingLibrary) navigationStore.navigate('library');
    onNavigate();
  }
}
