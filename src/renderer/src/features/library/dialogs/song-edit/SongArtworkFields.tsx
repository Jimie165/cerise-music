import ArtworkEditor from '@/features/library/dialogs/metadata-edit/ArtworkEditor';
import {
  editedArtwork,
  requiresCustomCover,
  removeArtwork,
  selectArtwork,
  type ArtworkFieldValues,
} from '@/features/library/dialogs/metadata-edit/artworkChanges';
import { getSongEditCoverPath } from '@/features/library/dialogs/song-edit/songEditForm';
import type { SongMetadata } from '@/types';

interface SongArtworkFieldsProps {
  song: SongMetadata;
  readOnly?: boolean;
  actionsContainer: HTMLElement | null;
  values: ArtworkFieldValues;
  onChange: (values: ArtworkFieldValues) => void;
  onError: (message: string) => void;
}

export default function SongArtworkFields({
  song,
  readOnly = false,
  actionsContainer,
  values,
  onChange,
  onError,
}: SongArtworkFieldsProps) {
  const saved = {
    static: song.artwork_path,
    video: song.video_artwork_path,
    portrait: song.portrait_video_artwork_path,
  };
  const cover = getSongEditCoverPath(song, values);
  const video = editedArtwork(values, 'video', saved.video);
  const portrait = editedArtwork(values, 'portrait', saved.portrait);

  return (
    <ArtworkEditor
      readOnly={readOnly}
      actionsContainer={actionsContainer}
      song={song}
      artwork={{
        static: {
          path: cover,
          custom: Boolean(editedArtwork(values, 'static', saved.static)),
          removalLocked: requiresCustomCover(song, values),
        },
        video: { path: video, custom: Boolean(video) },
        portrait: { path: portrait, custom: Boolean(portrait) },
      }}
      removeMenuId="remove-artwork"
      onSelect={(kind, path) => onChange(selectArtwork(values, kind, path))}
      onRemove={(kind) => onChange(removeArtwork(values, kind, Boolean(saved[kind])))}
      onError={onError}
    />
  );
}
