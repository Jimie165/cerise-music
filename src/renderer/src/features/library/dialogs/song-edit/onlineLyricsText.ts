import type { OnlineLyricsPayload } from '@/services/onlineLyricsService';
import { LRC_ROMANIZATION_TAG } from '@/utils/lyrics/convertLrcToLyricsDocument';

const stamp = (ms: number) =>
  `${Math.floor(ms / 60000)
    .toString()
    .padStart(2, '0')}:${((ms % 60000) / 1000).toFixed(3).padStart(6, '0')}`;

function krcLanguageLayers(content: string): { translations?: string[]; romanizations?: string[] } {
  const encoded = /^\[language:([^\]]+)\]/m.exec(content)?.[1];
  if (!encoded) return {};
  try {
    const json: unknown = JSON.parse(
      new TextDecoder().decode(Uint8Array.from(atob(encoded.trim()), (char) => char.charCodeAt(0))),
    );
    if (!json || typeof json !== 'object' || !('content' in json) || !Array.isArray(json.content))
      return {};
    const layers: unknown[] = json.content;
    const rows = (type: number): unknown[] => {
      const entry = layers.find(
        (entry: unknown) =>
          entry !== null && typeof entry === 'object' && 'type' in entry && entry.type === type,
      );
      return entry &&
        typeof entry === 'object' &&
        'lyricContent' in entry &&
        Array.isArray(entry.lyricContent)
        ? entry.lyricContent
        : [];
    };
    return {
      translations: rows(1).map((row) =>
        Array.isArray(row) && typeof row[0] === 'string' ? row[0] : '',
      ),
      romanizations: rows(0).map((row) =>
        Array.isArray(row) ? row.filter((word) => typeof word === 'string').join('') : '',
      ),
    };
  } catch {
    return {};
  }
}

const leadingTimestamps = /^(?:\[\d+:\d+(?:[.:]\d+)?\])+/;
const lineTimestamp = /\[(\d+):(\d+(?:[.:]\d+)?)\]/g;
const timeMs = (minutes: string, seconds: string) =>
  Math.round((Number(minutes) * 60 + Number(seconds.replace(':', '.'))) * 1000);

function timedAnnotations(raw: string | null, skipPlaceholder: boolean): Map<number, string> {
  const annotations = new Map<number, string>();
  for (const line of raw?.split(/\r?\n/) ?? []) {
    // QQ can return pronunciation in either QRC or LRC form.
    const qrc = /^\[(\d+),\d+\](.*)$/.exec(line);
    if (qrc) {
      const text = qrc[2].replace(/\(\d+,\d+\)/g, '').trim();
      if (text && text !== '//') annotations.set(Number(qrc[1]), text);
      continue;
    }
    const prefix = leadingTimestamps.exec(line)?.[0];
    if (!prefix) continue;
    const text = line.slice(prefix.length).trim();
    if (!text || (skipPlaceholder && text === '//')) continue;
    for (const match of prefix.matchAll(lineTimestamp)) {
      annotations.set(timeMs(match[1], match[2]), text);
    }
  }
  return annotations;
}

function nearestAnnotation(annotations: Map<number, string>, start: number): string | undefined {
  const exact = annotations.get(start);
  if (exact !== undefined) return exact;
  // QQ QRC uses milliseconds, but its auxiliary LRC can round to centiseconds.
  let closest: string | undefined;
  let distance = 31;
  for (const [time, text] of annotations) {
    const delta = Math.abs(time - start);
    if (delta < distance) {
      closest = text;
      distance = delta;
    }
  }
  return closest;
}

// Convert platform word times to the enhanced LRC syntax supported by our editor.
// Explicit closing stamps retain word endings, including silence between words.
export function onlineLyricsText(payload: OnlineLyricsPayload): string {
  if (payload.format === 'ttml') return payload.content;
  let content = payload.content;
  if (payload.format === 'yrc' || payload.format === 'krc' || payload.format === 'qrc') {
    const { translations, romanizations } =
      payload.format === 'krc' ? krcLanguageLayers(content) : {};
    let lyricIndex = 0;
    let romanizationIndex = 0;
    content = content
      .split(/\r?\n/)
      .map((line) => {
        const match = /^\[(\d+),(\d+)\](.*)$/.exec(line);
        if (!match) return '';
        const start = Number(match[1]);
        const pattern =
          payload.format === 'krc'
            ? /<(\d+),(\d+),\d+>/g
            : payload.format === 'qrc'
              ? /\((\d+),(\d+)\)/g
              : /\((\d+),(\d+),\d+\)/g;
        const markers = Array.from(match[3].matchAll(pattern));
        const words = markers.map((word, index) => {
          const begin = Number(word[1]) + (payload.format === 'krc' ? start : 0);
          const text =
            payload.format === 'qrc'
              ? match[3].slice(
                  index === 0 ? 0 : markers[index - 1].index + markers[index - 1][0].length,
                  word.index,
                )
              : match[3].slice(
                  word.index + word[0].length,
                  markers[index + 1]?.index ?? match[3].length,
                );
          return `<${stamp(begin)}>${text}<${stamp(begin + Number(word[2]))}>`;
        });
        const original = `[${stamp(start)}]${words.length ? words.join('') : match[3]}`;
        const translation = translations?.[lyricIndex++]?.trim();
        // KRC pronunciation rows omit empty timed lines.
        const romanization =
          romanizations && match[3].replace(pattern, '').trim()
            ? romanizations[romanizationIndex++]?.trim()
            : undefined;
        const lines = [original];
        if (!payload.translation && translation && translation !== '//') {
          lines.push(`[${stamp(start)}] ${translation}`);
        }
        if (!payload.romanization && romanization && romanization !== '//') {
          lines.push(`[${stamp(start)}]${LRC_ROMANIZATION_TAG}${romanization}`);
        }
        return lines.join('\n');
      })
      .filter(Boolean)
      .join('\n');
  }
  // Existing LRC enrichment recognizes adjacent, equal-time translations.
  const translations = timedAnnotations(payload.translation, payload.format === 'qrc');
  const romanizations = timedAnnotations(payload.romanization, true);
  if (translations.size || romanizations.size) {
    content = content
      .split(/\r?\n/)
      .flatMap((line) => {
        const prefix = leadingTimestamps.exec(line)?.[0];
        if (!prefix) return [line];
        const text = line.slice(prefix.length);
        if (!text.trim() || text.startsWith(LRC_ROMANIZATION_TAG)) return [line];
        const lines = [line];
        for (const match of prefix.matchAll(lineTimestamp)) {
          const start = timeMs(match[1], match[2]);
          const translation = nearestAnnotation(translations, start);
          const romanization = nearestAnnotation(romanizations, start);
          if (translation) lines.push(`${match[0]} ${translation}`);
          if (romanization) lines.push(`[${stamp(start)}]${LRC_ROMANIZATION_TAG}${romanization}`);
        }
        return lines;
      })
      .join('\n');
  }
  return content;
}
