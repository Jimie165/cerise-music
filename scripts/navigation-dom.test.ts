import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { build, type Plugin } from 'vite';

/** Bundles `source` with the plugin's fixtures and awaits its `window.runScenario` in Electron. */
async function runDomScenario(
  t: TestContext,
  { name, source, plugin }: { name: string; source: string; plugin: Omit<Plugin, 'name'> },
): Promise<void> {
  mkdirSync(resolve('build'), { recursive: true });
  const buildDirectory = realpathSync(resolve('build'));
  const directory = mkdtempSync(join(buildDirectory, `${name}-`));
  assert.equal(dirname(realpathSync(directory)), buildDirectory);
  assert.ok(basename(directory).startsWith(`${name}-`));
  t.after(() => {
    rmSync(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const entry = join(directory, 'scenario.js');
  writeFileSync(entry, source);
  const output = await build({
    configFile: false,
    logLevel: 'silent',
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    plugins: [{ name: `${name}-fixtures`, enforce: 'pre', ...plugin }],
    build: { write: false, minify: false, lib: { entry, formats: ['iife'], name: 'Scenario' } },
  });
  const bundle = Array.isArray(output) ? output[0] : output;
  assert.ok(bundle && 'output' in bundle);
  const chunk = bundle.output.find((item) => item.type === 'chunk');
  assert.ok(chunk?.type === 'chunk');
  writeFileSync(entry, chunk.code);
  const styles = bundle.output.flatMap((item) =>
    item.type === 'asset' && item.fileName.endsWith('.css') ? [String(item.source)] : [],
  );
  writeFileSync(
    join(directory, 'index.html'),
    `<!doctype html><html><head><style>${styles.join('\n')}</style></head><body><div id="root"></div><script src="scenario.js"></script></body></html>`,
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
  console.log(await window.webContents.executeJavaScript("runScenario().then(() => 'scenario-ok', String)"));
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});`,
  );
  const environment = { ...process.env };
  delete environment['ELECTRON_RUN_AS_NODE'];
  const result = await promisify(execFile)(
    resolve('node_modules/electron/dist/electron.exe'),
    [join(directory, 'main.cjs')],
    { env: environment, windowsHide: true, timeout: 20000 },
  );
  assert.match(result.stdout, /scenario-ok/);
}

await test('online details reopen with their last content and refresh behind it', async (t) => {
  await runDomScenario(t, {
    name: 'online-detail',
    source: `import { StrictMode, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OnlineDetailPage from ${JSON.stringify(resolve('src/renderer/src/features/online-music/OnlineDetailPage.tsx'))};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 20));
  const offline = () => Promise.reject(Error('offline'));
  const pending = () => new Promise(() => {});
  let observed = null;
  window.IntersectionObserver = class {
    constructor(callback) { this.callback = callback; }
    observe() { observed = this.callback; }
    disconnect() { if (observed === this.callback) observed = null; }
  };
  const item = id => ({id, name: id, artists: [{id: 'a', name: 'A'}], release_date: '2020', count: 1});
  const artist = (songs, more = true) => ({id: 'a', name: 'A', songs: songs.map(item), songs_has_more: more});
  const page = (ids, has_more) => ({items: ids.map(item), has_more});
  let root;
  const open = props => {
    root = createRoot(document.getElementById('root'));
    flushSync(() => root.render(createElement(StrictMode, null, createElement(OnlineDetailPage,
      {active: true, playVideo: false, target: {provider: 'qq', id: 'a', name: 'A'}, ...props}))));
  };
  const close = () => flushSync(() => root.unmount());
  const cards = () => [...document.querySelectorAll('.album-grid [data-id]')].map(card => card.dataset.id).join();
  const songs = () => document.querySelector('[data-songs]')?.dataset.songs;
  const loading = () => !!document.querySelector('[data-component="LoadingRing"]');
  const failed = () => !!document.querySelector('[role="alert"]');

  const requested = [];
  window.service = {
    artist: () => Promise.resolve(artist(['s1', 's2'])),
    artistAlbums: (_provider, _id, number) => {
      requested.push(number);
      return Promise.resolve(number === 1 ? page(['1', '2'], true) : page([String(number + 1)], number < 3));
    },
    artistSongs: (_provider, _id, number) => Promise.resolve(page(['s' + (number + 1)], true)),
    album: () => Promise.resolve({album: item('x'), tracks: [item('t1')]}),
  };
  const albums = {kind: 'artist', section: 'albums'};
  open(albums);
  check(loading(), 'a first visit shows that it is loading');
  await settle();
  observed([{isIntersecting: true}]);
  await settle();
  check(cards() === '1,2,3', 'the next page is appended: ' + cards());
  close();

  const { service } = window;
  window.service = {...service, artist: pending, artistAlbums: pending};
  open(albums);
  check(cards() === '1,2,3' && !loading(), 'every loaded page is back in the first render');
  close();

  window.service = {...service, artist: offline, artistAlbums: offline};
  open(albums);
  await settle();
  check(cards() === '1,2,3' && !failed(), 'a failed refresh keeps the content');
  close();

  window.service = {...service, artistAlbums: (provider, id, number) =>
    number === 1 ? Promise.resolve(page(['new', '1', '2'], true)) : service.artistAlbums(provider, id, number)};
  open(albums);
  await settle();
  check(cards() === 'new,1,2,3', 'a refresh adds releases without dropping later pages: ' + cards());
  requested.length = 0;
  observed([{isIntersecting: true}]);
  await settle();
  check(cards() === 'new,1,2,3,4' && new Set(requested).size === 1 && requested[0] === 3,
    'paging continues after the restored pages: ' + requested);
  check(!observed, 'the last page ends paging');
  close();

  window.service = service;
  const ranking = {kind: 'artist', section: 'songs', initialArtist: artist(['s1', 's2'])};
  open(ranking);
  await settle();
  document.querySelector('[data-more]').click();
  await settle();
  check(songs() === 's1,s2,s3', 'the ranking loads its next page: ' + songs());
  close();
  open(ranking);
  check(songs() === 's1,s2,s3', 'the ranking keeps its loaded pages: ' + songs());
  document.querySelector('[data-more]').click();
  await settle();
  check(songs() === 's1,s2,s3,s4', 'the ranking continues after them: ' + songs());
  close();

  const album = {kind: 'album', target: {provider: 'qq', id: 'x', name: 'x'}};
  window.service = {...service, album: offline};
  open(album);
  await settle();
  check(failed(), 'a first visit still reports its failure');
  window.service = service;
  document.querySelector('[role="alert"] button').click();
  await settle();
  check(songs() === 't1' && !failed(), 'retrying loads the album');
  close();
  window.service = {...service, album: offline};
  open(album);
  check(songs() === 't1' && !loading(), 'an album reopens with its tracks');
  await settle();
  check(songs() === 't1' && !failed(), 'an album stays readable offline');
  close();
};`,
    plugin: {
      resolveId(source) {
        if (source === '@/features/online-music/onlineDetailCache')
          return resolve('src/renderer/src', source.slice(2) + '.ts');
        if (source.startsWith('@/') || source === 'react-hot-toast')
          return '\0fixture:' + source.replace(/\.css$/, '-css');
      },
      load(id) {
        if (!id.startsWith('\0fixture:')) return;
        const name = id.slice(id.lastIndexOf('/') + 1);
        const component = `import {createElement} from 'react'; const fixture = ({children, songs, onEndReached}) => createElement('div', {'data-component':${JSON.stringify(name)}, 'data-songs':songs?.map(song => song.id).join()}, children, onEndReached && createElement('button', {'data-more':'', onClick:onEndReached})); export default fixture;`;
        if (id.endsWith('react-hot-toast')) return 'export const toast = {};';
        if (id.endsWith('-css')) return '';
        if (name === 'NowPlayingToggleIcon') return 'export const ShuffleIcon = () => null;';
        if (name === 'usePlaybackActions') return 'export const usePlaybackActions = () => ({});';
        if (name === 'useContentArtworkTheme')
          return 'export const useContentArtworkTheme = () => {};';
        if (name === 'useNavigationStore') return 'export const useNavigationStore = {};';
        if (name === 'songSort') return 'export const sortAlbumSongs = (songs) => songs;';
        if (name === 'recentCollections') return 'export const artistRecentItem = () => {};';
        if (name === 'onlineNavigation')
          return 'export const openOnlineAlbum = () => {}; export const openOnlineArtistCollection = () => {};';
        if (name === 'onlineMusicService')
          return `export const fetchAllArtistSongs = () => {}; export const onlineTrackMetadata = (track) => ({...track, duration: 1}); export const onlineMusicService = Object.fromEntries(['artist','album','artistAlbums','artistSongs'].map(name => [name, (...args) => window.service[name](...args)]));`;
        if (name === 'OnlineAlbumCard')
          return `import {createElement} from 'react'; export default ({album}) => createElement('i', {'data-id': album.id}); export const OnlineAlbumCover = () => null;`;
        if (name === 'MoreByArtistShelf')
          return component + ' export const MORE_BY_ARTIST_LIMIT = 10;';
        if (name === 'OnlineSongCollection')
          return component + ' export const OnlineCollectionHeader = () => null;';
        return component;
      },
    },
  });
});

const component = (name: string) =>
  JSON.stringify(resolve(`src/renderer/src/components/${name}.tsx`));

await test('horizontal shelves return to their position together with their page', async (t) => {
  await runDomScenario(t, {
    name: 'horizontal-shelf',
    source: `import { StrictMode, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ScrollArea from ${component('common/ScrollArea')};
import HorizontalShelf from ${component('common/HorizontalShelf')};
import RetainedMediaPage from ${component('layout/RetainedMediaPage')};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 80) => new Promise(resolve => setTimeout(resolve, time));
  const container = document.getElementById('root');
  container.style.cssText = 'width:800px;height:500px;position:relative';
  let root = createRoot(container);
  const render = element => flushSync(() => root.render(createElement(StrictMode, null, element)));
  const close = () => { flushSync(() => root.unmount()); root = createRoot(container); };
  const shelf = (label, count, className = '') => createElement(HorizontalShelf, {key: label + className, label, className},
    Array.from({length: count}, (_, index) => createElement('div', {key: index, style: {height: 100}}, index)));
  const page = (key, ...shelves) => createElement('div', {style: {padding: '0 40px'}},
    createElement(ScrollArea, {navigationScrollKey: key}, ...shelves));
  const viewport = (index = 0) => document.querySelectorAll('.horizontal-shelf-viewport')[index];
  const left = index => Math.round(viewport(index).scrollLeft);
  const scroll = async (value, index) => {
    viewport(index).scrollTo({left: value, behavior: 'instant'});
    await settle();
    return left(index);
  };

  const pair = () => page(1, shelf('A', 20), shelf('B', 20), shelf('A', 20, 'song-shelf'));
  render(pair());
  await settle();
  const first = await scroll(672);
  const third = await scroll(400, 2);
  check(first > 0 && third > 0 && third !== first, 'shelves scroll: ' + [first, third]);
  close();
  render(pair());
  check(left() === first && left(1) === 0 && left(2) === third, 'each shelf returns in the first layout: ' + [left(), left(1), left(2)]);
  await settle();
  check(left() === first, 'measuring the shelf keeps the restored position: ' + left());

  const end = await scroll(100000);
  for (let visit = 0; visit < 3; visit++) {
    close();
    render(pair());
    await settle();
    check(left() === end, 'the end of a shelf stays its end: ' + [left(), end]);
  }

  close();
  render(page(2, shelf('A', 20)));
  await settle();
  check(left() === 0, 'another visit of the page starts at the beginning');
  close();
  render(page(1, shelf('A', 0)));
  await settle();
  render(page(1, shelf('A', 20)));
  await settle();
  check(left() === end, 'items arriving later are restored: ' + left());

  close();
  const retained = (active, scrollKey) => createElement(RetainedMediaPage, {active, scrollKey}, shelf('Home', 20));
  render(retained(true, 3));
  await settle();
  const home = await scroll(672);
  render(retained(false));
  await settle(500);
  check(viewport().clientWidth === 0, 'a retained page is hidden');
  render(retained(true, 3));
  check(left() === home, 'a retained page keeps its shelves: ' + left());
  await settle(500);
  check(left() === home, 'and still does once shown: ' + left());
  render(retained(true, 4));
  await settle();
  check(left() === 0, 'starting the page over starts its shelves over');
};`,
    plugin: {
      resolveId(source) {
        if (source === 'framer-motion' || !source.startsWith('@/')) return;
        const path = source.slice(2);
        if (
          /ShelfArrow|OverlayScrollbar$|DetailScrollHeader|shelfContextMenus|useThemeStore/.test(
            path,
          )
        )
          return '\0fixture:' + path;
        if (path.endsWith('.css')) return resolve('src/renderer/src', path);
        const component = path.startsWith('components/') && /\/[A-Z]/.test(path);
        return resolve('src/renderer/src', path + (component ? '.tsx' : '.ts'));
      },
      load(id) {
        if (!id.startsWith('\0fixture:')) return;
        if (id.endsWith('shelfContextMenus')) return 'export const shelfContextMenus = new Map();';
        if (id.endsWith('useThemeStore'))
          return 'export const useThemeStore = { getState: () => ({ keepScrollPosition: true }) };';
        return 'export default () => null;';
      },
    },
  });
});

await test('covers shown before render at once when their page reopens', async (t) => {
  await runDomScenario(t, {
    name: 'covers',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import CoverImage from ${component('common/CoverImage')};
import PlaylistCoverCollage from ${component('common/PlaylistCoverCollage')};
import OnlineMusicCover from ${JSON.stringify(resolve('src/renderer/src/features/online-music/OnlineMusicCover.tsx'))};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 80) => new Promise(resolve => setTimeout(resolve, time));
  const pixel = color => { const canvas = document.createElement('canvas'); canvas.width = canvas.height = 8;
    const context = canvas.getContext('2d'); context.fillStyle = color; context.fillRect(0, 0, 8, 8); return canvas.toDataURL(); };
  const urls = Object.fromEntries(['a', 'b', 'c', 'd'].map((name, index) => [name, pixel('rgb(' + index * 40 + ',0,0)')]));
  let lookups = 0;
  let resourceUrl = path => { lookups++; return new Promise(done => setTimeout(() => done(urls[path]), 10)); };
  window.cerise = {local: {resourceUrl: (...args) => resourceUrl(...args)}, online: {}};
  let sampled = 0;
  const paths = ['a', 'b', 'c', 'd'];
  const page = () => createElement('div', {style: {width: 200}},
    createElement(CoverImage, {src: 'a', onImageLoad: () => sampled++}),
    createElement(PlaylistCoverCollage, {songs: [], coverPaths: paths}),
    createElement(OnlineMusicCover, {path: 'b', provider: 'qq', playlistId: '1', className: 'h-10'}));
  let root;
  const open = () => { root = createRoot(document.getElementById('root')); flushSync(() => root.render(page())); };
  const images = () => [...document.querySelectorAll('img')].map(image => image.src);
  const expected = [urls.a, urls.a, urls.b, urls.c, urls.d, urls.b].join();

  open();
  check(images().length === 0, 'nothing is known on a first visit');
  await settle();
  check(images().join() === expected && sampled === 1, 'the first visit loads every cover');
  flushSync(() => root.unmount());

  const before = lookups;
  open();
  check(images().join() === expected, 'every cover is in the first render: ' + images().length);
  check(document.querySelector('img:last-of-type.opacity-100'), 'a known cover does not fade in again');
  await settle();
  check(lookups > before && images().join() === expected, 'the covers are still checked');
  check(sampled === 2, 'a known cover still reports its image: ' + sampled);
  flushSync(() => root.unmount());

  urls.a = pixel('rgb(0,200,0)');
  open();
  await settle();
  check(images()[0] === urls.a && images()[1] === urls.a, 'a changed cover replaces the known one');
  flushSync(() => root.unmount());

  resourceUrl = () => Promise.resolve(null);
  open();
  await settle();
  check(!document.querySelector('[data-cover-image]'), 'a cover that is gone ends as the placeholder');
  flushSync(() => root.unmount());
};`,
    plugin: {
      resolveId(source) {
        if (source.startsWith('@shared/')) return resolve('src/shared', source.slice(8) + '.ts');
        if (!source.startsWith('@/')) return;
        const path = source.slice(2);
        return /utils\/mediaPath|useOnlineCoverRetry/.test(path)
          ? resolve('src/renderer/src', path + '.ts')
          : '\0fixture:' + path;
      },
      load(id) {
        if (!id.startsWith('\0fixture:')) return;
        const name = id.slice(id.lastIndexOf('/') + 1);
        if (name === 'artworkThemeContexts')
          return `import {createContext} from 'react'; export const ArtworkColorCacheContext = createContext(null);`;
        if (name === 'onlineMusicService')
          return 'export const onlineMusicService = {tracks: () => Promise.resolve({items: []})};';
        return `export const ${name} = (selector) => selector({libraryVersion: 0, artworkBackgroundEnabled: false});`;
      },
    },
  });
});
