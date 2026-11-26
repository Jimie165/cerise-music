// Per-character spans split the text into separate shaping runs, so the font's pair kerning (To, Ye,
// AV...) is lost between them. Each pair is measured once per font in an unsplit probe and restored
// as `--kk` (em), which the character's inline-end margin adds.

// CJK fonts carry no meaningful pair kerning, and CJK/Latin autospace would be misread as kerning.
const unkernedPattern =
  /[\s\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u{3000}-\u{303f}\u{ff00}-\u{ffef}]/u;
const kerningByFont = new Map<string, Map<string, number>>();
const fontProperties = [
  'fontFamily',
  'fontStretch',
  'fontStyle',
  'fontWeight',
  'fontFeatureSettings',
  'fontVariationSettings',
  'fontOpticalSizing',
] as const;

let queued: Array<{ layer: HTMLElement; enabled: boolean }> = [];

/**
 * Restores pair kerning between the adjacent `[data-c]` character spans of each text layer. Call
 * from a layout effect: the layers of every row in the commit are read together and written in a
 * microtask before the frame's layout. Kerning can change line wrapping, so it must not be written
 * from a ResizeObserver callback, which would defer the row height observers to the next frame.
 */
export function queueLyricKerning(layers: Iterable<HTMLElement>, enabled: boolean) {
  if (queued.length === 0) queueMicrotask(flushLyricKerning);
  for (const layer of layers) queued.push({ layer, enabled });
}

type FontPairs = { font: Record<string, string>; kerning: Map<string, number>; pairs: Set<string> };

function flushLyricKerning() {
  const batch = queued;
  queued = [];
  // The whole batch reads, then measures, then writes: one style recalc for the font reads, one
  // layout for every uncached pair, and one style recalc for the writes.
  const missing = new Map<Map<string, number>, FontPairs>();
  const layers = batch
    .filter(({ layer }) => layer.isConnected)
    .map(({ layer, enabled }) => {
      const chars = Array.from(layer.querySelectorAll<HTMLElement>('[data-c]'));
      const pairs = enabled ? chars.map((char, index) => pairOf(char, chars[index + 1])) : [];
      if (pairs.every((pair) => pair === null)) return { chars, pairs, kerning: null };

      const font = readFont(layer);
      const fontKey = Object.values(font).join('|');
      let kerning = kerningByFont.get(fontKey);
      if (!kerning) kerningByFont.set(fontKey, (kerning = new Map<string, number>()));
      for (const pair of pairs) {
        if (pair === null || kerning.has(pair)) continue;
        let group = missing.get(kerning);
        if (!group) missing.set(kerning, (group = { font, kerning, pairs: new Set() }));
        group.pairs.add(pair);
      }
      return { chars, pairs, kerning };
    });
  if (missing.size > 0) measureKerning(missing.values());

  for (const { chars, pairs, kerning } of layers) {
    chars.forEach((char, index) => {
      const pair = pairs[index];
      const value = pair && kerning ? (kerning.get(pair) ?? 0) : 0;
      if (value === 0) char.style.removeProperty('--kk');
      else char.style.setProperty('--kk', `${value}em`);
    });
  }
}

function pairOf(char: HTMLElement, next: HTMLElement | undefined) {
  const left = char.dataset.c ?? '';
  const right = next?.dataset.c ?? '';
  return !left || !right || unkernedPattern.test(left + right) ? null : `${left}\n${right}`;
}

function readFont(layer: HTMLElement) {
  const style = getComputedStyle(layer);
  // Not `style.font`: the shorthand serializes empty under the layers' `font-variant-ligatures: none`.
  const font: Record<string, string> = Object.fromEntries(
    fontProperties.map((property) => [property, style[property]]),
  );
  // The lyric size follows the viewport height; whole pixels keep the cache to a few sizes while
  // still tracking optical sizing.
  font.fontSize = `${Math.round(parseFloat(style.fontSize))}px`;
  return font;
}

function measureKerning(groups: Iterable<FontPairs>) {
  // Detached from the rows so their scale transforms and observers are not involved.
  const probe = document.createElement('div');
  Object.assign(probe.style, {
    position: 'absolute',
    top: '0',
    left: '0',
    visibility: 'hidden',
    pointerEvents: 'none',
    whiteSpace: 'pre',
  });
  const measured = Array.from(groups, ({ font, kerning, pairs }) => {
    const fontProbe = document.createElement('div');
    Object.assign(fontProbe.style, {
      ...font,
      fontVariantLigatures: 'none',
      letterSpacing: 'normal',
    });
    probe.append(fontProbe);
    const box = (text: string, fontKerning: 'normal' | 'none') => {
      const span = document.createElement('span');
      Object.assign(span.style, { display: 'inline-block', fontKerning });
      span.textContent = text;
      fontProbe.append(span);
      return span;
    };
    // Kerning is the only difference between these two runs. Comparing against the characters laid
    // out separately would also count shaping that joins them (Arabic لا, emoji modifiers) as kerning.
    const boxes = Array.from(pairs, (pair) => {
      const text = pair.replace('\n', '');
      return [pair, box(text, 'normal'), box(text, 'none')] as const;
    });
    return { fontSize: parseFloat(font.fontSize), kerning, boxes };
  });

  document.body.append(probe);
  const width = (element: HTMLElement) => element.getBoundingClientRect().width;
  for (const { fontSize, kerning, boxes } of measured) {
    for (const [pair, kerned, unkerned] of boxes) {
      const em = (width(kerned) - width(unkerned)) / fontSize;
      kerning.set(pair, Math.abs(em) < 0.002 ? 0 : Math.round(em * 1000) / 1000);
    }
  }
  probe.remove();
}
