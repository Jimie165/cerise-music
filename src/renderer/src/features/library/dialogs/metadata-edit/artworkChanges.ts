import type { SongMetadata } from '@/types';

/**
 * 本地歌曲的三类封面分别保存、互不覆盖：静态封面、方形动态封面与竖版动态封面。
 * 竖版动态封面用于窄窗口时铺满播放页顶部。
 */
export type ArtworkKind = 'static' | 'video' | 'portrait';

export const ARTWORK_KINDS: ArtworkKind[] = ['static', 'video', 'portrait'];

/** 编辑表单中待保存的封面改动：新选择的文件，以及要移除的已保存封面。 */
export interface ArtworkFieldValues {
  artworkSources: Partial<Record<ArtworkKind, string>>;
  artworkRemovals: Partial<Record<ArtworkKind, boolean>>;
}

export const NO_ARTWORK_CHANGES: ArtworkFieldValues = { artworkSources: {}, artworkRemovals: {} };

/** 编辑后的自定义封面：新选择的文件优先，标记移除后为 null。 */
export function editedArtwork(
  values: ArtworkFieldValues,
  kind: ArtworkKind,
  saved: string | null | undefined,
): string | null {
  return values.artworkSources[kind] ?? (values.artworkRemovals[kind] ? null : (saved ?? null));
}

/** 移除当前自定义封面会让已有动态封面的歌曲失去静态封面。 */
export function requiresCustomCover(song: SongMetadata, values: ArtworkFieldValues) {
  return (
    !song.embedded_cover_path &&
    Boolean(editedArtwork(values, 'static', song.artwork_path)) &&
    Boolean(
      editedArtwork(values, 'video', song.video_artwork_path) ||
      editedArtwork(values, 'portrait', song.portrait_video_artwork_path),
    )
  );
}

export function selectArtwork(
  values: ArtworkFieldValues,
  kind: ArtworkKind,
  path: string,
): ArtworkFieldValues {
  return {
    artworkSources: { ...values.artworkSources, [kind]: path },
    artworkRemovals: { ...values.artworkRemovals, [kind]: false },
  };
}

/** hasSaved 为 false 时只撤销尚未保存的选择。 */
export function removeArtwork(
  values: ArtworkFieldValues,
  kind: ArtworkKind,
  hasSaved: boolean,
): ArtworkFieldValues {
  const { [kind]: _, ...artworkSources } = values.artworkSources;
  return { artworkSources, artworkRemovals: { ...values.artworkRemovals, [kind]: hasSaved } };
}

export function artworkRequest({ artworkSources, artworkRemovals }: ArtworkFieldValues) {
  return {
    artwork_source_path: artworkSources.static ?? null,
    remove_artwork: artworkRemovals.static ?? false,
    video_artwork_source_path: artworkSources.video ?? null,
    remove_video_artwork: artworkRemovals.video ?? false,
    portrait_video_artwork_source_path: artworkSources.portrait ?? null,
    remove_portrait_video_artwork: artworkRemovals.portrait ?? false,
  };
}
