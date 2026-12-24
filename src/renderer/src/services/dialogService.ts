import type { FileDialogOptions } from '@shared/local-api';
import i18n from '@/i18n/index';
import { invokeLocal } from '@/services/localService';
export interface DialogFilter {
  name: string;
  extensions: string[];
}
export type OpenDialogOptions = FileDialogOptions;
export function openFileDialog(options: OpenDialogOptions = {}): Promise<string | string[] | null> {
  return window.cerise.local.openDialog({
    title: i18n.t(options.directory ? 'dialogs.chooseFolder' : 'dialogs.openFile'),
    ...options,
  });
}
export function readLocalTextFile(path: string): Promise<string> {
  return invokeLocal('file.readText', { path });
}
