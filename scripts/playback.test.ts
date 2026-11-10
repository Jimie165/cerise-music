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
interface Library {
  playlist: Song[];
  currentSongIndex: number;
}
interface Actions {
  playList: (params: { songs: Song[]; startIndex?: number }) => Promise<void>;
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
let gate: { path: string; opened: Promise<void> } | null = null;
const current = (): Snapshot => {
  assert.ok(loaded, 'no audio is loaded');
  return loaded;
};
function invoke(method: string, args: Args): Promise<unknown> {
  calls.push(method);
  switch (method) {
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
        const failure = failures.get(path);
        if (failure) throw new Error(failure);
        return (loaded = result);
      };
      return gate?.path === path ? gate.opened.then(finish) : Promise.resolve().then(finish);
    }
    case 'audio.resume':
      return Promise.resolve((loaded = { ...current(), status: 'playing' }));
    case 'audio.pause':
      return Promise.resolve(loaded ? (loaded = { ...loaded, status: 'paused' }) : null);
    case 'audio.seek':
      loaded = { ...current(), position: args.position as number };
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
  setItem: (key: string, value: string) => void storage.set(key, value),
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
  useLibraryStore: Store<Library>;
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
