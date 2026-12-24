import { useTranslation } from 'react-i18next';
import type { AlbumData } from '@/features/library/components/AlbumGridView';
import {
  canRestoreAlbumField,
  type AlbumEditFieldKey,
  type AlbumEditFields,
  type AlbumEditFormErrors,
  type AlbumOriginalMetadata,
} from '@/features/library/dialogs/album-edit/albumEditForm';
import {
  MetadataEditField,
  MetadataEditFieldPair,
  MetadataEditFieldSeparator,
} from '@/features/library/dialogs/metadata-edit/MetadataEditField';

interface AlbumInfoFieldsProps {
  album: AlbumData;
  fields: AlbumEditFields;
  originals: AlbumOriginalMetadata | null;
  errors: AlbumEditFormErrors;
  onChange: (field: AlbumEditFieldKey, value: string) => void;
  onRestore: (field: AlbumEditFieldKey) => void;
}

export default function AlbumInfoFields({
  album,
  fields,
  originals,
  errors,
  onChange,
  onRestore,
}: AlbumInfoFieldsProps) {
  const { t } = useTranslation();
  const fieldProps = (key: AlbumEditFieldKey) => ({
    value: fields[key].value,
    mixed: fields[key].mixed,
    onChange: (value: string) => onChange(key, value),
    canRestore: canRestoreAlbumField(album, originals, fields, key),
    onRestore: () => onRestore(key),
  });

  return (
    <div className="space-y-0">
      <MetadataEditField label={t('properties.album')} {...fieldProps('album')} />
      <MetadataEditField label={t('properties.artist')} {...fieldProps('artist')} />
      <MetadataEditField label={t('edit.albumArtist')} {...fieldProps('albumArtist')} />
      <MetadataEditField label={t('edit.genre')} {...fieldProps('genre')} />
      <MetadataEditField
        label={t('edit.year')}
        {...fieldProps('year')}
        error={errors.year}
        inputMode="numeric"
      />
      <MetadataEditFieldPair>
        <MetadataEditField
          compact
          label={t('edit.trackNumber')}
          {...fieldProps('trackNumber')}
          error={errors.trackNumber}
          inputMode="numeric"
        />
        <MetadataEditFieldSeparator />
        <MetadataEditField
          compact
          label={t('edit.trackTotal')}
          {...fieldProps('trackTotal')}
          error={errors.trackTotal}
          inputMode="numeric"
        />
      </MetadataEditFieldPair>
      <MetadataEditFieldPair>
        <MetadataEditField
          compact
          label={t('edit.discNumber')}
          {...fieldProps('discNumber')}
          error={errors.discNumber}
          inputMode="numeric"
        />
        <MetadataEditFieldSeparator />
        <MetadataEditField
          compact
          label={t('edit.discTotal')}
          {...fieldProps('discTotal')}
          error={errors.discTotal}
          inputMode="numeric"
        />
      </MetadataEditFieldPair>
    </div>
  );
}
