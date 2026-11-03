import type { SongMetadata } from '@/types';

export const fileService = {
  getMetadata: (path: string): Promise<SongMetadata> =>
    Promise.resolve({
      path,
      title: path.split(/[\\/]/).pop() ?? '未知标题',
      artist: '未知艺人',
      album: '未知专辑',
      duration: 0,
      cover: null,
    }),

  getOriginalMetadata: (path: string): Promise<SongMetadata> =>
    Promise.resolve({
      path,
      title: path.split(/[\\/]/).pop() ?? '未知标题',
      artist: '未知艺人',
      album: '未知专辑',
      duration: 0,
      cover: null,
    }),

  readFolder: (_folder: string): Promise<SongMetadata[]> => Promise.resolve([]),
};
