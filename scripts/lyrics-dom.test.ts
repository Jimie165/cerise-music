import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

await test('AMLL pronunciation follows its lyric words and the pronunciation toggle', async (t) => {
  mkdirSync(resolve('build'), { recursive: true });
  const buildDirectory = realpathSync(resolve('build'));
  const directory = mkdtempSync(join(buildDirectory, 'lyrics-dom-'));
  assert.equal(dirname(realpathSync(directory)), buildDirectory);
  assert.ok(basename(directory).startsWith('lyrics-dom-'));
  t.after(() => rmSync(directory, { recursive: true, force: true, maxRetries: 5 }));

  const entry = join(directory, 'scenario.jsx');
  writeFileSync(
    entry,
    `import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import { parseLyrics } from '@/utils/lyrics/parseLyrics';
import LyricsLineItem from '@/features/player/lyrics/LyricsLineItem';
import { useThemeStore } from '@/store/useThemeStore';
import '@/index.css';

window.runScenario = async () => {
  const check = (condition, message) => { if (!condition) throw Error(message); };
  const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const { lines } = parseLyrics({ offsetMs: 100, rawText: \`
<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"
    xmlns:itunes="http://music.apple.com/lyric-ttml-internal" itunes:timing="Word">
  <head><metadata><itunes:iTunesMetadata><transliterations><transliteration xml:lang="ja-Latn">
    <text for="L1"><span begin="1" end="1.4">gyang</span> <span begin="1.4" end="2">é</span><span ttm:role="x-bg"><span begin="2" end="2.4">(hi)</span></span></text>
  </transliteration></transliterations></itunes:iTunesMetadata></metadata></head>
  <body><div>
    <p begin="1" end="2" itunes:key="L1"><span begin="1" end="1.4">声</span><span begin="1.4" end="1.41">、</span><span begin="1.4" end="2">絵</span><span ttm:role="x-translation">Voice and picture</span><span ttm:role="x-bg"><span begin="2" end="2.4">(火)</span></span></p>
    <p begin="3" end="4" itunes:key="L2">月<span ttm:role="x-roman">tsuki</span></p>
  </div></body>
</tt>\` });
  const [main, background, lineOnly] = lines;
  check(main.words.map(word => word.romanization ?? '').join('/') === 'gyang//é', 'match both timing endpoints');
  check(main.words[0].start_time_ms === 1100 && main.romanization === 'gyang é', 'preserve offset and full pronunciation');
  check(background.words[0].romanization === 'hi', 'associate background pronunciation');

  const root = createRoot(document.getElementById('root'));
  const clock = { current: 1300 };
  const props = {
    isUserScrolling: false, pausedScroll: false, distanceFromActive: 0, interludeShift: 0,
    interludeShiftDurationMs: 0, lineEndMs: 2100, currentTime: 1.3, preciseMsRef: clock,
    isPlaying: false, onSeek: () => {},
  };
  const render = (active, playbackSyncKey) => flushSync(() => root.render(<>
    <LyricsLineItem {...props} line={main} isActive={active} animatedMotion staticInactiveKaraoke playbackSyncKey={playbackSyncKey} />
    <LyricsLineItem {...props} line={lineOnly} isActive={false} />
  </>));
  const pronunciation = () => Array.from(document.querySelectorAll('.karaoke-word-romanization')).filter(node => node.textContent);
  const bright = () => document.querySelector('.karaoke-bright-layer .karaoke-word-romanization');
  const progress = () => Number(bright().style.getPropertyValue('--karaoke-roman-progress'));
  const toggle = visible => flushSync(() => useThemeStore.getState().setLyricsRomanizationVisible(visible));
  const transition = node => node.querySelector('.lyrics-annotation-transition');
  const opacity = node => Number(getComputedStyle(node).opacity);
  const isReflowing = node => node.getAnimations().some(animation => animation.effect.getKeyframes().some(keyframe => keyframe.translate));
  const waitFor = async (condition, message) => {
    const deadline = performance.now() + 1200;
    while (!condition()) {
      check(performance.now() < deadline, message);
      await frame();
    }
  };

  render(true, 0);
  const firstPronunciation = bright();
  const lastBrightWord = Array.from(document.querySelectorAll('.karaoke-bright-layer [data-lyrics-word-group]')).at(-1);
  const hiddenLeft = lastBrightWord.offsetLeft;
  check(firstPronunciation.getAttribute('aria-hidden') === 'true' && firstPronunciation.offsetHeight === 0, 'pronunciation starts hidden and takes up no height');
  toggle(true);
  check(lastBrightWord.offsetLeft > hiddenLeft && isReflowing(lastBrightWord), 'the following lyric word glides into the space reserved for pronunciation');
  const opening = transition(firstPronunciation);
  const lineAnnotation = document.querySelector('[data-lyrics-annotation="romanization"]');
  check(opening && lineAnnotation.closest('.lyrics-annotation-transition'), 'word and line pronunciation use the same transition');
  const openingWidth = firstPronunciation.offsetWidth;
  await waitFor(() => opening.offsetHeight > 0 && opacity(opening) > 0 && opacity(opening) < 1, 'pronunciation expands vertically and fades in');
  await waitFor(() => !transition(firstPronunciation), 'pronunciation finishes its entrance');
  check(bright() === firstPronunciation && bright().offsetWidth === openingWidth, 'pronunciation width stays fixed on entry');
  check(bright().textContent === 'gyang', 'the first annotation sits with its source word');
  const glyph = bright().previousElementSibling.getBoundingClientRect();
  const annotation = bright().getBoundingClientRect();
  check(annotation.top >= glyph.top + glyph.height * 0.7 && Math.abs(annotation.left - glyph.left) < 8, 'the annotation sits below the source word');
  const text = bright().querySelector('.karaoke-word-romanization-text');
  const textStyle = getComputedStyle(text);
  const canvas = document.createElement('canvas').getContext('2d');
  canvas.font = [textStyle.fontWeight, textStyle.fontSize, textStyle.fontFamily].join(' ');
  const metrics = canvas.measureText(text.textContent);
  const range = document.createRange();
  range.selectNodeContents(text);
  const inkBottom = range.getBoundingClientRect().bottom - metrics.fontBoundingBoxDescent + metrics.actualBoundingBoxDescent;
  check(metrics.actualBoundingBoxDescent > 0 && inkBottom < text.getBoundingClientRect().bottom, 'descenders fit inside the annotation animation box');
  check(getComputedStyle(bright()).overflow === 'visible', 'settled pronunciation has no clipping');
  const word = bright().parentElement;
  const wordFill = Number(word.style.getPropertyValue('--kf'));
  check(wordFill > 0 && wordFill < 100 && getComputedStyle(word).maskImage !== 'none', 'pronunciation shares the in-progress word mask');
  check(getComputedStyle(bright().closest('.karaoke-brightness-layer')).mixBlendMode === 'plus-lighter', 'pronunciation is in the additive layer');
  check(getComputedStyle(bright()).color === 'rgb(255, 255, 255)', 'the word mask is the only fade in word mode');
  check(document.querySelector('[data-lyrics-annotation="translation"]').textContent === 'Voice and picture', 'translation remains visible');
  check(document.querySelector('[data-lyrics-annotation="romanization"]').textContent === 'tsuki', 'line-level pronunciation still renders');

  flushSync(() => useThemeStore.getState().setLyricFloatMode('character'));
  clock.current = 900;
  render(true, 1);
  check(progress() === 0, 'seeking back clears pronunciation highlight');
  check(getComputedStyle(bright()).color === 'rgba(255, 255, 255, 0.4)', 'character mode matches the unsung text brightness');
  clock.current = 1800;
  render(true, 2);
  check(progress() === 1, 'seeking forward fills pronunciation in character mode');
  check(getComputedStyle(bright()).color === 'rgb(255, 255, 255)', 'completed pronunciation reaches full brightness');
  render(false, 2);
  check(pronunciation().map(node => node.textContent).join('/') === 'gyang/é', 'inactive rows keep aligned annotations');
  const staticPronunciation = pronunciation()[0];
  const lastStaticWord = pronunciation().at(-1).closest('[data-lyrics-word-group]');
  await frame();
  const visibleSize = staticPronunciation.offsetHeight;
  const visibleWidth = staticPronunciation.offsetWidth;
  const shownLeft = lastStaticWord.offsetLeft;
  toggle(false);
  const closing = transition(staticPronunciation);
  check(closing && closing.offsetHeight === visibleSize, 'exit starts at full height');
  await waitFor(() => closing.offsetHeight > 0 && closing.offsetHeight < visibleSize && opacity(closing) < 1, 'pronunciation fades out and collapses');
  check(staticPronunciation.offsetWidth === visibleWidth, 'pronunciation width stays fixed during exit');
  await waitFor(() => !transition(staticPronunciation), 'pronunciation finishes its exit');
  check(!staticPronunciation.textContent && staticPronunciation.offsetHeight === 0, 'hidden pronunciation no longer adds height');
  await waitFor(() => lastStaticWord.offsetLeft < shownLeft && isReflowing(lastStaticWord), 'the following lyric word glides back after pronunciation closes');
  root.unmount();
  return 'lyrics-dom-ok';
};`,
  );
  await build({
    configFile: false,
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    resolve: { alias: { '@': resolve('src/renderer/src'), '@shared': resolve('src/shared') } },
    plugins: [tailwindcss(), react()],
    build: {
      outDir: directory,
      emptyOutDir: false,
      lib: { entry, formats: ['iife'], name: 'LyricsTest', fileName: 'test', cssFileName: 'test' },
    },
  });
  const page = join(directory, 'index.html');
  writeFileSync(
    page,
    '<html><head><meta charset="utf-8"><link rel="stylesheet" href="test.css"></head><body style="background:#222"><div id="root"></div><script src="test.iife.js"></script></body></html>',
  );
  const main = join(directory, 'main.cjs');
  writeFileSync(
    main,
    `const {app,BrowserWindow}=require('electron');
for (const name of ['userData','sessionData','crashDumps']) app.setPath(name, ${JSON.stringify(directory)});
app.setAppLogsPath(${JSON.stringify(directory)});
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  const window = new BrowserWindow({show:false,webPreferences:{backgroundThrottling:false,offscreen:true}});
  window.webContents.on('console-message', event => console.error(event.message));
  await window.loadFile(${JSON.stringify(page)});
  console.log(await window.webContents.executeJavaScript('Promise.resolve().then(() => runScenario()).catch(error => error.stack)'));
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});`,
  );
  const environment = { ...process.env };
  delete environment['ELECTRON_RUN_AS_NODE'];
  const result = await promisify(execFile)(
    resolve('node_modules/electron/dist/electron.exe'),
    [main],
    {
      env: environment,
      windowsHide: true,
      timeout: 20000,
    },
  );
  assert.match(result.stdout, /lyrics-dom-ok/, result.stdout + result.stderr);
});
