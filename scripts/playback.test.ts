import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

type Args = Record<string, unknown>;
interface Song {
  title: string;
  artist: string;
  album: string;
  duration: number;
  path: string;
  cover_path?: string | null;
  unique_id?: number;
  is_queue_item?: boolean;
  queue_context?: { type: string; name: string } | null;
}
interface Snapshot {
  session_id: number;
  status: 'playing' | 'paused';
  path: string;
  position: number;
  duration: number;
  volume: number;
}
interface Store<T> {
  getState: () => T;
  setState: (state: Partial<T>) => void;
  subscribe: (listener: (state: T) => void) => () => void;
}
interface Player {
  metadata: Song | null;
  isPlaying: boolean;
  isAudioLoaded: boolean;
  audioLoadingCount: number;
  playbackSessionId: number;
  currentTime: number;
  repeatMode: 'off' | 'all' | 'one';
}
interface RecentItem {
  id: string;
  type: string;
  title: string;
  cover_path?: string | null;
  songs?: Song[];
}
interface Library {
  playlist: Song[];
  originalPlaylist: Song[];
  playlistIds: string[];
  originalPlaylistIds: string[];
  recentHistory: RecentItem[];
  currentSongIndex: number;
  refreshLibrarySnapshots: () => Promise<void>;
  queueContext: {
    type: string;
    name: string;
    id?: string;
    radio?: { sessionId: string };
    station?: { art: number };
    recommendation?: { kind: string; artist?: string; name?: string; mood?: string };
  } | null;
}
interface Actions {
  restorePlayback: (song: Song) => Promise<void>;
  resumePlayback: () => Promise<void>;
  playList: (params: {
    songs: Song[];
    startIndex?: number;
    shuffle?: boolean;
    context?: NonNullable<Library['queueContext']>;
    options?: { recentItem?: RecentItem };
  }) => Promise<void>;
  playSong: (params: {
    song: Song;
    index: number;
    playlist: Song[];
    context?: NonNullable<Library['queueContext']>;
    loadQueue?: (isCurrent: () => boolean) => Promise<Song[]>;
  }) => Promise<void>;
  shufflePlay: (params: {
    songs: Song[];
    context?: NonNullable<Library['queueContext']>;
    recordSelectedSong?: boolean;
    options?: { recentItem?: RecentItem };
  }) => Promise<void>;
  playNext: () => Promise<void>;
  togglePlayback: () => Promise<void>;
  seek: (time: number) => Promise<number>;
  handlePlaybackEnded: () => Promise<void>;
}

// A fake native player behind the preload bridge: one loaded song, monotonic sessions.
const calls: string[] = [];
let session = 0;
let loaded: Snapshot | null = null;
let failures = new Map<string, string>();
let librarySongs: Song[] = [];
let requestedSnapshotPaths: unknown;
let storageWrites = 0;
let gate: { path: string; opened: Promise<void> } | null = null;
const current = (): Snapshot => {
  assert.ok(loaded, 'no audio is loaded');
  return loaded;
};
function invoke(method: string, args: Args): Promise<unknown> {
  calls.push(method);
  switch (method) {
    case 'library.getSnapshotSongs':
      requestedSnapshotPaths = args.paths;
      return Promise.resolve(librarySongs);
    case 'audio.beginLoad':
      return Promise.resolve(++session);
    case 'file.metadata':
      return Promise.resolve({ duration: 100 });
    case 'audio.load': {
      const path = args.path as string;
      const result: Snapshot = {
        session_id: args.session as number,
        status: 'paused',
        path,
        position: 0,
        duration: 100,
        volume: 0.7,
      };
      const finish = (): Snapshot => {
        if (result.session_id !== session) throw new Error('CANCELLED: Superseded audio load');
        const failure = failures.get(path);
        if (failure) throw new Error(failure);
        return (loaded = result);
      };
      return gate?.path === path ? gate.opened.then(finish) : Promise.resolve().then(finish);
    }
    case 'audio.resume':
      return Promise.resolve((loaded = { ...current(), status: 'playing' }));
    case 'audio.pause':
      if (!loaded) return Promise.reject(new Error('NOT_FOUND: No local audio is loaded'));
      return Promise.resolve((loaded = { ...loaded, status: 'paused' }));
    case 'audio.seek':
      if (!loaded) return Promise.reject(new Error('NOT_FOUND: No local audio is loaded'));
      loaded = { ...loaded, position: args.position as number };
      return Promise.resolve(loaded.position);
    case 'audio.lyrics':
      return Promise.resolve({ text: '', offset_ms: 0 });
    default:
      return Promise.resolve(null);
  }
}

const storage = new Map<string, string>();
const localStorage = {
  getItem: (key: string) => storage.get(key) ?? null,
  setItem: (key: string, value: string) => {
    storageWrites++;
    storage.set(key, value);
  },
  removeItem: (key: string) => void storage.delete(key),
};
Object.assign(globalThis, {
  window: { cerise: { local: { invoke } }, localStorage },
  localStorage,
});

// Toasts render through the DOM; playback only needs them to be callable.
const toastStub =
  'data:text/javascript,const toast=Object.assign(()=>"",{error:()=>"",success:()=>""});export default toast;export{toast};';

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/features/online-music/radioPlaybackRuntime')
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const waitForRadioRefill=()=>globalThis.__radioEndWait ?? Promise.resolve();',
      };
    if (specifier === 'react-hot-toast') return { url: toastStub, shortCircuit: true };
    const root = specifier.startsWith('@/')
      ? 'src/renderer/src'
      : specifier.startsWith('@shared/')
        ? 'src/shared'
        : null;
    if (!root) return next(specifier, context);
    const file = specifier.slice(specifier.indexOf('/') + 1) + '.ts';
    return next(pathToFileURL(resolve(root, file)).href, context);
  },
});
const load = (file: string): Promise<unknown> =>
  import(pathToFileURL(resolve('src/renderer/src', file)).href);
const { playbackActions: actions } = (await load('hooks/playback/playbackActions.ts')) as {
  playbackActions: Actions;
};
const { usePlayerStore } = (await load('store/usePlayerStore.ts')) as {
  usePlayerStore: Store<Player>;
};
const { useLibraryStore } = (await load('store/useLibraryStore.ts')) as {
  useLibraryStore: Store<Library> & { persist: { rehydrate: () => void | Promise<void> } };
};
const { resolveSongsFromItems } = (await load('utils/musicItemUtils.ts')) as {
  resolveSongsFromItems: (items: RecentItem[]) => Promise<Song[]>;
};
const { playRecentOnlineArtist } = (await load(
  'features/online-music/playRecentOnlineArtist.ts',
)) as {
  playRecentOnlineArtist: (item: RecentItem, shuffle?: boolean) => Promise<void>;
};
const { onlineMusicService } = (await load('features/online-music/onlineMusicService.ts')) as {
  onlineMusicService: {
    artistSongs: (provider: string, id: string, page: number) => Promise<unknown>;
  };
};
const { artistRecentItem, getRecentOnlineAlbum, playlistSnapshotItem } = (await load(
  'utils/recentCollections.ts',
)) as {
  artistRecentItem: (name: string, songs: Song[], cover: string) => RecentItem;
  getRecentOnlineAlbum: (item: RecentItem) => unknown;
  playlistSnapshotItem: (
    songs: Song[],
    context: { type: string; id: string; name: string },
  ) => RecentItem;
};
hooks.deregister();

const song = (name: string): Song => ({
  title: name,
  artist: '',
  album: '',
  duration: 100,
  path: `C:/music/${name}.flac`,
});
const [a, b, c] = [song('a'), song('b'), song('c')];
const player = (): Player => usePlayerStore.getState();

/** Holds the native load of `target` open until the returned function is called. */
function holdLoad(target: Song): () => void {
  const { promise, resolve: open } = Promise.withResolvers<void>();
  gate = { path: target.path, opened: promise };
  return open;
}
const loadStarted = async (): Promise<void> => {
  while (calls.at(-1) !== 'audio.load') await new Promise((done) => setImmediate(done));
};

async function start(songs: Song[], startIndex = 0): Promise<void> {
  failures = new Map();
  gate = null;
  // Selecting the song that is already current toggles it instead of starting the list.
  usePlayerStore.setState({ metadata: null, repeatMode: 'off' });
  await actions.playList({ songs, startIndex });
  calls.length = 0;
}

await test('startup loads the saved song paused and the media play action resumes it', async () => {
  await actions.restorePlayback(a);
  assert.equal(current().path, a.path);
  assert.equal(current().status, 'paused');
  assert.equal(player().isAudioLoaded, true);
  assert.equal(player().playbackSessionId, current().session_id);

  calls.length = 0;
  await actions.resumePlayback();
  assert.equal(current().status, 'playing');
  assert.deepEqual(calls, ['audio.resume']);
});

await test('a play command received during startup restore takes effect after the load', async () => {
  await actions.togglePlayback();
  usePlayerStore.setState({ metadata: null });
  calls.length = 0;
  const open = holdLoad(b);
  const restoring = actions.restorePlayback(b);
  await loadStarted();
  try {
    await actions.resumePlayback();
  } finally {
    open();
    await restoring;
    gate = null;
  }
  assert.equal(current().path, b.path);
  assert.equal(current().status, 'playing');
  assert.equal(player().isPlaying, true);
  assert.equal(calls.filter((method) => method === 'audio.load').length, 1);
});

await test('rapid skips during the first load play the latest selection', async () => {
  loaded = null;
  usePlayerStore.setState({
    metadata: null,
    isPlaying: false,
    isAudioLoaded: false,
    playbackSessionId: 0,
  });
  useLibraryStore.setState({ playlist: [a, b, c], currentSongIndex: 0 });
  calls.length = 0;
  const open = holdLoad(b);
  const firstSkip = actions.playNext();
  await loadStarted();
  try {
    await actions.playNext();
  } finally {
    open();
    await firstSkip;
    gate = null;
  }
  assert.equal(current().path, c.path);
  assert.equal(current().status, 'playing');
  assert.equal(player().metadata?.path, c.path);
  assert.equal(player().isAudioLoaded, true);
  assert.ok(!calls.includes('audio.pause'));
});

await test('restarting the selected song after restore fails loads it from the beginning', async () => {
  loaded = null;
  usePlayerStore.setState({
    metadata: null,
    isPlaying: false,
    isAudioLoaded: false,
    playbackSessionId: 0,
  });
  failures.set(a.path, 'DECODE: unsupported stream');
  try {
    await actions.restorePlayback(a);
  } finally {
    failures.delete(a.path);
  }
  assert.equal(player().isAudioLoaded, false);

  calls.length = 0;
  await actions.playList({ songs: [a] });
  assert.equal(current().path, a.path);
  assert.equal(current().status, 'playing');
  assert.equal(current().position, 0);
  assert.ok(!calls.includes('audio.seek'));
});

await test('a song click records one song even when it queues a full list', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  await actions.playSong({ song: b, index: 1, playlist: [a, b, c] });

  assert.deepEqual(useLibraryStore.getState().playlist, [a, b, c]);
  assert.deepEqual(
    useLibraryStore.getState().recentHistory.map((item) => [item.type, item.id]),
    [['file', b.path]],
  );
});

await test('play and shuffle record the same replayable list in its original order', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  const context = { type: 'artist_detail', name: 'Artist' };
  await actions.playList({ songs: [a, b, c], context });
  assert.equal(useLibraryStore.getState().recentHistory[0]?.type, 'playlist');
  await actions.shufflePlay({ songs: [a, b, c], context });

  const recent = useLibraryStore.getState().recentHistory;
  assert.equal(recent.length, 1);
  assert.equal(recent[0]?.title, context.name);
  const persisted = storage.get('library-store');
  assert.ok(persisted);
  const saved = JSON.parse(persisted) as { state: { recentHistory: RecentItem[] } };
  assert.deepEqual(await resolveSongsFromItems(saved.state.recentHistory), [a, b, c]);

  await actions.playList({ songs: [a], context });
  assert.deepEqual(useLibraryStore.getState().recentHistory[0]?.songs, [a]);
  assert.equal(useLibraryStore.getState().recentHistory[0]?.type, 'playlist');
});

await test('playing and shuffling one artist keep one replayable artist card', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  const songs = [a, b, c];
  const recentItem = artistRecentItem('Artist', songs, 'portrait.png');
  await actions.playList({ songs, options: { recentItem } });
  await actions.shufflePlay({ songs, options: { recentItem } });

  const recent = useLibraryStore.getState().recentHistory;
  assert.deepEqual(
    recent.map((item) => [item.type, item.title, item.cover_path]),
    [['artist', 'Artist', 'portrait.png']],
  );
  assert.deepEqual(await resolveSongsFromItems(recent), songs);
});

await test('recent online albums keep their detail identity', async () => {
  const track = {
    ...a,
    path: 'online://qq/track',
    online: { provider: 'qq', album_id: 'album/id' },
  };
  const context = { type: 'online_album', id: 'qq/album/id', name: 'Online album' };
  const target = { provider: 'qq', id: 'album/id', name: context.name };
  const recent = playlistSnapshotItem([track], context);
  assert.equal(recent.type, 'album');
  assert.equal(recent.id, 'online-album://qq/album%2Fid');
  assert.deepEqual(getRecentOnlineAlbum(recent), target);
  assert.deepEqual(await resolveSongsFromItems([recent]), [track]);

  const temporaryQueue = playlistSnapshotItem([track], { ...context, type: 'other' });
  assert.equal(temporaryQueue.type, 'playlist');
  assert.equal(getRecentOnlineAlbum(temporaryQueue), undefined);
  const station = { art: 1, portraits: ['portrait-a', 'portrait-b'], mode: 'artist' };
  const source = { ...context, type: 'recommendation', station };
  const radio = playlistSnapshotItem([{ ...track, cover_path: 'album.jpg' }], source);
  assert.deepEqual(Reflect.get(radio, 'station'), station);
  assert.equal(radio.cover_path, undefined);
  const radioAgain = playlistSnapshotItem([a], { ...source, id: 'different-decision-id' });
  assert.equal(radioAgain.id, radio.id);
});

await test('recent collections are identified by what they are, not by their displayed name', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  const recent = () => useLibraryStore.getState().recentHistory;
  const play = (context: NonNullable<Library['queueContext']>) =>
    actions.playList({ songs: [a, b], context });

  const radio = {
    type: 'recommendation',
    station: { art: 0 },
    recommendation: { kind: 'personalRadio' },
  };
  await play({ ...radio, name: '我的电台', id: 'decision-1' });
  await play({ ...radio, name: 'My Station', id: 'decision-2' });
  assert.equal(recent().length, 1);
  assert.deepEqual(Reflect.get(recent()[0]!, 'recommendation'), radio.recommendation);

  // Different artists can share a display name.
  const artistRadio = (artist: string) => ({
    ...radio,
    name: 'Artist与类似艺人',
    recommendation: { kind: 'artistRadio', artist, name: 'Artist' },
  });
  await play(artistRadio('first'));
  await play(artistRadio('second'));
  assert.equal(recent().length, 3);

  await play({ type: 'playlist_detail', id: 'favorites', name: '喜爱歌曲' });
  await play({ type: 'playlist_detail', id: 'favorites', name: 'Favorite Songs' });
  assert.equal(recent().length, 4);

  const love = {
    type: 'recommendation',
    name: '爱情',
    recommendation: { kind: 'mood', mood: 'love' },
  };
  await play({ type: 'online-music', id: 'qq/card-1', name: love.name });
  await play(love);
  assert.equal(recent().length, 6, 'an unrelated list with the same title stays');
});

await test('a station saved without an identity is replaced by the same station played again', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  const saved = { type: 'recommendation', name: '我的电台', station: { art: 0 } };
  await actions.playList({ songs: [a, b], context: saved });
  await actions.playList({
    songs: [a, b],
    context: { ...saved, recommendation: { kind: 'personalRadio' } },
  });
  assert.deepEqual(
    useLibraryStore.getState().recentHistory.map((item) => item.id),
    ['recommendation:station:personalRadio'],
  );
});

await test('the library toolbar shuffle records the selected track', async () => {
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({ recentHistory: [] });
  await actions.shufflePlay({
    songs: [a, b, c],
    context: { type: 'library', name: '音乐库', id: 'library' },
    recordSelectedSong: true,
  });
  const recent = useLibraryStore.getState().recentHistory;
  assert.deepEqual(
    recent.map((item) => [item.type, item.id]),
    [['file', player().metadata?.path]],
  );
});

await test('playing a list loads the chosen song and leaves it playing', async () => {
  await start([a, b, c], 1);
  assert.equal(player().metadata?.path, b.path);
  assert.equal(useLibraryStore.getState().currentSongIndex, 1);
  assert.deepEqual(
    [player().isPlaying, player().isAudioLoaded, player().audioLoadingCount],
    [true, true, 0],
  );
  assert.equal(player().playbackSessionId, current().session_id);
  assert.equal(current().status, 'playing');
});

await test('a load overtaken by a newer selection cannot take playback back', async () => {
  await start([a, b, c]);
  const open = holdLoad(b);
  const overtaken = actions.playNext();
  await loadStarted();
  await actions.playList({ songs: [a, b, c], startIndex: 2 });
  open();
  await overtaken;
  assert.equal(player().metadata?.path, c.path);
  assert.equal(useLibraryStore.getState().currentSongIndex, 2);
  assert.deepEqual([player().isPlaying, player().audioLoadingCount], [true, 0]);
});

await test('pausing while a song loads leaves it loaded and paused', async () => {
  await start([a, b, c]);
  const open = holdLoad(b);
  const next = actions.playNext();
  await loadStarted();
  await actions.togglePlayback();
  assert.equal(player().isPlaying, false);
  open();
  await next;
  assert.equal(player().metadata?.path, b.path);
  assert.deepEqual([player().isPlaying, player().isAudioLoaded], [false, true]);
  assert.equal(current().status, 'paused');
  assert.ok(!calls.includes('audio.resume'));
});

await test('seeking while a song loads is applied once it is loaded', async () => {
  await start([a, b, c]);
  const open = holdLoad(b);
  const next = actions.playNext();
  await loadStarted();
  assert.equal(await actions.seek(42), 42);
  open();
  await next;
  assert.equal(player().currentTime, 42);
  assert.equal(current().position, 42);
});

await test('an undecodable song is skipped for the next playable one', async () => {
  await start([a, b, c]);
  failures.set(b.path, 'DECODE: unsupported stream');
  await actions.playNext();
  assert.equal(player().metadata?.path, c.path);
  assert.equal(useLibraryStore.getState().currentSongIndex, 2);
  assert.equal(player().isPlaying, true);
});

await test('a failure unrelated to the audio source stops instead of skipping', async () => {
  await start([a, b, c]);
  failures.set(b.path, 'INTERNAL: database is locked');
  await actions.playNext();
  assert.equal(player().metadata?.path, b.path);
  assert.deepEqual([player().isPlaying, player().isAudioLoaded], [false, false]);
  assert.equal(calls.filter((method) => method === 'audio.load').length, 1);
});

await test('the end of the queue reloads the last song stopped', async () => {
  await start([a, b], 1);
  await actions.handlePlaybackEnded();
  assert.equal(player().metadata?.path, b.path);
  assert.equal(player().isPlaying, false);
  assert.equal(current().status, 'paused');
});

await test('toggling resumes and pauses the loaded song without reloading it', async () => {
  await start([a]);
  await actions.togglePlayback();
  assert.deepEqual([player().isPlaying, current().status], [false, 'paused']);
  await actions.togglePlayback();
  assert.deepEqual([player().isPlaying, current().status], [true, 'playing']);
  assert.ok(!calls.includes('audio.load'));
});

await test('a directly started playlist publishes its source together with its songs', async () => {
  await start([a, b]);
  const context = { type: 'playlist_detail', name: 'My playlist', id: '42' };
  const next = [song('new-first'), song('new-second')];
  const observed: Library['queueContext'][] = [];
  const stop = useLibraryStore.subscribe((state) => {
    if (state.playlist[0] === next[0]) observed.push(state.queueContext);
  });
  try {
    await actions.playList({ songs: next, context });
    assert.ok(observed.length > 0);
    assert.ok(observed.every((source) => source === context));
    await actions.playNext();
    assert.deepEqual(useLibraryStore.getState().queueContext, context);
  } finally {
    stop();
  }
});

await test('starting a saved playlist clears manual queue flags without mutating its saved songs', async () => {
  await start([a]);
  const queued = [song('queued-one'), song('queued-two')].map((song) => ({
    ...song,
    is_queue_item: true,
    queue_context: { type: 'search', name: 'Old search' },
  }));
  const context = { type: 'playlist_detail', name: 'Saved playlist', id: '5' };
  await actions.playList({ songs: queued, context });
  assert.ok(
    useLibraryStore
      .getState()
      .playlist.every((song) => !song.is_queue_item && song.queue_context === undefined),
  );
  assert.deepEqual(useLibraryStore.getState().queueContext, context);
  assert.ok(queued.every((song) => song.is_queue_item));
  const { splitQueueEntries } = (await load('features/player/queue/queueHelpers.ts')) as {
    splitQueueEntries: (
      playlist: Song[],
      index: number,
    ) => { queueList: unknown[]; nextFromList: unknown[] };
  };
  const sections = splitQueueEntries(useLibraryStore.getState().playlist, 0);
  assert.equal(sections.queueList.length, 0);
  assert.equal(sections.nextFromList.length, 1);
  await actions.playNext();
  assert.equal(player().metadata?.path, queued[1]?.path);
  assert.deepEqual(useLibraryStore.getState().queueContext, context);
});

await test('recent online artist shuffle uses every page instead of the saved preview', async (t) => {
  const pages: number[] = [];
  t.mock.method(onlineMusicService, 'artistSongs', (provider: string, id: string, page: number) => {
    assert.equal(provider, 'qq');
    assert.equal(id, 'artist42');
    pages.push(page);
    return Promise.resolve({
      items: [{ ...song(`online-${page}`), provider, id: String(page), cover: '' }],
      has_more: page === 1,
    });
  });
  const plays: Parameters<Actions['playList']>[0][] = [];
  t.mock.method(actions, 'playList', (params: Parameters<Actions['playList']>[0]) => {
    plays.push(params);
    return Promise.resolve();
  });
  await playRecentOnlineArtist(
    { id: 'online-artist://qq/artist42', type: 'artist', title: 'Artist', songs: [a] },
    true,
  );
  assert.deepEqual(pages, [1, 2]);
  assert.equal(plays.length, 1);
  const [play] = plays;
  assert.equal(play?.shuffle, true);
  assert.deepEqual(
    play.songs.map(({ path }) => path),
    ['online://qq/1', 'online://qq/2'],
  );
  assert.deepEqual(play.options?.recentItem?.songs, play.songs);
  assert.deepEqual(play.context, { type: 'online_artist', id: 'qq/artist42', name: 'Artist' });
});

await test('a paginated song selection plays immediately and continues when its queue is filled', async () => {
  await start([a]);
  const context = { type: 'online_playlist', name: 'Paged playlist', id: 'qq/42' };
  const started = Promise.withResolvers<void>();
  const remaining = Promise.withResolvers<Song[]>();
  const play = actions.playSong({
    song: b,
    index: 1,
    playlist: [a, b],
    context,
    loadQueue: () => {
      started.resolve();
      return remaining.promise;
    },
  });
  await started.promise;
  assert.equal(current().path, b.path);
  assert.equal(current().status, 'playing');
  assert.deepEqual(useLibraryStore.getState().playlist, [a, b]);

  const ended = actions.handlePlaybackEnded();
  remaining.resolve([a, b, c, b]);
  await Promise.all([play, ended]);
  const queue = useLibraryStore.getState();
  assert.deepEqual(queue.originalPlaylist, [a, b, c, b]);
  assert.deepEqual(queue.playlist, [a, b, c, b]);
  assert.deepEqual(queue.queueContext, context);
  assert.equal(queue.currentSongIndex, 2);
  assert.equal(current().path, c.path);
});

await test('a new selection from the same online collection discards the previous refill', async () => {
  await start([a]);
  const context = { type: 'online_artist', name: 'Paged artist', id: 'qq/42' };
  const started = Promise.withResolvers<() => boolean>();
  const remaining = Promise.withResolvers<Song[]>();
  const play = actions.playSong({
    song: b,
    index: 0,
    playlist: [b],
    context,
    loadQueue: (isCurrent) => {
      started.resolve(isCurrent);
      return remaining.promise;
    },
  });
  const isCurrent = await started.promise;
  assert.equal(isCurrent(), true);
  await actions.playSong({ song: c, index: 0, playlist: [c], context });
  assert.equal(isCurrent(), false);
  remaining.resolve([b, a]);
  await play;
  assert.deepEqual(useLibraryStore.getState().playlist, [c]);
  assert.equal(current().path, c.path);
});

await test('radio waits for an in-flight refill at the end and continues into its new songs', async (t) => {
  await start([a]);
  const wait = Promise.withResolvers<void>();
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['__radioEndWait'] = wait.promise;
  t.after(() => {
    delete globals['__radioEndWait'];
  });
  useLibraryStore.setState({
    queueContext: { type: 'online-music', name: 'Radio', radio: { sessionId: 'radio' } },
  });
  const ended = actions.handlePlaybackEnded();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(player().metadata?.path, a.path);
  useLibraryStore.setState({ playlist: [a, b] });
  wait.resolve();
  await ended;
  assert.equal(player().metadata?.path, b.path);
  assert.equal(player().isPlaying, true);
});

await test('library refresh replaces stale queue artwork while a local song is loading', async () => {
  const oldCover = 'cache/covers/old.jpg';
  const newCover = 'cache/artwork/new.jpg';
  const first = { ...a, cover_path: oldCover, unique_id: 1 };
  const second = { ...b, cover_path: oldCover, unique_id: 2 };
  const queue = [first, second];
  librarySongs = [
    { ...a, path: 'c:\\music\\a.flac', cover_path: newCover, unique_id: 99 },
    { ...b, cover_path: null },
  ];
  usePlayerStore.setState({ metadata: null });
  useLibraryStore.setState({
    recentHistory: [
      { id: 'queue:test', type: 'playlist', title: 'Queue', cover_path: oldCover, songs: queue },
    ],
  });
  const release = holdLoad(first);
  const loading = actions.playSong({ song: first, index: 0, playlist: queue });
  try {
    await loadStarted();
    await useLibraryStore.getState().refreshLibrarySnapshots();
    assert.deepEqual(requestedSnapshotPaths, ['C:\\music\\a.flac', 'C:\\music\\b.flac']);
    const afterRefresh = useLibraryStore.getState();
    const writes = storageWrites;
    await afterRefresh.refreshLibrarySnapshots();
    assert.equal(storageWrites, writes);
    assert.equal(useLibraryStore.getState(), afterRefresh);
  } finally {
    release();
    await loading;
    gate = null;
    librarySongs = [];
  }

  const { playlist, originalPlaylist, currentSongIndex, recentHistory } =
    useLibraryStore.getState();
  assert.equal(currentSongIndex, 0);
  for (const songs of [playlist, originalPlaylist]) {
    assert.deepEqual(
      songs.map(({ path, cover_path, unique_id }) => [path, cover_path, unique_id]),
      [
        [first.path, newCover, 1],
        [second.path, null, 2],
      ],
    );
  }
  assert.equal(player().metadata?.cover_path, newCover);
  assert.equal(recentHistory.find((item) => item.id === 'queue:test')?.cover_path, newCover);
  assert.equal(
    recentHistory.find((item) => item.id === 'queue:test')?.songs?.[0]?.cover_path,
    newCover,
  );
});

await test('legacy queues rebuild once in playback order and keep the selected duplicate', async () => {
  const queueContext = { type: 'playlist', name: 'Legacy' };
  const queued = { ...b, is_queue_item: true, queue_context: queueContext };
  const state = {
    playlist: [c, queued, b, a],
    originalPlaylist: [a, queued, b, c],
    currentSongIndex: 2,
    queueContext,
  };
  storage.set('library-store', JSON.stringify({ version: 0, state }));
  await useLibraryStore.persist.rehydrate();
  const restored = useLibraryStore.getState();
  assert.deepEqual(restored.playlist, [c, b, b, a]);
  assert.deepEqual(restored.originalPlaylist, restored.playlist);
  assert.equal(restored.currentSongIndex, 2);
  assert.deepEqual(restored.queueContext, queueContext);
  assert.equal(new Set(restored.playlistIds).size, 4);
  assert.deepEqual(restored.originalPlaylistIds, restored.playlistIds);

  await useLibraryStore.persist.rehydrate();
  assert.deepEqual(useLibraryStore.getState().playlistIds, restored.playlistIds);
});

await test('version zero queues with IDs retain shuffle order and manual entries', async () => {
  const state = {
    playlist: [b, { ...c, is_queue_item: true }, a],
    playlistIds: ['b', 'manual', 'a'],
    originalPlaylist: [a, b],
    originalPlaylistIds: ['a', 'b'],
    currentSongIndex: 0,
  };
  storage.set('library-store', JSON.stringify({ version: 0, state }));
  await useLibraryStore.persist.rehydrate();
  const restored = useLibraryStore.getState();
  assert.deepEqual(restored.playlist, state.playlist);
  assert.deepEqual(restored.playlistIds, state.playlistIds);
  assert.deepEqual(restored.originalPlaylist, state.originalPlaylist);
  assert.deepEqual(restored.originalPlaylistIds, state.originalPlaylistIds);
});
