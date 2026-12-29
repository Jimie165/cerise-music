import LocalAlbumCardMenu, {
  LocalArtistCardMenu,
} from '@/features/library/components/LocalAlbumCardMenu';
import { useTranslation } from 'react-i18next';
import { toast } from 'react-hot-toast';
import { useEffect, useRef, useState } from 'react';
import clsx from 'clsx';
import CoverImage from '@/components/common/CoverImage';
import SongCoverOverlay from '@/components/common/SongCoverOverlay';
import CardPlayButton from '@/components/common/CardPlayButton';
import SmartMusicContextMenu from '@/components/common/SmartMusicContextMenu';
import OnlineCardMenu from '@/features/online-music/OnlineCardMenu';
import { IoTrashOutline } from 'react-icons/io5';
import {
  searchHistoryKey,
  searchHistorySource,
  useSearchHistory,
} from '@/features/search/useSearchHistory';
import type { SearchHistoryItem } from '@/features/search/useSearchHistory';
import { useLoad } from '@/hooks/useLoad';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { openOnlineDetail } from '@/features/online-music/onlineNavigation';
import { useNavigationStore } from '@/store/useNavigationStore';
import { usePlaybackActions } from '@/hooks/playback/usePlaybackActions';
import { libraryService } from '@/services/libraryService';
import ArtistPortrait from '@/features/library/components/ArtistPortrait';
import { openGroupedArtist } from '@/features/library/libraryNavigation';
import { buildAlbums, songMatchesAlbum } from '@/features/library/utils/grouping';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { sortAlbumSongs } from '@/utils/songSort';
import type { SongMetadata } from '@/types';
import { albumRecentItem } from '@/utils/musicItemUtils';
import { artistRecentItem } from '@/utils/recentCollections';
import type { QueueContext } from '@/utils/historyContext';
import { errorMessage } from '@/utils/errorMessage';

type Action = 'play' | 'shuffle';
const menuButtonClass =
  'w-8 h-8 [&_svg]:size-4 text-on-surface-variant! hover:text-primary! hover:opacity-100!';

type LibraryItem = Extract<SearchHistoryItem, { source: 'local' }>;

const songsOf = (item: LibraryItem, library: SongMetadata[]) =>
  library.filter((song) =>
    item.kind === 'album'
      ? songMatchesAlbum(song, item.name, item.artist)
      : song.artist === item.name,
  );

/** Songs of the library entries shown last, so a reopened page has them at once. */
const knownSongs = new Map<string, SongMetadata[]>();
const noSongs: SongMetadata[] = [];

export default function RecentSearches() {
  const { t } = useTranslation();
  const items = useSearchHistory((state) => state.items);
  const enabled = useOnlineMusicSettings((state) => state.enabled);
  const visible = items.filter((item) => enabled || searchHistorySource(item) === 'local');
  const libraryVersion = useLibraryStore((state) => state.libraryVersion);
  const [librarySongs, setLibrarySongs] = useState<ReadonlyMap<string, SongMetadata[]>>(knownSongs);
  const libraryItems = visible.filter(
    (item): item is LibraryItem => item.kind !== 'song' && item.source === 'local',
  );
  useLoad(
    // Opening an entry moves it to the front, which needs no other songs.
    libraryItems.length
      ? JSON.stringify([libraryVersion, libraryItems.map(searchHistoryKey).sort()])
      : null,
    () => libraryService.getLibrarySongs(),
    (songs) => {
      const groups = new Map(
        libraryItems.map((item) => [searchHistoryKey(item), songsOf(item, songs)]),
      );
      for (const [key, group] of groups) knownSongs.set(key, group);
      setLibrarySongs(groups);
    },
    { defer: true },
  );
  const findSongs = async (item: LibraryItem) =>
    librarySongs.get(searchHistoryKey(item)) ??
    songsOf(item, await libraryService.getLibrarySongs());
  const { playSong, playList, shufflePlay } = usePlaybackActions();
  const request = useRef(0);
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  useEffect(
    () => () => {
      request.current++;
    },
    [],
  );
  const act = async (item: SearchHistoryItem, action: Action) => {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    const id = ++request.current;
    const origin = useNavigationStore.getState();
    useSearchHistory.getState().remember(item);
    try {
      let songs: SongMetadata[];
      if (item.kind === 'song') songs = [item.song];
      else if (item.source === 'local') {
        songs = await findSongs(item);
      } else if (item.kind === 'album') {
        songs = (await onlineMusicService.album(item.source, item.id)).tracks.map(
          onlineTrackMetadata,
        );
      } else {
        songs = (await onlineMusicService.artist(item.source, item.id)).songs.map(
          onlineTrackMetadata,
        );
      }
      const current = useNavigationStore.getState();
      if (
        id !== request.current ||
        current.scrollKey !== origin.scrollKey ||
        current.activeOverlay !== origin.activeOverlay ||
        current.searchQuery !== origin.searchQuery
      )
        return;
      if (!songs.length) throw new Error('NO_SONGS: 暂无可播放的歌曲');
      if (item.kind === 'album') songs = sortAlbumSongs(songs);
      const context: QueueContext =
        item.kind === 'song'
          ? { type: 'search', name: t('search.recent') }
          : item.source === 'local'
            ? { type: `${item.kind}_detail`, name: item.name, id: item.name }
            : { type: `online_${item.kind}`, name: item.name, id: `${item.source}/${item.id}` };
      if (item.kind === 'song') {
        await playSong({
          song: songs[0],
          index: 0,
          playlist: songs,
          options: { restartIfCurrent: true, disableShuffle: true },
          context,
        });
      } else {
        const recentItem =
          item.kind === 'album' && item.source === 'local'
            ? albumRecentItem(item.name, item.artist, songs, item.cover)
            : undefined;
        await (action === 'shuffle' ? shufflePlay : playList)({
          songs,
          context,
          options: { recentItem },
        });
      }
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  };
  const open = async (item: SearchHistoryItem) => {
    if (item.kind === 'song') {
      await act(item, 'play');
      return;
    }
    const id = ++request.current;
    const origin = useNavigationStore.getState();
    useSearchHistory.getState().remember(item);
    try {
      if (item.source !== 'local') {
        openOnlineDetail(item.kind, {
          provider: item.source,
          id: item.id,
          name: item.name,
          cover: item.cover,
          artist: item.artist,
        });
      } else {
        const songs = await findSongs(item);
        const current = useNavigationStore.getState();
        if (
          id !== request.current ||
          current.scrollKey !== origin.scrollKey ||
          current.activeOverlay !== origin.activeOverlay ||
          current.searchQuery !== origin.searchQuery
        )
          return;
        if (item.kind === 'album') {
          const album = buildAlbums(songs, 'name')[0];
          if (!album) {
            toast.error(t('search.albumRemoved'));
            return;
          }
          useNavigationStore.getState().push({ type: 'album_detail', data: album });
        } else {
          if (!songs.length) {
            toast.error(t('search.artistRemoved'));
            return;
          }
          openGroupedArtist(songs, {
            name: item.name,
            cover: item.cover,
            count: songs.length,
            albumCount: new Set(songs.map((song) => song.album)).size,
            songs,
          });
        }
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  };
  if (!visible.length) return null;
  return (
    <section className="recent-searches" aria-labelledby="recent-searches-title">
      <header>
        <h2 id="recent-searches-title">{t('search.recent')}</h2>
        <button type="button" onClick={() => useSearchHistory.getState().clear()}>
          {t('common.clear')}
        </button>
      </header>
      <div className="recent-search-grid" aria-busy={busy}>
        {visible.map((item) => {
          const song = item.kind === 'song' ? item.song : undefined;
          const source = searchHistorySource(item);
          const remove = () => useSearchHistory.getState().remove(item);
          const title = item.kind === 'song' ? item.song.title : item.name;
          const subtitle =
            item.kind === 'song'
              ? t('search.song', { artist: item.song.artist })
              : item.kind === 'album'
                ? t('search.album', { artist: item.artist })
                : t('properties.artist');
          const key =
            item.kind === 'song'
              ? item.song.path
              : `${source}:${item.kind}:${item.source === 'local' ? `${item.artist}:${item.name}` : item.id}`;
          return (
            <article
              key={key}
              data-music-context-target
              className="search-top-card recent-search-card"
            >
              <div
                className={`search-top-artwork recent-search-cover group/cover relative ${item.kind === 'artist' ? 'rounded-full' : 'rounded-cover-sm'}`}
              >
                {song ? (
                  <SongCoverOverlay
                    song={song}
                    className="size-full rounded-cover-sm"
                    onPlay={() => void act(item, 'play')}
                  />
                ) : (
                  <>
                    {item.kind === 'artist' && item.source === 'local' ? (
                      <ArtistPortrait
                        artist={{
                          ...item,
                          songs: librarySongs.get(searchHistoryKey(item)) ?? noSongs,
                        }}
                        className="size-full"
                      />
                    ) : (
                      <CoverImage
                        song={song}
                        src={item.kind === 'song' ? item.song.cover_path : item.cover}
                        fallback={item.kind === 'artist' ? 'artist' : 'media'}
                        className="absolute inset-0 size-full object-cover"
                      />
                    )}
                    <button
                      type="button"
                      aria-label={t('common.openItem', { name: title })}
                      className="absolute inset-0 cursor-pointer rounded-[inherit]"
                      onClick={() => void open(item)}
                    />
                    {item.kind === 'album' && (
                      <CardPlayButton variant="compact" onClick={() => void act(item, 'play')} />
                    )}
                  </>
                )}
              </div>
              <span className="min-w-0 text-left">
                <button
                  type="button"
                  className={clsx('search-top-title', !song && 'cursor-pointer')}
                  onClick={() => void open(item)}
                >
                  {title}
                </button>
                <span className="search-top-subtitle block">{subtitle}</span>
                <span className="recent-search-origin">
                  {source === 'local' ? t('search.fromLibrary') : t(`providers.${source}`)}
                </span>
              </span>
              {item.kind === 'song' ? (
                <SmartMusicContextMenu
                  className="search-top-menu"
                  items={item.song}
                  context="recent"
                  hideSelect
                  variant="clean"
                  buttonClassName={menuButtonClass}
                  onPlay={() => void act(item, 'play')}
                  onDelete={remove}
                  tooltipText={t('common.more')}
                />
              ) : item.kind === 'album' && item.source !== 'local' ? (
                <OnlineCardMenu
                  target={{
                    provider: item.source,
                    id: item.id,
                    name: item.name,
                    onInteract: () => useSearchHistory.getState().remember(item),
                  }}
                  className="search-top-menu"
                  variant="clean"
                  buttonClassName={menuButtonClass}
                  extra={{
                    id: 'remove-recent',
                    icon: IoTrashOutline,
                    onClick: remove,
                    label: t('search.removeRecent'),
                    variant: 'danger',
                  }}
                />
              ) : item.kind === 'album' ? (
                <LocalAlbumCardMenu
                  name={item.name}
                  artist={item.artist}
                  className="search-top-menu"
                  variant="clean"
                  buttonClassName={menuButtonClass}
                  onPlay={() => void act(item, 'play')}
                  onShuffle={() => void act(item, 'shuffle')}
                  extra={{
                    id: 'remove-recent',
                    icon: IoTrashOutline,
                    onClick: remove,
                    label: t('search.removeRecent'),
                    variant: 'danger',
                  }}
                />
              ) : item.source === 'local' ? (
                <LocalArtistCardMenu
                  name={item.name}
                  className="search-top-menu"
                  variant="clean"
                  buttonClassName={menuButtonClass}
                  onPlay={() => void act(item, 'play')}
                  onShuffle={() => void act(item, 'shuffle')}
                  extra={{
                    id: 'remove-recent',
                    icon: IoTrashOutline,
                    onClick: remove,
                    label: t('search.removeRecent'),
                    variant: 'danger',
                  }}
                />
              ) : (
                <SmartMusicContextMenu
                  className="search-top-menu"
                  items={artistRecentItem(item.name, [], item.cover, {
                    provider: item.source,
                    id: item.id,
                  })}
                  context="recent"
                  hideSelect
                  variant="clean"
                  buttonClassName={menuButtonClass}
                  onNavigate={() => useSearchHistory.getState().remember(item)}
                  onDelete={remove}
                  tooltipText={t('common.more')}
                />
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
