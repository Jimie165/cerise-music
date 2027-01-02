import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build } from 'vite';

await test('useLoad preserves request lifetimes, partial results and retry behavior in React', async (t) => {
  mkdirSync(resolve('build'), { recursive: true });
  const buildDirectory = realpathSync(resolve('build'));
  const directory = mkdtempSync(join(buildDirectory, 'use-load-'));
  assert.equal(dirname(realpathSync(directory)), buildDirectory);
  assert.ok(basename(directory).startsWith('use-load-'));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const entry = join(directory, 'scenario.js');
  writeFileSync(
    entry,
    `import { StrictMode, createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useLoad } from ${JSON.stringify(resolve('src/renderer/src/hooks/useLoad.ts'))};
import PlaylistDetail from ${JSON.stringify(resolve('src/renderer/src/features/playlists/detail/PlaylistDetail.tsx'))};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 10));
  const deferred = () => Promise.withResolvers();
  const frames = new Map();
  let frameId = 0;
  window.requestAnimationFrame = callback => { frames.set(++frameId, callback); return frameId; };
  window.cancelAnimationFrame = id => frames.delete(id);
  const paint = () => { const pending = [...frames.values()]; frames.clear(); pending.forEach(fn => fn(0)); };
  const root = createRoot(document.getElementById('root'));
  function Loader({ item, extra }) {
    useLoad(item.key, item.load, item.apply, item.options);
    useLoad(extra?.key ?? null, extra?.load ?? (() => Promise.resolve()), extra?.apply ?? (() => {}));
    useEffect(() => { item.mounted?.(); }, [item]);
    return null;
  }
  const render = (item, extra) => flushSync(() => root.render(createElement(StrictMode, null, createElement(Loader, {item, extra}))));
  let calls = 0;
  const applied = [];
  const item = key => ({key, load: () => { calls++; return Promise.resolve(key); }, apply: value => applied.push(value), options: {defer: true}});

  render(item('cancelled'));
  render(item(null));
  paint();
  await settle();
  check(calls === 0, 'hidden deferred load must not start');
  render(item('old-frame'));
  render(item('current-frame'));
  paint();
  await settle();
  check(calls === 1 && applied.join() === 'current-frame', 'only the latest deferred request may start');
  render(item(null));
  render(item('current-frame'));
  paint();
  await settle();
  check(calls === 1, 'showing an already applied key must reuse data');

  const old = deferred();
  const current = deferred();
  render({key: 'old', load: () => old.promise, apply: value => applied.push(value)});
  render({key: 'new', load: () => current.promise, apply: value => applied.push(value)});
  current.resolve('new-result');
  await settle();
  old.resolve('stale-result');
  await settle();
  check(applied.at(-1) === 'new-result' && !applied.includes('stale-result'), 'stale completion must not overwrite the current result');

  const captured = deferred();
  const targets = [];
  render({key: 'same-key', load: () => captured.promise, apply: () => targets.push('original')});
  render({key: 'same-key', load: () => captured.promise, apply: () => targets.push('later')});
  captured.resolve('value');
  await settle();
  check(targets.join() === 'original', 'a request must retain its own result handler');

  let errors = 0;
  const failed = {key: 'failure', load: () => { throw Error('expected synchronous loader failure'); }, apply: () => {}, options: {onError: () => errors++}};
  render(failed);
  await settle();
  check(errors === 1, 'synchronous loader failure must reach onError');
  render({...failed, key: null});
  render({...failed, load: () => Promise.resolve('retry'), apply: value => applied.push(value)});
  await settle();
  check(applied.at(-1) === 'retry', 'a failed key must retry when shown again');

  render({key: 'apply-failure', load: () => Promise.resolve('data'), apply: () => { throw Error('expected apply failure'); }});
  await settle();
  render(item(null));
  render({key: 'apply-failure', load: () => Promise.resolve('reapplied'), apply: value => applied.push(value)});
  await settle();
  check(applied.at(-1) === 'reapplied', 'failed application must not mark a key as loaded');

  const metadata = deferred();
  const songs = deferred();
  let displayed = null;
  render({key: 'partial', load: () => songs.promise, apply: value => { displayed = value; }}, {key: 'partial', load: () => metadata.promise, apply: () => {}});
  songs.resolve(['song']);
  await settle();
  check(displayed?.[0] === 'song', 'pending metadata must not block songs');
  metadata.reject(Error('expected metadata failure'));
  await settle();
  check(displayed?.[0] === 'song', 'failed metadata must not discard songs');
  let songRetries = 0;
  let metadataRetries = 0;
  render(item(null));
  render({key: 'partial', load: () => { songRetries++; return Promise.resolve(['song']); }, apply: () => {}},
    {key: 'partial', load: () => { metadataRetries++; return Promise.resolve('info'); }, apply: () => {}});
  await settle();
  check(songRetries === 0 && metadataRetries === 1, 'reopening must retry only the failed part');

  const staleFailure = deferred();
  let staleErrors = 0;
  render({key: 'stale-failure', load: () => staleFailure.promise, apply: () => {}, options: {onError: () => staleErrors++}});
  render(item(null));
  staleFailure.reject(Error('expected stale failure'));
  await settle();
  check(staleErrors === 0, 'a cancelled request must not update error or loading state');

  const unmounted = deferred();
  let unmountedApplies = 0;
  render({key: 'unmount', load: () => unmounted.promise, apply: () => unmountedApplies++});
  flushSync(() => root.unmount());
  unmounted.resolve('late');
  await settle();
  check(unmountedApplies === 0, 'an unmounted view must not apply late results');

  const setPlaylists = lists => window.setLibraryState({userPlaylists: lists && new Map(lists.map(list => [list.id, list]))});
  let dateCalls = 0;
  const song = {id: 1, title: 'song', path: 'song.flac', duration: 100};
  window.fixtureService = {
    getPlaylistSongs: () => Promise.resolve([song]),
    getFavorites: () => Promise.resolve([song]),
    getFavoritesDates: () => { dateCalls++; return Promise.resolve({updated_at: null}); },
  };
  let detailRoot = createRoot(document.getElementById('root'));
  const showDetail = id => flushSync(() => detailRoot.render(createElement(PlaylistDetail, {id, name: 'playlist', isVisible: true})));
  const has = name => document.querySelector('[data-component="' + name + '"]');
  showDetail(1);
  await settle();
  check(has('SortableSongList')?.dataset.count === '1', 'songs must render while cover metadata is pending');
  check(!has('PlaylistCoverCollage'), 'first open must not render a collage before cover metadata');
  setPlaylists([{id: 1, name: 'custom', cover_path: 'custom.png'}]);
  await settle();
  check(has('CoverImage')?.dataset.src === 'custom.png', 'resolved custom cover must be rendered');

  flushSync(() => detailRoot.unmount());
  detailRoot = createRoot(document.getElementById('root'));
  setPlaylists(null);
  showDetail(1);
  await settle();
  check(has('SortableSongList')?.dataset.count === '1' && !has('PlaylistCoverCollage'), 'cached songs must not cause a cover flash on reopen');
  setPlaylists([{id: 1, name: 'custom', cover_path: 'custom.png'}]);
  await settle();
  showDetail(2);
  await settle();
  check(!has('CoverImage') && !has('PlaylistCoverCollage'), 'switching ids must not reuse the previous cover');
  setPlaylists([{id: 2, name: 'plain', cover_path: null}]);
  await settle();
  check(has('PlaylistCoverCollage'), 'a playlist without a cover must fall back to the collage');

  showDetail('favorites');
  check(has('CollectionMenu'), 'the menu button must be there from the first frame');
  await settle();
  const beforeFavoriteSort = dateCalls;
  document.querySelector('[data-sort]').click();
  await settle();
  check(dateCalls === beforeFavoriteSort, 'sorting favorites must not reload dates');
  flushSync(() => detailRoot.unmount());
  return 'use-load-ok';
};`,
  );
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    plugins: [
      {
        name: 'playlist-detail-fixtures',
        resolveId(source) {
          if (
            source === '@/hooks/useLoad' ||
            source === '@/utils/songSort' ||
            source === '@/utils/platform' ||
            source === '@/features/playlists/playlistSorting'
          )
            return resolve('src/renderer/src', source.slice(2) + '.ts');
          if (source.startsWith('@/') || source === 'framer-motion') return '\0fixture:' + source;
        },
        load(id) {
          if (!id.startsWith('\0fixture:')) return;
          const source = id.slice('\0fixture:'.length);
          if (source === 'framer-motion') return 'export const useIsPresent = () => true;';
          if (source.endsWith('libraryService'))
            return `export const libraryService = Object.fromEntries(['getPlaylistSongs','getFavorites','getFavoritesDates'].map(name => [name, (...args) => window.fixtureService[name](...args)]));`;
          if (source.endsWith('useLibraryStore'))
            return `import {useSyncExternalStore} from 'react'; const listeners = new Set(); let state = {userPlaylists:null,getPlaylistSettings: () => ({sortKey:'manual',sortOrder:'asc'}),setPlaylistSettings:()=>{},favoriteSet:new Set(),favoritesLoaded:false,playlistVersion:0,libraryVersion:0,favoritesVersion:0}; window.setLibraryState = next => { state = {...state, ...next}; listeners.forEach(listener => listener()); }; const subscribe = listener => { listeners.add(listener); return () => listeners.delete(listener); }; export const useLibraryStore = selector => useSyncExternalStore(subscribe, () => selector(state));`;
          if (source.endsWith('useNavigationStore'))
            return 'export const useNavigationStore = {}; export const getCurrentPlaylistDetail = () => undefined;';
          if (source.endsWith('useSelectionStore')) return 'export const useSelectionStore = {};';
          if (source.endsWith('useOnlineMusicSettings'))
            return 'export const useOnlineMusicSettings = selector => selector({enabled:false});';
          if (source.endsWith('onlineMusicService'))
            return 'export const onlineTrackMetadata = () => {}; export const resolvePlaylistDetails = () => {};';
          if (source.endsWith('onlinePlaylistCache'))
            return 'export const loadOnlinePlaylistTracks = () => {};';
          if (source.endsWith('updatePlaylistDetails'))
            return 'export const updatePlaylistDetails = () => {};';
          if (source.endsWith('LibraryActions'))
            return `import {createElement} from 'react'; export const CollectionMenu = () => createElement('div', {'data-component':'CollectionMenu'});`;
          if (source.endsWith('useThemeStore'))
            return 'export const useThemeStore = selector => selector({artworkBackgroundEnabled:false});';
          if (source.endsWith('useContentArtworkTheme'))
            return 'export const useContentArtworkTheme = () => {};';
          if (source.endsWith('usePlaybackActions'))
            return 'export const usePlaybackActions = () => ({});';
          if (source.endsWith('mediaPath'))
            return 'export const refreshFailedOnlineCovers = () => {};';
          if (source.endsWith('.svg')) return 'export default "favorites.svg";';
          if (source.endsWith('ContentSurface'))
            return `import {createElement} from 'react'; export const ContentBackground = ({children}) => createElement('div', null, children);`;
          const name = source.slice(source.lastIndexOf('/') + 1);
          if (name === 'errorMessage') return 'export const errorMessage = () => "";';
          if (name === 'time') return 'export const formatTotalDuration = () => "";';
          if (name === 'DetailHeader')
            return `import {createElement} from 'react'; export const detailCoverClassName = ''; export const detailToolbarClearance = ''; export const DetailPlayButtons = () => null; export const DetailToolbar = ({children}) => createElement('div', null, children); export default ({menu}) => createElement('div', {'data-component':'DetailHeader'}, menu);`;
          if (name === 'useCompactNavigation')
            return 'export const useCompactNavigation = () => false;';
          if (name === 'useListSearch') return 'export const useListSearch = () => false;';
          if (name === 'CompactNavigation') return 'export const ListSearchButton = () => null;';
          if (name === 'NowPlayingToggleIcon') return 'export const ShuffleIcon = () => null;';
          if (name === 'circleButton') return `export const playButtonColors = '';`;
          if (name === 'SortMenu')
            return `import {createElement} from 'react'; export default ({onChange}) => createElement('button', {'data-sort':'', onClick:()=>onChange('title')}, 'sort');`;
          return `import {createElement} from 'react'; export default ({children,songs,src}) => createElement('div', {'data-component':${JSON.stringify(name)}, 'data-count':songs?.length, 'data-src':src}, children);`;
        },
      },
    ],
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name: 'LoadTest' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  assert.ok(bundle && 'output' in bundle);
  const chunk = bundle.output.find((item) => item.type === 'chunk');
  assert.ok(chunk?.type === 'chunk');
  writeFileSync(join(directory, 'scenario.js'), chunk.code);
  writeFileSync(
    join(directory, 'index.html'),
    '<html><body><div id="root"></div><script src="scenario.js"></script></body></html>',
  );
  writeFileSync(
    join(directory, 'main.cjs'),
    `const {app,BrowserWindow}=require('electron');
app.setPath('userData',${JSON.stringify(directory)});
app.setPath('sessionData',${JSON.stringify(directory)});
app.setPath('crashDumps',${JSON.stringify(directory)});
app.setAppLogsPath(${JSON.stringify(directory)});
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const window=new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});
  await window.loadFile(${JSON.stringify(join(directory, 'index.html'))});
  console.log(await window.webContents.executeJavaScript('runScenario()'));
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});`,
  );
  const environment = { ...process.env };
  delete environment['ELECTRON_RUN_AS_NODE'];
  const result = await promisify(execFile)(
    resolve('node_modules/electron/dist/electron.exe'),
    [join(directory, 'main.cjs')],
    { env: environment, windowsHide: true, timeout: 60000 },
  );
  assert.match(result.stdout, /use-load-ok/);
});
