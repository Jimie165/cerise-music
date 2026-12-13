import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface Song {
  id?: number;
  unique_id?: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  path: string;
  is_queue_item?: boolean;
  is_played_queue_item?: boolean;
  queue_context?: { type: string; name: string } | null;
}

interface QueueState {
  playlist: Song[];
  originalPlaylist: Song[];
  currentSongIndex: number;
  playlistIds: string[];
  originalPlaylistIds: string[];
  shuffleContextAnchorIndex?: number | null;
}

type QueueAdvanceDirection = 'forward' | 'previous';

interface QueueEntry {
  id: string;
  song: Song;
  originalIndex: number;
}

interface QueueActionsModule {
  addMultipleToNextFn: (
    state: QueueState,
    songs: Song[],
    asQueueItem?: boolean,
    context?: { type: string; name: string } | null,
  ) => Partial<QueueState>;
  advanceQueueIndexFn: (
    state: QueueState,
    nextIndex: number,
    direction?: QueueAdvanceDirection,
  ) => Partial<QueueState>;
  clearUserQueueFn: (state: QueueState) => Partial<QueueState>;
  consumeCurrentQueueItemFn: (state: QueueState) => Partial<QueueState> | null;
  createPlaylistIds: (count: number) => string[];
  getManualNextIndexFn: (
    state: Pick<QueueState, 'playlist' | 'currentSongIndex'>,
    repeatMode: 'off' | 'all' | 'one',
  ) => number;
  getNextIndexFn: (
    state: Pick<QueueState, 'playlist' | 'currentSongIndex'>,
    repeatMode: 'off' | 'all' | 'one',
  ) => number;
  getPreviousIndexFn: (
    state: Pick<QueueState, 'playlist' | 'currentSongIndex'>,
    repeatMode: 'off' | 'all' | 'one',
  ) => number;
  removeQueueItemFn: (state: QueueState, index: number) => Partial<QueueState> | null;
  removeSongFromPlaylistFn: (state: QueueState, path: string) => Partial<QueueState> | null;
  toggleShuffleListFn: (state: QueueState, enable: boolean) => Partial<QueueState> | null;
}

interface QueueHelpersModule {
  splitQueueEntries: (
    playlist: Song[],
    currentSongIndex: number,
  ) => { queueList: QueueEntry[]; nextFromList: QueueEntry[] };
}

const queueActions = (await import(
  pathToFileURL(resolve('src/renderer/src/store/actions/queueActions.ts')).href
)) as QueueActionsModule;

const queueHelpers = (await import(
  pathToFileURL(resolve('src/renderer/src/features/player/queue/queueHelpers.ts')).href
)) as QueueHelpersModule;

const {
  addMultipleToNextFn,
  advanceQueueIndexFn,
  clearUserQueueFn,
  consumeCurrentQueueItemFn,
  createPlaylistIds,
  getManualNextIndexFn,
  getNextIndexFn,
  getPreviousIndexFn,
  removeQueueItemFn,
  removeSongFromPlaylistFn,
  toggleShuffleListFn,
} = queueActions;
const { splitQueueEntries } = queueHelpers;

function song(id: string): Song {
  return {
    title: id,
    artist: 'Artist',
    album: 'Album',
    duration: 180,
    path: `/${id}.flac`,
  };
}

function queue(playlist: Song[], currentSongIndex: number): QueueState {
  const ids = createPlaylistIds(playlist.length);
  return {
    playlist,
    originalPlaylist: playlist,
    playlistIds: ids,
    originalPlaylistIds: ids,
    currentSongIndex,
  };
}

function apply(state: QueueState, patch: Partial<QueueState> | null): QueueState {
  return patch ? { ...state, ...patch } : state;
}

const titles = (songs: Song[]) => songs.map((item) => item.title);

await test('adding a song after the queue finishes and looping only groups the new manual queue item', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([a, b, c], 2);

  // Add Q1 at the end of the playlist and play through Q1.
  state = apply(state, addMultipleToNextFn(state, [q1], true));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'C', 'Q1']);
  assert.deepEqual(titles(state.originalPlaylist), ['A', 'B', 'C']);

  state = apply(state, advanceQueueIndexFn(state, 3));
  assert.equal(state.playlist[3]?.is_queue_item, true);

  // Repeat-all wraps from Q1 back to A: Q1 is consumed and pruned.
  const loopIdx = getNextIndexFn(state, 'all');
  assert.equal(loopIdx, 0);
  state = apply(state, advanceQueueIndexFn(state, loopIdx));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'C']);
  assert.equal(state.currentSongIndex, 0);

  let split = splitQueueEntries(state.playlist, state.currentSongIndex);
  assert.deepEqual(
    split.queueList.map((entry) => entry.song.title),
    [],
  );
  assert.deepEqual(
    split.nextFromList.map((entry) => entry.song.title),
    ['B', 'C'],
  );

  // Adding Q2 now must only put Q2 in "队列中的下一首歌", not B and C.
  state = apply(state, addMultipleToNextFn(state, [q2], true));
  split = splitQueueEntries(state.playlist, state.currentSongIndex);
  assert.deepEqual(
    split.queueList.map((entry) => entry.song.title),
    ['Q2'],
  );
  assert.deepEqual(
    split.nextFromList.map((entry) => entry.song.title),
    ['B', 'C'],
  );
});

await test('played manual queue items allow Previous navigation but never replay on repeat-all', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  let state = queue([a, b, c], 0);

  state = apply(state, addMultipleToNextFn(state, [q1], true));
  // A -> Q1 -> B
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = apply(state, advanceQueueIndexFn(state, 2));
  assert.equal(state.playlist[1]?.is_queue_item, undefined);
  assert.equal(state.playlist[1]?.is_played_queue_item, true);

  // Previous from B steps back onto played Q1.
  const prevIdx = getPreviousIndexFn(state, 'all');
  assert.equal(prevIdx, 1);
  state = apply(state, advanceQueueIndexFn(state, prevIdx, 'previous'));
  assert.equal(state.playlist[state.currentSongIndex]?.title, 'Q1');
  assert.deepEqual(
    splitQueueEntries(state.playlist, state.currentSongIndex).nextFromList.map((e) => e.song.title),
    ['B', 'C'],
  );

  // Previous again from Q1 to A prunes Q1 so it does not reappear in Next Up.
  state = apply(state, advanceQueueIndexFn(state, getPreviousIndexFn(state, 'all'), 'previous'));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'C']);

  // Re-add Q1, play A -> Q1 -> B -> C, then repeat-all wraps to A without Q1.
  state = apply(state, addMultipleToNextFn(state, [q1], true));
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = apply(state, advanceQueueIndexFn(state, 2));
  state = apply(state, advanceQueueIndexFn(state, 3));
  const wrapped = getNextIndexFn(state, 'all');
  assert.equal(wrapped, 0);
  state = apply(state, advanceQueueIndexFn(state, wrapped));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'C']);
});

await test('manual jump forward consumes skipped queue items, while repeat-one keeps current queue item active', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([a, b, c], 0);

  state = apply(state, addMultipleToNextFn(state, [q1, q2], true));

  // Repeat-one on Q1 keeps Q1 as active queue item.
  state = apply(state, advanceQueueIndexFn(state, 1));
  assert.equal(getNextIndexFn(state, 'one'), 1);
  state = apply(state, advanceQueueIndexFn(state, 1));
  assert.equal(state.playlist[1]?.is_queue_item, true);

  // Jump from Q1 directly over Q2 to C (index 4).
  state = apply(state, advanceQueueIndexFn(state, 4));
  assert.equal(state.playlist[1]?.is_played_queue_item, true);
  assert.equal(state.playlist[2]?.is_played_queue_item, true);
  assert.equal(state.playlist[1]?.is_queue_item, undefined);
  assert.equal(state.playlist[2]?.is_queue_item, undefined);

  // Tail queue item consumed when playback ends with repeat off.
  state = apply(state, addMultipleToNextFn(state, [q1], true));
  state = apply(state, advanceQueueIndexFn(state, 5));
  assert.equal(getNextIndexFn(state, 'off'), -1);
  state = apply(state, consumeCurrentQueueItemFn(state));
  assert.equal(state.playlist[5]?.is_queue_item, undefined);
  assert.equal(state.playlist[5]?.is_played_queue_item, true);
});

await test('shuffle toggle keeps manual queue order after current song and restores original context order', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const d = song('D');
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([a, b, c, d], 0);

  state = apply(state, addMultipleToNextFn(state, [q1, q2], true));
  assert.deepEqual(titles(state.playlist), ['A', 'Q1', 'Q2', 'B', 'C', 'D']);

  state = apply(state, toggleShuffleListFn(state, true));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist.slice(0, 3)), ['A', 'Q1', 'Q2']);
  assert.deepEqual(titles(state.playlist.slice(3)).toSorted(), ['B', 'C', 'D']);
  assert.deepEqual(titles(state.originalPlaylist), ['A', 'B', 'C', 'D']);

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist), ['A', 'Q1', 'Q2', 'B', 'C', 'D']);
});

await test('duplicate songs in manual queue do not corrupt originalPlaylist on remove or shuffle', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  let state = queue([a, b, c], 0);

  state = apply(state, addMultipleToNextFn(state, [b], true));
  state = apply(state, addMultipleToNextFn(state, [b], true));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'B', 'B', 'C']);
  assert.deepEqual(titles(state.originalPlaylist), ['A', 'B', 'C']);

  // Play the first queued B, then toggle shuffle on and off: context B must remain intact.
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = apply(state, toggleShuffleListFn(state, true));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist.slice(0, 2)), ['B', 'B']);
  assert.deepEqual(titles(state.playlist.slice(2)).toSorted(), ['A', 'B', 'C']);

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 1);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'B', 'B', 'C']);

  // Removing a queued duplicate leaves originalPlaylist untouched.
  state = apply(state, removeQueueItemFn(state, 2));
  assert.deepEqual(titles(state.originalPlaylist), ['A', 'B', 'C']);

  // Clear user queue keeps current item and context songs.
  state = apply(state, clearUserQueueFn(state));
  assert.deepEqual(titles(state.originalPlaylist), ['A', 'B', 'C']);
});

await test('manual-only queue does not loop infinitely under repeat-all', () => {
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([], -1);

  state = apply(state, addMultipleToNextFn(state, [q1, q2], true));
  assert.deepEqual(titles(state.playlist), ['Q1', 'Q2']);
  assert.deepEqual(state.originalPlaylist, []);
  assert.equal(state.currentSongIndex, 0);

  state = apply(state, advanceQueueIndexFn(state, 1));
  assert.equal(getNextIndexFn(state, 'all'), -1);
  assert.equal(getManualNextIndexFn(state, 'all'), 1);
});

await test('toggling shuffle on and off while playing a manual queue item preserves original context position', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([a, b, c], 1);

  // A -> B -> Q1(current) -> Q2 -> C
  state = apply(state, addMultipleToNextFn(state, [q1, q2], true));
  state = apply(state, advanceQueueIndexFn(state, 2));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'Q1', 'Q2', 'C']);
  assert.equal(state.currentSongIndex, 2);

  // Shuffle ON then OFF restores A -> B -> Q1(current) -> Q2 -> C.
  state = apply(state, toggleShuffleListFn(state, true));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist.slice(0, 2)), ['Q1', 'Q2']);
  assert.deepEqual(titles(state.playlist.slice(2)).toSorted(), ['A', 'B', 'C']);

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 2);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'Q1', 'Q2', 'C']);

  // Advancing to Q2 while shuffled and then turning shuffle OFF still restores after B.
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 2);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'Q2', 'C']);
});

await test('repeat-all Previous from first song does not consume unplayed manual queue items', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  let state = queue([a, b, c], 0);

  // A(current) -> Q1(queued) -> B -> C
  state = apply(state, addMultipleToNextFn(state, [q1], true));
  const wrappedPrev = getPreviousIndexFn(state, 'all');
  assert.equal(wrappedPrev, 3);

  state = apply(state, advanceQueueIndexFn(state, wrappedPrev, 'previous'));
  assert.equal(state.currentSongIndex, 3);
  assert.equal(state.playlist[1]?.is_queue_item, true);
  assert.equal(state.playlist[1]?.is_played_queue_item, undefined);

  // C finishes and loops back to A: Q1 is still queued right after A.
  const wrappedNext = getNextIndexFn(state, 'all');
  assert.equal(wrappedNext, 0);
  state = apply(state, advanceQueueIndexFn(state, wrappedNext, 'forward'));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(
    splitQueueEntries(state.playlist, state.currentSongIndex).queueList.map((e) => e.song.title),
    ['Q1'],
  );
  assert.deepEqual(
    splitQueueEntries(state.playlist, state.currentSongIndex).nextFromList.map((e) => e.song.title),
    ['B', 'C'],
  );
});

await test('advancing across normal context songs reuses the playlist array without copying', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const state = queue([a, b, c], 0);

  const forwardPatch = advanceQueueIndexFn(state, 1, 'forward');
  assert.equal('playlist' in forwardPatch, false);
  assert.equal(forwardPatch.currentSongIndex, 1);

  const prevPatch = advanceQueueIndexFn({ ...state, currentSongIndex: 1 }, 0, 'previous');
  assert.equal('playlist' in prevPatch, false);
  assert.equal(prevPatch.currentSongIndex, 0);
});

await test('removing a context song while shuffled adjusts the manual queue restore anchor', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const d = song('D');
  const q = song('Q');
  let state = queue([a, b, c, d], 1);

  // A -> B -> Q(current) -> C -> D
  state = apply(state, addMultipleToNextFn(state, [q], true));
  state = apply(state, advanceQueueIndexFn(state, 2));

  // Shuffle ON -> remove A via queue item removal -> Shuffle OFF restores B -> Q -> C -> D.
  state = apply(state, toggleShuffleListFn(state, true));
  const indexOfA = state.playlist.findIndex((item) => item.path === a.path);
  assert.ok(indexOfA > 0);
  state = apply(state, removeQueueItemFn(state, indexOfA));

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 1);
  assert.deepEqual(titles(state.playlist), ['B', 'Q', 'C', 'D']);

  // Also verify removeSongFromPlaylistFn updates the anchor identically.
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, removeSongFromPlaylistFn(state, b.path));
  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist), ['Q', 'C', 'D']);
});

await test('toggling shuffle after repeat-all Previous wrap keeps unconsumed manual queue items', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const d = song('D');
  const q = song('Q');
  let state = queue([a, b, c, d], 0);

  // A(current) -> Q -> B -> C -> D, wrap backwards to D, then enable shuffle.
  state = apply(state, addMultipleToNextFn(state, [q], true));
  state = apply(state, advanceQueueIndexFn(state, getPreviousIndexFn(state, 'all'), 'previous'));
  assert.equal(state.playlist[state.currentSongIndex]?.title, 'D');

  state = apply(state, toggleShuffleListFn(state, true));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist.slice(0, 2)), ['D', 'Q']);
  assert.equal(state.playlist[1]?.is_queue_item, true);
  assert.deepEqual(titles(state.playlist.slice(2)).toSorted(), ['A', 'B', 'C']);
});

await test('stepping to a context song and back to a manual queue item in shuffle keeps the restore anchor', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q = song('Q');
  let state = queue([a, b, c], 1);

  // A -> B -> Q(current) -> C
  state = apply(state, addMultipleToNextFn(state, [q], true));
  state = apply(state, advanceQueueIndexFn(state, 2));

  // Shuffle ON -> advance to context song at index 1 -> Previous back to Q -> Shuffle OFF.
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, advanceQueueIndexFn(state, 1, 'forward'));
  state = apply(state, advanceQueueIndexFn(state, 0, 'previous'));
  assert.equal(state.playlist[0]?.title, 'Q');

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 2);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'Q', 'C']);
});

await test('repeat-all wrap-around still plays unconsumed manual queue items after Previous wrap in shuffle', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q1 = song('Q1');
  const q2 = song('Q2');
  let state = queue([a, b, c], 0);

  // A -> Q1(current) -> Q2 -> B -> C, enable shuffle -> Q1(current) -> Q2 -> [shuffled A, B, C]
  state = apply(state, addMultipleToNextFn(state, [q1, q2], true));
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = apply(state, toggleShuffleListFn(state, true));
  assert.equal(state.currentSongIndex, 0);
  assert.deepEqual(titles(state.playlist.slice(0, 2)), ['Q1', 'Q2']);

  // Previous wraps to last context song: Q1 becomes played, Q2 remains unconsumed.
  const wrappedPrev = getPreviousIndexFn(state, 'all');
  assert.equal(wrappedPrev, state.playlist.length - 1);
  state = apply(state, advanceQueueIndexFn(state, wrappedPrev, 'previous'));
  assert.equal(state.playlist[0]?.is_played_queue_item, true);
  assert.equal(state.playlist[1]?.is_queue_item, true);

  // Repeat-all wraps from last song onto unconsumed Q2 (not skipping it).
  const nextAfterEnd = getNextIndexFn(state, 'all');
  assert.equal(nextAfterEnd, 1);
  assert.equal(state.playlist[nextAfterEnd]?.title, 'Q2');

  // After Q2 plays and advances to index 2, the next loop skips both Q1 and Q2.
  state = apply(state, advanceQueueIndexFn(state, 1, 'forward'));
  state = apply(state, advanceQueueIndexFn(state, 2, 'forward'));
  state = apply(state, advanceQueueIndexFn(state, state.playlist.length - 1, 'forward'));
  const secondLoopIdx = getNextIndexFn(state, 'all');
  assert.equal(secondLoopIdx, 2);
});

await test('removing multiple duplicate songs before currentSongIndex adjusts index by total removed count', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  let state = queue([a, b, c], 0);

  // A -> A(played) -> A(played) -> B(current) -> C
  state = apply(state, addMultipleToNextFn(state, [a, a], true));
  state = apply(state, advanceQueueIndexFn(state, 3));
  assert.deepEqual(titles(state.playlist), ['A', 'A', 'A', 'B', 'C']);
  assert.equal(state.currentSongIndex, 3);

  state = apply(state, removeSongFromPlaylistFn(state, a.path));
  assert.deepEqual(titles(state.playlist), ['B', 'C']);
  assert.equal(state.currentSongIndex, 0);
  assert.equal(state.playlist[state.currentSongIndex]?.title, 'B');
});

await test('restoring shuffle position handles duplicate context songs after JSON persistence round-trip', () => {
  const a1 = song('A');
  const b = song('B');
  const a2 = song('A');
  const c = song('C');
  const q = song('Q');
  let state = queue([a1, b, a2, c], 2);

  // A -> B -> A -> Q(current) -> C
  state = apply(state, addMultipleToNextFn(state, [q], true));
  state = apply(state, advanceQueueIndexFn(state, 3));

  // Simulate persistence round-trip breaking object reference equality.
  state = JSON.parse(JSON.stringify(state)) as QueueState;

  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 3);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'A', 'Q', 'C']);
});

await test('removing a duplicate context song by queue item removes the matching unique_id entry from originalPlaylist', () => {
  const a1: Song = { ...song('A'), id: 1, unique_id: 101 };
  const b: Song = { ...song('B'), id: 2, unique_id: 102 };
  const a2: Song = { ...song('A'), id: 1, unique_id: 103 };
  const c: Song = { ...song('C'), id: 3, unique_id: 104 };
  let state = queue([a1, b, a2, c], 0);

  // Simulate persistence round-trip breaking object refs while preserving unique_id.
  state = JSON.parse(JSON.stringify(state)) as QueueState;

  // Remove A2 (index 2): originalPlaylist must keep A1 and drop A2.
  state = apply(state, removeQueueItemFn(state, 2));
  assert.deepEqual(
    state.originalPlaylist.map((item) => item.unique_id),
    [101, 102, 104],
  );

  // Shuffle ON then OFF keeps A1 as current at index 0.
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 0);
  assert.equal(state.playlist[0]?.unique_id, 101);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'C']);
});

await test('shuffling and unshuffling a duplicate context song without unique_id preserves its position across persistence', () => {
  const a1 = song('A');
  const b = song('B');
  const a2 = song('A');
  const c = song('C');
  const ids = createPlaylistIds(4);
  let state: QueueState = {
    playlist: [a1, b, a2, c],
    originalPlaylist: [a1, b, a2, c],
    playlistIds: ids,
    originalPlaylistIds: ids,
    currentSongIndex: 2,
  };

  // Persistence round-trip before shuffle, and another round-trip while shuffled.
  state = JSON.parse(JSON.stringify(state)) as QueueState;
  state = apply(state, toggleShuffleListFn(state, true));
  state = JSON.parse(JSON.stringify(state)) as QueueState;
  state = apply(state, toggleShuffleListFn(state, false));

  assert.equal(state.currentSongIndex, 2);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'A', 'C']);
});

await test('removing a duplicate song while shuffled after persistence preserves remaining duplicate and order', () => {
  const a1 = song('A');
  const b = song('B');
  const a2 = song('A');
  const c = song('C');
  const ids = createPlaylistIds(4);
  const idA1 = ids[0];
  const idA2 = ids[2];
  assert.ok(idA1 && idA2 && idA1 !== idA2);

  let state: QueueState = {
    playlist: [a1, b, a2, c],
    originalPlaylist: [a1, b, a2, c],
    playlistIds: ids,
    originalPlaylistIds: ids,
    currentSongIndex: 2,
  };

  // Shuffle ON -> persistence round-trip -> delete A1 -> Shuffle OFF -> B -> A2(current) -> C.
  state = apply(state, toggleShuffleListFn(state, true));
  state = JSON.parse(JSON.stringify(state)) as QueueState;
  const shuffledIdxOfA1 = state.playlistIds.indexOf(idA1);
  assert.ok(shuffledIdxOfA1 > 0);
  state = apply(state, removeQueueItemFn(state, shuffledIdxOfA1));

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 1);
  assert.equal(state.playlistIds[1], idA2);
  assert.deepEqual(titles(state.playlist), ['B', 'A', 'C']);
});

await test('advancing into a manual queue item while shuffled and persisting restores after the exact duplicate context song', () => {
  const a1 = song('A');
  const b = song('B');
  const a2 = song('A');
  const c = song('C');
  const q = song('Q');
  const ids = createPlaylistIds(4);
  let state: QueueState = {
    playlist: [a1, b, a2, c],
    originalPlaylist: [a1, b, a2, c],
    playlistIds: ids,
    originalPlaylistIds: ids,
    currentSongIndex: 2,
  };

  // A1 -> B -> A2(current) -> Q -> C
  state = apply(state, addMultipleToNextFn(state, [q], true));
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, advanceQueueIndexFn(state, 1));
  state = JSON.parse(JSON.stringify(state)) as QueueState;

  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 3);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'A', 'Q', 'C']);
});

await test('parallel playlistIds distinguish shared object references without mutating song metadata', () => {
  const sharedA = song('A');
  const b = song('B');
  const c = song('C');
  const ids = createPlaylistIds(4);

  let state: QueueState = {
    playlist: [sharedA, b, sharedA, c],
    originalPlaylist: [sharedA, b, sharedA, c],
    playlistIds: ids,
    originalPlaylistIds: ids,
    currentSongIndex: 2,
  };
  state = apply(state, toggleShuffleListFn(state, true));
  state = apply(state, toggleShuffleListFn(state, false));
  assert.equal(state.currentSongIndex, 2);
  assert.equal(state.playlistIds[2], ids[2]);
  assert.equal(state.playlist[2], sharedA);
  assert.deepEqual(Object.keys(sharedA), ['title', 'artist', 'album', 'duration', 'path']);
});

await test('clearing user queue keeps currentSongIndex when duplicate entries share the same object reference', () => {
  const a = song('A');
  const b = song('B');
  const c = song('C');
  const q = song('Q');
  let state = queue([a, b, a, c], 2);

  // A -> B -> A(current) -> Q -> C
  state = apply(state, addMultipleToNextFn(state, [q], true));
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'A', 'Q', 'C']);

  state = apply(state, clearUserQueueFn(state));
  assert.equal(state.currentSongIndex, 2);
  assert.deepEqual(titles(state.playlist), ['A', 'B', 'A', 'C']);
});
