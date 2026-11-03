import type { SongMetadata } from '@/types';
import { invokeLocal } from '@/services/localService';
export const fileService = {
  getMetadata: (path: string): Promise<SongMetadata> => invokeLocal('file.metadata', { path }),
  getOriginalMetadata: (path: string): Promise<SongMetadata> =>
    invokeLocal('file.originalMetadata', { path }),
  readFolder: (folder: string): Promise<SongMetadata[]> =>
    invokeLocal('file.readFolder', { folder }),
};
