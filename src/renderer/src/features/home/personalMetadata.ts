import type { MusicProvider, OnlineTrack } from '@shared/music-catalog';
import { freshCatalog, readPersistentCache } from '@/features/home/personalCatalogCache';
import { onlineMusicService as catalog } from '@/features/online-music/onlineMusicService';
import type { RequestPriority } from '@/features/home/personalRequests';

const trackKey = (provider: MusicProvider, id: string) => provider + '/similar-song/' + id;
export const cachedSimilarTracks = (provider: MusicProvider, id: string) =>
  freshCatalog<OnlineTrack>(trackKey(provider, id));

export function similarTracks(
  provider: MusicProvider,
  id: string,
  active: () => boolean,
  priority: RequestPriority = 'foreground',
) {
  return readPersistentCache(
    trackKey(provider, id),
    7 * 86400000,
    (request) => request(() => catalog.similarSongs(provider, id)),
    { provider, active, priority, allowStale: priority === 'foreground' },
  );
}
