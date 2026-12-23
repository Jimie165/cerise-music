import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

interface View {
  type: string;
  data: unknown;
  scrollKey?: number;
}
interface Navigation {
  currentPage: string;
  scrollKey: number;
  activePlaylistDetail: { id: number } | null;
  overlayStack: View[];
  activeOverlay: View | null;
  hasOverlay: boolean;
  navigate: (page: string, tab?: string, query?: string, resetHistory?: boolean) => void;
  openPlaylistDetail: (detail: { id: number; name: string }, resetHistory?: boolean) => void;
  push: (view: View) => void;
  goBack: () => void;
}

const theme = { keepScrollPosition: true, moreTransitionsEnabled: true };
(globalThis as unknown as Record<string, unknown>)['__navigationTheme'] = theme;

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '@/store/useThemeStore')
      return {
        shortCircuit: true,
        url: 'data:text/javascript,export const useThemeStore = { getState: () => globalThis.__navigationTheme };',
      };
    if (specifier.startsWith('@/'))
      return next(
        pathToFileURL(resolve('src/renderer/src', specifier.slice(2) + '.ts')).href,
        context,
      );
    return next(specifier, context);
  },
});

const { useNavigationStore, getStackDestination } = (await import(
  pathToFileURL(resolve('src/renderer/src/store/useNavigationStore.ts')).href
)) as {
  useNavigationStore: {
    getState: () => Navigation;
    setState: (state: Navigation, replace: true) => void;
  };
  getStackDestination: (state: Navigation) => string;
};
const initial = useNavigationStore.getState();
const nav = () => useNavigationStore.getState();
const sidebar = (page: string, tab?: string) => nav().navigate(page, tab, undefined, true);
const artist = (name: string): View => ({
  type: 'artist_detail',
  data: { name, songs: [{ path: name }] },
});

beforeEach(() => {
  theme.keepScrollPosition = true;
  useNavigationStore.setState(initial, true);
});

await test('a sidebar playlist returns to the artist opened from it', () => {
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  nav().push(artist('A'));
  const left = nav();
  sidebar('home');
  assert.equal(nav().hasOverlay, false);

  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().currentPage, 'playlists');
  assert.equal(nav().activePlaylistDetail?.id, 5);
  assert.equal(nav().activeOverlay?.scrollKey, left.activeOverlay?.scrollKey);
  assert.deepEqual(nav().activeOverlay?.data, left.activeOverlay?.data);

  nav().goBack();
  assert.equal(nav().hasOverlay, false);
  assert.equal(nav().activePlaylistDetail?.id, 5);
  sidebar('home');
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().hasOverlay, false);
});

await test('library tabs keep their details apart, and picking the current one leaves it', () => {
  sidebar('library', 'artists');
  const rootKey = nav().scrollKey;
  nav().push(artist('A'));
  sidebar('library', 'songs');
  assert.equal(nav().hasOverlay, false);
  sidebar('library', 'artists');
  assert.equal(nav().overlayStack.length, 1);
  sidebar('library', 'artists');
  assert.equal(nav().hasOverlay, false);
  assert.equal(nav().scrollKey, rootKey);
});

await test('the playlist list and a playlist opened from it each return to themselves', () => {
  sidebar('playlists');
  const listKey = nav().scrollKey;
  nav().openPlaylistDetail({ id: 5, name: 'Five' });
  nav().push(artist('A'));
  sidebar('home');
  sidebar('playlists');
  assert.equal(nav().activePlaylistDetail, null);
  assert.equal(nav().hasOverlay, false);
  assert.equal(nav().scrollKey, listKey);
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().activePlaylistDetail?.id, 5);
  assert.equal(nav().hasOverlay, true);
  sidebar('playlists');
  assert.equal(nav().activePlaylistDetail, null);
  assert.equal(nav().scrollKey, listKey);
});

await test('a view gone back from does not resurface under its sidebar entry', () => {
  sidebar('playlists');
  nav().openPlaylistDetail({ id: 5, name: 'Five' });
  nav().push(artist('A'));
  sidebar('home');
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().hasOverlay, true);
  nav().goBack();
  nav().goBack();
  assert.equal(nav().activePlaylistDetail, null);
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().hasOverlay, false);
});

await test('opening a playlist from the list again replaces what was left in it', () => {
  sidebar('playlists');
  nav().openPlaylistDetail({ id: 5, name: 'Five' });
  nav().push(artist('A'));
  sidebar('playlists');
  nav().openPlaylistDetail({ id: 5, name: 'Five' });
  assert.equal(nav().hasOverlay, false);
  nav().goBack();
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  assert.equal(nav().hasOverlay, false);
});

await test('a detail reached through another page keeps its way back', () => {
  sidebar('library', 'songs');
  nav().openPlaylistDetail({ id: 5, name: 'Five' });
  nav().push(artist('A'));
  sidebar('home');
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  nav().goBack();
  nav().goBack();
  assert.equal(nav().currentPage, 'library');
  assert.equal(nav().activePlaylistDetail, null);
});

await test('with the setting off every sidebar destination starts over', () => {
  sidebar('library', 'artists');
  nav().push(artist('A'));
  theme.keepScrollPosition = false;
  const { scrollKey } = nav();
  sidebar('home');
  sidebar('library', 'artists');
  assert.equal(nav().hasOverlay, false);
  assert.notEqual(nav().scrollKey, scrollKey);
  // Nothing saved earlier may resurface after the setting is turned back on.
  theme.keepScrollPosition = true;
  sidebar('home');
  sidebar('library', 'artists');
  assert.equal(nav().hasOverlay, false);
});

await test('only going back keeps the destination under a detail', () => {
  const leavesFor = (change: () => void) => {
    const before = getStackDestination(nav());
    change();
    return getStackDestination(nav()) !== before;
  };
  nav().openPlaylistDetail({ id: 5, name: 'Five' }, true);
  nav().push(artist('A'));
  assert.equal(
    leavesFor(() => nav().goBack()),
    false,
  );
  nav().push(artist('B'));
  assert.ok(leavesFor(() => nav().openPlaylistDetail({ id: 6, name: 'Six' }, true)));
  nav().push(artist('C'));
  assert.ok(leavesFor(() => sidebar('library', 'songs')));
  nav().push(artist('D'));
  assert.ok(leavesFor(() => sidebar('library', 'albums')));
});
