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
