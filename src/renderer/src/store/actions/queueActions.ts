import type { SongMetadata } from '@/types';
import type { QueueContext } from '@/utils/historyContext';

export interface QueueStateSlice {
  playlist: SongMetadata[];
  originalPlaylist: SongMetadata[];
  currentSongIndex: number;
  /** Parallel stable entry IDs aligned 1:1 with `playlist`, persisted without mutating songs. */
  playlistIds: string[];
  /** Parallel stable entry IDs aligned 1:1 with `originalPlaylist`. */
  originalPlaylistIds: string[];
  /** Context song index in originalPlaylist before entering shuffle on a manual queue item. */
  shuffleContextAnchorIndex?: number | null;
}

export type QueueAdvanceDirection = 'forward' | 'previous';

/** A fresh source queue must not inherit flags from a previous manual queue. */
export function withoutQueueMetadata(song: SongMetadata): SongMetadata {
  if (!('is_queue_item' in song) && !('is_played_queue_item' in song) && !('queue_context' in song))
    return song;
  const metadata = { ...song };
  delete metadata.is_queue_item;
  delete metadata.is_played_queue_item;
  delete metadata.queue_context;
  return metadata;
}

export function createPlaylistIds(count: number): string[] {
  return Array.from({ length: count }, () => crypto.randomUUID());
}

const isManualQueueSong = (song: SongMetadata): boolean =>
  Boolean(song.is_queue_item || song.is_played_queue_item);

function asPlayedQueueItem(song: SongMetadata): SongMetadata {
  if (!song.is_queue_item) return song;
  const played = { ...song, is_played_queue_item: true };
  delete played.is_queue_item;
  return played;
}

function firstRepeatableIndex(playlist: SongMetadata[], currentSongIndex: number): number {
  return playlist.findIndex(
    (song, index) =>
      !song.is_played_queue_item && (!song.is_queue_item || index !== currentSongIndex),
  );
}

/**
 * Transitions the active playback index while consuming passed/left manual queue
 * items and pruning played queue items that now sit after the new index.
 */
export function advanceQueueIndexFn(
  state: QueueStateSlice,
  nextIndex: number,
  direction: QueueAdvanceDirection = 'forward',
): Partial<QueueStateSlice> {
  const { playlist, currentSongIndex } = state;
  if (
    playlist.length === 0 ||
    nextIndex < 0 ||
    nextIndex >= playlist.length ||
    nextIndex === currentSongIndex
  ) {
    return { currentSongIndex: nextIndex };
  }

  if (nextIndex > currentSongIndex) {
    // Previous wrapping to the end only consumes the song we leave.
    const end = direction === 'previous' ? currentSongIndex + 1 : nextIndex;
    let nextPlaylist: SongMetadata[] | undefined;
    for (let index = Math.max(0, currentSongIndex); index < end; index++) {
      if (!playlist[index].is_queue_item) continue;
      nextPlaylist ??= [...playlist];
      nextPlaylist[index] = asPlayedQueueItem(playlist[index]);
    }
    return nextPlaylist
      ? { playlist: nextPlaylist, currentSongIndex: nextIndex }
      : { currentSongIndex: nextIndex };
  }

  // Going back or looping must not put consumed entries back into Next Up.
  let retained: { playlist: SongMetadata[]; playlistIds: string[] } | undefined;
  for (let index = nextIndex + 1; index < playlist.length; index++) {
    const song = playlist[index];
    if (song.is_played_queue_item || (index === currentSongIndex && song.is_queue_item)) {
      retained ??= {
        playlist: playlist.slice(0, index),
        playlistIds: state.playlistIds.slice(0, index),
      };
    } else if (retained) {
      retained.playlist.push(song);
      retained.playlistIds.push(state.playlistIds[index]);
    }
  }
  return { ...retained, currentSongIndex: nextIndex };
}

/** Marks the active manual queue item as played when playback ends at the tail. */
export function consumeCurrentQueueItemFn(state: QueueStateSlice): Partial<QueueStateSlice> | null {
  const { playlist, currentSongIndex } = state;
  const currentSong = playlist[currentSongIndex];
  if (!currentSong?.is_queue_item) return null;

  const nextPlaylist = [...playlist];
  nextPlaylist[currentSongIndex] = asPlayedQueueItem(currentSong);
  return { playlist: nextPlaylist };
}

export function shuffledSongs<T>(songs: T[]): T[] {
  const shuffled = [...songs];
  for (let index = shuffled.length - 1; index > 0; index--) {
    const randomIndex = Math.floor(Math.random() * (index + 1));
    [shuffled[index], shuffled[randomIndex]] = [shuffled[randomIndex], shuffled[index]];
  }
  return shuffled;
}

export function toggleShuffleListFn(
  state: QueueStateSlice,
  enable: boolean,
): Partial<QueueStateSlice> | null {
  const { playlist, playlistIds, currentSongIndex, originalPlaylist, originalPlaylistIds } = state;
  if (!originalPlaylist.length) return null;

  const currentSong = playlist[currentSongIndex];
  const currentId = playlistIds[currentSongIndex];
  const currentIsManual = currentSong && isManualQueueSong(currentSong);
  const contextIndex =
    currentSong && !currentIsManual ? originalPlaylistIds.indexOf(currentId) : -1;

  // Unplayed entries can precede the current index after Previous wraps around.
  const pendingSongs: SongMetadata[] = [];
  const pendingIds: string[] = [];
  for (let index = 0; index < playlist.length; index++) {
    if (index !== currentSongIndex && playlist[index].is_queue_item) {
      pendingSongs.push(playlist[index]);
      pendingIds.push(playlistIds[index]);
    }
  }

  let anchor = -1;
  if (currentIsManual) {
    for (let index = currentSongIndex - 1; index >= 0; index--) {
      if (isManualQueueSong(playlist[index])) continue;
      anchor = originalPlaylistIds.indexOf(playlistIds[index]);
      if (anchor !== -1) break;
    }
  }

  if (enable) {
    // Shuffle indices once so songs and their IDs always move together.
    const remaining = originalPlaylist.map((_, index) => index);
    if (contextIndex !== -1) remaining.splice(contextIndex, 1);
    const nextPlaylist = currentSong
      ? [originalPlaylist[contextIndex] ?? currentSong, ...pendingSongs]
      : pendingSongs;
    const nextIds = currentSong ? [currentId, ...pendingIds] : pendingIds;
    for (const index of shuffledSongs(remaining)) {
      nextPlaylist.push(originalPlaylist[index]);
      nextIds.push(originalPlaylistIds[index]);
    }
    return {
      playlist: nextPlaylist,
      playlistIds: nextIds,
      currentSongIndex: 0,
      shuffleContextAnchorIndex: currentIsManual ? anchor : null,
    };
  }

  // A manual song at the head of a shuffled queue has no preceding context.
  let newIndex = Math.max(0, contextIndex);
  if (currentIsManual) {
    if (anchor === -1) anchor = state.shuffleContextAnchorIndex ?? -1;
    newIndex = Math.min(anchor + 1, originalPlaylist.length);
    pendingSongs.unshift(currentSong);
    pendingIds.unshift(currentId);
  }
  const insertAt = currentIsManual ? newIndex : newIndex + 1;
  return {
    playlist: [
      ...originalPlaylist.slice(0, insertAt),
      ...pendingSongs,
      ...originalPlaylist.slice(insertAt),
    ],
    playlistIds: [
      ...originalPlaylistIds.slice(0, insertAt),
      ...pendingIds,
      ...originalPlaylistIds.slice(insertAt),
    ],
    currentSongIndex: newIndex,
    shuffleContextAnchorIndex: null,
  };
}

export function getPreviousIndexFn(
  state: Pick<QueueStateSlice, 'playlist' | 'currentSongIndex'>,
  repeatMode: 'off' | 'all' | 'one',
): number {
  const { playlist, currentSongIndex } = state;
  if (currentSongIndex < 0 || currentSongIndex >= playlist.length) return -1;
  if (currentSongIndex > 0) return currentSongIndex - 1;
  if (repeatMode === 'all') {
    for (let index = playlist.length - 1; index >= 0; index--) {
      if (!isManualQueueSong(playlist[index])) return index;
    }
  }
  return 0;
}

export function getManualNextIndexFn(
  state: Pick<QueueStateSlice, 'playlist' | 'currentSongIndex'>,
  repeatMode: 'off' | 'all' | 'one',
): number {
  const { playlist, currentSongIndex } = state;
  if (currentSongIndex < 0 || currentSongIndex >= playlist.length) return -1;
  // Manual skips ignore repeat-one and stay on the last song at the end.
  const nextIndex = getNextIndexFn(state, repeatMode === 'one' ? 'off' : repeatMode);
  return nextIndex === -1 ? currentSongIndex : nextIndex;
}

export function getNextIndexFn(
  state: Pick<QueueStateSlice, 'playlist' | 'currentSongIndex'>,
  repeatMode: 'off' | 'all' | 'one',
): number {
  const { playlist, currentSongIndex } = state;
  const length = playlist.length;
  if (length === 0) return -1;

  if (repeatMode === 'one') return currentSongIndex;

  for (let nextIndex = currentSongIndex + 1; nextIndex < length; nextIndex++) {
    if (!playlist[nextIndex].is_played_queue_item) return nextIndex;
  }

  return repeatMode === 'all' ? firstRepeatableIndex(playlist, currentSongIndex) : -1;
}

export function removeSongFromPlaylistFn(
  state: QueueStateSlice,
  path: string,
): Partial<QueueStateSlice> | null {
  const { playlist, currentSongIndex, originalPlaylist, shuffleContextAnchorIndex } = state;
  const { playlistIds, originalPlaylistIds } = state;

  const newPlaylist: SongMetadata[] = [];
  const newPlaylistIds: string[] = [];
  let removedBeforeCurrent = 0;
  for (let index = 0; index < playlist.length; index++) {
    if (playlist[index].path === path) {
      if (index < currentSongIndex) removedBeforeCurrent++;
      continue;
    }
    newPlaylist.push(playlist[index]);
    newPlaylistIds.push(playlistIds[index]);
  }

  if (newPlaylist.length === playlist.length) return null;

  const newOriginalPlaylist: SongMetadata[] = [];
  const newOriginalPlaylistIds: string[] = [];
  let removedAnchorCount = 0;
  for (let index = 0; index < originalPlaylist.length; index++) {
    if (originalPlaylist[index].path === path) {
      if (typeof shuffleContextAnchorIndex === 'number' && index <= shuffleContextAnchorIndex) {
        removedAnchorCount++;
      }
      continue;
    }
    newOriginalPlaylist.push(originalPlaylist[index]);
    newOriginalPlaylistIds.push(originalPlaylistIds[index]);
  }

  const newAnchor =
    typeof shuffleContextAnchorIndex === 'number'
      ? shuffleContextAnchorIndex - removedAnchorCount
      : shuffleContextAnchorIndex;

  let newIndex = currentSongIndex - removedBeforeCurrent;
  if (newPlaylist.length === 0) {
    newIndex = -1;
  } else if (newIndex >= newPlaylist.length) {
    newIndex = newPlaylist.length - 1;
  }

  return {
    playlist: newPlaylist,
    playlistIds: newPlaylistIds,
    originalPlaylist: newOriginalPlaylist,
    originalPlaylistIds: newOriginalPlaylistIds,
    currentSongIndex: newIndex,
    ...(newAnchor !== shuffleContextAnchorIndex ? { shuffleContextAnchorIndex: newAnchor } : {}),
  };
}

export function removeSongFromPlaylistByIndexFn(
  state: QueueStateSlice,
  index: number,
): Partial<QueueStateSlice> | null {
  const { playlist, currentSongIndex, originalPlaylist, shuffleContextAnchorIndex } = state;
  if (index < 0 || index >= playlist.length) return null;

  const { playlistIds, originalPlaylistIds } = state;
  const removedSong = playlist[index];
  const removedId = playlistIds[index];

  const newPlaylist = [...playlist];
  newPlaylist.splice(index, 1);
  const newPlaylistIds = [...playlistIds];
  newPlaylistIds.splice(index, 1);

  let newOriginalPlaylist = originalPlaylist;
  let newOriginalPlaylistIds = originalPlaylistIds;
  let newAnchor = shuffleContextAnchorIndex;
  if (!isManualQueueSong(removedSong)) {
    const originalIndex = originalPlaylistIds.indexOf(removedId);
    if (originalIndex !== -1) {
      newOriginalPlaylist = [...originalPlaylist];
      newOriginalPlaylist.splice(originalIndex, 1);
      newOriginalPlaylistIds = [...originalPlaylistIds];
      newOriginalPlaylistIds.splice(originalIndex, 1);
      if (typeof newAnchor === 'number' && originalIndex <= newAnchor) {
        newAnchor--;
      }
    }
  }

  let newIndex = currentSongIndex;
  if (index === currentSongIndex) {
    if (newPlaylist.length === 0) {
      newIndex = -1;
    } else if (newIndex >= newPlaylist.length) {
      newIndex = newPlaylist.length - 1;
    }
  } else if (index < currentSongIndex) {
    newIndex = currentSongIndex - 1;
  }

  return {
    playlist: newPlaylist,
    playlistIds: newPlaylistIds,
    originalPlaylist: newOriginalPlaylist,
    originalPlaylistIds: newOriginalPlaylistIds,
    currentSongIndex: newIndex,
    ...(newAnchor !== shuffleContextAnchorIndex ? { shuffleContextAnchorIndex: newAnchor } : {}),
  };
}

export function reorderPlaylistFn(
  state: QueueStateSlice,
  fromIndex: number,
  toIndex: number,
): Partial<QueueStateSlice> | null {
  const { playlist, currentSongIndex } = state;
  if (fromIndex < 0 || fromIndex >= playlist.length || toIndex < 0 || toIndex >= playlist.length) {
    return null;
  }

  const newPlaylist = [...playlist];
  const [movedSong] = newPlaylist.splice(fromIndex, 1);
  newPlaylist.splice(toIndex, 0, movedSong);

  const nextPlaylistIds = [...state.playlistIds];
  const [movedId] = nextPlaylistIds.splice(fromIndex, 1);
  nextPlaylistIds.splice(toIndex, 0, movedId);

  let newCurrent = currentSongIndex;
  if (currentSongIndex === fromIndex) {
    newCurrent = toIndex;
  } else if (fromIndex < currentSongIndex && toIndex >= currentSongIndex) {
    newCurrent--;
  } else if (fromIndex > currentSongIndex && toIndex <= currentSongIndex) {
    newCurrent++;
  }

  return {
    playlist: newPlaylist,
    playlistIds: nextPlaylistIds,
    currentSongIndex: newCurrent,
  };
}

export function addMultipleToNextFn(
  state: QueueStateSlice,
  songs: SongMetadata[],
  asQueueItem = false,
  context: QueueContext | null = null,
): Partial<QueueStateSlice> {
  const { playlist, originalPlaylist, currentSongIndex } = state;
  const songsToAdd = songs.map((song) => {
    const clean = withoutQueueMetadata(song);
    return asQueueItem ? { ...clean, is_queue_item: true, queue_context: context } : clean;
  });
  const addedIds = createPlaylistIds(songsToAdd.length);

  if (playlist.length === 0) {
    return {
      playlist: songsToAdd,
      playlistIds: addedIds,
      originalPlaylist: asQueueItem ? [] : songsToAdd,
      originalPlaylistIds: asQueueItem ? [] : addedIds,
      currentSongIndex: 0,
    };
  }

  const { playlistIds, originalPlaylistIds } = state;

  let insertIndex = currentSongIndex + 1;
  if (asQueueItem) {
    while (playlist[insertIndex]?.is_queue_item) insertIndex++;
  }

  const newPlaylist = [...playlist];
  newPlaylist.splice(insertIndex, 0, ...songsToAdd);
  const newPlaylistIds = [...playlistIds];
  newPlaylistIds.splice(insertIndex, 0, ...addedIds);

  if (asQueueItem) return { playlist: newPlaylist, playlistIds: newPlaylistIds };

  const newOriginal = [...originalPlaylist];
  const newOriginalIds = [...originalPlaylistIds];
  let originalInsertIndex = originalPlaylist.length;
  if (currentSongIndex >= 0 && currentSongIndex < playlistIds.length) {
    const foundIndex = originalPlaylistIds.indexOf(playlistIds[currentSongIndex]);
    if (foundIndex !== -1) originalInsertIndex = foundIndex + 1;
  }

  newOriginal.splice(originalInsertIndex, 0, ...songsToAdd);
  newOriginalIds.splice(originalInsertIndex, 0, ...addedIds);

  let newAnchor = state.shuffleContextAnchorIndex;
  if (typeof newAnchor === 'number' && originalInsertIndex <= newAnchor) {
    newAnchor += songsToAdd.length;
  }

  return {
    playlist: newPlaylist,
    playlistIds: newPlaylistIds,
    originalPlaylist: newOriginal,
    originalPlaylistIds: newOriginalIds,
    ...(newAnchor !== state.shuffleContextAnchorIndex
      ? { shuffleContextAnchorIndex: newAnchor }
      : {}),
  };
}

export function clearUserQueueFn(state: QueueStateSlice): Partial<QueueStateSlice> {
  const { playlist, playlistIds, currentSongIndex } = state;
  const currentSong = playlist[currentSongIndex];
  let removedBeforeCurrent = 0;
  const finalPlaylist: SongMetadata[] = [];
  const finalPlaylistIds: string[] = [];
  for (let index = 0; index < playlist.length; index++) {
    const song = playlist[index];
    if (index !== currentSongIndex && song.is_queue_item) {
      if (currentSong && index < currentSongIndex) removedBeforeCurrent++;
      continue;
    }
    finalPlaylist.push(song);
    finalPlaylistIds.push(playlistIds[index]);
  }

  return {
    playlist: finalPlaylist,
    playlistIds: finalPlaylistIds,
    currentSongIndex: currentSong
      ? currentSongIndex - removedBeforeCurrent
      : finalPlaylist.length > 0
        ? 0
        : -1,
  };
}

export function removeQueueItemFn(
  state: QueueStateSlice,
  index: number,
): Partial<QueueStateSlice> | null {
  if (index === state.currentSongIndex) return null;
  return removeSongFromPlaylistByIndexFn(state, index);
}
