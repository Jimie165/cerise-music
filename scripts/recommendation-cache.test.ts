import assert from 'node:assert/strict';
import { test } from 'node:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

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
