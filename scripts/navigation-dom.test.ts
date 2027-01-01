import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync, rmSync, realpathSync } from 'node:fs';
import { resolve, join, dirname, basename } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import tailwindcss from '@tailwindcss/vite';
import { build, type Plugin } from 'vite';

/** Bundles `source` with the plugin's fixtures and awaits its `window.runScenario` in Electron. */
async function runDomScenario(
  t: TestContext,
  {
    name,
    source,
    plugin,
    styled = false,
  }: {
    name: string;
    source: string;
    plugin: Omit<Plugin, 'name'>;
    /** Builds the application's stylesheet, for scenarios that import it. */
    styled?: boolean;
  },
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
    root: resolve('src/renderer'),
    define: { 'process.env.NODE_ENV': JSON.stringify('development') },
    plugins: [
      { name: `${name}-fixtures`, enforce: 'pre', ...plugin },
      ...(styled ? [tailwindcss()] : []),
    ],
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
    `<!doctype html><html><head><meta charset="utf-8"><style>${styles.join('\n')}</style></head><body><div id="root"></div><script src="scenario.js"></script></body></html>`,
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
  window.webContents.debugger.attach();
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled',{enabled:true});
  console.log(await window.webContents.executeJavaScript("runScenario().then(() => 'scenario-ok', String)"));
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
        if (name === 'errorMessage') return 'export const errorMessage = (error) => error.message;';
        if (name === 'time') return 'export const releaseTime = () => NaN;';
        if (name === 'LibraryActions')
          return 'export const CollectionMenu = () => null; export const LibraryButton = () => null;';
        if (name === 'addSongsToLibrary') return 'export const useSongLibraryAction = () => ({});';
        if (name === 'onlineAlbumSizes') return 'export const refreshOnlineAlbumSize = () => {};';
        if (name === 'usePlaybackActions') return 'export const usePlaybackActions = () => ({});';
        if (name === 'useContentArtworkTheme')
          return 'export const useContentArtworkTheme = () => {};';
        if (name === 'useNavigationStore') return 'export const useNavigationStore = {};';
        if (name === 'songSort') return 'export const sortAlbumSongs = (songs) => songs;';
        if (name === 'recentCollections') return 'export const artistRecentItem = () => {};';
        if (name === 'onlineNavigation')
          return 'export const openOnlineAlbum = () => {}; export const openOnlineArtistCollection = () => {}; export const openOnlineDetail = () => {};';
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

  close();
  render(page(1, createElement('div', {style: {height: 5000}}),
    createElement('div', {className: 'nearby-shelf', style: {'--shelf-height': '116px'}}, shelf('A', 20))));
  await settle(200);
  const section = viewport().parentElement;
  check(!viewport().checkVisibility({contentVisibilityAuto: true}), 'a distant shelf skips card layout');
  check(section.offsetHeight === 116, 'a skipped shelf reserves its height: ' + section.offsetHeight);
  section.scrollIntoView();
  await settle(200);
  check(viewport().checkVisibility({contentVisibilityAuto: true}), 'the shelf renders on approach');
  check(left() === end, 'a skipped shelf restores its horizontal position when shown: ' + left());

  close();
  container.style.width = '100%';
  // A detail opened without a source cover slides in from the right edge of the window.
  const sliding = x => createElement('div', {style: {transform: 'translateX(' + x + ')'}}, page(5, shelf('A', 20)));
  render(sliding('100%'));
  await settle();
  render(sliding('0%'));
  await settle();
  const right = selector => document.querySelector(selector).getBoundingClientRect().right;
  const gap = right('[data-scroll-viewport]') - right('.horizontal-shelf-next');
  check(Math.round(gap) === 6, 'the next arrow of a page that slid in is at its right edge: ' + gap);
};`,
    plugin: {
      resolveId(source) {
        if (source === 'framer-motion' || !source.startsWith('@/')) return;
        const path = source.slice(2);
        if (/OverlayScrollbar$|DetailScrollHeader|shelfContextMenus|useThemeStore/.test(path))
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
import ${JSON.stringify(resolve('src/renderer/src/features/online-music/OnlineRecommendations.css'))};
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
  check(document.querySelector('img[data-cover-loaded]'), 'loaded covers are ready for transitions');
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
  check(document.querySelector('img[data-cover-loaded]')?.src === urls.a, 'the new cover is ready');
  flushSync(() => root.unmount());

  resourceUrl = () => Promise.resolve(null);
  open();
  await settle();
  check(!document.querySelector('[data-cover-image]'), 'a cover that is gone ends as the placeholder');
  flushSync(() => root.unmount());

  const requests = [];
  resourceUrl = async path => { requests.push(path); return urls.a; };
  // As on the page, content-visibility clips the shelf at the edge of its section.
  const shelf = (name, count) => createElement('div', {style: {width: 400, contentVisibility: 'auto'}},
    createElement('div', {className: 'horizontal-shelf-viewport', style: {display: 'flex', overflowX: 'auto'}},
      Array.from({length: count}, (_, i) => createElement('div',
        {key: i, 'data-shelf-cover': '', style: {flex: '0 0 200px', height: 100}},
        createElement(CoverImage, {src: name + '-' + i})))));
  root = createRoot(document.getElementById('root'));
  flushSync(() => root.render(createElement('div', {className: 'online-recommendations',
    style: {height: 200, overflowY: 'auto', display: 'block'}},
    shelf('top', 12), createElement('div', {style: {height: 2000}}), shelf('bottom', 3))));
  await settle(160);
  check(requests.length === 12 && requests.includes('top-11'),
    'a shelf in view loads as a whole, before it is paged: ' + requests);
  const waiting = document.querySelectorAll('.horizontal-shelf-viewport')[1];
  check(waiting.querySelector('[data-cover-pending]') && getComputedStyle(
    waiting.querySelector('.cover-shimmer'), '::after').animationName === 'none', 'deferred covers stay still');
  const pageScroller = document.querySelector('.online-recommendations');
  pageScroller.scrollTop = pageScroller.scrollHeight;
  await settle(160);
  check(requests.length === 15 && requests.includes('bottom-2'), 'vertical scrolling loads the destination');
  pageScroller.scrollTop = 0;
  await settle(160);
  check(requests.length === 15, 'returning reuses loaded covers');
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
        if (id.endsWith('i18n/index')) return 'export default {t: (key) => key};';
        if (name === 'onlineMusicService')
          return 'export const onlineMusicService = {tracks: () => Promise.resolve({items: []})};';
        return `export const ${name} = (selector) => selector({libraryVersion: 0, artworkBackgroundEnabled: false});`;
      },
    },
  });
});

// Resolves the application's own aliases, for scenarios that run on real modules.
const resolveSourceAlias = (source: string): string | null => {
  if (source.startsWith('@/'))
    return (
      ['.tsx', '.ts', '']
        .map((extension) => resolve('src/renderer/src', source.slice(2) + extension))
        .find((path) => existsSync(path)) ?? null
    );
  return source.startsWith('@shared/') ? resolve('src/shared', source.slice(8) + '.ts') : null;
};
const sourceAliases: Plugin = { name: 'source-aliases', resolveId: resolveSourceAlias };

await test('portraits waiting for an artwork color always receive it', async (t) => {
  await runDomScenario(t, {
    name: 'artwork-color',
    source: `import { ArtworkColorCache } from '@/utils/artworkColorCache';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const idle = new Map();
  let id = 0;
  window.requestIdleCallback = (task) => { idle.set(++id, task); return id; };
  window.cancelIdleCallback = (task) => idle.delete(task);
  const flush = () => { const tasks = [...idle.values()]; idle.clear(); tasks.forEach((task) => task()); };
  let worker;
  window.Worker = class {
    jobs = [];
    constructor() { worker = this; }
    postMessage(job) { this.jobs.push(job); }
    terminate() {}
    reply() { for (const {path, version} of this.jobs.splice(0)) this.onmessage({data: {path, version, color: version}}); }
  };
  const image = new Image();
  image.src = document.createElement('canvas').toDataURL();
  await image.decode();
  const scenario = (run) => {
    const cache = new ArtworkColorCache();
    const received = [];
    run(cache, (name) => (color) => received.push(name + color));
    return received.join();
  };
  const finish = () => { flush(); worker.reply(); };

  const shared = scenario((cache, on) => {
    cache.prime('p', 1, image, on('a'));
    cache.prime('p', 1, image, on('b'));
    finish();
  });
  check(shared === 'a1,b1', 'portraits share one sample: ' + shared);
  const speculative = scenario((cache, on) => {
    cache.prime('p', 1, image, on('a'));
    cache.prime('p', 2, image);
    finish();
  });
  check(speculative === 'a1', 'speculative sampling leaves the portrait its color: ' + speculative);
  const newer = scenario((cache, on) => {
    cache.prime('p', 1, image, on('a'));
    flush();
    cache.prime('p', 2, image, on('b'));
    finish();
  });
  check(newer === 'a2,b2', 'a newer library version serves both portraits: ' + newer);
  const written = scenario((cache, on) => {
    cache.prime('p', 1, image, on('a'));
    cache.write('p', 2, 7);
  });
  check(written === 'a7', 'a color sampled elsewhere reaches the portrait: ' + written);
  const left = scenario((cache, on) => {
    cache.prime('p', 1, image, on('a'))();
    finish();
  });
  check(left === '', 'a portrait that left is not notified: ' + left);
};`,
    plugin: {
      resolveId: resolveSourceAlias,
      transform: (code, id) =>
        id.endsWith('artworkColorCache.ts')
          ? code.replaceAll("new URL('./artworkColor.worker.ts', import.meta.url)", "'color'")
          : null,
    },
  });
});

await test('changing pages neither measures the player title nor restyles the page', async (t) => {
  await runDomScenario(t, {
    name: 'page-change',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OverflowMarquee from ${component('common/OverflowMarquee')};
import RetainedMediaPage from ${component('layout/RetainedMediaPage')};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 60));
  let reads = 0;
  const { get } = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollWidth');
  Object.defineProperty(Element.prototype, 'scrollWidth', { get() { reads++; return get.call(this); } });
  const computed = window.getComputedStyle;
  window.getComputedStyle = (...args) => { reads++; return computed(...args); };

  // The utility classes that size the marquee's hidden measuring copy to its content.
  document.head.append(Object.assign(document.createElement('style'), {textContent:
    '.absolute { position: absolute } .w-max { width: max-content } .overflow-hidden { overflow: hidden }'}));
  const root = createRoot(document.getElementById('root'));
  const render = (active, title, song = 'a') => flushSync(() => root.render(createElement('div', null,
    createElement('div', {style: {width: 200}}, createElement(OverflowMarquee, {resetToken: song},
      createElement('span', {style: {whiteSpace: 'nowrap'}}, title))),
    createElement(RetainedMediaPage, {active, scrollKey: 1}, 'page'))));
  const masked = () => !!document.querySelector('[style*="mask-image"]');
  const long = 'long title '.repeat(20);

  render(true, 'title');
  await settle();
  check(!masked(), 'a short title fits');
  reads = 0;
  render(false, 'title');
  check(reads === 0, 'leaving a page reads no layout or style while committing: ' + reads);
  const page = document.querySelector('[data-retained-media-page]');
  check(page.inert, 'the page takes no input as soon as it is left');
  await settle();
  check(!page.style.pointerEvents, 'the page does not pass pointer-events on to its content');
  render(false, long);
  await settle();
  check(masked(), 'a title that changes within the song is still measured');
  render(false, 'title', 'b');
  check(!masked(), 'another song is measured at once');
};`,
    plugin: sourceAliases,
  });
});

await test('a detail starts its entry animation only once its content has mounted', async (t) => {
  await runDomScenario(t, {
    name: 'detail-entry',
    source: `import { createElement, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ArtworkThemeLayer from ${component('layout/ArtworkThemeLayer')};

const block = ms => { const end = performance.now() + ms; while (performance.now() < end); };
// Mounts its rows a frame after the page, as a virtual list does.
function SlowList() {
  useEffect(() => { const frame = requestAnimationFrame(() => block(120)); return () => cancelAnimationFrame(frame); }, []);
  return null;
}

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const frame = () => new Promise(requestAnimationFrame);
  const root = createRoot(document.getElementById('root'));
  flushSync(() => root.render(createElement(ArtworkThemeLayer, {
    initial: {opacity: 0}, animate: {opacity: 1}, transition: {duration: 0.4, ease: 'linear'}, className: 'layer',
  }, createElement(SlowList))));
  const layer = document.querySelector('.layer');
  await frame();
  const seen = [];
  for (let start = performance.now(); performance.now() - start < 1500 && !(seen.at(-1) >= 1); await frame())
    seen.push(Number(getComputedStyle(layer).opacity));
  check(seen.at(-1) === 1, 'the page finishes entering: ' + seen.at(-1));
  // Motion renders a mounting opacity of 0 as 0.001.
  check(seen[0] <= 0.001, 'nothing is skipped while the content mounts: ' + seen[0]);
  check(seen.some(value => value > 0 && value < 0.25), 'the start of the animation is shown: ' + seen.slice(0, 8));
};`,
    plugin: sourceAliases,
  });
});

await test('a page covered by a detail does not show through while the detail leaves', async (t) => {
  await runDomScenario(t, {
    name: 'covered-exit',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import RetainedMediaPage from ${component('layout/RetainedMediaPage')};
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const frame = () => new Promise(requestAnimationFrame);
  const root = createRoot(document.getElementById('root'));
  let exited = 0;
  const render = (active) => flushSync(() => root.render(createElement(RetainedMediaPage,
    {active, scrollKey: 1, onExitComplete: () => { exited++; }}, 'page')));
  const page = () => document.querySelector('[data-retained-media-page]');
  const settle = () => new Promise(resolve => setTimeout(resolve, 400));
  const leave = async () => {
    exited = 0;
    const start = performance.now(), seen = [];
    flushSync(() => { useNavigationStore.setState({hasOverlay: false}); render(false); });
    await frame(); await frame();
    while (!exited && performance.now() - start < 1500) { seen.push(Number(getComputedStyle(page()).opacity)); await frame(); }
    check(exited === 1, 'the next page is let in');
    return {seen, duration: performance.now() - start};
  };

  render(true);
  await settle();
  const plain = await leave();
  check(plain.seen.some(value => value > 0.05 && value < 0.95), 'an uncovered page fades out: ' + plain.seen);

  render(true);
  useNavigationStore.setState({hasOverlay: true});
  await settle();
  check(getComputedStyle(page()).opacity === '1', 'a covered page stays in place while it is active');
  const covered = await leave();
  check(covered.seen.every(value => value === 0), 'a covered page is gone at once: ' + covered.seen);
  check(covered.duration > 150, 'the next page still waits for the detail to fade out: ' + covered.duration);
};`,
    plugin: sourceAliases,
  });
});

await test('a retained page resumes behind the previous one and only then fades in', async (t) => {
  await runDomScenario(t, {
    name: 'page-resume',
    source: `import { createElement, useLayoutEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import RetainedMediaPage from ${component('layout/RetainedMediaPage')};
import { useThemeStore } from '@/store/useThemeStore';

// Resuming a hidden page runs its layout effects again, as a page full of shelves does.
let resumes = 0;
function SlowPage() {
  useLayoutEffect(() => { resumes++; const end = performance.now() + 120; while (performance.now() < end); }, []);
  return 'page';
}

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const frame = () => new Promise(requestAnimationFrame);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const root = createRoot(document.getElementById('root'));
  let exited = 0;
  const render = (state) => flushSync(() => root.render(createElement(RetainedMediaPage, {
    active: state === 'active', upcoming: state === 'upcoming', scrollKey: 1, onExitComplete: () => { exited++; },
  }, createElement(SlowPage))));
  const style = () => getComputedStyle(document.querySelector('[data-retained-media-page]'));
  const opacity = () => Number(style().opacity);
  // How far the page is moved at each frame in which it is seen.
  const shifts = [];
  const sample = () => {
    if (opacity() > 0) shifts.push(Math.abs(new DOMMatrix(style().transform).m42));
    return opacity();
  };
  const enter = async () => {
    const seen = [];
    for (const start = performance.now(); performance.now() - start < 1500 && !(seen.at(-1) >= 1); await frame()) seen.push(sample());
    return seen;
  };
  const leave = async () => {
    const seen = [];
    for (const start = performance.now(); performance.now() - start < 500; await frame()) seen.push(sample());
    return seen;
  };

  render('active');
  await wait(500);
  render('hidden');
  await wait(500);
  check(exited === 1, 'the page left: ' + exited);

  resumes = 0;
  render('upcoming');
  await wait(400);
  check(resumes > 0, 'the page resumes while the previous one leaves');
  check(opacity() === 0, 'it is not seen yet');
  const before = resumes;
  render('active');
  const seen = await enter();
  check(resumes === before, 'its content does not resume again when it is shown');
  check(seen.at(-1) === 1 && seen.filter(value => value > 0 && value < 1).length > 3, 'it fades in: ' + seen);

  render('hidden');
  await wait(500);
  render('active');
  const direct = await enter();
  check(direct.some(value => value > 0 && value < 0.4), 'a slow resume does not skip the start: ' + direct);

  render('hidden');
  await wait(500);
  exited = 0;
  render('active');
  render('hidden');
  await wait(600);
  check(exited === 1, 'leaving before the entry has started still lets the next page in: ' + exited);

  check(Math.max(...shifts) > 1, 'pages move while they fade: ' + shifts);
  useThemeStore.getState().setReducedMotionMode('on');
  shifts.length = 0;
  render('active');
  const faded = await enter();
  check(faded.filter(value => value > 0 && value < 1).length > 3, 'reduced motion still fades pages in: ' + faded);
  exited = 0;
  render('hidden');
  const left = await leave();
  check(left.filter(value => value > 0 && value < 1).length > 3 && exited === 1, 'and out: ' + left);
  check(Math.max(...shifts) === 0, 'reduced motion keeps pages in place: ' + shifts);
  exited = 0;
  render('active');
  render('hidden');
  await wait(600);
  check(exited === 1, 'leaving early also completes with reduced motion: ' + exited);
};`,
    plugin: sourceAliases,
  });
});

async function runDetailRestore(t: TestContext, scenario: string, reducedMotion = false) {
  await runDomScenario(t, {
    name: 'restored-detail',
    source: `import { createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import RetainedMediaPage from ${component('layout/RetainedMediaPage')};
import GlobalDetailStack from ${component('layout/GlobalDetailStack')};
import { PlaylistDetailOverlay } from '@/features/playlists/PlaylistsRoot';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useThemeStore } from '@/store/useThemeStore';

// The page bookkeeping of App.
function Host() {
  const currentPage = useNavigationStore(state => state.currentPage);
  const [displayedPage, setDisplayedPage] = useState(currentPage);
  const page = id => createElement(RetainedMediaPage, {
    key: id, active: currentPage === id && displayedPage === id,
    upcoming: currentPage === id && displayedPage !== id, scrollKey: 1,
    onExitComplete: () => setDisplayedPage(useNavigationStore.getState().currentPage),
  }, id);
  const pageEntered = currentPage === displayedPage;
  return createElement('div', null, page('home'), page('playlists'), page('library'),
    createElement(PlaylistDetailOverlay, {isVisible: true, pageEntered}),
    createElement(GlobalDetailStack, {suspendAlbumVideo: false, pageEntered}));
}

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const frame = () => new Promise(requestAnimationFrame);
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const store = useNavigationStore.getState();
  const opacity = element => element ? Number(getComputedStyle(element).opacity) : 0;
  const layer = name => opacity(document.querySelector('[data-stub="' + name + '"]')?.closest('.absolute.inset-0.overflow-hidden'));
  const page = index => opacity(document.querySelectorAll('[data-retained-media-page]')[index]);
  const backdrop = () => opacity(document.querySelector('[data-detail-backdrop]'));
  // How much of what lies under the detail, and of the page being left, is seen at each frame.
  const open = async (navigate, block = 0) => {
    const seen = [];
    navigate();
    const busy = performance.now() + 320;
    (function work() {
      for (const end = performance.now() + block; performance.now() < end; );
      if (performance.now() < busy) requestAnimationFrame(work);
    })();
    for (const start = performance.now(); performance.now() - start < 1100; await frame())
      seen.push({
        detail: layer('PersonalDetail'),
        playlist: layer('PlaylistDetail') * (1 - layer('PersonalDetail')) * (1 - backdrop()),
        home: page(0) * layer('PersonalDetail'),
      });
    return seen;
  };
  const most = (seen, key) => Math.max(...seen.map(value => value[key]));
  const detail = name => ({type: 'personal_grid', data: {id: name, name}});
  const playlist = (id) => store.openPlaylistDetail({id, name: 'p' + id, root: true}, true);

  useThemeStore.setState({keepScrollPosition: true, reducedMotion: ${reducedMotion}});
  store.navigate('home', undefined, undefined, true);
  createRoot(document.getElementById('root')).render(createElement(Host));
  await wait(300);
${scenario}
};`,
    plugin: {
      resolveId(source) {
        // The layers are under test here, not what they show.
        if (
          /^@\/(features\/.*(ArtistAlbums|Detail|DetailView|Page|Results|PlaylistList)|hooks\/playback\/usePlaybackActions)$/.test(
            source,
          )
        )
          return `\0stub:${source.split('/').at(-1)}`;
        return (sourceAliases.resolveId as (source: string) => string | null)(source);
      },
      load(id) {
        if (id === '\0stub:usePlaybackActions')
          return 'export const usePlaybackActions = () => ({});';
        if (!id.startsWith('\0stub:')) return null;
        return `import { createElement } from 'react';
export default () => createElement('div', {'data-stub': ${JSON.stringify(id.slice(6))}});`;
      },
    },
  });
}

await test('returning to a detail never shows the page under it', async (t) => {
  await runDetailRestore(
    t,
    `
  playlist(1);
  await wait(900);
  check(layer('PlaylistDetail') === 1, 'the playlist is open');
  store.push(detail('a'));
  await wait(900);
  check(layer('PersonalDetail') === 1, 'the detail is open');

  // A page as large as home keeps the main thread busy while it is left.
  for (const block of [0, 60]) {
    store.navigate('home', undefined, undefined, true);
    await wait(900);
    check(layer('PersonalDetail') === 0 && page(0) === 1, 'home is shown');
    const seen = await open(() => playlist(1), block);
    check(seen.at(-1).detail === 1, 'the detail is back');
    check(layer('PlaylistDetail') === 1, 'the playlist is back under it');
    check(seen.filter(value => value.detail > 0 && value.detail < 1).length > 3, 'the detail fades in');
    check(most(seen, 'playlist') < 0.01, 'the playlist under it is seen: ' + most(seen, 'playlist') + ' after ' + block);
    check(most(seen, 'home') < 0.01, 'the detail enters before home has left: ' + most(seen, 'home') + ' after ' + block);
  }

  // Going back still reveals the playlist at once.
  useNavigationStore.getState().goBack();
  await wait(100);
  check(!document.querySelector('[data-detail-backdrop]') && layer('PlaylistDetail') === 1, 'going back reveals the playlist');
  await wait(900);
  check(!document.querySelector('[data-stub="PersonalDetail"]'), 'the detail is closed');

  // Coming from a deeper stack is no return from it either.
  store.push(detail('a'));
  await wait(900);
  store.navigate('home', undefined, undefined, true);
  await wait(900);
  store.push(detail('b'));
  await wait(900);
  store.push(detail('c'));
  await wait(900);
  const deeper = await open(() => playlist(1));
  check(deeper.at(-1).detail === 1 && document.querySelectorAll('[data-stub="PersonalDetail"]').length === 1, 'only the saved detail is back');
`,
  );
});

await test('with reduced motion a detail still returns only after the page before it has left', async (t) => {
  await runDetailRestore(
    t,
    `
  playlist(1);
  await wait(900);
  store.push(detail('a'));
  await wait(900);
  store.navigate('home', undefined, undefined, true);
  await wait(900);
  const seen = await open(() => playlist(1));
  check(seen.filter(value => value.detail > 0 && value.detail < 1).length > 3, 'the detail fades in');
  check(most(seen, 'home') < 0.01 && most(seen, 'playlist') < 0.01, 'nothing under it is seen: ' + most(seen, 'home') + ' ' + most(seen, 'playlist'));

  // Leaving a covered page takes as long as the detail above it.
  const left = [];
  store.navigate('home', undefined, undefined, true);
  for (const start = performance.now(); performance.now() - start < 900; await frame())
    left.push(Math.min(page(0), layer('PersonalDetail')));
  check(page(0) === 1 && Math.max(...left) < 0.01, 'home waits for the detail to leave: ' + Math.max(...left));
`,
    true,
  );
});

await test('restoring album and artist details hides the shared library page', async (t) => {
  await runDetailRestore(
    t,
    `
  // Library tabs share one retained page. Switching tabs does not make that page exit.
  window.cerise = {local: {invoke: async () => []}};
  const library = tab => store.navigate('library', tab, undefined, true);
  library('albums');
  await wait(600);
  store.push({type: 'album_detail', data: {name: 'Album'}});
  await wait(500);
  library('artists');
  await wait(500);
  store.push({type: 'artist_detail', data: {name: 'Artist'}});
  await wait(500);
  const checkRestore = async (change, label, target, under) => {
    change();
    await frame();
    const seen = [];
    for (const start = performance.now(); performance.now() - start < 650; await frame()) {
      const below = Math.max(page(1), under ? layer(under) : 0);
      seen.push(below * (1 - backdrop()) * (1 - layer(target)));
    }
    check(Math.max(...seen) < 0.01, label + ' exposed the library: ' + Math.max(...seen));
    check(layer(target) === 1 && !backdrop(), label + ' finished restoring');
  };
  await checkRestore(() => library('albums'), 'albums tab', 'AlbumDetailView');
  await checkRestore(() => library('artists'), 'artists tab', 'ArtistAlbums');
  store.push({type: 'online_album_detail', data: {provider: 'qq', id: '1', name: 'Online'}});
  await wait(500);
  store.navigate('home');
  await wait(600);
  await checkRestore(() => store.goBack(), 'history', 'OnlineDetailPage', 'ArtistAlbums');
  store.goBack();
  await wait(550);
  check(layer('ArtistAlbums') === 1 && !layer('OnlineDetailPage') && !backdrop(), 'back reveals the artist');
  store.goBack();
  await wait(550);
  check(page(1) === 1 && !layer('ArtistAlbums') && !backdrop(), 'back reveals the library');
`,
  );
});

await test('home shelves near the viewport come first and none are removed while scrolling', async (t) => {
  await runDomScenario(t, {
    name: 'near-viewport',
    source: `import { Activity, createElement, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import NearbyShelf from '@/components/common/NearbyShelf';

let mounts = 0;
// Taller than the first guess of 66px under the cover.
function Content() {
  useState(() => { mounts++; });
  return createElement('div', {'data-content': ''},
    createElement('div', {'data-shelf-cover': '', style: {height: 'var(--shelf-item-width)'}}),
    createElement('div', {style: {height: 90}}));
}
const Section = ({ id }) =>
  createElement('section', {id: 's' + id}, createElement(NearbyShelf, null, createElement(Content)));

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 120));
  const root = createRoot(document.getElementById('root'));
  let width = 40;
  const render = (mode) => flushSync(() => root.render(createElement(Activity, {mode},
    createElement('div', {'data-scroll-viewport': '', style: {height: 200, overflowY: 'auto', '--shelf-item-width': width + 'px'}},
      Array.from({length: 12}, (_, id) => createElement(Section, {key: id, id}))))));
  const shown = () => [...document.querySelectorAll('section')].filter(s => s.querySelector('[data-content]')).map(s => s.id.slice(1)).join();
  const viewport = () => document.querySelector('[data-scroll-viewport]');
  const top = id => document.getElementById(id).getBoundingClientRect().top;

  render('visible');
  check(document.querySelector('#s0 [data-content]') && document.querySelector('#s1 [data-content]'),
    'what is on screen is there in the first paint: ' + shown());
  check(document.querySelector('#s3 [data-content]'), 'the next screen is ready before the first scroll: ' + shown());
  for (let i = 1; i <= 8; i++) {
    viewport().scrollTop = i * 40;
    await settle();
  }
  check(document.querySelector('#s5 [data-content]'), 'nearby shelves follow the scroll: ' + shown());
  check(!document.querySelector('#s11 [data-content]'), 'distant shelves wait until scrolling stops: ' + shown());
  render('hidden');
  await settle();
  const partial = shown();
  // Stay hidden past the idle queue's initial delay to catch work that escaped cancellation.
  await new Promise(resolve => setTimeout(resolve, 1200));
  check(shown() === partial && !document.querySelector('#s11 [data-content]'), 'leaving cancels pending work');
  render('visible');
  viewport().scrollTop = 1200;
  await settle();
  check(document.querySelector('#s10 [data-content]'), 'scrolling immediately on return loads the destination: ' + shown());
  viewport().scrollTop = 0;
  await settle();

  // Each remaining shelf gets a separate idle callback, which may be delayed on CI.
  const all = '0,1,2,3,4,5,6,7,8,9,10,11';
  const deadline = performance.now() + 5000;
  while (shown() !== all && performance.now() < deadline) await settle();
  check(shown() === all, 'the others follow once the page has entered: ' + shown());

  viewport().scrollTop = 780;
  await settle();
  check(shown() === all && mounts === 12, 'scrolling neither removes nor creates any: ' + shown());

  const at = top('s6');
  const first = document.querySelector('#s0 [data-content]');
  for (let visit = 0; visit < 3; visit++) {
    render('hidden');
    await settle();
    check(shown() === all, 'a hidden page retains every mounted shelf: ' + shown());
    render('visible');
    await settle();
    check(mounts === 12 && document.querySelector('#s0 [data-content]') === first, 'returning reuses offscreen cards');
    check(top('s6') === at, 'it returns to the same position: ' + top('s6') + ' was ' + at);
  }

  width = 60;
  render('visible');
  check(document.getElementById('s0').offsetHeight === 150, 'a retained shelf follows the cover size');
  await settle();

  viewport().scrollTop = 0;
  await settle();
  check(mounts === 12, 'scrolling back does not remount cards');
};`,
    plugin: sourceAliases,
  });
});

await test('a card menu exists only once it is about to be used', async (t) => {
  await runDomScenario(t, {
    name: 'card-menu',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import MusicContextMenu from ${component('common/MusicContextMenu')};

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 60) => new Promise(resolve => setTimeout(resolve, time));
  let played = 0;
  let rowClicks = 0;
  flushSync(() => createRoot(document.getElementById('root')).render(['a', 'b', 'c'].map(id =>
    createElement('div', {key: id, id, onClick: () => rowClicks++, 'data-music-context-target': true},
      createElement(MusicContextMenu, {groups: [[{id: 'play', label: '播放', icon: 'i', onClick: () => played++}]], tooltipText: '更多'})))));
  const button = id => document.querySelector('#' + id + ' button');
  const created = () => document.querySelectorAll('[id^="headlessui-menu-button"]').length;
  const menu = () => document.querySelector('[role="menu"]:not([inert])');
  const close = async () => { window.dispatchEvent(new CustomEvent('app:close-cursor-menus')); await settle(400); };
  check(created() === 0 && button('a').getAttribute('aria-haspopup') === 'menu', 'cards start with a plain button');

  button('a').dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType: 'mouse'}));
  check(created() === 1 && !menu(), 'pointing at a button prepares its menu');
  button('a').dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerType: 'mouse', button: 0}));
  await settle();
  check(!menu(), 'pressing it does not open the menu yet');
  button('a').click();
  await settle();
  check(menu(), 'releasing it opens the menu');
  menu().querySelector('[role="menuitem"]').click();
  await settle(400);
  check(played === 1 && !menu(), 'choosing an entry runs it and closes the menu');

  button('b').click();
  await settle();
  check(menu() && rowClicks === 0, 'a click alone opens the menu without reaching the row');
  await close();
  check(!menu(), 'the menu closes');

  button('c').focus();
  check(created() === 3 && document.activeElement === button('c'), 'keyboard focus stays on the prepared button');
  button('c').dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true, cancelable: true}));
  await settle();
  check(menu(), 'the keyboard opens the menu');
};`,
    plugin: sourceAliases,
  });
});

// Stores read the preload bridge while loading; a scenario replaces what it depends on.
const bridgedSources: Omit<Plugin, 'name'> = {
  resolveId: (source) => (source === 'fixture:bridge' ? '\0' + source : resolveSourceAlias(source)),
  load: (id) =>
    id === '\0fixture:bridge'
      ? 'window.cerise = new Proxy(() => {}, {get: (_, key) => key === "then" ? undefined : window.cerise, apply: () => window.cerise});'
      : null,
};

await test('playing one song from the right-click menu starts the list like its row does', async (t) => {
  await runDomScenario(t, {
    name: 'list-menu',
    source: `import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SongListView from ${JSON.stringify(resolve('src/renderer/src/features/library/components/SongListView.tsx'))};
import SortableSongList from ${JSON.stringify(resolve('src/renderer/src/features/playlists/songlist/SortableSongList.tsx'))};
import { useSelectionStore } from '@/store/useSelectionStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 60) => new Promise(resolve => setTimeout(resolve, time));
  const songs = [1, 2, 3].map(id => ({id, path: 'p' + id, title: 'T' + id, artist: 'A', album: 'B', duration: 60}));
  const played = [];
  const onPlay = (song, index) => played.push(song.title + '@' + index);
  const root = createRoot(document.getElementById('root'));
  const row = title => [...document.querySelectorAll('[data-history-target]')].find(item => item.textContent.includes(title));
  const playFromMenu = async title => {
    row(title).dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 50, clientY: 50}));
    await settle();
    [...document.querySelectorAll('[data-menu-portal] button')].find(item => item.textContent === '播放').click();
    await settle(400);
  };
  for (const [name, list] of [
    ['library', () => createElement(SongListView, {songs, onPlay, context: 'library', disableSort: true})],
    ['playlist', () => createElement(SortableSongList, {songs, onPlay, playlistId: 1})],
  ]) {
    played.length = 0;
    flushSync(() => root.render(createElement('div', {key: name, 'data-scroll-viewport': true, style: {height: 500, overflow: 'auto'}}, list())));
    await settle(200);
    await playFromMenu('T2');
    check(played.join() === 'T2@1', name + ' starts from the song: ' + played);
    const selected = () => [...useSelectionStore.getState().selectedItems.values()].map(song => song.title).join();
    const click = (title, type, init) => row(title).lastElementChild.previousElementSibling
      .dispatchEvent(new MouseEvent(type, {bubbles: true, cancelable: true, detail: 1, ...init}));
    for (const [title, type, init, expected] of [
      ['T1', 'click', {}, 'T1'],
      ['T3', 'click', {ctrlKey: true}, 'T1,T3'],
      ['T1', 'contextmenu', {}, 'T1,T3'],
      ['T2', 'contextmenu', {}, 'T2'],
      ['T3', 'click', {shiftKey: true}, 'T2,T3'],
      ['T3', 'click', {ctrlKey: true}, 'T2'],
      ['T1', 'click', {}, 'T1'],
    ]) {
      click(title, type, init);
      await settle();
      check(selected() === expected, name + ' ' + type + ' ' + title + ' selects ' + selected() + ' instead of ' + expected);
      window.dispatchEvent(new CustomEvent('app:close-cursor-menus'));
      await settle(400);
    }
    useSelectionStore.getState().clearSelection();
  }
};`,
    plugin: bridgedSources,
  });
});

await test('favorites keep selection across sorting and repeated tracks select independently', async (t) => {
  await runDomScenario(t, {
    name: 'song-row-identity',
    source: `import 'fixture:bridge';
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SongListView from '@/features/library/components/SongListView';
import SortableSongList from '@/features/playlists/songlist/SortableSongList';
import { useSelectionStore } from '@/store/useSelectionStore';

window.runScenario = async () => {
  const root = createRoot(document.getElementById('root'));
  const songs = [1,2,3,4,5,6].map(id => ({id, path:'p'+id, title:'T'+id, artist:'A', album:'B', duration:60}));
  const style = document.createElement('style');
  style.textContent = '[data-history-target] {height:54px; overflow:hidden}';
  document.head.append(style);
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  const show = async (List, data, context) => {
    flushSync(() => root.render(h('div', {'data-scroll-viewport':true, style:{height:600, overflow:'auto'}},
      h(List, {songs:data, context, disableSort:true, onPlay:()=>{}}))));
    await settle();
  };
  const rows = () => [...document.querySelectorAll('[data-history-target]')];
  const click = async (n, init) => {
    if (!rows()[n-1]) throw Error('missing row ' + n + ' of ' + rows().length);
    rows()[n-1].dispatchEvent(new MouseEvent('click', {bubbles:true, cancelable:true, ...init}));
    await settle();
  };
  const expect = expected => {
    const actual = rows().flatMap((row,i) => row.dataset.selected === 'true' ? [i+1] : []);
    if (actual.join() !== expected.join() || useSelectionStore.getState().selectedItems.size !== expected.length)
      throw Error('selected rows ' + actual + ' expected ' + expected);
  };
  await show(SortableSongList, songs, 'library');
  await click(2);
  await click(4, {ctrlKey:true});
  await show(SortableSongList, songs.toReversed().map(song => ({...song})), 'library');
  expect([3,5]);
  await click(1, {ctrlKey:true});
  expect([1,3,5]);
  await show(SortableSongList, [songs[5],songs[3],songs[1]], 'library');
  expect([1,2,3]);
  const repeated = [...songs, songs[1]];
  await show(SongListView, repeated, 'other');
  await click(7);
  expect([7]);
  await click(5);
  await click(7, {shiftKey:true});
  expect([5,6,7]);
  await click(2, {ctrlKey:true});
  expect([2,5,6,7]);
  await show(SortableSongList, repeated.map((song,i) => ({...song, unique_id:100+i})), 'playlist');
  await click(7);
  expect([7]);
};`,
    plugin: bridgedSources,
  });
});

await test('selection respects detail layers, scrollbar clicks and Escape during dragging or volume adjustment', async (t) => {
  await runDomScenario(t, {
    name: 'selection-shortcuts',
    source: `import 'fixture:bridge';
import { createElement as h, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { useKeyboardShortcuts } from '@/hooks/useKeyboardShortcuts';
import { clearSelectionOnBackgroundClick, useItemSelection } from '@/hooks/useItemSelection';
import OverlayScrollbar from '@/components/common/OverlayScrollbar';
import { useSelectionStore } from '@/store/useSelectionStore';
import ExtraControls from '@/features/player/controls/ExtraControls';
import SortableSongList from '@/features/playlists/songlist/SortableSongList';

window.runScenario = async () => {
  const check = (ok, message) => { if (!ok) throw Error(message); };
  const root = createRoot(document.getElementById('root'));
  const state = useSelectionStore.getState;
  const key = (key, ctrlKey = false) => document.body.dispatchEvent(
    new KeyboardEvent('keydown', { key, code: key === 'a' ? 'KeyA' : key, ctrlKey, bubbles: true, cancelable: true }));
  let reads = 0;
  const id = item => { reads++; return item.id; };
  function List({prefix}) {
    const ref = useRef(null);
    const data = [1,2,3].map(i => ({id: prefix + i}));
    const {select, selectWithModifiers} = useItemSelection(data, id, ref);
    return h('div', {ref}, data.map(item => h('button', {key:item.id, id:item.id, style:{display:'block', height:30},
      onClick: () => select(item.id, item),
      onClickCapture: e => selectWithModifiers(e, item.id)}, item.id)));
  }
  function Page({detail}) {
    useKeyboardShortcuts({isPlayerOpen:false});
    const viewportRef = useRef(null);
    return h('div', {onClick:clearSelectionOnBackgroundClick},
      h('div', {ref:viewportRef, style:{height:40, overflow:'auto'}}, h(List, {prefix:'base'})),
      h(OverlayScrollbar, {viewportRef}),
      detail && h('div', {'data-detail-layer':true}, detail === 'list' && h(List, {prefix:'top'})));
  }
  const show = detail => flushSync(() => root.render(h(Page, {detail})));
  show('empty');
  key('a', true);
  check(!state().selectedItems.size, 'covered page selected');
  show('list');
  key('a', true);
  check([...state().selectedItems.keys()].join() === 'top1,top2,top3', 'wrong list selected');
  key('Escape');
  show(null);
  const first = document.getElementById('base1');
  for (const attr of ['inert', 'aria-hidden']) {
    first.parentElement.setAttribute(attr, 'true');
    key('a', true);
    check(!state().selectedItems.size, attr + ' list selected');
    first.parentElement.removeAttribute(attr);
  }
  reads = 0;
  first.click();
  check(state().selectedItems.has('base1') && !reads, 'single click scanned the list');
  const viewport = first.parentElement.parentElement;
  viewport.scrollTop = viewport.scrollHeight;
  check(viewport.scrollTop > 0, 'list did not scroll');
  document.querySelector('.overlay-scrollbar-thumb').click();
  document.querySelector('.overlay-scrollbar').click();
  check(state().selectedItems.has('base1') && state().anchorId === 'base1', 'scrollbar cleared selection');
  document.getElementById('base3').dispatchEvent(new MouseEvent('click', {shiftKey:true, bubbles:true}));
  check(state().selectedItems.size === 3, 'scrolling lost the Shift anchor');
  first.parentElement.click();
  check(!state().selectedItems.size && state().anchorId === null, 'empty space kept the selection');
  const last = document.getElementById('base3');
  last.click();
  last.dispatchEvent(new MouseEvent('click', {ctrlKey:true, bubbles:true}));
  check(!state().selectedItems.size && state().anchorId === 'base3', 'expected an anchor');
  key('Escape');
  const shiftClick = id => {
    document.getElementById(id).dispatchEvent(new MouseEvent('click', {shiftKey:true, bubbles:true}));
    return [...state().selectedItems.keys()].join();
  };
  check(shiftClick('base2') === 'base1,base2', 'Shift without an anchor starts at the top of the list');
  check(shiftClick('base3') === 'base1,base2,base3', 'the range keeps starting at the top');
  check(shiftClick('base1') === 'base1', 'the range shrinks back to the top');
  const songs = [1,2,3].map(id => ({id, path:'p'+id, title:'T'+id, artist:'A', album:'B', duration:60}));
  let reordered = false;
  function Playlist() {
    useKeyboardShortcuts({isPlayerOpen:false});
    return h('div', null, h(ExtraControls, {metadata:null, canShowQueue:true}),
      h('div', {'data-scroll-viewport':true, style:{height:500, overflow:'auto'}},
        h(SortableSongList, {songs, playlistId:1, onReorder:() => reordered = true})));
  }
  flushSync(() => root.render(h(Playlist)));
  const settle = () => new Promise(resolve => setTimeout(resolve, 150));
  await settle();
  const volume = document.querySelector('[data-volume-button]');
  volume.click();
  check(document.activeElement.matches('input[type="range"]'), 'volume slider not focused');
  document.activeElement.dispatchEvent(new KeyboardEvent('keydown', {key:'Escape', bubbles:true, cancelable:true}));
  await settle();
  check(!state().selectedItems.size && volume.getAttribute('aria-expanded') === 'false' &&
    document.activeElement === volume, 'Escape did not close volume and clear selection');
  const row = document.querySelector('[data-history-target="p1"]');
  row.click();
  await settle();
  check(state().selectedItems.size === 1, 'drag starts with a selection');
  const mouse = (target, type, y) => target.dispatchEvent(new MouseEvent(type,
    {bubbles:true, cancelable:true, clientX:80, clientY:y, buttons:type === 'mouseup' ? 0 : 1}));
  const y = row.getBoundingClientRect().top + 10;
  mouse(row, 'mousedown', y);
  mouse(document, 'mousemove', y + 15);
  await settle();
  mouse(document, 'mousemove', y + 110);
  await settle();
  check(document.querySelector('[aria-pressed="true"]'), 'drag did not start');
  key('Escape');
  await settle();
  check(!document.querySelector('[aria-pressed="true"]') && !state().selectedItems.size, 'Escape did not cancel drag');
  mouse(document, 'mouseup', y + 110);
  await settle();
  check(!reordered, 'mouseup reordered songs after Escape');
};`,
    plugin: bridgedSources,
  });
});

await test('menus of filtered selections and submenus close one step at a time', async (t) => {
  await runDomScenario(t, {
    name: 'selection-menus',
    source: `import 'fixture:bridge';
import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import AlbumGridView from '@/features/library/components/AlbumGridView';
import SortMenu from '@/components/common/SortMenu';
import { useSelectionStore } from '@/store/useSelectionStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 400) => new Promise(resolve => setTimeout(resolve, time));
  const noop = () => {};
  const root = createRoot(document.getElementById('root'));
  const albums = ['A', 'B', 'C'].map((name, id) => ({name, artist: 'X', cover: null, cover_path: null,
    songs: [{id, path: 'p' + id, title: 'T' + id, artist: 'X', album: name, duration: 60}]}));
  const show = list => flushSync(() => root.render(createElement('div', {'data-scroll-viewport': true, style: {height: 600, overflow: 'auto'}},
    createElement(AlbumGridView, {albums: list, onPlayAlbum: noop, onOpenAlbum: noop}))));
  const card = index => document.querySelectorAll('[data-music-context-target]')[index];
  const fire = (index, type, init) => card(index).dispatchEvent(
    new MouseEvent(type, {bubbles: true, cancelable: true, clientX: 50, clientY: 50, ...init}));
  const escape = () => (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', {key: 'Escape', bubbles: true, cancelable: true}));
  const size = () => useSelectionStore.getState().selectedItems.size;
  const cursorMenu = () => document.querySelector('[data-menu-portal]');
  show(albums);
  await settle();
  for (const index of [0, 1, 2]) fire(index, 'click', {ctrlKey: true});
  await settle();
  show(albums.slice(0, 2));
  await settle();
  fire(0, 'contextmenu');
  await settle();
  check(size() === 2 && cursorMenu(), 'the two albums left share a menu: ' + size());
  escape();
  await settle();
  check(size() === 2 && !cursorMenu(), 'Escape closes only the menu');
  show(albums.slice(0, 1));
  await settle();
  fire(0, 'contextmenu');
  await settle();
  check(size() === 0 && cursorMenu(), 'a single album left has its own menu: ' + size());
  escape();
  await settle();

  flushSync(() => root.render(createElement(SortMenu, {value: 'a', onChange: noop, options: [{value: 'a', label: 'Name'}],
    order: {value: 'asc', onChange: noop}, favoritesOnly: {value: false, onChange: noop}})));
  document.querySelector('button').click();
  await settle();
  const submenu = () => document.querySelector('[role="menu"] [role="menu"]');
  document.querySelector('[role="menu"] [aria-haspopup="menu"]').click();
  await settle();
  check(submenu(), 'the sort submenu opens');
  submenu().querySelector('button').focus();
  escape();
  await settle();
  check(!submenu() && document.querySelector('[role="menu"]'), 'Escape returns to the menu');
  escape();
  await settle();
  check(!document.querySelector('[role="menu"]'), 'Escape closes the menu');
};`,
    plugin: bridgedSources,
    styled: true,
  });
});

await test('scrolling a song list renders only the rows it adds and keeps some ahead', async (t) => {
  await runDomScenario(t, {
    name: 'list-rows',
    source: `import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SongListView from '@/features/library/components/SongListView';
import SortableSongList from '@/features/playlists/songlist/SortableSongList';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time) => new Promise(resolve => setTimeout(resolve, time));
  // Every render of a row reads the duration of its song.
  const reads = new Map();
  const songs = Array.from({length: 200}, (_, id) => ({id, path: 'p' + id, title: 'T' + id, artist: 'A', album: 'B',
    get duration() { reads.set(id, (reads.get(id) ?? 0) + 1); return 60; }}));
  const onPlay = () => {};
  const root = createRoot(document.getElementById('root'));
  for (const [name, list] of [
    ['library', createElement(SongListView, {songs, onPlay, context: 'library', disableSort: true})],
    ['playlist', createElement(SortableSongList, {songs, onPlay, playlistId: 1})],
  ]) {
    flushSync(() => root.render(createElement('div', {key: name, 'data-scroll-viewport': true,
      style: {height: 500, overflow: 'auto'}}, list)));
    await settle(1000);
    const shown = () => [...document.querySelectorAll('[data-history-target]')].map(row => +row.dataset.historyTarget.slice(1));
    const before = shown();
    reads.clear();
    const viewport = document.querySelector('[data-scroll-viewport]');
    check(viewport.hasAttribute('data-virtual-scroll'), name + ' scrolls on its own layer');
    const rows = document.querySelectorAll.bind(document, '[data-history-target]');
    let ahead = Infinity;
    for (let step = 0; step < 12; step++) {
      viewport.scrollTop += 40;
      await settle(30);
      ahead = Math.min(ahead, [...rows()].at(-1).getBoundingClientRect().bottom - viewport.getBoundingClientRect().bottom);
    }
    check(ahead > 300, name + ' runs out of rows ahead: ' + ahead);
    const kept = shown().filter(id => before.includes(id));
    check(reads.size > 0 && kept.length > 0, name + ' adds rows while others stay: ' + reads.size + ', ' + kept.length);
    check(!kept.some(id => reads.has(id)), name + ' renders its rows again: ' + kept.filter(id => reads.has(id)));
  }
};`,
    plugin: bridgedSources,
  });
});

await test('songs can only be suggested less while recommendations are personalized', async (t) => {
  await runDomScenario(t, {
    name: 'suggest-less-menu',
    source: `import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SongListView from '@/features/library/components/SongListView';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLibraryStore } from '@/store/useLibraryStore';

window.runScenario = async () => {
  const settle = (time = 60) => new Promise(resolve => setTimeout(resolve, time));
  const songs = [1, 2].map(id => ({id, path: 'p' + id, title: 'T' + id, artist: 'A', album: 'B', duration: 60}));
  useLibraryStore.setState({dislikedPaths: new Set(['p2'])});
  const root = createRoot(document.getElementById('root'));
  for (const [listeningHistory, personalized, expected] of [
    [true, true, '减少推荐|取消减少推荐'],
    [true, false, '|取消减少推荐'],
    [false, true, '|取消减少推荐'],
  ]) {
    useOnlineMusicSettings.setState({listeningHistory, personalized});
    const labels = [];
    for (const {title} of songs) {
      flushSync(() => root.render(createElement('div', {key: expected + personalized + title, 'data-scroll-viewport': true, style: {height: 500, overflow: 'auto'}},
        createElement(SongListView, {songs, onPlay() {}, context: 'library', disableSort: true}))));
      await settle(200);
      const row = [...document.querySelectorAll('[data-history-target]')].find(item => item.textContent.includes(title));
      row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 50, clientY: 50}));
      await settle();
      const items = [...document.querySelectorAll('[data-menu-portal] button')].map(item => item.textContent);
      if (!items.includes('播放')) throw Error('the menu did not open: ' + items);
      labels.push(items.find(label => label.includes('减少推荐')) ?? '');
      flushSync(() => root.render(null));
      await settle(300);
    }
    if (labels.join('|') !== expected) throw Error([listeningHistory, personalized, labels.join('|')].join());
  }
};`,
    plugin: bridgedSources,
  });
});

await test('the playlist source column fits its labels in every language', async (t) => {
  await runDomScenario(t, {
    name: 'source-column',
    styled: true,
    source: `import '@/index.css';
import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SortableSongList from '@/features/playlists/songlist/SortableSongList';
import { applyLanguage } from '@/i18n/index';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useThemeStore } from '@/store/useThemeStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 100) => new Promise(resolve => setTimeout(resolve, time));
  useOnlineMusicSettings.setState({enabled: true});
  useThemeStore.setState({playlistSourceColumn: true});
  const song = (id, provider) => ({id, path: 'p' + id, title: 'T' + id, artist: 'A', album: 'B', duration: 60, ...(provider && {online: {provider, id: 's' + id}})});
  const root = createRoot(document.getElementById('root'));
  const render = songs => flushSync(() => root.render(createElement('div', {'data-scroll-viewport': true, style: {width: 1200, height: 500, overflow: 'auto'}},
    createElement(SortableSongList, {songs, onPlay: () => {}, playlistId: 1, active: true}))));
  const cells = label => [...document.querySelectorAll('[data-history-target] .truncate')].filter(cell => cell.textContent === label);
  const column = label => {
    const [cell] = cells(label);
    check(cell, label + ' is shown');
    check(cell.scrollWidth <= cell.clientWidth, label + ' is cut off: ' + cell.scrollWidth + ' > ' + cell.clientWidth);
    return cell.getBoundingClientRect();
  };
  const mixed = [song(1), song(2, 'netease'), song(3, 'qq')];
  render(mixed);
  await settle(300);
  const chinese = ['本地资料库', '网易云音乐', 'QQ 音乐'].map(column)[0];
  flushSync(() => applyLanguage('en'));
  await settle();
  const english = ['Local Library', 'NetEase Cloud Music', 'QQ Music'].map(column);
  check(english[0].width > chinese.width, 'the column grows with its labels');
  check(new Set(english.map(cell => cell.left)).size === 1, 'rows stay aligned');
  const header = [...document.querySelectorAll('.song-list-sticky-header div')].find(cell => cell.textContent === 'Source');
  check(header.getBoundingClientRect().left === english[0].left, 'the header stays aligned');
  render([song(1), song(3, 'qq')]);
  await settle();
  check(column('Local Library').width < english[0].width, 'only the sources in the playlist take up space');
};`,
    plugin: bridgedSources,
  });
});

await test('home reloads at once when its recommendations no longer apply', async (t) => {
  await runDomScenario(t, {
    name: 'home-refresh',
    source: `import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { usePersonalHome } from '@/features/home/usePersonalHome';
import { loadRankingWeights, DEFAULT_RANKING_WEIGHTS } from '@/features/home/personalRankingModel';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useLibraryStore } from '@/store/useLibraryStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 100) => new Promise(resolve => setTimeout(resolve, time));
  let loads = 0;
  const listeners = new Set();
  window.cerise = {local: {onEvent: fn => { listeners.add(fn); return () => listeners.delete(fn); }, invoke: async method => {
    if (method === 'history.recommendationProfile') return {songs: [], version: ++loads};
    return [];
  }}};
  let lastRequest;
  window.Worker = class {
    postMessage(request) {
      lastRequest = request;
      const lists = Object.fromEntries(['stations', 'artistStations', 'dailyMixes', 'mixes', 'moods', 'memories', 'shelves', 'releaseArtists', 'artists', 'similarArtistShelves'].map(name => [name, []]));
      const personalMix = {songs: request.extra ?? [], meta: loads >= 5 ? {} : {p2: {features: DEFAULT_RANKING_WEIGHTS}}};
      if (request.extra?.[0]?.path === 'qq-first' && loads <= 7) {
        const artists = request.profile ? ['new', 'shared'] : ['old', 'shared'];
        lists.dailyMixes = artists.map(key => ({lead: {provider: 'qq', id: key, key, name: key}, songs: []}));
      }
      setTimeout(() => this.onmessage({data: {...lists, load: loads, personalMix}}));
    }
    terminate() {}
  };
  let shown, home;
  const Probe = ({frozen}) => { home = usePersonalHome(frozen); shown = home?.feed?.picks.load; return null; };
  const root = createRoot(document.getElementById('root'));
  const player = frozen => flushSync(() => root.render(createElement(Probe, {frozen})));
  const page = currentPage => flushSync(() => useNavigationStore.setState({currentPage}));
  useOnlineMusicSettings.setState({personalized: true, enabled: false});
  page('home');
  player(false);
  await settle();
  check(loads === 1 && shown === 1, 'a first visit loads: ' + [loads, shown]);

  page('library');
  flushSync(() => useLibraryStore.setState({dislikedPaths: new Set(['p1'])}));
  await settle();
  check(loads === 1, 'nothing loads during the page transition');
  page('home');
  await settle();
  check(loads === 2 && shown === 2, 'coming back at once replaces what no longer applies: ' + [loads, shown]);

  page('library');
  flushSync(() => useLibraryStore.setState(state => ({favoritesVersion: state.favoritesVersion + 1})));
  await settle();
  page('home');
  await settle(1100);
  check(loads === 2 && shown === 2, 'recommendations that still apply stay as they are: ' + [loads, shown]);
  page('library');
  await settle(1100);
  check(loads === 3, 'and refresh once the page has been left: ' + loads);
  page('home');
  home.rememberDecision('selected', home.feed.picks.personalMix);
  const heard = (listened_ms, end_reason = null, recommendation_ref = 'recommendation:selected') => listeners.forEach(notify => notify({name: 'history:listen-updated',
    payload: {media_path: 'p2', recommendation_ref, duration_ms: 180000, listened_ms, end_reason, skipped: Number(end_reason === 'switch')}}));
  heard(170000, 'completed', null);
  heard(5000, 'switch', 'recommendation:unrelated');
  check(loadRankingWeights().updates === 0, 'library plays and unrelated decisions cannot train the recommendation');
  heard(30000);
  check(loadRankingWeights().updates === 0, 'a progress checkpoint is not final feedback');
  heard(150000, 'completed');
  heard(5000, 'switch');
  check(loadRankingWeights().updates === 2, 'only final outcomes train the model');
  await settle();
  check(loads === 3 && shown === 3, 'rapid changes keep the current home visible');
  await settle(1600);
  check(loads === 4 && shown === 3, 'coalesced listens rank in the background: ' + [loads, shown]);
  const push = type => flushSync(() => useNavigationStore.getState().push({type, data: {id: 'test'}}));
  const entered = () => flushSync(() => useNavigationStore.getState().completeHomeOverlayEnter(useNavigationStore.getState().activeOverlay));
  const pop = () => flushSync(() => useNavigationStore.getState().pop());
  push('personal_playlist');
  check(shown === 3, 'the home stays put throughout the detail entrance');
  entered();
  check(shown === 4, 'pending results apply as soon as the detail fully covers home');
  push('artist_detail');
  pop();
  check(shown === 4, 'returning to the playlist leaves the home covered');
  pop();
  check(shown === 4 && loads === 4, 'returning from the playlist preserves the covered layout');
  page('library');
  heard(30000);
  await settle(1700);
  page('home');
  await settle();
  check(loads === 5 && shown === 5, 'a checkpoint updates the next visit: ' + [loads, shown]);
  heard(170000, 'completed');
  check(loadRankingWeights().updates === 3, 'final feedback survives the song leaving the recommendations');
  let scans = 0, finishScan;
  const portraits = [], finish = {};
  window.cerise.online = {
    accounts: async () => ['qq', 'netease'].map(provider => ({provider, connected: true, user_id: 'test'})),
    catalog: async (kind, provider, id) => {
      if (kind !== 'personalArtistCover') return [];
      portraits.push(id);
      if (id !== 'new') await new Promise(resolve => { finish[id] = resolve; });
      return 'cover-' + id;
    },
  };
  window.scan = async provider => {
    if (provider === 'qq') await new Promise(resolve => { scans++; finishScan = resolve; });
    return provider + '-first';
  };
  flushSync(() => useOnlineMusicSettings.setState({enabled: true}));
  await settle(300);
  check(scans === 1, 'online recall started');
  await settle(1700);
  check(loads === 6 && scans === 1, 'a listen does not restart an in-flight catalogue scan');
  finishScan();
  await settle(300);
  check(loads === 7 && shown === 6 && scans === 1 && lastRequest.profile.version === 7 &&
    lastRequest.extra[0].path === 'qq-first', 'rerank privately with fresh history and the same candidates: ' + [loads, shown, scans]);
  for (let i = 0; i < 50 && portraits.length < 3; i++) await settle(20);
  check(portraits.sort().join() === 'new,old,shared', 'new leads load and shared requests are reused: ' + portraits);
  finish.old();
  finish.shared();
  await settle();
  const covers = () => home.feed.picks.dailyMixes.map(m => m.cover).join();
  check(shown === 6 && covers() === 'cover-old,cover-shared', 'late portraits update the visible mixes in place: ' + covers());
  player(true);
  check(shown === 7, 'the fully opened player hides the switch to the pending order');
  player(false);
  check(shown === 7 && loads === 7 && scans === 1 && covers() === 'cover-new,cover-shared',
    'resuming under the player shows the ranked mixes with their own portraits: ' + covers());
  window.scan = async provider => provider === 'qq' ? null : 'netease-new';
  flushSync(() => home.refresh());
  await settle(300);
  const paths = () => home.feed.picks.personalMix.songs.map(s => s.path).sort().join();
  check(shown === 8 && home.error && paths() === 'netease-new,qq-first',
    'manual refresh uses cached candidates only for the failed provider: ' + [shown, paths()]);
  window.scan = async () => { throw Error('offline'); };
  heard(40000);
  await settle(1800);
  check(loads === 9 && shown === 8, 'failed background scans keep the open home stable');
  page('library');
  page('home');
  check(shown === 9 && paths() === 'netease-new,qq-first', 'all providers offline still re-rank existing candidates');
  flushSync(() => useLibraryStore.setState(state => ({favoritesVersion: state.favoritesVersion + 1})));
  flushSync(() => home.refresh());
  await settle(300);
  check(shown === 10 && paths() === 'netease-new,qq-first', 'without a valid catalogue, re-rank saved selections');
  window.scan = async provider => provider + '-back';
  heard(45000);
  player(true);
  await settle(1800);
  check(loads === 11 && shown === 11 && !home.error, 'background recovery updates the frozen home and clears the warning');
  player(false);
  check(shown === 11 && paths() === 'netease-back,qq-back', 'the player reveals the already updated home');
  flushSync(() => useOnlineMusicSettings.setState({listeningHistory: false}));
  await settle();
  check(!listeners.size, 'turning history off stops listening for updates');
};`,
    plugin: {
      ...bridgedSources,
      // The scenario stands in for the ranking worker, so it is not bundled.
      transform: (code, id) => {
        if (id.endsWith('personalCatalog.ts'))
          return `
          export const preferredStyles = () => [], personalMoodRecall = async () => ({}), personalReader = () => {};
          export async function personalCatalog({provider}) {
            const path = await window.scan(provider);
            return {provider, failed: !path, songs: path ? [{path, online: {provider}}] : [], saved: [], signals: [], releases: [],
              selected: [], related: [], genreHints: new Map(), links: new Map(), current: () => true};
          }`;
        return id.endsWith('usePersonalHome.ts')
          ? code.replaceAll("new URL('./personalRanking.worker.ts', import.meta.url)", "'ranking'")
          : null;
      },
    },
  });
});

await test('home cover returns use the layout ranked behind the detail', async (t) => {
  await runDomScenario(t, {
    name: 'home-cover-return',
    source: `import 'fixture:bridge';
import { Activity, createElement as el } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SharedCover, { CoverTransitionOverlay } from '@/components/common/SharedCover';
import { usePersonalHome } from '@/features/home/usePersonalHome';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useNavigationStore } from '@/store/useNavigationStore';
import { useThemeStore } from '@/store/useThemeStore';
import { getCoverTransitionSource, getDetailStackExitMotion } from '@/utils/viewTransition';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  const nav = useNavigationStore.getState;
  window.cerise = {local: {onEvent: () => () => {}, invoke: async () => []}};
  useOnlineMusicSettings.setState({personalized: true, enabled: false});
  useNavigationStore.setState({currentPage: 'home'});
  let cards = ['a', 'b', 'c'], ranked;
  window.Worker = class {
    postMessage() {
      const data = {cards, personalMix: {songs: []}, stations: [], mixes: [], moods: [], shelves: []};
      setTimeout(() => this.onmessage({data}));
    }
    terminate() {}
  };
  const art = el('img', {width: 80, height: 80, src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"/>'});
  function Home() {
    ranked = usePersonalHome(false)?.feed?.picks.cards;
    const hidden = useNavigationStore(s => s.homeOverlayEntered);
    const source = useNavigationStore(s => s.activeOverlay?.transitionSource);
    return el('div', {'data-main-content-query': '', style: {width: 500, height: 400}},
      el(Activity, {mode: hidden ? 'hidden' : 'visible'},
        el('div', {'data-scroll-viewport': '', style: {display: 'flex', gap: 20}},
          ranked?.map(id => el(SharedCover, {key: id, layoutId: id, style: {width: 80, height: 80}}, art)))),
      source && el('div', {'data-scroll-viewport': ''},
        el(SharedCover, {source, style: {width: 160, height: 160}}, art)),
      el(CoverTransitionOverlay));
  }
  const root = createRoot(document.getElementById('root'));
  flushSync(() => root.render(el(Home)));
  const target = () => document.querySelector('[data-transition-cover="b"]:not([data-cover-detail])');
  for (const order of [['c', 'b', 'a'], ['b', 'c', 'a'], ['a', 'c']]) {
    await wait(100);
    await target().querySelector('img').decode();
    const source = getCoverTransitionSource(target());
    flushSync(() => nav().push({type: 'personal_playlist', data: {id: 'mix'}, transitionSource: source}));
    await wait(550);
    flushSync(() => nav().completeHomeOverlayEnter(nav().activeOverlay));
    cards = order;
    window.dispatchEvent(new CustomEvent('history:listen-updated', {detail: {
      media_path: 'song', listened_ms: 180000, duration_ms: 180000, end_reason: 'completed', skipped: 0,
    }}));
    for (let i = 0; i < 100 && ranked !== order; i++) await wait(25);
    check(ranked === order, 'listening updates the fully covered home: ' + order);
    nav().pop();
    await new Promise(requestAnimationFrame);
    const {coverTransition} = nav();
    const exit = getDetailStackExitMotion(false, 'home', source, {destination: 'home', coverTransition});
    if (order.includes('b')) {
      const left = target().getBoundingClientRect().left;
      check(coverTransition?.flight?.direction === 'return' && coverTransition.flight.to.left === left,
        'the shared cover lands on the current card: ' + order);
      check(parseFloat(exit.clipPath.split(' ')[3]) === order.indexOf('b') * 20,
        'the detail closes at the same card: ' + exit.clipPath);
    } else {
      check(!target() && !coverTransition && exit.x === '100%', 'a removed card uses the normal slide exit');
    }
    await wait(500);
  }
  useThemeStore.getState().setReducedMotionMode('on');
  const source = getCoverTransitionSource(document.querySelector('[data-transition-cover="a"]'));
  flushSync(() => nav().push({type: 'personal_playlist', data: {id: 'reduced'}, transitionSource: source}));
  check(!nav().coverTransition, 'reduced motion opens a detail without moving its cover');
  nav().pop();
  const exit = getDetailStackExitMotion(false, 'home', source, {destination: 'home', coverTransition: nav().coverTransition});
  check(!nav().coverTransition && exit.opacity === 0 && !('x' in exit) && !('clipPath' in exit),
    'reduced motion only fades the detail out');
  const matchMedia = window.matchMedia.bind(window);
  for (const system of [true, false]) {
    window.matchMedia = query => query.includes('reduced-motion') ? {matches: system} : matchMedia(query);
    for (const [mode, expected] of [['system', system], ['on', true], ['off', false]]) {
      useThemeStore.getState().setReducedMotionMode(mode);
      check(useThemeStore.getState().reducedMotion === expected &&
        document.documentElement.classList.contains('reduced-motion') === expected,
        'the setting overrides the system: ' + mode + ' ' + system);
    }
  }
};`,
    plugin: {
      ...bridgedSources,
      transform: (code, id) =>
        id.endsWith('usePersonalHome.ts')
          ? code.replaceAll("new URL('./personalRanking.worker.ts', import.meta.url)", "'ranking'")
          : null,
    },
  });
});

await test('the home page only shows favorite artists that can be opened', async (t) => {
  await runDomScenario(t, {
    name: 'favorite-artist-shelf',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import PersonalHome from '@/features/home/components/PersonalHome';
import { PersonalHomeContext } from '@/features/home/usePersonalHome';
import { openLovedArtist } from '@/features/library/libraryNavigation';
import { flushActivities } from '@/services/activityService';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  // Shelves fill in and artists load at their own pace, so each step waits for its result.
  const until = async (done, message) => {
    for (const start = performance.now(); !done();) {
      if (performance.now() - start > 3000) throw Error(message + ': ' + names() + ' ' + searches);
      await new Promise(resolve => setTimeout(resolve, 20));
    }
  };
  const song = (id, artist, online) => ({id, path: (online ? 'online://qq/' : 'p') + id, title: 't' + id, artist,
    album: 'Album', duration: 1, ...(online && {online: {provider: 'qq', id: 's' + id, title: 't', artist, artists: []}})});
  let songs = [song(1, 'Local'), song(2, 'Mixed', true)];
  const searches = [];
  const events = [];
  let decisionId, loads = 0;
  window.cerise = {
    local: {invoke: async (method, args) => {
      if (method === 'history.getSettings') return {enabled: true, epoch: 'test'};
      if (method === 'history.recordActivityBatch') { events.push(...args.events); return true; }
      return method === 'library.getLibrarySongs' ? (loads++, songs) : [];
    }},
    online: {catalog: async (kind, provider, value) => { searches.push(kind + ':' + value); return {items: []}; }},
  };
  const artist = (name, id = null) => [name.toLowerCase(), {name, provider: id && 'qq', id, cover: id && 'cover'}];
  useOnlineMusicSettings.setState({enabled: true, listeningHistory: true, personalized: true});
  useLibraryStore.setState({favoriteArtists: new Map([artist('Online', 'mid'), artist('Mixed'), artist('Local'), artist('Gone')])});
  const none = {artistStations: [], stations: [], dailyMixes: [], mixes: [], moods: [], shelves: [], similarArtistShelves: [], memories: []};
  const feed = {picks: {...none, personalMix: {recommendation: {kind: 'personalMix'}, songs: [songs[0]]}}, releases: [], cutoff: 0, seeds: []};
  // Shelves only fill in near the viewport.
  const root = createRoot(document.getElementById('root'));
  const render = (feed, error = '') => root.render(createElement('div',
    {'data-scroll-viewport': '', style: {height: 2000, overflowY: 'auto', '--shelf-item-width': '40px'}},
    createElement(PersonalHomeContext.Provider, {value: {feed, loading: false, error, refresh() {}, rememberDecision(id) {decisionId = id;}}},
      createElement(PersonalHome, {recent: null, empty: null}))));
  render(feed);
  const shelf = () => document.querySelector('section[aria-label="喜爱的艺人"]');
  const names = () => [...(shelf()?.querySelectorAll('.search-artist-name') ?? [])].map(button => button.textContent).join();
  await until(() => names() === 'Online,Mixed,Local,Gone', 'online, every favorite artist shows');
  await until(() => searches.length, 'an artist without library songs is looked up');
  check(searches.join() === 'searchArtists:Gone', 'only that artist is looked up: ' + searches);
  const all = useLibraryStore.getState().favoriteArtists;
  useLibraryStore.setState({favoriteArtists: new Map([...all].filter(([key]) => key !== 'local'))});
  await until(() => names() === 'Online,Mixed,Gone', 'an artist no longer loved leaves');
  useLibraryStore.setState({favoriteArtists: all});
  await until(() => names() === 'Online,Mixed,Local,Gone', 'and returns once loved again');
  check(loads === 1, 'loving an artist does not read the library again: ' + loads);

  const toggle = enabled => {
    useOnlineMusicSettings.setState({enabled});
    useLibraryStore.getState().triggerLibraryUpdate();
  };
  toggle(false);
  await until(() => names() === 'Local', 'offline, only artists with local songs show');
  shelf().querySelector('.search-artist-name').click();
  const view = useNavigationStore.getState().activeOverlay;
  check(view.type === 'artist_detail' && view.data.name === 'Local', 'a local artist opens in the library');
  songs = [songs[1]];
  useLibraryStore.getState().triggerLibraryUpdate();
  await until(() => !shelf(), 'no empty shelf is left behind');
  toggle(true);
  await until(() => names() === 'Online,Mixed,Local,Gone', 'back online, they all return');
  const selection = kind => ({recommendation:{kind}, songs});
  render({...feed, picks: {...feed.picks, ignored: new Map([['mix:personalMix', 1]]),
    stations: [selection('personalRadio')], mixes: [selection('personalMix'), selection('replayMix')]}});
  await until(() => document.querySelector('.personal-tall-card'), 'personal mixes are visible');
  check(document.querySelector('.personal-tall-card').dataset.historyTarget === 'mix:replayMix', 'ignored mix moves down');
  check(document.querySelectorAll('[data-history-target="station:personalRadio"]').length === 2, 'station and highlight share an exposure target');
  document.querySelector('.personal-tall-card button').click();
  await until(() => useNavigationStore.getState().activeOverlay?.type === 'personal_playlist', 'mix opens');
  await flushActivities();
  const decision = events.find(e => e.type === 'recommendation' && e.data.phase === 'decision');
  check(decision?.data.algorithm_version === 'home-3-hybrid-mmr', 'home decisions identify the updated radio algorithm');
  check(events.filter(e => e.type === 'recommendation').length === 1, 'a decision is one record, without its songs');
  check(decision.data.recommendation_kind === 'replayMix', 'decision history distinguishes mixes from stations');
  check(decisionId && decisionId === decision.data.decision_id && decisionId === useNavigationStore.getState().activeOverlay.data.id,
    'the playlist, recorded decision and training features share the decision id');
  render(null, 'failed');
  await until(() => document.querySelector('output') && names() === 'Online,Mixed,Local,Gone', 'they show without recommendations');

  const answers = {};
  window.cerise.online.catalog = (kind, provider, name) => new Promise((resolve, reject) => {
    answers[name] = failed => failed ? reject(Error(name)) : resolve({items: [{id: name, name, cover: ''}]});
  });
  const pick = async name => {
    const opening = openLovedArtist({name, provider: null, id: null, cover: null}).then(() => '', error => error.message);
    await until(() => answers[name], name + ' is looked up');
    return failed => { answers[name](failed); return opening; };
  };
  const opened = async (name, meanwhile) => {
    useNavigationStore.getState().reset();
    const answer = await pick(name);
    meanwhile?.();
    await answer();
    return useNavigationStore.getState().activeOverlay?.data.name;
  };
  check(await opened('Stay') === 'Stay', 'a looked up artist opens');
  const left = await opened('Leave', () => useNavigationStore.getState().navigate('settings'));
  check(!left, 'an artist found after leaving for another page does not open: ' + left);

  const overlay = () => useNavigationStore.getState().activeOverlay?.data.name;
  const [first, failing, last] = [await pick('First'), await pick('Failing'), await pick('Last')];
  await first();
  check(!overlay(), 'an artist picked earlier does not open: ' + overlay());
  check(!(await failing(true)), 'nor does their failure show');
  await last();
  check(overlay() === 'Last', 'the last artist picked opens: ' + overlay());
  useNavigationStore.getState().reset();
  const failure = await (await pick('Missing'))(true);
  check(failure, 'the failure of the last artist picked shows');
};`,
    plugin: sourceAliases,
  });
});

await test('library albums link to their online album and to the credited online or local artist', async (t) => {
  await runDomScenario(t, {
    name: 'library-album-artists',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import AlbumDetailView from '@/features/library/components/AlbumDetailView';
import { useNavigationStore } from '@/store/useNavigationStore';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { saveOnlineAlbumSizes } from '@/features/library/onlineAlbumSizes';

window.runScenario = async () => {
  const root = createRoot(document.getElementById('root'));
  const destinations = [];
  useNavigationStore.setState({push: view => destinations.push(view)});
  const render = (artist, online) => {
    const song = {id: 1, path: 'song', title: 'Track', artist, album: 'Album', duration: 60, online};
    flushSync(() => root.render(createElement(AlbumDetailView, {
      album: {name: song.album, artist, songs: [song]}, moreAlbums: [],
      onOpenArtistByName: name => destinations.push({type: 'local', name}),
    })));
    return document.querySelectorAll('h1 + div button');
  };
  const artists = [{id: 'a', name: 'A'}, {id: 'b', name: 'B'}];
  const track = {provider: 'qq', id: 'track', album_id: 'album', artist: 'A / B', artists};
  const checkOnline = id => {
    const view = destinations.pop();
    if (view?.type !== 'online_artist_detail' || view.data.provider !== 'qq' || view.data.id !== id)
      throw Error('wrong online artist: ' + JSON.stringify(view));
  };
  render(track.artist, track)[1].click();
  checkOnline('b');
  const fullAlbum = () => [...document.querySelectorAll('button')]
    .find(button => button.textContent === '显示完整专辑');
  fullAlbum().click();
  const opened = destinations.pop();
  if (opened?.type !== 'online_album_detail' || opened.data.provider !== 'qq' || opened.data.id !== 'album')
    throw Error('wrong online album: ' + JSON.stringify(opened));
  flushSync(() => saveOnlineAlbumSizes({'qq/album': 1}));
  if (fullAlbum()) throw Error('a complete album still links to its online album');
  flushSync(() => saveOnlineAlbumSizes({'qq/album': 2}));
  if (!fullAlbum()) throw Error('an incomplete album has no link to its online album');
  const goToArtist = async () => {
    document.querySelector('button[aria-label="更多"]').click();
    await new Promise(resolve => setTimeout(resolve, 100));
    const action = [...document.querySelectorAll('[data-menu-portal] button')]
      .find(button => button.textContent === '前往艺人');
    if (!action) throw Error('missing album artist action');
    action.click();
    await new Promise(resolve => setTimeout(resolve, 300));
  };
  await goToArtist();
  checkOnline('a');
  onlineMusicService.album = async () => ({tracks: [{...track, artists: [artists[0]]}]});
  render('A', {...track, artist: 'A', artists: []})[0].click();
  await Promise.resolve();
  checkOnline('a');
  render('A')[0].click();
  if (destinations.pop()?.name !== 'A') throw Error('local artist did not open');
  if (fullAlbum()) throw Error('local album links to an online album');
  await goToArtist();
  if (destinations.pop()?.type !== 'artist_detail') throw Error('local album menu did not open local artist');
};`,
    plugin: sourceAliases,
  });
});

await test('artists of library albums and local search open online or in the library', async (t) => {
  await runDomScenario(t, {
    name: 'library-artist-links',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import RetainedMediaPage from '@/components/layout/RetainedMediaPage';
import Library from '@/features/library/Library';
import SearchPage from '@/features/search/SearchPage';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  const online = {provider: 'qq', id: '1', artist: 'Star', artists: [{id: 'star', name: 'Star'}]};
  const songs = [
    {id: 1, path: 'online://qq/1', title: 'One', artist: 'Star', album: 'Online album', duration: 1, online},
    {id: 2, path: 'two', title: 'Two', artist: 'Star', album: 'Local album', duration: 1},
    {id: 3, path: 'online://qq/3', title: 'Three', artist: 'Starlet', album: 'Other album', duration: 1,
      online: {provider: 'qq', id: '3', artist: 'Starlet', artists: [{id: 'starlet', name: 'Starlet'}]}},
  ];
  window.cerise = {local: {invoke: async method =>
    method === 'library.getLibrarySongs' || method === 'library.search' ? songs : []}};
  const destinations = [];
  useNavigationStore.setState({currentPage: 'library', currentTab: 'albums', searchSource: 'local',
    searchQuery: 'star', push: view => destinations.push(view)});
  document.getElementById('root').style.height = '100vh';
  const root = createRoot(document.getElementById('root'));
  const show = async (page, key) => {
    root.render(createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(RetainedMediaPage, {key, active: true, scrollKey: key}, createElement(page))));
    await wait(1000);
  };
  const expectOpen = (label, element, type, id) => {
    if (!element) throw Error(label + ' is missing');
    element.click();
    const view = destinations.pop();
    if (view?.type !== type || (view.data.id ?? view.data.name) !== id)
      throw Error(label + ' opened ' + JSON.stringify(view));
  };
  await show(Library, 1);
  const albumArtist = album => [...document.querySelectorAll('span')]
    .find(span => span.textContent === album)?.nextElementSibling;
  expectOpen('online album artist', albumArtist('Online album'), 'online_artist_detail', 'star');
  expectOpen('local album artist', albumArtist('Local album'), 'artist_detail', 'Star');
  await show(SearchPage, 2);
  const card = name => document.querySelector('[data-history-target="artist:' + name + '"]');
  const target = name => card(name)?.matches('button') ? card(name) : card(name)?.querySelector('button');
  expectOpen('search artist with local songs', target('Star'), 'artist_detail', 'Star');
  expectOpen('online search artist', target('Starlet'), 'online_artist_detail', 'starlet');
};`,
    plugin: sourceAliases,
  });
});

await test('the artist list stays in place while scrolling and opens the matching artist detail', async (t) => {
  await runDomScenario(t, {
    name: 'artist-panes',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import RetainedMediaPage from '@/components/layout/RetainedMediaPage';
import Library from '@/features/library/Library';
import { artistNameKey } from '@/features/library/utils/grouping';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 300) => new Promise(resolve => setTimeout(resolve, time));
  // The first two artists have more albums than fit, the third does not, and the rest are only loved.
  const songs = Array.from({length: 40}, (_, index) => ({
    id: index, path: 'p' + index, title: 't' + index, duration: 1,
    artist: index < 20 ? 'Artist 00' : index < 38 ? 'Artist 01' : 'Artist 02',
    album: 'Album ' + index,
  }));
  const longNames = ['Zoë and the Extraordinarily Long Named Orchestra '.repeat(4).trim(), '很长的艺人名字'.repeat(12)];
  songs.push(...longNames.map((artist, index) => ({id: 50 + index, path: 'long' + index, title: 'long', duration: 1, artist, album: 'Long'})));
  songs.at(-1).online = {provider: 'qq', id: 'long', artist: longNames[1], artists: [{id: 'long', name: longNames[1]}]};
  window.cerise = {local: {invoke: async method => method === 'library.getLibrarySongs' ? songs : []}};
  const loved = Array.from({length: 20}, (_, index) => 'Loved ' + String(index).padStart(2, '0'));
  useLibraryStore.setState({favoriteArtists: new Map(loved.map(name =>
    [artistNameKey(name), {name, provider: 'netease', id: name, cover: null}]))});
  for (const index of [19, 38, 39]) {
    const song = songs[index];
    song.path = 'online://qq/' + index;
    song.online = {provider: 'qq', id: String(index), artist: song.artist,
      artists: [{id: 'artist-' + index, name: song.artist}]};
  }
  const destinations = [];
  useNavigationStore.setState({currentPage: 'library', currentTab: 'artists', push: view => destinations.push(view)});
  document.getElementById('root').style.height = '100vh';
  flushSync(() => createRoot(document.getElementById('root')).render(
    createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(RetainedMediaPage, {active: true, scrollKey: 1}, createElement(Library)))));
  await settle(800);
  const view = document.querySelector('[data-scroll-viewport]');
  const list = document.querySelector('nav');
  const left = selector => document.querySelector(selector).getBoundingClientRect().left;
  check(left('nav button > span') === left('h1'), 'portraits line up with the page title');
  for (const [name, scrolls] of [['Artist 00', true], ['Artist 01', true], ['Artist 02', false], [loved[0], false]]) {
    const row = [...list.querySelectorAll('button')].find(button => button.textContent.startsWith(name));
    row.click();
    await settle();
    check(view.scrollTop === 0, name + ' starts at the top: ' + view.scrollTop);
    const header = document.querySelector('[data-artist-header]');
    check(!!header === !loved.includes(name), name + ' has a header with its albums');
    const visibility = selector => getComputedStyle(document.querySelector(selector)).visibility;
    check(visibility('[data-detail-scroll-header]') === 'hidden', 'the compact header replaces the page background');
    check(visibility('[data-compact-page-header] > .page-scroll-header-backdrop') === (header ? 'hidden' : 'visible'),
      name + ' has one header background');
    if (name === 'Artist 00') {
      row.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 50, clientY: 50}));
      await settle(100);
      const action = [...document.querySelectorAll('[data-menu-portal] button')]
        .find(button => button.textContent === '前往艺人');
      check(action, 'artist context menu includes the artist action');
      check(document.body.hasAttribute('data-cursor-menu-open'), 'an open menu shields the cards');
      action.click();
      await settle();
      const target = destinations.pop();
      check(target?.type === 'online_artist_detail' && target.data.id === 'artist-19', 'artist menu opens online');
      check(!document.body.hasAttribute('data-cursor-menu-open'), 'a closed menu releases the cards');
    }
    const headerTop = header?.getBoundingClientRect().top;
    const top = list.getBoundingClientRect().top;
    for (const target of [10, 1e6]) {
      view.scrollTop = target;
      await settle(50);
      check(view.scrollTop > 0 === scrolls, name + ' only scrolls when it does not fit: ' + view.scrollTop);
      check(Math.abs(list.getBoundingClientRect().top - top) < 1, name + ' moves the list: ' + list.getBoundingClientRect().top);
      check(!header || Math.abs(header.getBoundingClientRect().top - headerTop) < 1, name + ' keeps its name in place');
    }
    // At its end the page clears the floating player and nothing more.
    const end = document.querySelector('section').getBoundingClientRect().bottom;
    check(!scrolls || Math.abs(end - innerHeight) < 1, name + ' ends at the window edge: ' + end);
    if (header) {
      const title = header.querySelector('h2 button');
      if (name === 'Artist 01') {
        check(!title, 'the name of an artist without a page online is no link');
        row.dispatchEvent(new MouseEvent('dblclick', {bubbles: true}));
        const view = destinations.pop();
        check(view.type === 'artist_detail' && view.data.name === name, 'the list opens the library artist');
      } else {
        title.click();
        const view = destinations.pop();
        check(view.type === 'online_artist_detail' && view.data.provider === 'qq' &&
          view.data.id === (name === 'Artist 00' ? 'artist-19' : 'artist-38'), name + ' opens online');
      }
    }
  }
  const actions = async name => {
    let row;
    for (let top = 0; !row && top < list.scrollHeight; top += 200) {
      list.scrollTop = top;
      await settle(50);
      row = [...list.querySelectorAll('button')].find(button => button.textContent.startsWith(name));
    }
    row.click();
    await settle();
    const buttons = [...document.querySelectorAll('[data-artist-header] > div:last-child button')];
    check(buttons.length === 4, name + ' has four buttons: ' + buttons.length);
    return buttons.map(button => { const { left, top } = button.getBoundingClientRect(); return left + ',' + top; }).join(' ');
  };
  const place = await actions('Artist 00');
  const lineHeight = document.querySelector('[data-artist-header] h2').offsetHeight;
  for (const name of longNames) {
    check(await actions(name) === place, 'a long name leaves the buttons in place');
    const height = document.querySelector('[data-artist-header] h2').offsetHeight;
    check(height > lineHeight * 1.5 && height < lineHeight * 2.5, 'a long name takes two lines: ' + height + ' ' + lineHeight);
  }
  const filter = async label => {
    const trigger = document.querySelector('[aria-label="筛选和排序"]');
    trigger.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerType: 'mouse'}));
    trigger.click();
    await settle(200);
    [...document.querySelectorAll('[role="menu"] button')].find(button => button.textContent.trim() === label).click();
    await settle();
  };
  // Only the rows in view exist, so the names are collected while scrolling through the list.
  const artists = async () => {
    const names = new Set();
    for (let top = 0; top < list.scrollHeight; top += 200) {
      list.scrollTop = top;
      await settle(50);
      for (const row of list.querySelectorAll('button')) names.add(row.textContent.replace('已喜爱', ''));
    }
    return [...names].join('|');
  };
  let names;
  await filter('本地音乐');
  names = await artists();
  check(names === ['Artist 00', 'Artist 01', longNames[0]].join('|'), 'only artists with local songs: ' + names);
  await filter('在线音乐');
  names = await artists();
  check(names === ['Artist 00', 'Artist 02', ...loved, longNames[1]].join('|'), 'only online and loved artists: ' + names);
  flushSync(() => useNavigationStore.setState({currentTab: 'albums'}));
  await settle();
  const albums = () => [...document.querySelectorAll('[data-history-target^="album:"]')].length;
  check(albums() === 4, 'only albums with online songs: ' + albums());
  await filter('全部音乐');
  check(albums() > 4, 'all albums are back: ' + albums());
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('a library artist fills its own page with local and online songs', async (t) => {
  await runDomScenario(t, {
    name: 'library-artist-page',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import GlobalDetailStack from '@/components/layout/GlobalDetailStack';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
import { artistRecentItem } from '@/utils/recentCollections';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  const songs = Array.from({length: 40}, (_, index) => ({id: index, path: 'p' + index, title: 't' + index,
    artist: index < 39 ? 'Star' : 'Other', album: 'Album ' + index, duration: 1, year: 1980 + index}));
  Object.assign(songs[0], {path: 'online://qq/0', online: {provider: 'qq', id: '0', artist: 'Star',
    artists: [{id: 'star', name: 'Star'}]}});
  const photo = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9" fill="teal"/></svg>';
  const lookups = [];
  window.cerise = {
    local: {invoke: async method => method === 'library.getLibrarySongs' ? songs : []},
    online: {catalog: async (...request) => { lookups.push(request.join()); return photo; }},
  };
  document.getElementById('root').style.height = '100vh';
  createRoot(document.getElementById('root')).render(
    createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(GlobalDetailStack, {suspendAlbumVideo: false, pageEntered: true})));
  await wait(300);
  const push = useNavigationStore.getState().push;
  push({type: 'artist_detail', data: {name: 'Star'}});
  await wait(1200);
  const view = document.querySelector('[data-scroll-viewport]');
  const text = () => document.querySelector('section').textContent;
  const title = document.querySelector('section h2 button');
  check(title, 'the name links online');
  check(text().includes('Album 38') && !text().includes('Album 39'), 'lists the albums of this artist');
  const labels = [...document.querySelectorAll('section header button')].map(button => button.textContent);
  check(labels.join() === 'Star,播放,随机播放', 'the page has labelled buttons: ' + labels);
  const checkLayout = width => {
    const grid = document.querySelector('section .content-grid-large-host').getBoundingClientRect();
    for (const selector of ['section header .rounded-full', 'section h2 button', 'section header .grid']) {
      const box = document.querySelector(selector).getBoundingClientRect();
      check(Math.abs(box.left + box.right - grid.left - grid.right) < 2, selector + ' is centred at ' + width);
    }
    const more = document.querySelector('section button[aria-label="更多"]').getBoundingClientRect();
    check(Math.abs(more.right - grid.right) < 1 && more.top === 52, 'the menu sits in the top right corner at ' + width);
  };
  checkLayout('full width');
  const portrait = document.querySelector('section header img');
  check(lookups.join(' ') === 'personalArtistCover,qq,star,1' && portrait?.src === photo,
    'the portrait is the photo of the artist: ' + lookups + ' ' + portrait?.src);
  document.querySelector('[data-main-content-query]').style.width = '460px';
  await wait(300);
  checkLayout('460px');
  const {paddingLeft, paddingRight} = getComputedStyle(document.querySelector('.page-content-inset'));
  check(parseFloat(paddingLeft) + 10 === parseFloat(paddingRight),
    'both sides are as wide beside the sidebar: ' + paddingLeft + ' ' + paddingRight);
  view.scrollTop = 1e6;
  await wait(600);
  check(text().includes('Album 0'), 'online songs are listed too');
  const pushed = [];
  useNavigationStore.setState({push: view => pushed.push(view)});
  title.click();
  check(pushed[0]?.type === 'online_artist_detail' && pushed[0].data.id === 'star', 'the name opens online');
  useLibraryStore.setState({recentHistory: [artistRecentItem('Star', songs.slice(0, 2), 'cover.png'),
    artistRecentItem('Other', songs.slice(39), photo + '#cover')]});
  push({type: 'recent_history', data: {}});
  await wait(1200);
  const recent = name => document.querySelector('[data-history-target="artist:' + name + '"] img')?.src;
  check(lookups.length === 1 && recent('Star') === photo, 'recent artists show their photo: ' + recent('Star'));
  check(recent('Other') === photo + '#cover', 'an artist who is only local keeps the song cover: ' + recent('Other'));
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('library artists show their photo in search and listening statistics', async (t) => {
  await runDomScenario(t, {
    name: 'artist-photos',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import ListeningStatsPage from '@/features/settings/ListeningStatsPage';
import SearchPage from '@/features/search/SearchPage';
import { useSearchHistory } from '@/features/search/useSearchHistory';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  const photo = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>';
  const cover = photo + '#cover';
  const stats = {listened_ms: 60000, play_count: 1, listen_count: 1, completed_count: 1, skip_count: 0};
  const songs = [{id: 1, path: 'online://qq/1', title: 'One', artist: 'Star', album: 'A', duration: 1, cover_path: cover, stats,
    online: {provider: 'qq', id: '1', artist: 'Star', artists: [{id: 'star', name: 'Star'}]}},
    {id: 2, path: 'p2', title: 'Two', artist: 'Star local', album: 'B', duration: 1, cover_path: cover, stats}];
  const lookups = [];
  const calls = [];
  window.cerise = {
    local: {invoke: async method => calls.push(method) && method === 'history.listeningHours' ? {first: 0, hours: []}
      : ['library.getLibrarySongs', 'library.search', 'history.songStats'].includes(method) ? songs : []},
    online: {catalog: async (...request) => { lookups.push(request.join()); return photo; }},
  };
  document.getElementById('root').style.height = '100vh';
  const root = createRoot(document.getElementById('root'));
  const show = async page => {
    root.render(createElement('div', {className: 'main-content-query relative h-screen overflow-auto', 'data-main-content-query': ''},
      createElement(page)));
    await wait(1200);
  };
  const expect = (place, images) => check(images.join('|') === [photo, cover].join('|'), place + ' shows ' + images);
  const images = elements => [...elements].map(element => element.querySelector('img')?.src);

  useSearchHistory.setState({items: ['Star', 'Star local'].map(name => ({kind: 'artist', source: 'local', name, artist: '', cover}))});
  useNavigationStore.setState({currentPage: 'search', searchSource: 'local', searchQuery: ''});
  await show(SearchPage);
  expect('recent searches', images(document.querySelectorAll('.recent-search-card')));
  useSearchHistory.setState({items: [['artist', 'Star local'], ['album', 'B'], ['album', 'Gone']].map(([kind, name]) =>
    ({kind, source: 'local', name, artist: '', cover}))});
  await wait(300);
  const {push} = useNavigationStore.getState();
  const pushed = [];
  useNavigationStore.setState({push: view => pushed.push(view.type + ':' + view.data.name + ':' + view.data.songs.length)});
  calls.length = 0;
  for (const name of ['Star local', 'B', 'Gone']) {
    document.querySelector('[aria-label="打开' + name + '"]').click();
    // Only promise callbacks run before this, so nothing was loaded in between.
    await null; await null; await null;
  }
  check(pushed.join() === 'artist_detail:Star local:1,album_detail:B:1', 'library entries open at once: ' + pushed);
  await wait(300);
  check(!calls.some(method => method.startsWith('library.')), 'opening an entry loads nothing: ' + calls);
  useNavigationStore.setState({push});
  useNavigationStore.setState({searchQuery: 'star'});
  await wait(1200);
  expect('the search shelf', images(document.querySelectorAll('.search-artist')));
  check(images([document.querySelector('.search-top-card')])[0] === photo, 'the top result shows the photo');
  await show(ListeningStatsPage);
  [...document.querySelectorAll('button')].find(button => button.textContent === '艺人').click();
  await wait(600);
  expect('the ranking', images(document.querySelectorAll('.group.w-full')));
  check(lookups.length === 1, 'the photo is looked up once: ' + lookups);
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('a recent search can be removed from its menu', async (t) => {
  await runDomScenario(t, {
    name: 'remove-recent-search',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import RecentSearches from '@/features/search/RecentSearches';
import { useSearchHistory } from '@/features/search/useSearchHistory';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';

window.runScenario = async () => {
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  const calls = [];
  window.cerise = {local: {invoke: async method => { calls.push(method); return []; }}};
  const song = {id: 1, path: 'p1', title: 'Song', artist: 'Star', album: 'A', duration: 1};
  const entry = (kind, name) => ({kind, source: 'local', name, artist: '', cover: null});
  const online = {...entry('artist', 'Online'), source: 'qq', id: 'o'};
  useOnlineMusicSettings.setState({enabled: true});
  useSearchHistory.setState({items: [{kind: 'song', song}, entry('artist', 'Star'), online, entry('album', 'A')]});
  createRoot(document.getElementById('root')).render(createElement(RecentSearches));
  await wait(500);
  for (const [offered, left] of [['从资料库删除,删除记录', 'Star,Online,A'], ['删除记录', 'Online,A'], ['删除记录', 'A'], ['删除记录', '']]) {
    document.querySelector('.search-top-title').dispatchEvent(
      new MouseEvent('contextmenu', {bubbles: true, cancelable: true, clientX: 50, clientY: 50}));
    await wait(300);
    const menu = [...document.querySelectorAll('[data-menu-portal] button')].map(button => button.textContent.trim()).join();
    if (left === 'A' && menu !== '添加到播放列表...,播放,随机播放,加入播放队列,喜爱,前往艺人,删除记录')
      throw Error('the menu of an online artist offers ' + menu);
    const items = [...document.querySelectorAll('button')].filter(button => button.textContent.includes('删除'));
    if (items.map(item => item.textContent.trim()).join() !== offered)
      throw Error('the menu offers ' + items.map(item => item.textContent));
    items.at(-1).click();
    await wait(400);
    const titles = [...document.querySelectorAll('.search-top-title')].map(title => title.textContent).join();
    if (titles !== left) throw Error('left with ' + titles + ' instead of ' + left);
  }
  if (calls.some(method => /delete/i.test(method))) throw Error('the library was changed: ' + calls);
};`,
    plugin: sourceAliases,
  });
});

await test('online songs can be loved from every song list', async (t) => {
  await runDomScenario(t, {
    name: 'online-stars',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import GlobalDetailStack from '@/components/layout/GlobalDetailStack';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  const tracks = [1, 2].map(id => ({provider: 'qq', id: String(id), title: 't' + id, artist: 'Star', album: 'Album',
    album_id: 'album', artists: [{id: 'star', name: 'Star'}], duration: 60, cover: '', track_number: id, disc_number: 1}));
  const songs = tracks.map((online, index) => ({...online, id: index + 1, path: 'online://qq/' + online.id, online}));
  const album = {id: 'album', name: 'Album', cover: '', artists: tracks[0].artists, release_date: '2020-01-01',
    company: '', description: '', kind: '', genre: '', language: '', count: 2};
  window.cerise = {
    local: {invoke: async method => method === 'library.getLibrarySongs' ? songs
      : method === 'library.getFavorites' ? [songs[0]] : []},
    online: {catalog: async kind => kind === 'album' ? {album, tracks}
      : kind === 'artist' ? {id: 'star', name: 'Star', cover: '', banner: '', description: '', songs: tracks, songs_has_more: false}
      : {items: ['search', 'artistSongs'].includes(kind) ? tracks : [], has_more: false}},
  };
  await useLibraryStore.getState().refreshFavorites();
  createRoot(document.getElementById('root')).render(
    createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(GlobalDetailStack, {suspendAlbumVideo: false, pageEntered: true})));
  const pages = {
    'library album': {type: 'album_detail', data: {name: 'Album', artist: 'Star', songs}},
    'online album': {type: 'online_album_detail', data: {provider: 'qq', id: 'album', name: 'Album'}},
    'artist ranking': {type: 'online_artist_detail', tab: 'songs', data: {provider: 'qq', id: 'star', name: 'Star'}},
    'search results': {type: 'online_search_detail', tab: 'songs', data: {provider: 'qq', id: 't', name: 't'}},
  };
  for (const [name, view] of Object.entries(pages)) {
    useNavigationStore.getState().push(view);
    await wait(1200);
    // The page below stays in the document.
    const star = id => [...document.querySelectorAll('[data-history-target="online://qq/' + id + '"]')].at(-1)
      .querySelector('button[aria-pressed]');
    check(star(1)?.ariaPressed === 'true' && star(2)?.ariaPressed === 'false', 'the ' + name + ' has stars');
    check(getComputedStyle(star(1)).opacity === '1' && getComputedStyle(star(2)).opacity === '0',
      'the ' + name + ' marks the loved song');
    const { left, top, width, height } = star(1).getBoundingClientRect();
    check(left >= 0 && star(1).contains(document.elementFromPoint(left + width / 2, top + height / 2)),
      'the star of the ' + name + ' is within reach: ' + left);
  }
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('online cards share library actions between the more button and context menu', async (t) => {
  await runDomScenario(t, {
    name: 'online-card-menu',
    source: `import '@/index.css';
import PlaylistCard from '@/features/playlists/list/PlaylistCard';
import { FavoritesCardMenu, PlaylistCardMenu } from '@/features/playlists/list/PlaylistCardMenus';
import LocalAlbumCardMenu from '@/features/library/components/LocalAlbumCardMenu';
import { createElement as h } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OnlineAlbumCard from '@/features/online-music/OnlineAlbumCard';
import { CollectionCard, HighlightCard } from '@/features/online-music/OnlineRecommendations';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';
window.runScenario = async () => {
  window.cerise = {local: {resourceUrl: async () => null, invoke: async () => []}};
  const wait = () => new Promise(resolve => setTimeout(resolve, 250));
  const tracks = ['1','2'].map(id => ({id, provider:'qq', title:id, artist:'A', album:'B', cover:'', duration:30}));
  let loads = 0;
  const online = {id:'b',name:'B',artists:[{id:'a',name:'A'}],cover:'',release_date:''};
  onlineMusicService.album = async () => { loads++; return {album: online, tracks}; };
  onlineMusicService.tracks = async () => ({items: tracks, has_more: false});
  libraryService.ensureSong = async song => ({...song, id: Number(song.online.id)});
  libraryService.addOnlineSongs = async ids => useLibraryStore.setState({onlineLibraryIds: new Map(ids.map(id => ['online://qq/'+id,id]))});
  libraryService.savePlaylist = async (name,source,cover,ids) => {
    if (source !== 'qq/p' || ids.join() !== '1,2') throw Error('wrong source or order');
    useLibraryStore.setState({userPlaylists: new Map([[4,{id:4, source, name, song_count:2}]])});
  };
  const root = createRoot(document.getElementById('root'));
  const noop = () => {};
  const playlist = {id:'p',name:'Mix',cover:'',count:2};
  const menu = () => [...document.querySelectorAll('[data-menu-portal] button')];
  for (const album of [true,false]) {
    useLibraryStore.setState({userPlaylists: new Map(), onlineLibraryIds: new Map()});
    flushSync(() => root.render(album
      ? h(OnlineAlbumCard, {provider:'qq',album:online})
      : h(CollectionCard, {name:'Mix',target:{provider:'qq',playlist,play:noop},onOpen:noop,onPlay:noop})));
    await wait();
    if (album && loads) throw Error('album loaded before menu opened');
    const card = document.querySelector('[data-music-context-target]');
    const expected = ['添加到资料库','添加到播放列表...','播放','随机播放','加入播放队列',
      ...(album ? ['前往专辑','前往艺人'] : [])];
    for (const cursor of [false,true,false,true]) {
      if (cursor) card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:90,clientY:90}));
      else card.querySelector('button[aria-label="更多"]').click();
      await wait();
      const labels = menu().map(button=>button.textContent);
      if (labels.join() !== expected.join()) throw Error('menu ' + [album,cursor,labels,expected].join(' / '));
      if (cursor && expected[0] === '添加到资料库') {
        menu()[0].click();
        expected.shift();
        expected.push('从资料库删除');
      } else if (cursor) window.dispatchEvent(new CustomEvent('app:close-cursor-menus'));
      else card.querySelector('button[aria-label="更多"]').click();
      await wait();
    }
  }
  for (const id of ['a','other']) {
    useNavigationStore.setState({activeOverlay: {type:'online_artist_detail', data:{provider:'qq', id, name:id}}});
    flushSync(() => root.render(h(OnlineAlbumCard, {key:id, provider:'qq', album:online})));
    await wait();
    document.querySelector('button[aria-label="更多"]').click();
    await wait();
    const labels = menu().map(button => button.textContent);
    if (!labels.includes('前往专辑') || labels.includes('前往艺人') === (id === 'a')) throw Error('album menu on artist ' + id + ': ' + labels);
    document.querySelector('button[aria-label="更多"]').click();
    await wait();
  }
  useNavigationStore.setState({activeOverlay: null});
  // Highlights show no more button, but keep the whole menu on right-click.
  for (const target of [{provider:'qq',id:'b',name:'B'},{provider:'qq',playlist,play:noop},undefined]) {
    flushSync(() => root.render(h(HighlightCard, {key:JSON.stringify(target), onMenu:noop,
      item:{key:'k',target,reason:'',title:'Mix',subtitle:'',cover:'',open:noop,play:noop}})));
    await wait();
    const card = document.querySelector('[data-music-context-target]');
    if ([...card.querySelectorAll('[aria-haspopup]')].some(button => button.checkVisibility())) throw Error('highlight shows a more button');
    card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:90,clientY:90}));
    await wait();
    const labels = menu().map(button => button.textContent).join();
    if (!labels.includes('添加到播放列表...,播放,随机播放,加入播放队列')) throw Error('highlight menu: ' + labels);
    window.dispatchEvent(new CustomEvent('app:close-cursor-menus'));
    await wait();
  }
  const pl = {id: 9, name: 'Local', song_count: 2};
  let edited;
  flushSync(() => root.render(h(PlaylistCard, {name:pl.name, count:2, coverId:'local', onOpen:noop},
    h(PlaylistCardMenu, {pl, setEditPlaylist:item => edited = item}))));
  await wait();
  const card = document.querySelector('[data-music-context-target]');
  for (const cursor of [false,true]) {
    edited = null;
    if (cursor) card.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:90,clientY:90}));
    else card.querySelector('button[aria-label="更多"]').click();
    await wait();
    const labels = menu().map(button => button.textContent);
    if (labels.join() !== '编辑信息,添加到播放列表...,播放,随机播放,加入播放队列,删除播放列表') throw Error('local menu: ' + labels);
    menu()[0].click();
    await wait();
    if (edited !== pl) throw Error('wrong playlist editor target');
  }
  libraryService.getLibrarySongs = async () => [{id:1, path:'local', artist:'A', album:'B', title:'Track', duration:40}];
  for (const favorites of [true,false]) {
    flushSync(() => root.render(h('div', {'data-music-context-target':true}, favorites
      ? h(FavoritesCardMenu, {count:1, handlePlayFavorites:noop, handleAddFavorites:noop})
      : h(LocalAlbumCardMenu, {name:'B', artist:'A', onPlay:noop}))));
    await wait();
    const target = document.querySelector('[data-music-context-target]');
    let labels;
    for (const cursor of [false,true]) {
      if (cursor) target.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:90,clientY:90}));
      else target.querySelector('button[aria-label="更多"]').click();
      await wait();
      const current = menu().map(button=>button.textContent).join();
      if (cursor && current !== labels) throw Error('different card menus: ' + current);
      labels = current;
      if (favorites ? current !== '添加到播放列表...,播放,随机播放,加入播放队列' :
        !current.includes('编辑信息') || !current.includes('从资料库删除') || !current.includes('前往专辑,前往艺人')) throw Error('unexpected menu ' + current);
      if (cursor) window.dispatchEvent(new CustomEvent('app:close-cursor-menus'));
      else target.querySelector('button[aria-label="更多"]').click();
      await wait();
    }
  }
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('album and playlist details place their cover, buttons and songs alike', async (t) => {
  await runDomScenario(t, {
    name: 'detail-layout',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ScrollArea from '@/components/common/ScrollArea';
import AlbumDetailView from '@/features/library/components/AlbumDetailView';
import OnlineDetailPage from '@/features/online-music/OnlineDetailPage';
import OnlinePlaylistDetail from '@/features/online-music/OnlinePlaylistDetail';
import { CollectionCard } from '@/features/online-music/OnlineRecommendations';
import { recommendationKey } from '@/utils/recommendation';
import { useDialogStore } from '@/store/useDialogStore';
import { libraryService } from '@/services/libraryService';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useAddToPlaylistStore } from '@/store/useAddToPlaylistStore';
import PlaylistDetail from '@/features/playlists/detail/PlaylistDetail';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

window.runScenario = async () => {
  const settle = (time = 500) => new Promise(resolve => setTimeout(resolve, time));
  const songs = Array.from({length: 3}, (_, id) =>
    ({id, path: 'p' + id, title: 't' + id, artist: 'A', album: 'B', duration: 60}));
  const tracks = songs.map(({title}) =>
    ({provider: 'qq', id: title, media_id: '', album_id: 'b', title, artist: 'A', artists: [{id: 'a', name: 'A'}], album: 'B', duration: 60, cover: ''}));
  window.cerise = {local: {resourceUrl: async () => null, invoke: async method =>
    method === 'library.getFavorites' ? songs : []}, online: {catalog: async () => ({items: [], has_more: false})}};
  onlineMusicService.album = async () => ({tracks,
    album: {id: 'b', name: 'B', cover: '', artists: tracks[0].artists, release_date: '2024', count: 3}});
  const registered = new Map(), lists = [];
  libraryService.ensureSong = async song => {
    const id = tracks.findIndex(track => track.title === song.title) + 1;
    registered.set(id, song.path);
    return {...song, id};
  };
  libraryService.addOnlineSongs = async ids => {
    const entries = new Map(useLibraryStore.getState().onlineLibraryIds);
    for (const id of ids) entries.set(registered.get(id), id);
    useLibraryStore.setState({onlineLibraryIds: entries});
  };
  useLibraryStore.setState({userPlaylists: new Map()});
  libraryService.savePlaylist = async (name, source, cover, ids) => {
    lists.push({name, source, ids});
    useLibraryStore.setState({userPlaylists: new Map([[1, lists[0]]])});
  };
  const noop = () => {};
  const pages = {
    album: createElement(AlbumDetailView, {album: {name: 'B', artist: 'A', cover: null, songs}, moreAlbums: [],
      onPlay: noop, onPlayAll: noop, onShuffle: noop, onOpenAlbum: noop, onPlayAlbum: noop}),
    onlineAlbum: createElement(OnlineDetailPage,
      {kind: 'album', active: true, playVideo: false, target: {provider: 'qq', id: 'b', name: 'B'}}),
    playlist: createElement(PlaylistDetail, {id: 'favorites', name: 'F', isVisible: true}),
    onlinePlaylist: createElement(OnlinePlaylistDetail, {active: true,
      target: {provider: 'qq', id: 'l', name: 'L', tracks, playlist: {id: 'l', name: 'L', cover: '', count: 3}}}),
  };
  const root = createRoot(document.getElementById('root'));
  const seen = {};
  for (const [name, page] of Object.entries(pages)) {
    flushSync(() => root.render(createElement('div', {key: name, className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(ScrollArea, {className: 'h-full'}, page))));
    for (const width of [1400, 700]) {
      document.querySelector('.main-content-query').style.width = width + 'px';
      await settle();
      const box = element => { const {left, top, width, height} = element.getBoundingClientRect(); return [left, top, width, height].map(Math.round); };
      const button = text => [...document.querySelectorAll('header button')].find(item => item.checkVisibility() && (item.ariaLabel ?? item.textContent) === text);
      const cover = box(document.querySelector('header .rounded-cover-lg'));
      const play = box(button('播放')), shuffle = box(button('随机播放'));
      const row = box(document.querySelector('[data-history-position]'));
      const round = name === 'onlinePlaylist' || name === 'onlineAlbum';
      if (!button('更多')) throw Error('missing detail menu: ' + name);
      if (name === 'playlist' && width === 700) {
        button('更多').click();
        await settle(200);
        const labels = [...document.querySelectorAll('.menu-dropdown button')].map(item => item.textContent);
        if (labels.join() !== '添加到播放列表...,播放,随机播放,加入播放队列') throw Error('favorites menu: ' + labels);
        button('更多').click();
        await settle(200);
      }
      const roundShuffle = round || width === 700;
      if (!button('随机播放').textContent !== roundShuffle) throw Error('shuffle of ' + name + ' at ' + width + ' is labelled: ' + !roundShuffle);
      if (width === 700) {
        const more = box(button('更多'));
        if (!(shuffle[0] < play[0] && play[0] < more[0] && shuffle[2] === 36 && shuffle[1] === play[1] && more[1] === play[1]))
          throw Error('narrow buttons surround play: ' + JSON.stringify({name, shuffle, play, more}));
      }
      if (round) {
        const add = box(button('添加到资料库'));
        if (!(shuffle[0] < play[0] && play[0] < add[0] && shuffle[2] === 36 && add[2] === 36))
          throw Error('round buttons surround play: ' + JSON.stringify({shuffle, play, add}));
        if (width === 700) {
          button('更多').click();
          await settle(150);
          const before = [...document.querySelectorAll('.menu-dropdown button')];
          if (before.length !== (name === 'onlineAlbum' ? 6 : 5) || before.some(item => item.textContent === '前往专辑') || before[0].textContent !== '添加到资料库' || before.some(item => item.textContent === '从资料库删除')) throw Error('unsaved menu');
          before.find(item => item.textContent === '加入播放队列').click();
          await settle(240);
          const queued = useLibraryStore.getState().playlist.slice(-3);
          if (queued.length !== 3 || !queued.every(item => item.is_queue_item)) throw Error('queue missing songs');
          if (name === 'onlineAlbum') {
            const row = document.querySelector('[data-history-position]');
            if (row.querySelector('[aria-label="添加到资料库"], [aria-label="已添加到资料库"]')) throw Error('unexpected inline library button');
            [...row.querySelectorAll('button')].at(-1).click();
            await settle(150);
            const rowActions = [...document.querySelectorAll('.menu-dropdown button')];
            const artistAction = rowActions.find(item => item.textContent === '前往艺人');
            if (artistAction?.parentElement.textContent !== '前往艺人') throw Error('artist navigation must have its own group in an album');
            if (rowActions.slice(0, 4).map(item => item.textContent).join() !== '添加到资料库,添加到播放列表...,播放,加入播放队列') throw Error('song menu: ' + rowActions.map(item => item.textContent));
            rowActions[0].click();
            await settle(230);
            if (row.querySelector('[aria-label="已添加到资料库"]')) throw Error('unexpected inline checkmark');
            if (useLibraryStore.getState().onlineLibraryIds.size !== 1 || !button('添加到资料库'))
              throw Error('one track must not mark the album as saved');
            button('更多').click();
            await settle(150);
            const partial = [...document.querySelectorAll('.menu-dropdown button')];
            if (partial[0].textContent !== '添加到资料库') throw Error('cannot complete partial album');
            partial.find(item => item.textContent === '从资料库删除').click();
            await settle(220);
            const dialog = useDialogStore.getState().deleteConfirm;
            if (!dialog.isOpen || dialog.items[0].songs.length !== 1 || dialog.items[0].songs[0].title !== 't0')
              throw Error('partial album deletion includes unsaved tracks');
            useDialogStore.getState().closeDeleteConfirm();
          }
          button('更多').click();
          await settle(150);
          document.querySelector('.menu-dropdown button').click();
          await settle(250);
          if (!button('已添加到资料库')?.disabled || useAddToPlaylistStore.getState().isOpen)
            throw Error('failed to save ' + name);
          if (name === 'onlinePlaylist' && (lists.length !== 1 || lists[0].ids.join() !== '1,2,3'))
            throw Error('playlist order changed');
          button('更多').click();
          await settle(100);
          const labels = [...document.querySelectorAll('.menu-dropdown button')].map(button => button.textContent);
          const expected = ['添加到播放列表...', '播放', '随机播放', '加入播放队列',
            ...(name === 'onlineAlbum' ? ['前往艺人'] : []), '从资料库删除'];
          if (labels.join() !== expected.join()) throw Error('wrong collection menu: ' + labels.join());
          const item = [...document.querySelectorAll('.menu-dropdown button')].find(el => el.textContent === '添加到播放列表...');
          item.click();
          await settle(80);
          if (useAddToPlaylistStore.getState().songsToAdd.length !== 3) throw Error('missing songs in sheet');
          useAddToPlaylistStore.getState().close();
          if (name === 'onlineAlbum') {
            await settle(200);
            button('更多').click();
            await settle(150);
            const remove = [...document.querySelectorAll('.menu-dropdown button')].find(item => item.textContent === '从资料库删除');
            remove.click();
            await settle(200);
            const dialog = useDialogStore.getState().deleteConfirm;
            if (!dialog.isOpen || dialog.items[0].title !== 'B' || dialog.items[0].songs.length !== 3)
              throw Error('wrong album delete target');
            useDialogStore.getState().closeDeleteConfirm();
          }
        }
      } else (seen[width + ' buttons'] ??= {})[name] = width === 1400 ? {play, shuffle} : {play: play.slice(2), shuffle: shuffle.slice(2)};
      (seen[width] ??= {})[name] = width === 1400
        ? {cover, play: [play[1], play[3]], row, title: box(document.querySelector('h1'))[0]}
        // Stacked, the text above the buttons moves them; playlists also make room above their
        // cover for the search and sort buttons.
        : {cover: [cover[0], cover[1] - (name.toLowerCase().endsWith('playlist') ? 32 : 0), cover[2], cover[3]],
          play: play[3], row: [row[0], row[1] - play[1], row[2], row[3]]};
    }
  }
  const differing = Object.values(seen).filter(all =>
    Object.values(all).some(page => JSON.stringify(page) !== JSON.stringify(all.album)));
  if (differing.length) throw Error('details differ: ' + JSON.stringify(differing));
  const recommendation = {kind:'personalMix'};
  const mix = {id:recommendationKey(recommendation), name:'Mix', songs, play:noop};
  lists.length = 0;
  flushSync(() => root.render(createElement(CollectionCard, {name:mix.name, target:mix, onPlay:noop, onOpen:noop})));
  await settle();
  document.querySelector('[data-music-context-target] button[aria-label="更多"]').click();
  await settle(200);
  [...document.querySelectorAll('.menu-dropdown button')].find(button => button.textContent === '添加到资料库').click();
  await settle(250);
  const personal = {id:'new-decision', recommendation, name:mix.name, songs, playlist:{id:'new-decision',name:mix.name,count:3,owned:false,cover:''}};
  flushSync(() => root.render(createElement(ScrollArea, {className:'h-screen'}, createElement(OnlinePlaylistDetail, {active:true, target:personal}))));
  await settle();
  document.querySelector('header button[aria-label="更多"]').click();
  await settle(200);
  const mixLabels = [...document.querySelectorAll('.menu-dropdown button')].map(button => button.textContent);
  if (mixLabels.includes('添加到资料库') || !mixLabels.includes('从资料库删除')) throw Error('inconsistent mix: ' + mixLabels);
  // The button is there from the first frame, and what needs every song waits for them.
  for (const [name, load, page] of [
    ['playlist', 'tracks', createElement(OnlinePlaylistDetail, {active: true, target: {provider: 'qq', id: 'slow', name: 'S', playlist: {id: 'slow', name: 'S', cover: '', count: 1}}})],
    ['album', 'album', createElement(OnlineDetailPage, {kind: 'album', active: true, playVideo: false, target: {provider: 'qq', id: 'slow', name: 'S'}})],
  ]) {
    const loaded = onlineMusicService[load];
    onlineMusicService[load] = () => new Promise(() => {});
    flushSync(() => root.render(createElement(ScrollArea, {key: 'slow ' + name, className: 'h-screen'}, page)));
    const more = document.querySelector('header button[aria-label="更多"]');
    if (!more) throw Error('the menu button waits for the songs of the ' + name);
    more.click();
    await settle(200);
    const items = [...document.querySelectorAll('.menu-dropdown button')];
    if (!items.length || items.some(item => !item.disabled)) throw Error('actions without songs: ' + name);
    onlineMusicService[load] = loaded;
  }
  const saved = {id: 12, source: 'qq/123', name: 'Saved', updated_at: new Date().toISOString()};
  const cover = 'https://y.gtimg.cn/new.jpg';
  useLibraryStore.setState({userPlaylists: new Map([[saved.id, saved]]), recentHistory: [{id: 'playlist:12', title: 'Saved', songCount: 2}]});
  onlineMusicService.accounts = async () => [{provider: 'qq', connected: true}];
  onlineMusicService.playlists = async () => ({items: [{id: '123', name: 'Old title', cover}], has_more: false});
  let ordered = [1, 2], requests = 0;
  libraryService.getPlaylistSongs = async () => ordered.map(id => ({...songs[id-1], id, unique_id: id, online: tracks[id-1]}));
  onlineMusicService.tracks = async (provider, id) => {
    if (provider !== 'qq' || id !== '123') throw Error('wrong source');
    return {items: ++requests === 1 ? [tracks[2], tracks[0]] : [], has_more: false, playlist: {name: 'New title', cover: ''}};
  };
  libraryService.syncPlaylist = async (id, source, ids, details) => {
    if (id !== saved.id || source !== saved.source) throw Error('wrong playlist');
    if (details.name !== 'New title' || details.cover !== cover) throw Error('wrong playlist details');
    ordered = ids;
    useLibraryStore.setState({userPlaylists: new Map([[id, {...saved, name: details.name, cover_path: details.cover}]])});
  };
  flushSync(() => root.render(createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
    createElement(ScrollArea, {className: 'h-full'}, createElement(PlaylistDetail, {...saved, isVisible: true})))));
  await settle();
  if (!document.querySelector('header').textContent.includes('只读')) throw Error('missing read-only label');
  const sync = async () => {
    document.querySelector('header button[aria-label="更多"]').click();
    await settle(180);
    [...document.querySelectorAll('.menu-dropdown button')].find(button => button.textContent === '同步在线歌单').click();
  };
  await sync();
  await settle();
  const recent = useLibraryStore.getState().recentHistory[0];
  if (document.querySelector('header h1').textContent !== 'New title' || recent.title !== 'New title' || recent.cover_path !== cover) throw Error('stale playlist details');
  if (ordered.join() !== '3,1' || !document.body.textContent.includes('t2')) throw Error('refresh did not replace tracks');
  await sync();
  await settle();
  if (requests !== 2 || ordered.join() !== '3,1') throw Error('empty response replaced saved songs');
  const host = document.querySelector('.main-content-query');
  const input = document.querySelector('input[placeholder="搜索播放列表内..."]');
  const field = input.closest('.rounded-full'), sort = document.querySelector('button[aria-label="排序方式"]');
  if (!sort) throw Error('missing sort button');
  const edges = element => { const {left, right} = element.getBoundingClientRect(); return [left, right].map(Math.round); };
  for (const width of [500, 1000]) {
    host.style.width = width + 'px';
    await settle(400);
    const page = edges(document.querySelector('header'));
    if (!sort.checkVisibility({visibilityProperty: true}) || edges(sort)[1] !== page[1] || edges(field)[1] !== page[1] - 36) throw Error('closed search: ' + [width, page, edges(field), edges(sort)]);
    field.click();
    await settle(400);
    const open = edges(field);
    if (width === 500 ? open.join() !== page.join() || sort.checkVisibility({visibilityProperty: true}) : open[1] - open[0] !== 256 || edges(sort)[1] !== page[1])
      throw Error('open search: ' + [width, page, open, edges(sort)]);
    if (field.textContent) throw Error('a count before searching: ' + field.textContent);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 't2');
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await settle(100);
    if (field.textContent !== '1 首歌曲') throw Error('search count: ' + field.textContent);
    field.querySelector('button').click();
    await settle(400);
  }
  document.querySelector('header button[aria-label="更多"]').click();
  await settle(180);
  const remove = [...document.querySelectorAll('.menu-dropdown button')].find(button => button.textContent === '从资料库删除');
  if (remove.closest('.menu-dropdown').textContent.includes('编辑信息')) throw Error('editable synced playlist');
  remove.click();
  await settle(200);
  const confirmation = useDialogStore.getState().deleteConfirm;
  if (!confirmation.isOpen || confirmation.items[0].id !== saved.id) throw Error('wrong delete target');
  useDialogStore.getState().closeDeleteConfirm();
  const row = document.querySelector('[data-history-position]');
  row.querySelectorAll('button')[row.querySelectorAll('button').length - 1].click();
  await settle(200);
  const menu = document.querySelector('.menu-dropdown');
  if (!menu || !menu.textContent.includes('添加到播放列表') || !menu.textContent.includes('编辑信息') || menu.textContent.includes('从播放列表移除')) throw Error('read-only menu: ' + menu?.textContent);
  const local = {id: 13, name: 'Local'};
  libraryService.getPlaylistSongs = async () => [];
  useLibraryStore.setState({userPlaylists: new Map([[local.id, local]])});
  flushSync(() => root.render(createElement('div', {key: 'local', className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
    createElement(ScrollArea, {className: 'h-full'}, createElement(PlaylistDetail, {...local, isVisible: true})))));
  await settle();
  if (document.querySelector('header .cover-reveal')) throw Error('unexpected cover overlay');
  document.querySelector('header button[aria-label="更多"]').click();
  await settle(180);
  const actions = [...document.querySelectorAll('.menu-dropdown button')];
  if (actions.map(button => button.textContent).join() !== '编辑信息,删除播放列表') throw Error('empty playlist actions: ' + actions.map(button => button.textContent));
  actions[0].click();
  await settle(250);
  if (document.querySelector('[role=dialog] input')?.value !== local.name) throw Error('missing local playlist editor');
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('the quality badge changes together with a prepared song', async (t) => {
  await runDomScenario(t, {
    name: 'quality-badge',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OnlineAudioQuality from '@/features/online-music/OnlineAudioQuality';
import { preparedAudioQuality } from '@/features/online-music/preparedAudioQuality';
import { loadAudio } from '@/hooks/playback/playbackLoading';
import { usePlayerStore } from '@/store/usePlayerStore';
window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const wait = time => new Promise(resolve => setTimeout(resolve, time));
  let session = 0, opened;
  window.cerise = {
    online: {fetchLyrics: () => new Promise(() => {})},
    local: {onEvent: () => () => {}, invoke: async method => {
      if (method === 'audio.beginLoad') return ++session;
      if (method === 'audio.online') return new Promise((resolve, reject) => { opened = {resolve, reject}; });
      return null;
    }},
  };
  const Badge = () => createElement(OnlineAudioQuality, {path: usePlayerStore(state => state.metadata?.path), variant: 'badge'});
  const badge = () => document.querySelector('#root > span');
  const load = id => {
    opened = undefined;
    const path = 'online://qq/' + id;
    const song = {path, title: id, online: {provider: 'qq', id}};
    const loading = loadAudio(path, song, 'select', false);
    return {
      async open(quality) {
        while (!opened) await wait(5);
        opened.resolve({session_id: session, path, status: 'paused', position: 0, quality});
        const snapshot = await loading;
        flushSync(() => usePlayerStore.getState().setPlaybackSnapshot(snapshot, song));
      },
      async fail() {
        while (!opened) await wait(5);
        opened.reject(Error('offline'));
        await loading.catch(() => {});
      },
    };
  };
  flushSync(() => createRoot(document.getElementById('root')).render(createElement(Badge)));
  await load('1').open('lossless');
  await wait(600);
  const first = badge(), text = first.textContent;
  const still = () => badge() === first && getComputedStyle(first).opacity === '1';
  preparedAudioQuality.set('online://qq/2', 'lossless');
  const second = load('2');
  await wait(300);
  check(still(), 'the badge blinked while loading');
  await second.open('lossless');
  await wait(100);
  check(still(), 'the badge blinked once loaded');
  preparedAudioQuality.set('online://qq/3', 'hires');
  const third = load('3');
  await wait(800);
  check(badge() && badge().textContent !== text, 'a prepared quality must show before the audio has opened');
  await third.open('hires');
  const fourth = load('4');
  await wait(400);
  check(!badge(), 'the previous quality must not stand in for an unknown one');
  await fourth.open('lossless');
  await wait(600);
  check(badge()?.textContent === text, 'the opened audio must show its quality');
  await load('3').fail();
  await wait(400);
  check(!badge(), 'a song that failed to load has no quality');
};`,
    plugin: sourceAliases,
  });
});

await test('song list stars keep their distance from the sidebar at every width', async (t) => {
  await runDomScenario(t, {
    name: 'star-inset',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import RetainedMediaPage from '@/components/layout/RetainedMediaPage';
import Library from '@/features/library/Library';
import PlaylistDetail from '@/features/playlists/detail/PlaylistDetail';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 500) => new Promise(resolve => setTimeout(resolve, time));
  const songs = Array.from({length: 20}, (_, id) =>
    ({id, path: 'p' + id, title: 't' + id, artist: 'A', album: 'B', duration: 60}));
  window.cerise = {local: {invoke: async method =>
    ['library.getLibrarySongs', 'library.getFavorites'].includes(method) ? songs : []}};
  useNavigationStore.setState({currentPage: 'library', currentTab: 'songs'});
  const root = createRoot(document.getElementById('root'));
  const pages = {
    library: createElement(Library),
    playlist: createElement(PlaylistDetail, {id: 'favorites', name: 'F', isVisible: true}),
  };
  for (const name of Object.keys(pages)) {
    flushSync(() => root.render(createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(RetainedMediaPage, {key: name, active: true, scrollKey: 1}, pages[name]))));
    const page = document.querySelector('.main-content-query');
    const seen = [];
    for (const width of [1400, 800, 420]) {
      page.style.width = width + 'px';
      await settle();
      seen.push(document.querySelector('[data-history-target="p0"] button svg').getBoundingClientRect().left);
    }
    check(seen[0] > 0 && seen.every(left => left === seen[0]), name + ' stars move with the width: ' + seen);
  }
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('the artist list creates only the rows in view and returns to its position', async (t) => {
  await runDomScenario(t, {
    name: 'artist-list',
    source: `import 'fixture:bridge';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ArtistSplitView from '@/features/library/components/ArtistSplitView';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = (time = 150) => new Promise(resolve => setTimeout(resolve, time));
  window.cerise = {local: {resourceUrl: async () => null, invoke: async () => []}, online: {}};
  document.head.insertAdjacentHTML('beforeend',
    '<style>body{margin:0} nav button{display:block;box-sizing:border-box;width:100%;padding:0;border:0} .wide nav{height:520px;overflow-y:auto}</style>');
  const artists = Array.from({length: 1000}, (_, id) => ({name: 'Artist ' + id, cover: null, count: 1, albumCount: 1,
    songs: [{id, path: 'p' + id, title: 'T', artist: 'Artist ' + id, album: 'B' + id, duration: 60}]}));
  const opened = [];
  const noop = () => {};
  let root;
  const open = width => {
    root = createRoot(document.getElementById('root'));
    flushSync(() => root.render(createElement('div', {'data-scroll-viewport': true, 'data-main-content-query': true,
      className: width < 700 ? 'narrow' : 'wide', style: {width, height: 520, overflowY: 'auto'}},
      createElement(ArtistSplitView, {artists, onPlayArtist: noop, onShuffleArtist: noop, onPlayAlbum: noop,
        onShuffleAlbum: noop, onOpenAlbum: noop, onOpenArtist: artist => opened.push(artist.name)}))));
  };
  const list = () => document.querySelector('nav');
  const page = () => document.querySelector('[data-scroll-viewport]');
  const rows = () => [...document.querySelectorAll('nav button')];
  const row = id => rows().find(item => item.textContent === 'Artist ' + id);
  const at = (id, top) => Math.abs(row(id)?.getBoundingClientRect().top - top) < 1;

  open(1000);
  await settle();
  check(rows().length >= 10 && rows().length < 60, 'only rows in view exist: ' + rows().length);
  check(list().scrollHeight === 52000, 'the list keeps its full height: ' + list().scrollHeight);
  list().scrollTop = 26000;
  await settle();
  check(at(500, 0) && rows().length < 60, 'rows follow the list: ' + rows()[0].textContent);
  flushSync(() => row(503).click());
  check(row(503).getAttribute('aria-current') === 'true' && at(500, 0), 'selecting keeps the position');
  root.unmount();
  open(1000);
  check(list().scrollTop === 26000, 'the position is there before any row: ' + list().scrollTop);
  await settle();
  check(at(500, 0) && row(503).getAttribute('aria-current') === 'true', 'the list returns with its selection');
  root.unmount();

  open(600);
  await settle();
  check(page().scrollHeight === 64000 && rows().length < 60, 'a narrow list fills the page: ' + [page().scrollHeight, rows().length]);
  page().scrollTop = 32000;
  await settle();
  check(at(500, 0), 'its rows follow the page: ' + rows()[0].textContent);
  row(501).click();
  check(opened.join() === 'Artist 501', 'its rows open the artist');
};`,
    plugin: bridgedSources,
  });
});

await test('the library pages can list only favorites, with and without online music', async (t) => {
  await runDomScenario(t, {
    name: 'library-favorites',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import RetainedMediaPage from '@/components/layout/RetainedMediaPage';
import Library from '@/features/library/Library';
import { useOnlineMusicSettings } from '@/features/online-music/useOnlineMusicSettings';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const settle = (time = 300) => new Promise(resolve => setTimeout(resolve, time));
  const expect = (label, actual, expected) => {
    if (actual.join() !== expected) throw Error(label + ': ' + actual.join());
  };
  const songs = [['Ann', 'Mixed'], ['Bob', 'Mixed'], ['Bob', 'Plain']].map(([artist, album], index) =>
    ({id: index + 1, path: 'p' + (index + 1), title: 't' + (index + 1), artist, album, duration: 60}));
  window.cerise = {local: {invoke: async method => method === 'library.getLibrarySongs' ? songs : []}};
  useLibraryStore.setState({favoriteSet: new Set([1]), favoritesLoaded: true,
    favoriteArtists: new Map([['bob', {name: 'Bob', provider: null, id: null, cover: null}]])});
  useOnlineMusicSettings.setState({enabled: true});
  useNavigationStore.setState({currentPage: 'library', currentTab: 'songs'});
  document.getElementById('root').style.height = '100vh';
  flushSync(() => createRoot(document.getElementById('root')).render(
    createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(RetainedMediaPage, {active: true, scrollKey: 1}, createElement(Library)))));
  await settle(800);
  const shown = async (tab, prefix) => {
    useNavigationStore.setState({currentTab: tab});
    await settle(500);
    return [...document.querySelectorAll('[data-history-target^="' + prefix + '"]')]
      .map(item => item.dataset.historyTarget.slice(prefix.length));
  };
  const albumNames = async () => (await shown('albums', 'album:')).length + ':' +
    ['Mixed', 'Plain'].filter(name => [...document.querySelectorAll('span')].some(span => span.textContent === name)).join('+');
  const menu = async () => {
    const trigger = document.querySelector('[aria-label="筛选和排序"]');
    trigger.dispatchEvent(new PointerEvent('pointerdown', {bubbles: true, cancelable: true, pointerType: 'mouse'}));
    trigger.click();
    await settle();
    return [...document.querySelectorAll('[role="menu"] button')];
  };
  const toggle = async () => {
    (await menu()).find(button => button.textContent.trim() === '仅喜爱').click();
    await settle();
  };

  expect('all songs', await shown('songs', 'p'), '1,2,3');
  await toggle();
  expect('favorite songs', await shown('songs', 'p'), '1');
  expect('albums with a favorite song', [await albumNames()], '1:Mixed');
  expect('favorite artists', await shown('artists', 'artist:'), 'Bob');
  flushSync(() => useLibraryStore.setState({favoriteSet: new Set([3])}));
  expect('songs follow the marks', await shown('songs', 'p'), '3');
  await toggle();
  expect('all songs again', await shown('songs', 'p'), '1,2,3');

  flushSync(() => useOnlineMusicSettings.setState({enabled: false}));
  expect('menu without online music', (await menu()).map(button => button.textContent.trim()), '仅喜爱,排序方式');
  document.querySelector('[role="menu"] button').click();
  await settle();
  expect('favorite songs without online music', await shown('songs', 'p'), '3');
};`,
    plugin: sourceAliases,
  });
});

await test('cover shelves fill their row with whole columns at every width', async (t) => {
  await runDomScenario(t, {
    name: 'shelf-columns',
    source: `import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import HorizontalShelf from '@/components/common/HorizontalShelf';
import NearbyShelf from '@/components/common/NearbyShelf';
import '@/features/online-music/OnlineRecommendations.css';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const settle = () => new Promise(resolve => setTimeout(resolve, 100));
  const shelf = className => createElement(HorizontalShelf, {key: className, label: className, className},
    Array.from({length: 12}, (_, id) => createElement('div', {key: id, style: {height: 20}})));
  const cards = shelf('recommendation-collection-shelf');
  const portraits = shelf('recommendation-feature-shelf');
  const root = createRoot(document.getElementById('root'));
  const kinds = ['recent-shelf', 'album-shelf', 'recommendation-collection-shelf', 'recommendation-feature-shelf'];
  // Content width, then the columns of cover and portrait shelves.
  for (const [width, covers, features] of [[440, 2, 2], [600, 3, 2], [914, 4, 3], [1154, 5, 4],
    [1420, 6, 5], [1634, 7, 6], [1762, 7, 6], [2274, 8, 7], [3150, 8, 7]]) {
    flushSync(() => root.render(createElement('div', {key: width, 'data-scroll-viewport': '',
      style: {width: width + 60, height: 600, overflowY: 'auto', scrollbarWidth: 'none'}},
      createElement('div', {className: 'online-recommendations', style: {margin: '0 30px'}},
        shelf('recent-shelf'), shelf('album-shelf'),
        createElement(NearbyShelf, null, cards), createElement(NearbyShelf, {layout: 'featured'}, portraits),
        createElement('div', {style: {height: 9000}}),
        createElement(NearbyShelf, null, cards), createElement(NearbyShelf, {layout: 'featured'}, portraits)))));
    const nearby = [...document.querySelectorAll('.nearby-shelf')];
    const [cardSpace, portraitSpace] = nearby.slice(2).map(item => item.childElementCount ? 0 : item.offsetHeight);
    await settle();
    const widths = kinds.map(kind => {
      const items = [...document.querySelector('.horizontal-shelf.' + kind + ' > div').children];
      const count = kind === 'recommendation-feature-shelf' ? features : covers;
      const left = items[0].getBoundingClientRect().left;
      const row = items[count - 1].getBoundingClientRect().right - left;
      check(Math.abs(row - width) < 1, kind + ' fills ' + width + ' with ' + count + ' columns: ' + row);
      return items[0].getBoundingClientRect().width;
    });
    check(Math.abs(cardSpace - widths[2] - 66) < 1, 'a distant shelf reserves its height: ' + [width, cardSpace, widths[2]]);
    check(Math.abs(portraitSpace - widths[3] * 4 / 3 - 16) < 1, 'and so does a portrait one: ' + [width, portraitSpace, widths[3]]);
  }
};`,
    plugin: sourceAliases,
  });
});

await test('cover grids show up to eight columns, with or without a full row', async (t) => {
  await runDomScenario(t, {
    name: 'grid-columns',
    source: `import '@/index.css';
import '@/features/online-music/OnlineDetailPage.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { getGridColumnCount, getSparseGridStyle } from '@/utils/gridLayout';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const root = createRoot(document.getElementById('root'));
  const columns = selector => getComputedStyle(document.querySelector(selector)).gridTemplateColumns.split(' ').map(parseFloat);
  // Content width, then the columns of the cover grid and of the online album grid.
  for (const [width, covers, albums] of [[914, 4, 4], [1279, 5, 5], [1420, 6, 6], [1634, 7, 7], [1762, 7, 7], [2274, 8, 8]]) {
    const render = style => flushSync(() => root.render(createElement('div', {style: {width}},
      createElement('div', {className: 'content-grid-large-host'}, createElement('div', {className: 'grid content-grid-large', style})),
      createElement('div', {className: 'search-results', style: {containerType: 'inline-size', containerName: 'content-width'}},
        createElement('div', {className: 'album-grid'})))));
    render();
    const full = columns('.content-grid-large');
    check(full.length === covers && getGridColumnCount(width, 'large') === covers, width + ' covers: ' + full);
    check(columns('.album-grid').length === albums, width + ' albums: ' + columns('.album-grid'));
    // One item short of a row, the cards stay about as large as in a full one.
    render(getSparseGridStyle(width, covers - 1, 24, 'large'));
    const sparse = columns('.content-grid-large');
    check(sparse.length === covers - 1 && sparse[0] >= full[0] - 4 && sparse[0] < full[0] * 1.3,
      width + ' sparse: ' + sparse + ' full: ' + full);
  }
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('pages end at the same distance from their content in every window size', async (t) => {
  await runDomScenario(t, {
    name: 'page-end',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ScrollArea from '@/components/common/ScrollArea';
import OnlineDetailPage from '@/features/online-music/OnlineDetailPage';
import OnlineFollowedArtistsPage from '@/features/online-music/OnlineFollowedArtistsPage';
import PersonalDetail from '@/features/home/components/PersonalDetail';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

window.runScenario = async () => {
  const settle = (time = 150) => new Promise(resolve => setTimeout(resolve, time));
  const photo = 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="900"><rect width="100%" height="100%" fill="red"/></svg>';
  const artists = [{id: 'a', name: 'A'}];
  const tracks = Array.from({length: 9}, (_, id) =>
    ({provider: 'qq', id: 't' + id, media_id: '', album_id: 'b', title: 't' + id, artist: 'A', artists, album: 'B', duration: 60, cover: ''}));
  const album = id => ({id, name: id, cover: '', artists, release_date: '2024', count: 9});
  window.cerise = {local: {resourceUrl: async () => null, invoke: async () => []}, online: {catalog: async () => ({items: [], has_more: false})}};
  onlineMusicService.artist = async (_provider, id) => ({id, name: id, cover: photo, description: 'About',
    banner: id.startsWith('banner') ? photo : undefined, songs: id === 'banner-short' ? [] : tracks, songs_has_more: false});
  onlineMusicService.artistAlbums = async () => ({items: ['1', '2', '3'].map(album), has_more: false});
  onlineMusicService.album = async () => ({tracks, album: album('b')});
  const page = (kind, id, section) => createElement(OnlineDetailPage,
    {kind, section, active: true, playVideo: false, target: {provider: 'qq', id, name: id}});
  const pages = {
    banner: page('artist', 'banner'),
    bannerShort: page('artist', 'banner-short'),
    portrait: page('artist', 'portrait'),
    albums: page('artist', 'albums', 'albums'),
    album: page('album', 'b'),
    followed: createElement(OnlineFollowedArtistsPage, {provider: 'qq',
      artists: Array.from({length: 40}, (_, id) => ({id: 'f' + id, name: 'f' + id, cover: ''}))}),
    releases: createElement(PersonalDetail, {grid: {kind: 'releases',
      items: Array.from({length: 40}, (_, id) => ({album: album('r' + id), provider: 'qq'}))}}),
  };
  const root = createRoot(document.getElementById('root'));
  const seen = [];
  for (const [name, element] of Object.entries(pages)) {
    flushSync(() => root.render(createElement('div', {key: name, className: 'main-content-query relative', 'data-main-content-query': ''},
      createElement(ScrollArea, {className: 'h-full'}, element))));
    await settle(500);
    for (const [width, height] of [[1000, 500], [1900, 700], [1900, 1100]]) {
      Object.assign(document.querySelector('.main-content-query').style, {width: width + 'px', height: height + 'px'});
      await settle();
      const view = document.querySelector('[data-scroll-viewport]');
      view.scrollTop = 1e6;
      await settle(50);
      const page = view.firstElementChild;
      const extra = Math.round(view.scrollHeight - page.offsetHeight);
      const end = Math.max(...[...page.querySelectorAll('*')]
        .filter(item => !item.childElementCount && item.textContent.trim() && !item.closest('[aria-hidden="true"]'))
        .map(item => item.getBoundingClientRect().bottom));
      const space = Math.round(page.getBoundingClientRect().bottom - end);
      // Shelves and the band around one keep some room under their cards; a page shorter than the window ends anywhere.
      if (extra || space < 96 || (view.scrollTop > 0 && space > 124)) seen.push([name, width, height, extra, space].join(' '));
    }
  }
  if (seen.length) throw Error('page, window, space below the page and below its content: ' + seen.join(', '));
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('the artist header loads a small portrait, shows the whole name and greys out a missing bio', async (t) => {
  await runDomScenario(t, {
    name: 'artist-header',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import OnlineDetailPage from '@/features/online-music/OnlineDetailPage';
import { onlineMusicService } from '@/features/online-music/onlineMusicService';

window.runScenario = async () => {
  const requested = [];
  window.cerise = {local: {resourceUrl: async () => null, invoke: async () => []}, online: {
    catalog: async () => ({items: [], has_more: false}),
    cover: async url => (requested.push(new URL(url).search), {error: '', retryable: false})}};
  onlineMusicService.artist = async (_provider, id) => ({id, name: 'gyjpqQ', cover: 'https://p1.music.126.net/a.jpg',
    description: id === 'bio' ? 'About' : '', banner: '', songs: [], songs_has_more: false});
  onlineMusicService.artistAlbums = async () => ({items: [], has_more: false});
  const root = createRoot(document.getElementById('root'));
  const show = async id => {
    flushSync(() => root.render(createElement(OnlineDetailPage,
      {key: id, kind: 'artist', active: true, playVideo: false, target: {provider: 'netease', id, name: 'gyjpqQ'}})));
    await new Promise(resolve => setTimeout(resolve, 500));
  };
  const info = () => {
    const button = document.querySelector('.online-artist-info');
    return button && [button.disabled, getComputedStyle(button).opacity, getComputedStyle(button).pointerEvents].join();
  };
  await show('bio');
  if (info() !== 'false,1,auto') throw Error('with a bio: ' + info());
  await show('a');
  if (info() !== 'true,0.4,none') throw Error('without a bio: ' + info());
  if (!requested.includes('?param=512y512') || requested.some(query => query.includes('thumbnail=')))
    throw Error('portrait requests: ' + requested.join(', '));
  const name = document.querySelector('.online-artist-hero h1');
  const style = getComputedStyle(name);
  const context = document.createElement('canvas').getContext('2d');
  context.font = style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
  const text = context.measureText(name.textContent);
  const range = document.createRange();
  range.selectNodeContents(name);
  // The range covers the font's own height, from its ascent to its descent.
  const baseline = range.getBoundingClientRect().bottom - text.fontBoundingBoxDescent;
  const cut = baseline + text.actualBoundingBoxDescent - name.getBoundingClientRect().bottom;
  if (cut > 0) throw Error('the name is cut off by ' + cut + 'px');
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('recent covers keep their size while home loads and with few items', async (t) => {
  await runDomScenario(t, {
    name: 'recent-cover-size',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ScrollArea from '@/components/common/ScrollArea';
import PersonalHome from '@/features/home/components/PersonalHome';
import RecentGrid from '@/features/home/components/RecentGrid';
import RecentShelf from '@/features/home/components/RecentShelf';
import { PersonalHomeContext } from '@/features/home/usePersonalHome';

window.runScenario = async () => {
  window.cerise = {local: {resourceUrl: async () => null, invoke: async () => []}, online: {catalog: async () => ({items: []})}};
  const playback = {contextMenu: null, setContextMenu() {}, handleItemClick() {}, handleContextMenu() {}, playItem() {}};
  const none = {artistStations: [], stations: [], dailyMixes: [], mixes: [], moods: [], shelves: [], similarArtistShelves: [], memories: []};
  const song = {id: 1, path: 'p1', title: 't', artist: 'a', album: 'b', duration: 1};
  const feed = {picks: {...none, personalMix: {recommendation: {kind: 'personalMix'}, songs: [song]}}, releases: [], cutoff: 0, seeds: []};
  const home = state => ({error: '', refresh() {}, ...state});
  // The accounts are still being read, then recommendations are being made, then they are there.
  const states = [undefined, home({loading: true}), home({loading: false, feed})];
  const root = createRoot(document.getElementById('root'));
  const seen = [];
  const measure = async (name, width, columns, element) => {
    flushSync(() => root.render(createElement('div', {key: name + width, className: 'main-content-query relative',
      'data-main-content-query': '', style: {width, height: 900}}, createElement(ScrollArea, {className: 'h-full'}, element))));
    await new Promise(resolve => setTimeout(resolve, 200));
    const cover = document.querySelector('[data-history-target] [data-shelf-cover]')?.getBoundingClientRect().width;
    // A row of few covers may leave room at its end, but none of them outgrows a full row's by much.
    if (!cover || cover > ((width + 24) / columns - 24) * 1.25) seen.push([name, width, cover].join(' '));
  };
  for (const [width, columns] of [[1100, 5], [1762, 7]])
    for (const count of [1, 3, 12]) {
      const items = Array.from({length: count}, (_, id) =>
        ({id: 'song:' + id, type: 'song', title: 't' + id, description: 'a', path: 'p' + id, cover_path: null}));
      for (const [index, value] of states.entries())
        await measure('shelf ' + index + ' ' + count, width, columns, createElement(PersonalHomeContext.Provider, {value},
          createElement(PersonalHome, {recent: createElement(RecentShelf, {items, playback, empty: null}), empty: null})));
      await measure('grid ' + count, width, columns, createElement(RecentGrid, {items, playback, active: false}));
    }
  if (seen.length) throw Error('state, items, window and cover width: ' + seen.join(', '));
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('recent playlists and albums show their current song count', async (t) => {
  await runDomScenario(t, {
    name: 'recent-song-count',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import ScrollArea from '@/components/common/ScrollArea';
import RecentGrid from '@/features/home/components/RecentGrid';
import RecentShelf from '@/features/home/components/RecentShelf';
import { useLibraryStore } from '@/store/useLibraryStore';

window.runScenario = async () => {
  let library = [];
  // The spellings and track artists of one album are counted apart by the library.
  const album = count => Array.from({length: count}, (_, id) => ({album: id ? 'Album' : ' ALBUM', artist: 'a' + id, count: 1}));
  window.cerise = {local: {resourceUrl: async () => null, invoke: async method => {
    if (method === 'library.getLibrarySongs') throw Error('counting reads every song');
    return method === 'library.getAlbumSongCounts' ? library : [];
  }}, online: {catalog: async () => ({items: []})}};
  const playback = {contextMenu: null, setContextMenu() {}, handleItemClick() {}, handleContextMenu() {}, playItem() {}};
  const items = [['playlist:12', 'playlist', 'Mine'], ['playlist:favorites', 'playlist', 'Loved'], ['album:Album', 'album', 'Album']].map(([id, type, title]) =>
    ({id, type, title, artist: 'a0', description: '', songCount: 2, path: 'p', cover_path: null}));
  const Recent = ({list}) => createElement(list, {items: useLibraryStore(state => state.recentHistory), playback, empty: null});
  const expectCounts = async (step, ...counts) => {
    await new Promise(resolve => setTimeout(resolve, 100));
    for (const [index, {id}] of items.entries()) {
      const text = document.querySelector('[data-history-target="' + id + '"]').textContent;
      if (!text.endsWith(counts[index] + ' 首歌曲')) throw Error(step + ': ' + text);
    }
  };
  const playlist = song_count => ({userPlaylists: new Map([[12, {id: 12, name: 'Mine', song_count}]])});
  const root = createRoot(document.getElementById('root'));
  for (const list of [RecentGrid, RecentShelf]) {
    library = album(2);
    useLibraryStore.setState({userPlaylists: null, favoritesLoaded: false, recentHistory: items});
    flushSync(() => root.render(
      createElement('div', {key: list.name, className: 'main-content-query relative', 'data-main-content-query': '', style: {width: 1100, height: 900}},
        createElement(ScrollArea, {className: 'h-full'}, createElement(Recent, {list})))));
    await expectCounts('before the library loads', 2, 2, 2);
    library = album(5);
    useLibraryStore.getState().triggerLibraryUpdate();
    useLibraryStore.setState({...playlist(3), favoritesLoaded: true, favoriteSet: new Set([1, 2, 3, 4])});
    await expectCounts('after adding songs', 3, 4, 5);
    library = [];
    useLibraryStore.getState().triggerLibraryUpdate();
    useLibraryStore.setState({...playlist(0), favoriteSet: new Set()});
    await expectCounts('after removing every song', 0, 0, 0);
  }
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('an open album page follows the songs of its album', async (t) => {
  await runDomScenario(t, {
    name: 'album-page-songs',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import GlobalDetailStack from '@/components/layout/GlobalDetailStack';
import { useLibraryStore } from '@/store/useLibraryStore';
import { useNavigationStore } from '@/store/useNavigationStore';

window.runScenario = async () => {
  const song = (id, album) => ({id, path: 'p' + id, title: 'song-' + id, artist: 'Star', album, track_number: id, duration: 60});
  let library = [song(1, 'Album'), song(2, 'Album'), song(8, 'Other'), song(9, 'Other')];
  window.cerise = {local: {resourceUrl: async () => null, invoke: async method => method === 'library.getLibrarySongs' ? library : []},
    online: {catalog: async () => ({items: []})}};
  createRoot(document.getElementById('root')).render(
    createElement('div', {className: 'main-content-query relative h-screen', 'data-main-content-query': ''},
      createElement(GlobalDetailStack, {suspendAlbumVideo: false, pageEntered: true})));
  const expectPage = async (step, title, ...ids) => {
    const expected = title + ': ' + ids.map(id => 'song-' + id);
    let shown;
    const deadline = performance.now() + 5000;
    do {
      await new Promise(resolve => setTimeout(resolve, 100));
      shown = document.querySelector('h1')?.textContent + ': ' + [...new Set(document.body.textContent.match(/song-[0-9]/g))].sort();
    } while (shown !== expected && performance.now() < deadline);
    if (shown !== expected) throw Error(step + ': ' + shown);
  };
  const update = songs => { library = songs; useLibraryStore.getState().triggerLibraryUpdate(); };
  useNavigationStore.getState().push({type: 'album_detail', data: {name: 'Album', artist: 'Star', songs: library.slice(0, 2)}});
  await expectPage('opened', 'Album', 1, 2);
  update([...library, song(3, 'Album')]);
  await expectPage('a song was added', 'Album', 1, 2, 3);
  update(library.map(each => each.id === 1 ? song(1, 'Other') : each));
  await expectPage('a song moved to another album', 'Album', 2, 3);
  update(library.map(each => each.album === 'Album' ? song(each.id, 'Renamed') : each));
  await expectPage('the album was renamed', 'Renamed', 2, 3);
  update([...library, song(4, 'Renamed')]);
  await expectPage('a song was added after renaming', 'Renamed', 2, 3, 4);
  // Another page below must stay when the album loses its last song.
  useNavigationStore.getState().pop();
  useNavigationStore.getState().push({type: 'album_detail', data: {name: 'Other', artist: 'Star', songs: library.filter(each => each.album === 'Other')}});
  useNavigationStore.getState().push({type: 'album_detail', data: {name: 'Renamed', artist: 'Star', songs: library.filter(each => each.album === 'Renamed')}});
  await new Promise(resolve => setTimeout(resolve, 600));
  update(library.filter(each => each.album !== 'Renamed'));
  await new Promise(resolve => setTimeout(resolve, 600));
  const stack = useNavigationStore.getState().overlayStack.map(view => view.data.name).join();
  if (stack !== 'Other') throw Error('the page of an empty album stays or takes another along: ' + stack);
};`,
    plugin: sourceAliases,
    styled: true,
  });
});

await test('editing tags moves the history entry of a renamed album', async (t) => {
  await runDomScenario(t, {
    name: 'renamed-album-history',
    source: `import '@/index.css';
import { createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import EditAlbumDialog from '@/features/library/dialogs/album-edit/EditAlbumDialog';
import EditSongDialog from '@/features/library/dialogs/song-edit/EditSongDialog';
import { followRenamedAlbum } from '@/features/library/followRenamedAlbum';
import { buildAlbums } from '@/features/library/utils/grouping';
import { useLibraryStore } from '@/store/useLibraryStore';
import { albumRecentItem } from '@/utils/musicItemUtils';

window.runScenario = async () => {
  let counted = 0;
  const song = (id, album) => ({id, path: 'C:/p' + id + '.flac', title: 't' + id, artist: 'Star', album, duration: 60, lyrics_offset_ms: 0});
  let library = [];
  const save = (id, patch) => {
    library = library.map(each => each.id === id ? {...each, ...patch} : each);
    return library.find(each => each.id === id);
  };
  window.cerise = {local: {resourceUrl: async () => null, invoke: async (method, {request} = {}) => {
    if (method === 'library.getAlbumSongCounts') {
      counted++;
      return Object.values(Object.groupBy(library, each => each.album)).map(group => ({album: group[0].album, artist: 'Star', count: group.length}));
    }
    if (method === 'library.updateAlbumDetails') {
      for (const {id, album} of request.updates) save(id, album ? {album: album.value} : {});
      return library.filter(each => request.ids.includes(each.id));
    }
    if (method === 'library.updateSongDetails') return save(request.id, {title: request.title, artist: request.artist, album: request.album});
    if (method === 'file.originalMetadata') return {};
    if (method === 'lyrics.getCustom') return null;
    return [];
  }}, online: {catalog: async () => ({items: []})}};
  const root = createRoot(document.getElementById('root'));
  const until = async (done, step) => {
    const deadline = performance.now() + 5000;
    while (!done()) {
      if (performance.now() > deadline) throw Error(step);
      await new Promise(resolve => setTimeout(resolve, 50));
    }
  };
  const rename = async (element, from, to) => {
    let closed = false;
    flushSync(() => root.render(element(() => { closed = true; flushSync(() => root.render(null)); })));
    const field = () => [...document.querySelectorAll('form input')].find(input => input.value === from);
    const submit = () => document.querySelector('form button[type=submit]');
    await until(() => field() && submit() && !submit().disabled, 'no editable album field: ' + from);
    const input = field();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, to);
    input.dispatchEvent(new Event('input', {bubbles: true}));
    await until(() => field() === undefined && !submit().disabled, 'the field kept ' + from);
    submit().click();
    await until(() => closed, 'saving did not finish: ' + document.querySelector('form')?.textContent);
  };
  const albumOf = name => buildAlbums(library, 'name').find(each => each.name === name);
  const editAlbum = (from, to) => {
    const album = albumOf(from);
    return rename(onClose => createElement(EditAlbumDialog, {key: from + to, isOpen: true, album, onClose}), from, to);
  };
  const editSong = (id, to, field = 'album') => {
    const target = library.find(each => each.id === id);
    return rename(onClose => createElement(EditSongDialog, {key: id + to, isOpen: true, song: target, initialTab: 'details', onClose}), target[field], to);
  };
  const start = (songs, ...names) => {
    library = songs;
    useLibraryStore.setState({recentHistory: names.map((name, i) => {
      const album = albumOf(name);
      return {...albumRecentItem(name, album.artist, album.songs), lastPlayed: 100 - i};
    })});
  };
  const expect = (step, expected) => {
    const shown = useLibraryStore.getState().recentHistory.map(item => [item.id, item.title, item.songCount, item.lastPlayed].join('|')).join(' ');
    if (shown !== expected) throw Error(step + ': ' + shown);
  };
  start([song(1, 'A'), song(2, 'A'), song(3, 'C')], 'C', 'A');
  await editAlbum('A', 'B');
  expect('renamed', 'album:C|C|1|100 album:B|B|2|99');
  await editAlbum('B', 'b');
  expect('renamed in case only', 'album:C|C|1|100 album:b|b|2|99');
  await editAlbum('b', 'C');
  expect('merged into a played album', 'album:C|C|3|100');

  start([song(1, 'A'), song(2, 'A')], 'A');
  await editSong(1, 'B');
  expect('a song left the album', 'album:A|A|2|100');
  await editSong(2, 'B');
  expect('the last song left the album', 'album:B|B|2|100');

  start([song(1, 'Album'), song(2, 'ALBUM')], 'Album');
  await editSong(1, 'Other');
  expect('another spelling of the album is left', 'album:Album|Album|2|100');

  start([song(1, 'A'), song(2, 'A')], 'A');
  const [before] = library;
  library = [song(1, 'C'), song(2, 'B')];
  await followRenamedAlbum(before, library);
  expect('split into several albums', 'album:A|A|2|100');

  // Untagged songs are kept apart by their own artist, whatever their album artist.
  start([{...song(1, 'Unknown Album'), album_artist: 'Band'}], 'Unknown Album');
  expect('untagged', 'album:Unknown Album:Star|Unknown Album|1|100');
  await editSong(1, 'Tagged');
  expect('tagged later', 'album:Tagged|Tagged|1|100');

  counted = 0;
  await editSong(1, 'New title', 'title');
  if (counted) throw Error('an edit that keeps the album counts the library');
};`,
    plugin: sourceAliases,
    styled: true,
  });
});
