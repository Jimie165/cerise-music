import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { promisify } from 'node:util';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { build } from 'vite';

await test('Word pronunciation follows timed lyrics and the pronunciation toggle', async (t) => {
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
import LyricsPanel from '@/features/player/lyrics/LyricsPanel';
import { useThemeStore } from '@/store/useThemeStore';
import { applyLanguage } from '@/i18n/index';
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
  const maskFill = () => Number(bright().parentElement.style.getPropertyValue('--kf'));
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
  check(getComputedStyle(bright()).color === 'rgba(255, 255, 255, 0.85)', 'pronunciation uses the bright fill color');
  check(document.querySelector('[data-lyrics-annotation="translation"]').textContent === 'Voice and picture', 'translation remains visible');
  check(document.querySelector('[data-lyrics-annotation="romanization"]').textContent === 'tsuki', 'line-level pronunciation still renders');

  // Character mode only changes who floats; pronunciation still rides the word mask.
  flushSync(() => useThemeStore.getState().setLyricFloatMode('character'));
  clock.current = 900;
  render(true, 1);
  await frame();
  check(maskFill() < 0, 'seeking back clears the pronunciation word mask');
  clock.current = 1800;
  render(true, 2);
  await frame();
  check(maskFill() >= 100, 'seeking forward fills the pronunciation word mask in character mode');
  const charLift = Array.from(document.querySelectorAll('.karaoke-bright-layer .karaoke-char-word-lift'));
  check(charLift.length > 0 && charLift.every(char => char.style.transform.startsWith('translateY(calc(-')), 'character mode floats each glyph');
  check(document.querySelector('.karaoke-bright-layer .karaoke-word-motion').style.transform === 'translateY(0em)', 'character mode leaves the word container at rest');
  render(false, 2);
  await frame();
  check(document.querySelector('.karaoke-bright-layer'), 'a released row keeps its karaoke text while it fades out');
  await waitFor(() => !document.querySelector('.karaoke-bright-layer'), 'a released row becomes static after its fade-out');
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

  // Pair kerning survives the per-character split, also across syllable boundaries.
  const kerningLine = parseLyrics({ rawText: \`<tt xmlns="http://www.w3.org/ns/ttml" itunes:timing="Word" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div>
    <p begin="1" end="2"><span begin="1" end="1.3">T</span><span begin="1.3" end="2">oday 中AV لا 👍🏽</span></p>
  </div></body></tt>\` }).lines[0];
  const pairGap = (layer, left, right) => {
    const chars = Array.from(layer.querySelectorAll('[data-c]'));
    const index = chars.findIndex((char, i) => char.dataset.c === left && chars[i + 1]?.dataset.c === right);
    return chars[index + 1].getBoundingClientRect().left - chars[index].getBoundingClientRect().left;
  };
  const kernedGap = (layer, left, right) => {
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;white-space:pre;font-kerning:normal;font-variant-ligatures:none';
    probe.textContent = left + right;
    layer.append(probe);
    const range = document.createRange();
    range.setStart(probe.firstChild, left.length);
    range.setEnd(probe.firstChild, left.length + right.length);
    const gap = range.getBoundingClientRect().left - probe.getBoundingClientRect().left;
    probe.remove();
    return gap;
  };
  const checkKerning = (layer, label) => {
    for (const [left, right] of [['T', 'o'], ['A', 'V']]) {
      const expected = kernedGap(layer, left, right);
      check(expected < kernedGap(layer, left, '') - 0.5, 'the test font kerns ' + left + right);
      const actual = pairGap(layer, left, right);
      check(Math.abs(actual - expected) < 0.5, label + ' keeps the ' + left + right + ' kerning (' + actual + ' vs ' + expected + ')');
    }
  };
  for (const mode of ['character', 'word']) {
    flushSync(() => useThemeStore.getState().setLyricFloatMode(mode));
    clock.current = 1500;
    flushSync(() => root.render(<>
      <LyricsLineItem {...props} line={kerningLine} isActive animatedMotion playbackSyncKey={3} />
      <LyricsLineItem {...props} line={kerningLine} isActive={false} animatedMotion staticInactiveKaraoke />
    </>));
    await frame();
    const [karaokeRow, staticRow] = document.querySelectorAll('[data-animated-lyrics-scale]');
    const brightLayer = karaokeRow.querySelector('.karaoke-bright-layer');
    checkKerning(brightLayer, mode + ' bright layer');
    const dimLayer = karaokeRow.querySelector('.karaoke-dim-layer');
    if (mode === 'word') checkKerning(dimLayer, 'word dim layer');
    else check(!dimLayer, 'unannotated character mode has just one glyph tree');
    checkKerning(staticRow.querySelector('[data-c]').closest('span[style*="font-kerning"]'), mode + ' static row');
    check(!brightLayer.querySelector('[data-c="中"]').style.getPropertyValue('--kk') && !brightLayer.querySelector('[data-c=" "]').style.getPropertyValue('--kk'), mode + ' leaves CJK and space pairs alone');
    check(['ل', '👍'].every(char => !brightLayer.querySelector('[data-c="' + char + '"]').style.getPropertyValue('--kk')), mode + ' does not mistake joined glyphs for kerning');
  }
  flushSync(() => useThemeStore.getState().setLyricKerningEnabled(false));
  await frame();
  check(Array.from(document.querySelectorAll('[data-c]')).every(char => !char.style.getPropertyValue('--kk')), 'the kerning switch removes the correction');
  flushSync(() => useThemeStore.getState().setLyricKerningEnabled(true));
  await frame();
  checkKerning(document.querySelector('.karaoke-bright-layer'), 're-enabled bright layer');

  // Kerning that unwraps a line lands before the frame's layout, so row height observers see it at once.
  const setKerning = enabled => flushSync(() => useThemeStore.getState().setLyricKerningEnabled(enabled));
  const wrapLine = parseLyrics({ rawText: \`<tt xmlns="http://www.w3.org/ns/ttml" itunes:timing="Word" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div>
    <p begin="1" end="2"><span begin="1" end="1.5">AVAVAVAV</span> <span begin="1.5" end="2">AVAVAVAV</span></p>
  </div></body></tt>\` }).lines[0];
  const renderWrap = width => flushSync(() => root.render(<div style={{ width: width + 'px' }}>
    <LyricsLineItem {...props} line={wrapLine} isActive animatedMotion playbackSyncKey={4} />
    <LyricsLineItem {...props} line={wrapLine} isActive={false} animatedMotion staticInactiveKaraoke />
  </div>));
  const wrapLayer = () => document.querySelector('.karaoke-bright-layer');
  const textWidth = () => {
    const chars = wrapLayer().querySelectorAll('[data-c]');
    return chars[chars.length - 1].getBoundingClientRect().right - chars[0].getBoundingClientRect().left;
  };
  flushSync(() => useThemeStore.getState().setLyricFloatMode('character'));
  renderWrap(4000);
  await frame();
  const [animatedText, staticText] = Array.from(document.querySelectorAll('.lyrics-motion-row'))
    .map(row => row.querySelector('span[style*="font-kerning"]'));
  check(staticText.textContent === animatedText.textContent, 'compact text preserves lyric whitespace');
  check(staticText.querySelectorAll('*').length === 2, 'the resting Latin row only needs one span per layout group');
  check(staticText.querySelectorAll('*').length < animatedText.parentElement.querySelectorAll('*').length / 10, 'the resting fixture uses over 90% fewer lyric elements');
  check(!staticText.querySelector('[data-c]'), 'the resting Latin row has no per-character spans');
  check(getComputedStyle(staticText).fontKerning === 'normal', 'compact Latin text uses native kerning');
  check(getComputedStyle(animatedText.querySelector('.karaoke-word-motion')).willChange === 'auto', 'character mode does not promote the stationary word container');
  const kernedWidth = textWidth();
  setKerning(false);
  await frame();
  check(getComputedStyle(staticText).fontKerning === 'none', 'the kerning toggle also applies to compact Latin text');
  const plainWidth = textWidth();
  check(plainWidth - kernedWidth > 4, 'kerning narrows the wrap test line');
  renderWrap(4000 - wrapLayer().getBoundingClientRect().width + (kernedWidth + plainWidth) / 2);
  await frame();
  const wrapRows = Array.from(document.querySelectorAll('.lyrics-motion-row'));
  const wrappedHeights = wrapRows.map(row => row.offsetHeight);
  const observedHeights = new Map();
  const rowObserver = new ResizeObserver(entries => entries.forEach(entry => observedHeights.set(entry.target, entry.borderBoxSize[0].blockSize)));
  wrapRows.forEach(row => rowObserver.observe(row));
  const observerErrors = [];
  const onError = event => { if (String(event.message).includes('ResizeObserver')) observerErrors.push(event.message); };
  window.addEventListener('error', onError);
  await frame();
  setKerning(true);
  await frame();
  window.removeEventListener('error', onError);
  rowObserver.disconnect();
  check(observerErrors.length === 0, 'kerning is not written from a ResizeObserver callback: ' + observerErrors.join(', '));
  wrapRows.forEach((row, index) => {
    check(row.offsetHeight < wrappedHeights[index], 'kerning unwraps row ' + index);
    check(Math.abs(observedHeights.get(row) - row.getBoundingClientRect().height) < 1, 'row ' + index + ' height observers see the unwrapped height in the same frame');
  });

  // Swapping a released row to static text must not move a word to another line, so both renderers
  // give every word exactly the same width.
  const phrase = ["You're ", 'walking ', 'through ', 'Tokyo, ', 'where ', 'To', 'day ', 'well-known ', 'shadows ', 'fall ', 'away'];
  const phraseLine = { ...wrapLine, text: phrase.join(''), words: phrase.map((text, index) => ({ text, start_time_ms: 1000 + index * 90, end_time_ms: 1090 + index * 90 })) };
  for (const kerning of [false, true]) {
    setKerning(kerning);
    flushSync(() => root.render(<div key={'phrase-' + kerning} style={{ '--np-lyric-font-size': '43.7px' }}>
      <LyricsLineItem {...props} line={phraseLine} isActive animatedMotion playbackSyncKey={4} />
      <LyricsLineItem {...props} line={phraseLine} isActive={false} animatedMotion staticInactiveKaraoke />
    </div>));
    await frame();
    const [animatedWidths, staticWidths] = Array.from(document.querySelectorAll('.lyrics-motion-row'))
      .map(row => Array.from(row.querySelector('span[style*="font-kerning"]').children, word => getComputedStyle(word).width).join(' '));
    check(animatedWidths === staticWidths, 'static words keep the karaoke width, kerning ' + kerning + ': ' + animatedWidths + ' vs ' + staticWidths);
  }

  // Uncached pairs of every row and font size in a batch share one probe, so one layout.
  let probes = 0;
  const probeInsertions = new MutationObserver(records => records.forEach(record => (probes += record.addedNodes.length)));
  probeInsertions.observe(document.body, { childList: true });
  flushSync(() => root.render(<>
    {[41, 43].flatMap(size => [kerningLine, wrapLine, kerningLine, wrapLine].map((line, index) => (
      <div key={size + '-' + index} style={{ '--np-lyric-font-size': size + 'px' }}>
        <LyricsLineItem {...props} line={line} isActive={false} animatedMotion staticInactiveKaraoke />
      </div>
    )))}
  </>));
  await frame();
    probeInsertions.disconnect();
  check(probes === 1, 'a cold batch of rows measures in one probe, not ' + probes);
  checkKerning(document.querySelector('[style*="43px"] [data-c]').closest('span[style*="font-kerning"]'), 'batched 43px row');

  // A sung syllable lights its whole glyph during the pause, though kerning pulls the next one under it.
  const pauseLine = parseLyrics({ rawText: \`<tt xmlns="http://www.w3.org/ns/ttml" itunes:timing="Word" xmlns:itunes="http://music.apple.com/lyric-ttml-internal"><body><div>
    <p begin="1" end="2"><span begin="1" end="1.2">T</span><span begin="1.6" end="2">oday</span></p>
  </div></body></tt>\` }).lines[0];
  flushSync(() => useThemeStore.getState().setLyricFloatMode('character'));
  const renderPause = (active, playbackSyncKey) => flushSync(() => root.render(<div style={{ '--np-lyric-font-size': '48px' }}>
    <LyricsLineItem {...props} line={pauseLine} isActive={active} animatedMotion playbackSyncKey={playbackSyncKey} />
  </div>));
  clock.current = 1400;
  renderPause(true, 5);
  await frame();
  const sungT = document.querySelector('.karaoke-bright-layer [data-c="T"]');
  check(sungT.style.getPropertyValue('--kk'), 'the paused syllable is kerned against the next one');
  const sungWord = sungT.closest('.karaoke-word-motion');
  const nextGlyph = document.querySelector('.karaoke-bright-layer [data-c="o"]');
  const nextWord = nextGlyph.closest('.karaoke-word-motion');
  check(sungWord.dataset.karaokeFill === 'full' && getComputedStyle(sungWord).maskImage === 'none', 'the sung syllable is fully lit without a mask');
  check(nextWord.dataset.karaokeFill === 'dim' && getComputedStyle(nextWord).maskImage === 'none', 'the future syllable has a uniform dim fill');
  const keepsGlyphCompositing = () => {
    const style = getComputedStyle(nextGlyph);
    return style.willChange === 'transform' && style.backfaceVisibility === 'hidden';
  };
  check(keepsGlyphCompositing(), 'future glyphs in the focused line already have a compositor hint');
  const waitingTransform = getComputedStyle(nextGlyph).transform;
  clock.current = 1510;
  renderPause(true, 6);
  await frame();
  const preparingGlyph = getComputedStyle(nextGlyph);
  check(preparingGlyph.transform === waitingTransform, 'a character stays still during the fill lead-in');
  check(keepsGlyphCompositing(), 'the fill lead-in keeps the existing compositor hint');
  clock.current = 1750;
  renderPause(true, 7);
  await frame();
  check(!nextWord.hasAttribute('data-karaoke-fill') && getComputedStyle(nextWord).maskImage !== 'none', 'the mask returns as the fill crosses the next word');
  check(getComputedStyle(nextGlyph).transform !== waitingTransform && keepsGlyphCompositing(), 'the glyph lifts with the same compositor hint');
  let previousLift = new DOMMatrixReadOnly(getComputedStyle(nextGlyph).transform).m42;
  for (const [index, timeMs] of [1766, 1783, 1800].entries()) {
    clock.current = timeMs;
    renderPause(true, 8 + index);
    await frame();
    const lift = new DOMMatrixReadOnly(getComputedStyle(nextGlyph).transform).m42;
    check(previousLift - lift > 0 && previousLift - lift < 1 && keepsGlyphCompositing(), 'successive lift frames keep subpixel motion and the same compositor hint');
    previousLift = lift;
  }
  clock.current = 800;
  renderPause(true, 11);
  await frame();
  check(sungWord.dataset.karaokeFill === 'dim' && nextWord.dataset.karaokeFill === 'dim', 'a paused rewind returns both words to dim fill');
  renderPause(false, 11);
  await waitFor(() => Math.abs(opacity(nextWord) - 0.2 / 0.85) < 0.001, 'the shared layer fades to the resting brightness');
  check(getComputedStyle(nextGlyph).willChange === 'auto', 'resting rows release the compositor hint');

  // The automatic translation follows the interface language; a chosen language stays.
  const [translatedLine, chineseOnlyLine] = parseLyrics({ rawText: \`<tt xmlns="http://www.w3.org/ns/ttml" xmlns:ttm="http://www.w3.org/ns/ttml#metadata"><body><div>
    <p begin="1" end="2">月<span ttm:role="x-translation" xml:lang="zh-Hant-TW">繁體</span><span ttm:role="x-translation" xml:lang="en-US">English</span><span ttm:role="x-translation" xml:lang="zh-Hans-CN">简体</span></p>
    <p begin="2" end="3">日<span ttm:role="x-translation" xml:lang="zh-Hans-CN">仅中文</span></p>
  </div></body></tt>\` }).lines;
  flushSync(() => root.render(<>
    <LyricsLineItem {...props} line={translatedLine} isActive={false} />
    <LyricsLineItem {...props} line={chineseOnlyLine} isActive={false} />
  </>));
  const checkTranslations = (expected, message) => {
    const shown = Array.from(document.querySelectorAll('[data-lyrics-annotation="translation"]'), node => node.textContent).join('/');
    check(shown === expected, message + ', found ' + shown);
  };
  const chooseTranslation = language => flushSync(() => useThemeStore.getState().setLyricsTranslationLanguage(language));
  checkTranslations('简体/仅中文', 'a Chinese interface shows Simplified Chinese');
  flushSync(() => applyLanguage('en'));
  checkTranslations('English/仅中文', 'an English interface shows English when there is one');
  chooseTranslation('zh-hant-tw');
  checkTranslations('繁體/仅中文', 'a chosen language wins over the interface language');
  chooseTranslation('auto');
  flushSync(() => applyLanguage('zh-CN'));
  checkTranslations('简体/仅中文', 'the lines on screen follow the language back');

  // A continuous, fast English line needs masks only around its travelling fill head.
  const fastWords = Array.from({ length: 24 }, (_, index) => {
    const begin = 1000 + 200 * index;
    return { text: index === 23 ? 'everywhere' : 'everywhere ', start_time_ms: begin, end_time_ms: begin + 200 };
  });
  const fastLine = { ...pauseLine, text: fastWords.map(word => word.text).join(''), words: fastWords, end_time_ms: 5800 };
  clock.current = 3313;
  flushSync(() => root.render(<LyricsLineItem {...props} line={fastLine} lineEndMs={5800} isActive animatedMotion playbackSyncKey={12} />));
  await frame();
  const wordNodes = Array.from(document.querySelectorAll('.karaoke-word-motion'));
  const maskedWords = wordNodes.filter(word => getComputedStyle(word).maskImage !== 'none');
  check(wordNodes.length === fastWords.length, 'the character renderer keeps one copy of each timed word, found ' + wordNodes.length);
  check(maskedWords.length > 0 && maskedWords.length <= 3, 'only words near the fill head are masked, found ' + maskedWords.length);
  check(getComputedStyle(maskedWords[0].querySelector('[data-c]'), '::before').content === 'none', 'each letter is painted once');
  const song = { timing_mode: 'line', lines: Array.from({ length: 60 }, (_, i) => ({
    text: 'Line ' + i, translation: 'Translation', romanization: 'Reading', words: [],
    role: 'main', start_time_ms: i * 2000, end_time_ms: (i + 1) * 2000,
  })) };
  flushSync(() => root.render(<div style={{ height: 480 }}>
    <LyricsPanel isOpen syncOnReveal={false} lyricsDocument={song} status="ready"
      currentTime={61} onSeek={() => {}} variant="side" />
  </div>));
  await new Promise(resolve => setTimeout(resolve, 800));
  const focusY = () => {
    const box = document.querySelector('[data-item-index="30"]').getBoundingClientRect();
    return box.top + box.height / 2;
  };
  const initialY = focusY();
  for (const change of [
    () => toggle(true), () => toggle(false),
    () => useThemeStore.getState().setLyricsTranslationVisible(false),
    () => useThemeStore.getState().setLyricsTranslationVisible(true),
  ]) {
    change();
    const until = performance.now() + 550;
    do {
      // Sample after the browser delivers ResizeObserver callbacks for this frame.
      await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      check(Math.abs(focusY() - initialY) < 3, 'annotation shifted focus from ' + initialY + ' to ' + focusY());
    } while (performance.now() < until);
  }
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
