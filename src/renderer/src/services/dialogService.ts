import type { FileDialogOptions } from '@shared/local-api';
import { invokeLocal } from '@/services/localService';
export interface DialogFilter {
  name: string;
  extensions: string[];
}
export type OpenDialogOptions = FileDialogOptions;
export function openFileDialog(options: OpenDialogOptions = {}): Promise<string | string[] | null> {
  return window.cerise.local.openDialog(options);
}
export function readLocalTextFile(path: string): Promise<string> {
  return invokeLocal('file.readText', { path });
}
