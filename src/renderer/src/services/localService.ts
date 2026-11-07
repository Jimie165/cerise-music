import type { LocalMethod } from '@shared/local-api';
let readContext = (): Record<string, unknown> => ({});
export const getHistoryContext = () => readContext();
export function setHistoryContext(read: () => Record<string, unknown>): void {
  readContext = read;
}
export async function invokeLocal<T>(
  method: LocalMethod,
  args: Record<string, unknown> = {},
): Promise<T> {
  const tracked =
    /^(library\.(toggleFavorite|batchToggleFavorite|addToPlaylist|batchAddToPlaylist|removeFromPlaylist|batchRemoveFromPlaylist|batchRemovePlaylistItems|createPlaylist|deletePlaylist|renamePlaylist|updatePlaylistInfo|deleteSong|batchDeleteSongs|addFolder|removeFolder)|history\.(setDisliked|clearDisliked|recordQueue))$/.test(
      method,
    );
  if (!tracked) return (await window.cerise.local.invoke(method, args)) as T;
  const data = {
    ...readContext(),
    event_id: crypto.randomUUID(),
    occurred_at: Date.now(),
    schema_version: 1,
    method,
  };
  return (await window.cerise.local.invoke(method, { ...args, interaction: data })) as T;
}
