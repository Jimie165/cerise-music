import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

await test(
  'radio continuously refills, deduplicates, retries and stops without touching replacement queues',
  { timeout: 5000 },
  async (t) => {
    interface Radio {
      sessionId: string;
      provider: string;
      accountId?: string;
      stationId?: string;
      mode?: string;
      seedCount?: number;
      artist?: string;
      loading?: boolean;
      error?: string;
      disabled?: boolean;
    }
    interface Context {
      type: string;
      name: string;
      id?: string;
      radio?: Radio;
    }
    interface Song {
      path: string;
      artist?: string;
      genre?: string;
      is_queue_item?: boolean;
    }
    interface State {
      playlist: Song[];
      originalPlaylist: Song[];
      playlistIds: string[];
      originalPlaylistIds: string[];
      currentSongIndex: number;
      queueContext: Context | null;
    }
    type Track = { provider: string; id: string };
    let state: State = {
      playlist: [],
      originalPlaylist: [],
      playlistIds: [],
      originalPlaylistIds: [],
      currentSongIndex: -1,
      queueContext: null,
    };
    const listeners = new Set<() => void>();
    const update = (patch: Partial<State>) => {
      state = { ...state, ...patch };
      listeners.forEach((listener) => listener());
    };
    let preview = Promise.withResolvers<Track[]>();
    const refills: ReturnType<typeof Promise.withResolvers<Track[]>>[] = [];
    let plays = 0;
    let repeat = 'one';
    let accountChanged = () => {};
    let listen: (event: {
      payload: {
        media_path: string;
        recommendation_ref: string;
        skipped: number;
        end_reason: string | null;
      };
    }) => void;
    const played = new Map<string, number>();
    const counts = new Map<string, number>();
    const favorites = new Set<string>();
    const bindings = {
      invokeLocal: () =>
        Promise.resolve({
          songs: [
            ...Array.from({ length: 36 }, (_, id) => ({
              id,
              path: 'local-' + id,
              artist: id < 24 ? 'A' : 'B',
              title: String(id),
            })),
            ...[...new Set([...played.keys(), ...favorites])].map((path, i) => ({
              path,
              id: 36 + i,
              is_favorite: favorites.has(path),
            })),
          ],
          listens: [
            ...Array.from({ length: 12 }, (_, song_id) => ({
              song_id,
              plays: 3,
              last: Date.now(),
              last_skip: 0,
            })),
            ...[...played].map(([path, last], i) => ({
              song_id: 36 + i,
              plays: counts.get(path) ?? 3,
              last,
              last_skip: 0,
            })),
          ],
          members: [],
        }),
      historyService: { dislikedSongs: () => Promise.resolve([{ path: 'local-0' }]) },
      onlineMusicService: {
        stationPreview: () => preview.promise,
        radioNext: () => {
          const request = Promise.withResolvers<Track[]>();
          refills.push(request);
          return request.promise;
        },
      },
      onlineTrackMetadata: (track: Track) => ({ path: `online://${track.provider}/${track.id}` }),
      playbackActions: {
        playList: (args: { songs: Song[]; context: Context }) => {
          plays++;
          const ids = args.songs.map(() => crypto.randomUUID());
          update({
            playlist: args.songs,
            originalPlaylist: args.songs,
            playlistIds: ids,
            originalPlaylistIds: ids,
            currentSongIndex: 0,
            queueContext: args.context,
          });
          return Promise.resolve();
        },
      },
      usePlayerStore: {
        getState: () => ({
          setRepeatState: (value: string) => {
            repeat = value;
          },
        }),
      },
      useLibraryStore: {
        getState: () => ({
          ...state,
          setQueueContext: (context: Context | null) => update({ queueContext: context }),
        }),
        setState: (apply: (value: State) => Partial<State>) => update(apply(state)),
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      },
      useOnlineMusicSettings: { getState: () => ({ enabled: true }), subscribe: () => () => {} },
      listenDesktopEvent: (event: string, handler: () => void) => {
        if (event === 'history:listen-updated') listen = handler;
        else accountChanged = handler;
        return Promise.resolve(() => {});
      },
    };
    const globals = globalThis as unknown as Record<string, unknown>;
    globals['__radioModeTest'] = bindings;
    const exports: Record<string, string[]> = {
      '@/services/localService': ['invokeLocal'],
      '@/services/historyService': ['historyService'],
      '@/features/online-music/onlineMusicService': ['onlineMusicService', 'onlineTrackMetadata'],
      '@/hooks/playback/playbackActions': ['playbackActions'],
      '@/store/usePlayerStore': ['usePlayerStore'],
      '@/store/useLibraryStore': ['useLibraryStore'],
      '@/features/online-music/useOnlineMusicSettings': ['useOnlineMusicSettings'],
      '@/services/eventService': ['listenDesktopEvent'],
    };
    const hooks = registerHooks({
      resolve(specifier, context, next) {
        const names = exports[specifier];
        if (names)
          return {
            shortCircuit: true,
            url: `data:text/javascript,${encodeURIComponent(names.map((name) => `export const ${name}=globalThis.__radioModeTest.${name};`).join('\n'))}`,
          };
        if (specifier === '@shared/errors')
          return next(pathToFileURL(resolve('src/shared/errors.ts')).href, context);
        if (specifier.startsWith('@/'))
          return next(
            pathToFileURL(resolve('src/renderer/src', specifier.slice(2) + '.ts')).href,
            context,
          );
        return next(specifier, context);
      },
    });
    const {
      startRadioRuntime,
      stopRadioPlayback,
      toggleRadioPlayback,
      retryRadioPlayback,
      waitForRadioRefill,
    } = (await import(
      pathToFileURL(resolve('src/renderer/src/features/online-music/radioPlaybackRuntime.ts')).href
    )) as {
      startRadioRuntime: () => () => void;
      stopRadioPlayback: () => void;
      toggleRadioPlayback: () => void;
      retryRadioPlayback: () => void;
      waitForRadioRefill: (id: string) => Promise<void>;
    };
    const { startRadioPlayback } = (await import(
      pathToFileURL(resolve('src/renderer/src/features/online-music/startRadioPlayback.ts')).href
    )) as {
      startRadioPlayback: (
        provider: string,
        account: string,
        station: { id: string; name: string },
        current: () => boolean,
      ) => Promise<void>;
    };
    const historyEvents = new EventTarget();
    globals['window'] = historyEvents;
    const stop = startRadioRuntime();
    t.after(() => {
      stop();
      delete globals['window'];
      hooks.deregister();
      delete globals['__radioModeTest'];
    });
    const settle = () => new Promise<void>((done) => setImmediate(done));
    const songs = (first: number, count: number) =>
      Array.from({ length: count }, (_, i) => ({ provider: 'netease', id: String(first + i) }));
    const start = startRadioPlayback('netease', 'alice', { id: '', name: '私人 FM' }, () => true);
    preview.resolve(songs(1, 1));
    await start;
    await settle();
    assert.equal(plays, 1);
    assert.equal(repeat, 'off');
    assert.equal(state.playlist.length, 1); // The full batch is still pending, audio has started.
    assert.equal(refills.length, 1);
    const waited = waitForRadioRefill(state.queueContext!.radio!.sessionId);
    refills[0]!.resolve(songs(1, 30));
    await waited;
    await settle();
    assert.equal(state.playlist.length, 30);
    assert.equal(state.playlistIds.length, state.playlist.length);
    assert.equal(state.originalPlaylistIds.length, state.originalPlaylist.length);
    assert.equal(refills.length, 1); // Do not keep fetching while enough songs remain.
    const manual = { path: 'manual.flac', is_queue_item: true };
    const manualId = crypto.randomUUID();
    update({
      playlist: [...state.playlist, manual],
      playlistIds: [...state.playlistIds, manualId],
      currentSongIndex: 27,
    });
    await settle();
    assert.equal(refills.length, 2);
    refills[1]!.resolve([...songs(30, 31), ...songs(31, 1)]);
    await settle();
    assert.equal(state.playlist.filter((song) => !song.is_queue_item).length, 60);
    assert.equal(state.playlistIds.length, state.playlist.length);
    assert.equal(state.originalPlaylistIds.length, state.originalPlaylist.length);
    assert.equal(state.playlistIds[state.playlist.indexOf(manual)], manualId);
    assert.deepEqual(
      state.originalPlaylist,
      state.playlist.filter((song) => !song.is_queue_item),
    );
    assert.deepEqual(
      state.originalPlaylistIds,
      state.playlistIds.filter((id) => id !== manualId),
    );
    assert.equal(new Set(state.playlist.map((song) => song.path)).size, 61);
    update({ currentSongIndex: state.playlist.length - 3 });
    await settle();
    refills[2]!.reject(new Error('offline'));
    await settle();
    assert.equal(state.queueContext?.radio?.error, 'offline');
    assert.equal(refills.length, 3);
    retryRadioPlayback();
    await settle();
    assert.equal(refills.length, 4);
    refills[3]!.resolve(songs(61, 30));
    await settle();
    assert.equal(state.queueContext?.radio?.error, undefined);
    update({ currentSongIndex: state.playlist.length - 2 });
    await settle();
    assert.equal(refills.length, 5);
    toggleRadioPlayback();
    assert.equal(state.queueContext?.radio?.disabled, true);
    const disabledLength = state.playlist.length;
    refills[4]!.resolve(songs(91, 30));
    await settle();
    assert.equal(state.playlist.length, disabledLength);
    assert.equal(refills.length, 5);
    toggleRadioPlayback();
    await settle();
    assert.equal(state.queueContext?.radio?.disabled, false);
    assert.equal(refills.length, 6);
    stopRadioPlayback();
    const length = state.playlist.length;
    refills[5]!.resolve(songs(91, 30));
    await settle();
    assert.equal(state.queueContext?.radio, undefined);
    assert.equal(state.playlist.length, length);
    preview = Promise.withResolvers<Track[]>();
    const next = startRadioPlayback(
      'netease',
      'alice',
      { id: 'EXPLORE', name: '探索电台' },
      () => true,
    );
    preview.resolve(songs(100, 1));
    await next;
    await settle();
    const otherId = crypto.randomUUID();
    update({
      playlist: [{ path: 'other.flac' }],
      originalPlaylist: [{ path: 'other.flac' }],
      playlistIds: [otherId],
      originalPlaylistIds: [otherId],
      currentSongIndex: 0,
      queueContext: { type: 'playlist_detail', name: 'Other' },
    });
    refills[6]!.resolve(songs(101, 30));
    await settle();
    assert.deepEqual(state.playlist, [{ path: 'other.flac' }]);
    update({
      queueContext: {
        type: 'online-music',
        name: 'Restored radio',
        radio: { sessionId: 'restored', provider: 'qq', accountId: 'alice', stationId: '' },
      },
    });
    accountChanged();
    await settle();
    assert.equal(state.queueContext?.radio, undefined);
    for (const mode of ['personal', 'discovery', 'artist']) {
      const song = { path: 'local-1', artist: 'A' };
      update({
        playlist: [song],
        originalPlaylist: [song],
        playlistIds: [otherId],
        originalPlaylistIds: [otherId],
        queueContext: {
          type: 'recommendation',
          name: mode,
          radio: { sessionId: mode, provider: 'personal', mode, seedCount: 1 },
        },
      });
      await Promise.resolve();
      await waitForRadioRefill(mode);
      assert.equal(state.playlist.length, 11);
      assert.deepEqual(state.playlist, state.originalPlaylist);
      assert.deepEqual(state.playlistIds, state.originalPlaylistIds);
      assert.equal(new Set(state.playlist.map((s) => s.path)).size, 11);
      assert.ok(!state.playlist.some((s) => s.path === 'local-0'));
      const heard = state.playlist.slice(1).filter((s) => Number(s.path.slice(6)) < 12);
      assert.equal(heard.length, mode === 'personal' ? 7 : 0);
    }
    const station = [
      { path: 'local-1', artist: 'A' },
      { path: 'local-24', artist: 'B' },
    ];
    update({
      playlist: station,
      originalPlaylist: station,
      playlistIds: ['a', 'b'],
      originalPlaylistIds: ['a', 'b'],
      queueContext: {
        type: 'recommendation',
        name: 'artist station',
        radio: {
          sessionId: 'lead',
          provider: 'personal',
          mode: 'artist',
          seedCount: 2,
          artist: 'a',
        },
      },
    });
    await Promise.resolve();
    await waitForRadioRefill('lead');
    assert.equal(
      state.playlist
        .slice(2)
        .map((s) => s.artist)
        .join(''),
      'ABBABBABBB',
    );
    const long = Array.from({ length: 70 }, (_, i) => ({ path: 'local-' + (i + 1), artist: 'A' }));
    const ids = long.map(({ path }) => path);
    update({
      playlist: long,
      originalPlaylist: long,
      playlistIds: ids,
      originalPlaylistIds: ids,
      currentSongIndex: 69,
      queueContext: {
        type: 'recommendation',
        name: 'long station',
        radio: { sessionId: 'long', provider: 'personal', mode: 'artist', seedCount: 30 },
      },
    });
    await Promise.resolve();
    await waitForRadioRefill('long');
    assert.deepEqual(
      state.playlist.slice(70).map((s) => s.path),
      ids.slice(0, 10),
    );
    assert.equal(new Set(state.playlistIds).size, 80);
    const upcoming = [
      { path: 'first', artist: 'A', genre: 'rock' },
      { path: 'second', artist: 'A', genre: 'jazz' },
      { path: 'a', artist: 'A', genre: 'folk' },
      { path: 'manual', artist: 'A', is_queue_item: true },
      { path: 'b', artist: 'B', genre: '摇滚' },
      { path: 'c', artist: 'C', genre: 'rock' },
      { path: 'd', artist: 'D', genre: 'jazz' },
      { path: 'e', artist: 'E', genre: 'folk' },
    ];
    const paths = upcoming.map((s) => s.path);
    const feedback = (
      path: string,
      skipped = 1,
      ref = 'recommendation:listen',
      end_reason: string | null = skipped ? 'skip_next' : 'completed',
    ) => listen({ payload: { media_path: path, recommendation_ref: ref, skipped, end_reason } });
    const stationQueue = (id: string, lead?: string) =>
      update({
        playlist: upcoming,
        playlistIds: paths,
        originalPlaylist: upcoming,
        originalPlaylistIds: paths,
        currentSongIndex: 1,
        queueContext: {
          type: 'recommendation',
          name: 'radio',
          id: 'listen',
          radio: {
            provider: 'personal',
            mode: lead ? 'artist' : 'personal',
            ...(lead && { artist: lead }),
            sessionId: id,
            seedCount: upcoming.length,
          },
        },
      });
    stationQueue('artists');
    feedback('first');
    feedback('second', 1, 'recommendation:old');
    assert.equal(
      state.playlistIds,
      paths,
      'one skip and a late result from another station leave the queue alone',
    );
    feedback('second');
    await settle();
    assert.deepEqual(state.playlistIds, ['first', 'second', 'b', 'manual', 'c', 'd', 'e', 'a']);
    assert.deepEqual(
      state.playlist.map((s) => s.path),
      state.playlistIds,
    );
    assert.equal(state.originalPlaylistIds, paths);
    update({ currentSongIndex: 5 });
    await Promise.resolve();
    await waitForRadioRefill('artists');
    assert.equal(state.playlist.length, 18);
    assert.ok(
      state.playlist.slice(6, 17).every((song) => song.artist !== 'A'),
      'refill moves alternatives ahead of the repeated artist',
    );
    feedback('d', 0);
    assert.deepEqual(
      state.playlistIds.slice(6, 8),
      ['a', 'e'],
      'a counted play restores the remaining station order after a refill',
    );
    stationQueue('lead', 'a');
    feedback('first');
    feedback('second');
    await settle();
    assert.equal(
      state.playlistIds,
      paths,
      'the lead artist is not suppressed in their own station',
    );
    stationQueue('mixed');
    played.set('first', Date.now());
    feedback('first');
    feedback('second');
    await settle();
    assert.equal(
      state.playlistIds,
      paths,
      'one familiar and one new song do not suppress the artist',
    );
    played.clear();
    upcoming[1] = { path: 'second', artist: 'B', genre: '摇滚' };
    stationQueue('genres');
    feedback('first');
    feedback('second', 0);
    feedback('first');
    assert.equal(state.playlistIds, paths, 'a counted listen breaks the streak');
    feedback('second');
    await settle();
    assert.equal(state.playlistIds, paths, 'matching genres alone do not change the order');
    for (const path of ['first', 'second', 'a', 'b', 'd']) played.set(path, Date.now());
    played.set('c', Date.now() - 8 * 86400000);
    counts.set('first', 1);
    counts.set('second', 2);
    stationQueue('occasional');
    feedback('first');
    feedback('second');
    await settle();
    assert.equal(state.playlistIds, paths, 'one or two plays are insufficient to trigger a change');
    counts.clear();
    played.delete('second');
    favorites.add('second');
    stationQueue('familiar');
    feedback('first');
    feedback('second');
    await settle();
    assert.deepEqual(
      state.playlistIds,
      ['first', 'second', 'c', 'manual', 'e', 'a', 'b', 'd'],
      'three counted plays and a favorite with no plays both qualify, preserving manual slots',
    );
    const changed = state.playlistIds;
    feedback('c', 0, undefined, null);
    feedback('c', 0);
    assert.equal(
      state.playlistIds,
      changed,
      'a promoted track can count and finish without ending the change',
    );
    feedback('a', 0, undefined, null);
    feedback('a', 0, undefined, 'skip_next');
    assert.equal(
      state.playlistIds,
      changed,
      'a checkpoint or partial play of a deferred track does not restore the order',
    );
    feedback('a', 0);
    assert.deepEqual(
      state.playlistIds,
      paths,
      'finishing a deferred track restores the remaining order',
    );
    favorites.clear();
    played.set('second', Date.now());
    stationQueue('ten');
    const longQueue = [
      ...upcoming.slice(0, 3),
      ...Array.from({ length: 14 }, (_, i) => ({ path: 'new-' + i, artist: 'C' })),
    ];
    const longIds = longQueue.map((song) => song.path);
    update({
      playlist: longQueue,
      playlistIds: longIds,
      originalPlaylist: longQueue,
      originalPlaylistIds: longIds,
    });
    feedback('first');
    feedback('second');
    await settle();
    for (let i = 0; i < 10; i++) {
      update({ currentSongIndex: i + 2 });
      const path = 'new-' + i;
      assert.equal(state.playlistIds[i + 2], path);
      feedback(path, 0, undefined, null);
      feedback('a', 0, 'recommendation:old');
      assert.equal(
        state.playlistIds.at(-1),
        'a',
        'checkpoints and unrelated stations do not spend a slot',
      );
      feedback(path, 0);
    }
    assert.equal(state.playlistIds[12], 'a', 'after ten final outcomes, the deferred song is next');
    stationQueue('familiar-refill');
    feedback('first');
    feedback('second');
    await settle();
    update({ currentSongIndex: 4 });
    await Promise.resolve();
    await waitForRadioRefill('familiar');
    assert.deepEqual(
      state.playlistIds.slice(-3),
      ['a', 'b', 'd'],
      'a refill promotes new songs over recent plays',
    );
    const edited = state.playlist.slice();
    [edited[5], edited[6]] = [edited[6]!, edited[5]!];
    const editedIds = state.playlistIds.slice();
    [editedIds[5], editedIds[6]] = [editedIds[6]!, editedIds[5]!];
    update({ playlist: edited, playlistIds: editedIds });
    feedback('e', 0);
    assert.equal(state.playlistIds, editedIds, 'ending a streak respects a later manual reorder');
    stationQueue('reset');
    feedback('first');
    feedback('second');
    historyEvents.dispatchEvent(new Event('cerise:history-changed'));
    await settle();
    assert.deepEqual(
      state.playlistIds,
      paths,
      'late history cannot reorder the queue after a reset',
    );
    feedback('first');
    feedback('second');
    stationQueue('replacement');
    await settle();
    assert.equal(state.playlistIds, paths, 'late skips cannot reorder another station');
    feedback('first');
    assert.equal(state.playlistIds, paths, 'a different session starts with no streak');
    historyEvents.dispatchEvent(new Event('cerise:history-changed'));
    feedback('second');
    assert.equal(state.playlistIds, paths, 'clearing history resets pending radio feedback');
    stopRadioPlayback();
  },
);
