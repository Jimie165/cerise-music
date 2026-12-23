import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { registerHooks } from 'node:module';

const { loadRecommendation, recommendationEntry, clearRecommendationCache } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/online-music/onlineRecommendationCache.ts')).href
)) as {
  loadRecommendation: <T>(
    key: string,
    fetch: () => Promise<T[]>,
    daily?: boolean,
    force?: boolean,
  ) => Promise<T[]>;
  recommendationEntry: <T>(key: string) => { items?: T[]; expiresAt: number };
  clearRecommendationCache: (scope?: string) => void;
};

await test('home recommendations reuse content and isolate request lifetimes', async (t) => {
  t.after(() => clearRecommendationCache());

  await t.test(
    'returning home and concurrent loads share one request; unchanged content retains its reference',
    async () => {
      clearRecommendationCache();
      let calls = 0;
      const fetch = () => {
        calls++;
        return Promise.resolve([{ id: 'song' }]);
      };
      const pending = loadRecommendation('qq:alice/daily', fetch);
      assert.equal(loadRecommendation('qq:alice/daily', fetch), pending);
      const first = await pending;
      assert.equal(await loadRecommendation('qq:alice/daily', fetch), first);
      assert.equal(calls, 1);
      assert.equal(await loadRecommendation('qq:alice/daily', fetch, false, true), first);
      assert.equal(calls, 2);
      const changed = await loadRecommendation(
        'qq:alice/daily',
        () => Promise.resolve([{ id: 'new' }]),
        false,
        true,
      );
      assert.notEqual(changed, first);
      assert.equal(changed[0]?.id, 'new');
    },
  );

  await t.test('platforms and accounts cannot share personal recommendations', async () => {
    clearRecommendationCache();
    await loadRecommendation('qq:alice/daily', () => Promise.resolve(['alice']));
    await loadRecommendation('qq:bob/daily', () => Promise.resolve(['bob']));
    await loadRecommendation('netease:alice/daily', () => Promise.resolve(['netease']));
    clearRecommendationCache('qq:alice');
    assert.equal(recommendationEntry('qq:alice/daily').items, undefined);
    assert.deepEqual(recommendationEntry('qq:bob/daily').items, ['bob']);
    assert.deepEqual(recommendationEntry('netease:alice/daily').items, ['netease']);
  });

  await t.test('failed background refresh preserves cached content and permits retry', async () => {
    clearRecommendationCache();
    const first = await loadRecommendation('qq:alice/releases', () => Promise.resolve(['cached']));
    recommendationEntry('qq:alice/releases').expiresAt = 0;
    await assert.rejects(
      loadRecommendation('qq:alice/releases', () => Promise.reject(new Error('offline'))),
      /offline/,
    );
    assert.equal(recommendationEntry('qq:alice/releases').items, first);
    assert.deepEqual(
      await loadRecommendation('qq:alice/releases', () => Promise.resolve(['updated'])),
      ['updated'],
    );
  });

  await t.test('requests from an invalidated account cannot overwrite later results', async () => {
    clearRecommendationCache();
    const old = Promise.withResolvers<string[]>();
    const pending = loadRecommendation('qq:alice/daily', () => old.promise);
    clearRecommendationCache();
    await loadRecommendation('qq:alice/daily', () => Promise.resolve(['current']));
    old.resolve(['old']);
    await pending;
    assert.deepEqual(recommendationEntry('qq:alice/daily').items, ['current']);
  });

  await t.test(
    'hourly content expires after an hour; daily content expires at local midnight',
    async (context) => {
      clearRecommendationCache();
      const start = new Date(2026, 10, 12, 10, 0, 0);
      context.mock.timers.enable({ apis: ['Date'], now: start });
      let calls = 0;
      const fetch = () => Promise.resolve([++calls]);
      await loadRecommendation('qq:alice/collections', fetch);
      await loadRecommendation('qq:alice/daily', fetch, true);
      context.mock.timers.tick(60 * 60 * 1000);
      assert.deepEqual(await loadRecommendation('qq:alice/collections', fetch), [3]);
      assert.deepEqual(await loadRecommendation('qq:alice/daily', fetch, true), [2]);
      context.mock.timers.setTime(new Date(2026, 10, 13).getTime());
      assert.deepEqual(await loadRecommendation('qq:alice/daily', fetch, true), [4]);
    },
  );
});

await test('playlist loading repairs recent counts only after the full list succeeds', async (t) => {
  const updates: { id: string; description: string }[] = [];
  const full = Promise.withResolvers<{ id: string }[]>();
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['__playlistCountTest'] = {
    onlineMusicService: {
      tracks: () => Promise.resolve({ items: [{ id: 'first' }], has_more: true }),
    },
    fetchAllPlaylistTracks: () => full.promise,
    useLibraryStore: {
      getState: () => ({
        updateRecentItemDescription: (id: string, description: string) =>
          updates.push({ id, description }),
      }),
    },
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      const names =
        specifier === '@/features/online-music/onlineMusicService'
          ? ['onlineMusicService', 'fetchAllPlaylistTracks']
          : specifier === '@/store/useLibraryStore'
            ? ['useLibraryStore']
            : null;
      if (!names) return next(specifier, context);
      return {
        shortCircuit: true,
        url: `data:text/javascript,${encodeURIComponent(names.map((name) => `export const ${name} = globalThis.__playlistCountTest.${name};`).join('\n'))}`,
      };
    },
  });
  t.after(() => {
    hooks.deregister();
    delete globals['__playlistCountTest'];
  });
  const { loadOnlinePlaylistTracks } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/online-music/onlinePlaylistCache.ts')).href
  )) as {
    loadOnlinePlaylistTracks: (
      provider: string,
      playlist: { id: string; count: number },
    ) => {
      first: Promise<unknown>;
      all: Promise<{ id: string }[]>;
    };
  };
  const entry = loadOnlinePlaylistTracks('qq', { id: '123', count: 0 });
  assert.equal(loadOnlinePlaylistTracks('qq', { id: '123', count: 0 }), entry);
  await entry.first;
  assert.equal(updates.length, 0);
  full.resolve([{ id: 'first' }, { id: 'second' }, { id: 'third' }]);
  await entry.all;
  assert.deepEqual(updates, [{ id: 'online-playlist://qq/123', description: '3 首歌曲' }]);
});

const cacheHooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/features/home/personalRequests')
      return {
        shortCircuit: true,
        url: pathToFileURL(resolve('src/renderer/src/features/home/personalRequests.ts')).href,
      };
    if (specifier === '@shared/errors')
      return next(pathToFileURL(resolve('src/shared/errors.ts')).href, context);
    return next(specifier, context);
  },
});
const { readPersistentCache, peekCatalog, clearPersonalCatalog } = (await import(
  pathToFileURL(resolve('src/renderer/src/features/home/personalCatalogCache.ts')).href
)) as {
  readPersistentCache: (
    key: string,
    ttl: number,
    load: () => Promise<string[]>,
    options: { provider: string; active: () => boolean; allowStale?: boolean; version?: string },
  ) => Promise<string[]>;
  peekCatalog: (key: string, version: string) => Promise<string[] | undefined>;
  clearPersonalCatalog: () => void;
};
cacheHooks.deregister();
const reader = { provider: 'qq', active: () => true };

await test('catalogue serves stale metadata while a single background refresh updates the cache', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  let calls = 0;
  const pending = Promise.withResolvers<string[]>();
  const load = () => {
    calls++;
    return pending.promise;
  };
  const read = (stale = true) =>
    readPersistentCache('qq:1/personal/artist/one', 100, load, { ...reader, allowStale: stale });
  await readPersistentCache(
    'qq:1/personal/artist/one',
    100,
    () => Promise.resolve(['old']),
    reader,
  );
  t.mock.timers.tick(101);
  const stale = read();
  const fresh = read(false);
  assert.deepEqual(await stale, ['old']);
  assert.deepEqual(await read(), ['old']);
  assert.equal(calls, 1);
  pending.resolve(['new']);
  assert.deepEqual(await fresh, ['new']);
  assert.deepEqual(await read(), ['new']);
  assert.equal(calls, 1);
});

await test('catalogue replaces playlist revisions, expires stale entries and isolates pending reads after logout', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000000 });
  const key = 'qq:1/personal/tracks/5';
  const read = (version: string) =>
    readPersistentCache(key, 100, () => Promise.resolve([version]), {
      ...reader,
      allowStale: false,
      version,
    });
  await read('1');
  assert.equal(await peekCatalog(key, '2'), undefined);
  await read('2');
  assert.equal(await peekCatalog(key, '1'), undefined);
  assert.deepEqual(await peekCatalog(key, '2'), ['2']);
  // Expiry can evict the row between the initial lookup and the freshness check.
  const reading = read('2');
  t.mock.timers.tick(7 * 86400000 + 101);
  assert.equal(await peekCatalog(key, '2'), undefined);
  assert.deepEqual(await reading, ['2']);
  const earlier = Promise.withResolvers<string[]>();
  const late = readPersistentCache(key, 100, () => earlier.promise, {
    ...reader,
    allowStale: false,
    version: '2@old',
  });
  await read('2@new');
  earlier.resolve(['outdated']);
  assert.deepEqual(await late, ['outdated']);
  assert.deepEqual(await peekCatalog(key, '2@new'), ['2@new']);
  assert.equal(await peekCatalog(key, '2@old'), undefined);

  const pending = Promise.withResolvers<string[]>();
  const started = Promise.withResolvers<void>();
  const old = readPersistentCache(
    key,
    100,
    () => {
      started.resolve();
      return pending.promise;
    },
    { ...reader, allowStale: false, version: '3' },
  );
  await started.promise;
  clearPersonalCatalog();
  await read('3');
  pending.resolve(['old']);
  assert.deepEqual(await old, []);
  assert.deepEqual(await peekCatalog(key, '3'), ['3']);
  const hit = read('3');
  const peek = peekCatalog(key, '3');
  clearPersonalCatalog();
  assert.deepEqual(await hit, []);
  assert.equal(await peek, undefined);
  await read('3');
  t.mock.timers.tick(101);
  const stale = readPersistentCache(key, 100, () => Promise.resolve(['fresh']), {
    ...reader,
    version: '3',
  });
  clearPersonalCatalog();
  assert.deepEqual(await stale, []);
  assert.equal(await peekCatalog(key, '3'), undefined);
});
