import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { artistNameKey } from '@/features/library/utils/grouping';
import type { FavoriteArtist } from '@/types';
import type { MusicProvider, OnlineArtist } from '@shared/music-catalog';

/** The online identity of a loved artist; one loved from the library is looked up by name. */
export async function findOnlineArtist({
  name,
  provider,
  id,
  cover,
}: FavoriteArtist): Promise<OnlineArtist & { provider: MusicProvider }> {
  if (provider && id) return { provider, id, name, cover: cover ?? '' };
  const source = useOnlineMusicSettings.getState().provider;
  const { items } = await onlineMusicService.searchArtists(source, name, 1);
  const match = items.find((item) => item.id && artistNameKey(item.name) === artistNameKey(name));
  if (!match) throw new Error(`ARTIST_NOT_FOUND: 没有找到艺人“${name}”`);
  return { ...match, provider: source };
}
