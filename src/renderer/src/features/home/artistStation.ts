import { recordingIndex } from '@/features/home/genreMatch';
import { findOnlineArtist } from '@/features/online-music/findOnlineArtist';
import {
  onlineMusicService,
  onlineTrackMetadata,
} from '@/features/online-music/onlineMusicService';
import { playbackActions } from '@/hooks/playback/playbackActions';
import { historyService } from '@/services/historyService';
import { shuffledSongs } from '@/store/actions/queueActions';
import { usePlayerStore } from '@/store/usePlayerStore';
import type { FavoriteArtist, SongMetadata } from '@/types';
import { stationContext } from '@/utils/historyContext';

const STATION_SONGS = 30;
const STATION_GUESTS = 4;

/**
 * Starts the home page's "与类似艺人" station for any loved artist: songs of the artist alternate
 * with those of similar artists, and the radio runtime keeps the queue going from there.
 */
export async function playArtistStation(favorite: FavoriteArtist) {
  const { provider, id, name, cover } = await findOnlineArtist(favorite);
  const [own, similar, disliked] = await Promise.all([
    onlineMusicService.artistSongs(provider, id),
    onlineMusicService.similarArtists(provider, id),
    historyService.dislikedSongs(),
  ]);
  const guests = shuffledSongs(similar.slice(0, 10)).slice(0, STATION_GUESTS);
  const guestTracks = await Promise.all(
    guests.map((guest) =>
      onlineMusicService.artistSongs(provider, guest.id).then(
        (result) => result.items,
        (error: unknown) => {
          console.warn('电台相似艺人歌曲获取失败', guest.name, error);
          return [];
        },
      ),
    ),
  );
  const pools = [own.items, ...guestTracks].map((tracks) =>
    shuffledSongs(tracks.filter((track) => track.id).map(onlineTrackMetadata)),
  );

  const recording = recordingIndex([...disliked, ...pools.flat()]);
  const seen = new Set(disliked.map(recording));
  const songs: SongMetadata[] = [];
  for (let round = 0; pools.some((pool) => round < pool.length); round++)
    for (const pool of pools) {
      if (round >= pool.length) continue;
      const key = recording(pool[round]);
      if (seen.has(key)) continue;
      seen.add(key);
      songs.push(pool[round]);
    }
  if (!songs.length) throw new Error('暂无可播放的歌曲');
  songs.length = Math.min(songs.length, STATION_SONGS);

  // The station artwork shows the artist with two similar ones, or none of them.
  const covers = new Set([cover, ...guests.map((guest) => guest.cover)].filter(Boolean));
  const portraits = [...covers].slice(0, 3);
  usePlayerStore.getState().setRepeatState('off');
  await playbackActions.playList({
    songs,
    context: stationContext(
      `${name}与类似艺人`,
      { art: 0, portraits: portraits.length === 3 ? portraits : undefined, mode: 'artist' },
      songs.length,
    ),
  });
}
