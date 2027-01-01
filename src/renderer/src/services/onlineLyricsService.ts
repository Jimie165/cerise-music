import { invokeLocal } from '@/services/localService';
import type {
  LyricsProvider,
  OnlineLyricsCandidate,
  OnlineLyricsPayload,
} from '@shared/online-api';
export type { OnlineLyricsCandidate, OnlineLyricsPayload } from '@shared/online-api';

const lyricsProviders: LyricsProvider[] = ['amll', 'qq', 'kugou', 'netease', 'lrclib'];

export function orderedLyricsProviders(order: readonly string[]) {
  return [...lyricsProviders].sort((a, b) => {
    const position = (id: LyricsProvider) =>
      order.includes(id) ? order.indexOf(id) : order.length + lyricsProviders.indexOf(id);
    return position(a) - position(b);
  });
}

export const onlineLyricsService = {
  saveIfMissing: (id: number, path: string, lyrics: string): Promise<boolean> =>
    invokeLocal('lyrics.saveIfMissing', { id, path, lyrics }),
  search: (keyword: string, provider: string, githubFallback: boolean) =>
    window.cerise.online.searchLyrics(keyword, provider, githubFallback),
  fetch: (
    candidate: OnlineLyricsCandidate,
    githubFallback: boolean,
  ): Promise<OnlineLyricsPayload> => window.cerise.online.fetchLyrics(candidate, githubFallback),
};
