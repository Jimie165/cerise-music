import { recordingIndex } from '@/features/home/genreMatch';
import { artistKey, interleaveLead, normalize } from '@/features/home/personalRecommendations';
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
import { recommendationSource } from '@/utils/recommendation';

const STATION_SONGS = 30;
const STATION_GUESTS = 6;

/**
 * Starts the home page's "与类似艺人" station for any loved artist: songs of the artist are
 * spread among those of similar artists, and the radio runtime keeps the queue going from there.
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
  const [ownPool, ...guestPools] = [own.items, ...guestTracks].map((tracks) =>
    shuffledSongs(tracks.filter((track) => track.id).map(onlineTrackMetadata)),
  );
  // The radio continues from songs credited to the artist first, so those lead over guest features.
  const lead = ownPool.find((song) => song.online?.artists?.[0]?.id === id);
  const leadKey = lead && artistKey(lead);
  const isLead = (song: SongMetadata) => artistKey(song) === leadKey;
  // Guests' catalogues can list the artist's songs too; claimed here, they skip the guest share.
  ownPool.push(...guestPools.flat().filter(isLead));
  ownPool.sort((a, b) => Number(isLead(b)) - Number(isLead(a)));

  const recording = recordingIndex([...disliked, ...ownPool, ...guestPools.flat()]);
  const seen = new Set(disliked.map(recording));
  const isNew = (song: SongMetadata) => {
    const key = recording(song);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const ownSongs = ownPool.filter(isNew);
  const guestSongs: SongMetadata[] = [];
  for (let round = 0; guestPools.some((pool) => round < pool.length); round++)
    for (const pool of guestPools)
      if (round < pool.length && isNew(pool[round])) guestSongs.push(pool[round]);
  const songs = interleaveLead(ownSongs, guestSongs, STATION_SONGS);
  if (!songs.length) throw new Error('NO_SONGS: 暂无可播放的歌曲');

  // The station artwork shows the artist with two similar ones, or none of them.
  const covers = new Set([cover, ...guests.map((guest) => guest.cover)].filter(Boolean));
  const portraits = [...covers].slice(0, 3);
  usePlayerStore.getState().setRepeatState('off');
  await playbackActions.playList({
    songs,
    context: stationContext(
      recommendationSource({ kind: 'artistRadio', artist: leadKey ?? normalize(name), name }),
      {
        art: 0,
        portraits: portraits.length === 3 ? portraits : undefined,
        mode: 'artist',
        artist: leadKey,
      },
      songs.length,
    ),
  });
}
