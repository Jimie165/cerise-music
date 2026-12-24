import i18n from '@/i18n/index';
import {
  artworkRequest,
  editedArtwork,
  NO_ARTWORK_CHANGES,
  type ArtworkFieldValues,
} from '@/features/library/dialogs/metadata-edit/artworkChanges';
import type { SongMetadata } from '@/types';
import type { UpdateSongDetailsRequest } from '@/services/libraryService';

export interface SongEditFormValues extends ArtworkFieldValues {
  title: string;
  artist: string;
  album: string;
  albumArtist: string;
  year: string;
  genre: string;
  trackNumber: string;
  trackTotal: string;
  discNumber: string;
  discTotal: string;
  lyricsText: string;
  lyricsSourcePath: string;
  customLyricsEnabled: boolean;
  lyricsOffsetMs: number;
}

export interface SongEditFormErrors {
  title?: string;
  year?: string;
  trackNumber?: string;
  trackTotal?: string;
  discNumber?: string;
  discTotal?: string;
}

export const makeInitialSongEditForm = (song: SongMetadata): SongEditFormValues => ({
  title: song.title || '',
  artist: song.artist || '',
  album: song.album || '',
  albumArtist: song.album_artist || '',
  year: song.year?.toString() || '',
  genre: song.genre || '',
  trackNumber: song.track_number?.toString() || '',
  trackTotal: song.track_total?.toString() || '',
  discNumber: song.disc_number?.toString() || '',
  discTotal: song.disc_total?.toString() || '',
  lyricsText: song.lyrics_text || '',
  lyricsSourcePath: song.lyrics_source_path || '',
  customLyricsEnabled: song.online
    ? song.lyrics_text !== null && song.lyrics_text !== undefined
    : Boolean(song.lyrics_text?.trim()),
  lyricsOffsetMs: song.lyrics_offset_ms ?? 0,
  ...NO_ARTWORK_CHANGES,
});

/** 编辑后显示的静态封面；移除自定义封面后回到内嵌封面。 */
export function getSongEditCoverPath(song: SongMetadata, values: ArtworkFieldValues) {
  return (
    editedArtwork(values, 'static', song.artwork_path) ??
    (values.artworkRemovals.static ? song.embedded_cover_path : song.cover_path) ??
    null
  );
}

const optionalText = (value: string) => {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const optionalNumber = (
  value: string,
  field: Exclude<keyof SongEditFormErrors, 'title'>,
  errors: SongEditFormErrors,
) => {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  if (!Number.isInteger(number) || number < 0) {
    errors[field] = i18n.t(`edit.invalid.${field}`);
    return null;
  }
  return number;
};

export function buildUpdateSongDetailsRequest(
  song: SongMetadata,
  values: SongEditFormValues,
  originalValues?: SongEditFormValues | null,
): { request: UpdateSongDetailsRequest | null; errors: SongEditFormErrors } {
  const errors: SongEditFormErrors = {};
  const title = values.title.trim();

  if (!title) {
    errors.title = i18n.t('edit.titleRequired');
  }

  const year = optionalNumber(values.year, 'year', errors);
  const trackNumber = optionalNumber(values.trackNumber, 'trackNumber', errors);
  const trackTotal = optionalNumber(values.trackTotal, 'trackTotal', errors);
  const discNumber = optionalNumber(values.discNumber, 'discNumber', errors);
  const discTotal = optionalNumber(values.discTotal, 'discTotal', errors);

  if (Object.keys(errors).length > 0 || typeof song.id !== 'number') {
    return { request: null, errors };
  }

  const lyricsText = values.customLyricsEnabled ? optionalText(values.lyricsText) : null;

  return {
    request: {
      id: song.id,
      title,
      artist: values.artist.trim(),
      album: values.album.trim(),
      album_artist: optionalText(values.albumArtist),
      year,
      genre: optionalText(values.genre),
      track_number: trackNumber,
      track_total: trackTotal,
      disc_number: discNumber,
      disc_total: discTotal,
      lyrics_text: lyricsText,
      lyrics_source_path: lyricsText ? optionalText(values.lyricsSourcePath) : null,
      lyrics_offset_ms: values.lyricsOffsetMs,
      ...artworkRequest(values),
      metadata_overridden: hasMetadataOverrides(values, originalValues),
    },
    errors,
  };
}

const metadataTextFields = ['title', 'artist', 'album', 'albumArtist', 'genre'] as const;
const metadataNumberFields = [
  'year',
  'trackNumber',
  'trackTotal',
  'discNumber',
  'discTotal',
] as const;

function hasMetadataOverrides(
  values: SongEditFormValues,
  originalValues?: SongEditFormValues | null,
) {
  if (!originalValues) return true;

  const textChanged = metadataTextFields.some(
    (field) => values[field].trim() !== originalValues[field].trim(),
  );
  if (textChanged) return true;

  return metadataNumberFields.some((field) => {
    const value = values[field].trim();
    const originalValue = originalValues[field].trim();
    return (value ? Number(value) : null) !== (originalValue ? Number(originalValue) : null);
  });
}
