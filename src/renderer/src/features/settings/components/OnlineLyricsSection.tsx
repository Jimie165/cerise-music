import { useTranslation } from 'react-i18next';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { restrictToParentElement, restrictToVerticalAxis } from '@dnd-kit/modifiers';
import { CSS } from '@dnd-kit/utilities';
import { IoMenu } from 'react-icons/io5';
import {
  SettingsGroup,
  SettingsRow,
  SettingsSwitch,
} from '@/features/settings/components/SettingsControls';
import { useOnlineLyricsSettingsStore } from '@/features/settings/useOnlineLyricsSettingsStore';
import { orderedLyricsProviders } from '@/services/onlineLyricsService';

function SourceRow({ id, label, index }: { id: string; label: string; index: number }) {
  const { t } = useTranslation();
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={isDragging ? 'relative z-10 bg-surface shadow-md' : 'relative'}
    >
      <SettingsRow label={`${index + 1}. ${label}`}>
        <button
          ref={setActivatorNodeRef}
          type="button"
          {...attributes}
          {...listeners}
          aria-label={t('settings.online.reorderSource', { source: label })}
          className="cursor-grab touch-none rounded-md p-2 text-on-surface-variant transition-colors hover:bg-on-surface/10 active:cursor-grabbing focus-visible:outline-2 focus-visible:outline-primary"
        >
          <IoMenu className="text-xl" />
        </button>
      </SettingsRow>
    </div>
  );
}

export default function OnlineLyricsSection() {
  const { t } = useTranslation();
  const autoFetchEnabled = useOnlineLyricsSettingsStore((state) => state.autoFetchEnabled);
  const setAutoFetchEnabled = useOnlineLyricsSettingsStore((state) => state.setAutoFetchEnabled);
  const searchOnOpenEnabled = useOnlineLyricsSettingsStore((state) => state.searchOnOpenEnabled);
  const setSearchOnOpenEnabled = useOnlineLyricsSettingsStore(
    (state) => state.setSearchOnOpenEnabled,
  );
  const order = useOnlineLyricsSettingsStore((state) => state.providerOrder);
  const setOrder = useOnlineLyricsSettingsStore((state) => state.setProviderOrder);
  const sources = orderedLyricsProviders(order);
  const ids = sources.map(([id]) => id);
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const onDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = ids.findIndex((id) => id === active.id);
    const to = ids.findIndex((id) => id === over.id);
    if (from >= 0 && to >= 0) setOrder(arrayMove(ids, from, to));
  };
  return (
    <div className="space-y-7">
      <SettingsGroup title={t('settings.online.lyrics')}>
        <SettingsRow
          label={t('settings.online.autoLyrics')}
          description={t('settings.online.autoLyricsInfo')}
        >
          <SettingsSwitch
            label={t('settings.online.autoLyrics')}
            checked={autoFetchEnabled}
            onChange={setAutoFetchEnabled}
          />
        </SettingsRow>
        <SettingsRow
          label={t('settings.online.searchOnOpen')}
          description={t('settings.online.searchOnOpenInfo')}
        >
          <SettingsSwitch
            label={t('settings.online.searchOnOpen')}
            checked={searchOnOpenEnabled}
            onChange={setSearchOnOpenEnabled}
          />
        </SettingsRow>
      </SettingsGroup>
      <SettingsGroup
        title={t('settings.online.lyricsSources')}
        footer={t('settings.online.lyricsSourcesInfo')}
      >
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          modifiers={[restrictToVerticalAxis, restrictToParentElement]}
          onDragEnd={onDragEnd}
        >
          <div className="settings-row-dividers">
            <SortableContext items={ids} strategy={verticalListSortingStrategy}>
              {sources.map(([id, label], index) => (
                <SourceRow key={id} id={id} label={label} index={index} />
              ))}
            </SortableContext>
          </div>
        </DndContext>
      </SettingsGroup>
    </div>
  );
}
