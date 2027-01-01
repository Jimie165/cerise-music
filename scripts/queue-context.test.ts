import assert from 'node:assert/strict';
import { test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

await test('queue source links accept concrete album and playlist pages but keep generic sources hidden', async (t) => {
  const visits: unknown[] = [];
  let activeOverlay: { type: 'playlist_detail'; data: { id: number; name: string } } | null = null;
  const globals = globalThis as unknown as Record<string, unknown>;
  globals['__queueNavigationTest'] = {
    getState: () => ({
      currentPage: 'home',
      activeOverlay,
      activePlaylistDetail: null,
      hasOverlay: activeOverlay !== null,
      push: (view: unknown) => visits.push(view),
      openPlaylistDetail: (playlist: unknown) => visits.push(playlist),
    }),
  };
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === '@/store/useNavigationStore')
        return {
          shortCircuit: true,
          url: `data:text/javascript,${encodeURIComponent(`
            export const useNavigationStore = globalThis.__queueNavigationTest;
            export const getCurrentPlaylistDetail = state => state.activeOverlay?.data ?? state.activePlaylistDetail;
          `)}`,
        };
      if (specifier === '@/features/online-music/onlineMusicService')
        return {
          shortCircuit: true,
          url: 'data:text/javascript,export const onlineMusicService = {};',
        };
      if (specifier === '@/store/useThemeStore')
        return { shortCircuit: true, url: 'data:text/javascript,export const useThemeStore = {};' };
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
  t.after(() => {
    hooks.deregister();
    delete globals['__queueNavigationTest'];
  });
  interface Context {
    type: string;
    name: string;
    id?: string;
  }
  const { canNavigateFromQueueContext, navigateFromQueueContext } = (await import(
    pathToFileURL(resolve('src/renderer/src/features/player/utils/queueContextNavigation.ts')).href
  )) as {
    canNavigateFromQueueContext: (context: Context | null) => boolean;
    navigateFromQueueContext: (context: Context, close: () => void) => void;
  };
  let closes = 0;
  for (const provider of ['qq', 'netease', 'kugou']) {
    const context = { type: 'online_album', name: 'Recommended album', id: `${provider}/album123` };
    assert.equal(canNavigateFromQueueContext(context), true);
    navigateFromQueueContext(context, () => {
      closes++;
    });
    assert.deepEqual(visits.at(-1), {
      type: 'online_album_detail',
      data: { provider, id: 'album123', name: 'Recommended album' },
    });
  }
  const local = { type: 'playlist_detail', name: 'My playlist with online songs', id: '42' };
  assert.equal(canNavigateFromQueueContext(local), true);
  navigateFromQueueContext(local, () => {
    closes++;
  });
  assert.deepEqual(visits.at(-1), { id: 42, name: local.name });
  assert.equal(closes, 4);
  activeOverlay = { type: 'playlist_detail', data: { id: 42, name: local.name } };
  navigateFromQueueContext(local, () => {
    closes++;
  });
  assert.equal(visits.length, 4, 'the visible playlist detail does not reopen');
  assert.equal(closes, 5);
  for (const context of [
    null,
    { type: 'home', name: '主页', id: 'home' },
    { type: 'search', name: '最近搜索' },
    { type: 'online-music', name: '私人 FM', id: 'qq' },
    { type: 'online_album', name: 'Incomplete', id: 'qq' },
  ]) {
    assert.equal(canNavigateFromQueueContext(context), false);
  }
});
