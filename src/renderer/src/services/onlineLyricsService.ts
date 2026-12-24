import { invokeLocal } from '@/services/localService';
import type { OnlineLyricsCandidate, OnlineLyricsPayload } from '@shared/online-api';
export type { OnlineLyricsCandidate, OnlineLyricsPayload } from '@shared/online-api';

export const lyricsProviders = [
  ['amll', 'AMLL 社区'],
  ['qq', 'QQ 音乐'],
  ['kugou', '酷狗音乐'],
  ['netease', '网易云音乐'],
  ['lrclib', 'LRCLIB'],
] as const;

export function orderedLyricsProviders(order: readonly string[]) {
  return [...lyricsProviders].sort(([a], [b]) => {
    const position = (id: string) =>
      order.includes(id)
        ? order.indexOf(id)
        : order.length + lyricsProviders.findIndex(([source]) => source === id);
    return position(a) - position(b);
  });
}

export const onlineLyricsService = {
  saveIfMissing: (id: number, path: string, lyrics: string): Promise<boolean> =>
    invokeLocal('lyrics.saveIfMissing', { id, path, lyrics }),
  search: (keyword: string, provider: string) =>
    window.cerise.online.searchLyrics(keyword, provider),
  fetch: (candidate: OnlineLyricsCandidate): Promise<OnlineLyricsPayload> =>
    window.cerise.online.fetchLyrics(candidate),
};
