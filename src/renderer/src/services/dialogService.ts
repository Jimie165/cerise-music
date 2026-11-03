import { toast } from 'react-hot-toast';

export interface DialogFilter {
  name: string;
  extensions: string[];
}

export interface OpenDialogOptions {
  directory?: boolean;
  multiple?: boolean;
  filters?: DialogFilter[];
  title?: string;
}

export function openFileDialog(_options?: OpenDialogOptions): Promise<string | string[] | null> {
  toast('本地文件选择器尚未在 Electron 主进程接入', { id: 'dialog-not-implemented' });
  return Promise.resolve(null);
}

export function readLocalTextFile(_path: string): Promise<string> {
  return Promise.reject(new Error('本地文件读取尚未在 Electron 主进程接入'));
}
