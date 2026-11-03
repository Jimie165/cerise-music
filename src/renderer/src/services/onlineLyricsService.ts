export interface OnlineLyricsCandidate {
  provider: string;
  id: string;
  numeric_id?: string | null;
  title: string;
  artist: string;
  album: string;
  duration_ms: number;
}

export interface OnlineLyricsPayload {
  content: string;
  format: string;
  translation: string | null;
  romanization: string | null;
}

export const lyricsProviders = [
  ['all', '全部来源'],
  ['amll', 'AMLL 社区'],
  ['qq', 'QQ 音乐'],
  ['kugou', '酷狗音乐'],
  ['netease', '网易云音乐'],
  ['lrclib', 'LRCLIB'],
] as const;

export function orderedLyricsProviders(order: readonly string[]) {
  const sources = lyricsProviders.filter(([id]) => id !== 'all');
  return [...sources].sort(([a], [b]) => {
    const position = (id: string) =>
      order.includes(id)
        ? order.indexOf(id)
        : order.length + sources.findIndex(([source]) => source === id);
    return position(a) - position(b);
  });
}

export const onlineLyricsService = {
  saveIfMissing: (_id: number, _path: string, _lyrics: string): Promise<boolean> =>
    Promise.resolve(false),

  search: (
    _keyword: string,
    _provider: string,
  ): Promise<{ candidates: OnlineLyricsCandidate[]; errors: string[] }> =>
    Promise.resolve({ candidates: [], errors: [] }),

  fetch: (_candidate: OnlineLyricsCandidate): Promise<OnlineLyricsPayload> =>
    Promise.resolve({
      content: '',
      format: 'lrc',
      translation: null,
      romanization: null,
    }),
};
