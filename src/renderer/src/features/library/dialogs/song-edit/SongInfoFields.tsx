import { useTranslation } from 'react-i18next';
import type {
  SongEditFormErrors,
  SongEditFormValues,
} from '@/features/library/dialogs/song-edit/songEditForm';
import {
  MetadataEditField,
  MetadataEditFieldPair,
  MetadataEditFieldSeparator,
} from '@/features/library/dialogs/metadata-edit/MetadataEditField';

interface SongInfoFieldsProps {
  values: SongEditFormValues;
  readOnly?: boolean;
  originalValues?: SongEditFormValues | null;
  errors: SongEditFormErrors;
  onChange: (patch: Partial<SongEditFormValues>) => void;
}

const normalizeValue = (value?: string) => (value ?? '').trim();
type InfoFieldKey =
  | 'title'
  | 'artist'
  | 'album'
  | 'albumArtist'
  | 'year'
  | 'genre'
  | 'trackNumber'
  | 'trackTotal'
  | 'discNumber'
  | 'discTotal';

function canRestoreField(
  values: SongEditFormValues,
  originalValues: SongEditFormValues | null | undefined,
  field: InfoFieldKey,
) {
  if (!originalValues) return false;
  return normalizeValue(values[field]) !== normalizeValue(originalValues[field]);
}

export default function SongInfoFields({
  values,
  originalValues,
  errors,
  onChange,
  readOnly = false,
}: SongInfoFieldsProps) {
  const { t } = useTranslation();
  const restoreField = (field: InfoFieldKey) => {
    if (!originalValues) return;
    onChange({ [field]: originalValues[field] });
  };

  return (
    <div className="space-y-0">
      <MetadataEditField
        readOnly={readOnly}
        label={t('properties.title')}
        value={values.title}
        onChange={(title) => onChange({ title })}
        canRestore={canRestoreField(values, originalValues, 'title')}
        onRestore={() => restoreField('title')}
        error={errors.title}
      />
      <MetadataEditField
        readOnly={readOnly}
        label={t('properties.album')}
        value={values.album}
        onChange={(album) => onChange({ album })}
        canRestore={canRestoreField(values, originalValues, 'album')}
        onRestore={() => restoreField('album')}
      />
      <MetadataEditField
        readOnly={readOnly}
        label={t('properties.artist')}
        value={values.artist}
        onChange={(artist) => onChange({ artist })}
        canRestore={canRestoreField(values, originalValues, 'artist')}
        onRestore={() => restoreField('artist')}
      />
      <MetadataEditField
        readOnly={readOnly}
        label={t('edit.albumArtist')}
        value={values.albumArtist}
        onChange={(albumArtist) => onChange({ albumArtist })}
        canRestore={canRestoreField(values, originalValues, 'albumArtist')}
        onRestore={() => restoreField('albumArtist')}
      />
      <MetadataEditField
        readOnly={readOnly}
        label={t('edit.genre')}
        value={values.genre}
        onChange={(genre) => onChange({ genre })}
        canRestore={canRestoreField(values, originalValues, 'genre')}
        onRestore={() => restoreField('genre')}
      />
      <MetadataEditField
        readOnly={readOnly}
        label={t('edit.year')}
        value={values.year}
        onChange={(year) => onChange({ year })}
        canRestore={canRestoreField(values, originalValues, 'year')}
        onRestore={() => restoreField('year')}
        error={errors.year}
        inputMode="numeric"
      />
      <MetadataEditFieldPair>
        <MetadataEditField
          readOnly={readOnly}
          compact
          label={t('edit.trackNumber')}
          value={values.trackNumber}
          onChange={(trackNumber) => onChange({ trackNumber })}
          canRestore={canRestoreField(values, originalValues, 'trackNumber')}
          onRestore={() => restoreField('trackNumber')}
          error={errors.trackNumber}
          inputMode="numeric"
        />
        <MetadataEditFieldSeparator />
        <MetadataEditField
          readOnly={readOnly}
          compact
          label={t('edit.trackTotal')}
          value={values.trackTotal}
          onChange={(trackTotal) => onChange({ trackTotal })}
          canRestore={canRestoreField(values, originalValues, 'trackTotal')}
          onRestore={() => restoreField('trackTotal')}
          error={errors.trackTotal}
          inputMode="numeric"
        />
      </MetadataEditFieldPair>
      <MetadataEditFieldPair>
        <MetadataEditField
          readOnly={readOnly}
          compact
          label={t('edit.discNumber')}
          value={values.discNumber}
          onChange={(discNumber) => onChange({ discNumber })}
          canRestore={canRestoreField(values, originalValues, 'discNumber')}
          onRestore={() => restoreField('discNumber')}
          error={errors.discNumber}
          inputMode="numeric"
        />
        <MetadataEditFieldSeparator />
        <MetadataEditField
          readOnly={readOnly}
          compact
          label={t('edit.discTotal')}
          value={values.discTotal}
          onChange={(discTotal) => onChange({ discTotal })}
          canRestore={canRestoreField(values, originalValues, 'discTotal')}
          onRestore={() => restoreField('discTotal')}
          error={errors.discTotal}
          inputMode="numeric"
        />
      </MetadataEditFieldPair>
    </div>
  );
}
