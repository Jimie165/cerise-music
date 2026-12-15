import type { AlbumData } from '@/features/library/components/AlbumGridView';
import { getAlbumEditCoverPath } from '@/features/library/dialogs/album-edit/albumEditForm';
import ArtworkEditor from '@/features/library/dialogs/metadata-edit/ArtworkEditor';
import {
  editedArtwork,
  requiresCustomCover,
  removeArtwork,
  selectArtwork,
  type ArtworkFieldValues,
  type ArtworkKind,
} from '@/features/library/dialogs/metadata-edit/artworkChanges';
import { getSongEditCoverPath } from '@/features/library/dialogs/song-edit/songEditForm';
import type { SongMetadata } from '@/types';

interface AlbumArtworkFieldsProps {
  album: AlbumData;
  actionsContainer: HTMLElement | null;
  values: ArtworkFieldValues;
  onChange: (values: ArtworkFieldValues) => void;
  onError: (message: string) => void;
}

const SONG_FIELDS = {
  static: 'artwork_path',
  video: 'video_artwork_path',
  portrait: 'portrait_video_artwork_path',
} as const satisfies Record<ArtworkKind, keyof SongMetadata>;

export default function AlbumArtworkFields({
  album,
  actionsContainer,
  values,
  onChange,
  onError,
}: AlbumArtworkFieldsProps) {
  const saved = (kind: ArtworkKind) =>
    album.songs.find((song) => song[SONG_FIELDS[kind]])?.[SONG_FIELDS[kind]];
  // 未改动时，各歌曲的封面不一致就提示“多个封面”。
  const mixed = (kind: ArtworkKind, cover: (song: SongMetadata) => string | null | undefined) =>
    !values.artworkSources[kind] &&
    !values.artworkRemovals[kind] &&
    new Set(album.songs.map((song) => cover(song) ?? '')).size > 1;
  const videoSlot = (kind: 'video' | 'portrait') => {
    const path = editedArtwork(values, kind, saved(kind));
    return {
      path,
      custom: Boolean(path),
      mixed: mixed(kind, (song) => song[SONG_FIELDS[kind]]),
    };
  };

  return (
    <ArtworkEditor
      song={album.songs[0]}
      missingSongCover={album.songs.some((song) => !getSongEditCoverPath(song, values))}
      actionsContainer={actionsContainer}
      artwork={{
        static: {
          path: getAlbumEditCoverPath(album, values),
          custom: Boolean(editedArtwork(values, 'static', saved('static'))),
          removalLocked: album.songs.some((song) => requiresCustomCover(song, values)),
          mixed: mixed('static', (song) => song.cover_path),
        },
        video: videoSlot('video'),
        portrait: videoSlot('portrait'),
      }}
      removeMenuId="remove-album-artwork"
      onSelect={(kind, path) => onChange(selectArtwork(values, kind, path))}
      onRemove={(kind) => onChange(removeArtwork(values, kind, Boolean(saved(kind))))}
      onError={onError}
    />
  );
}
