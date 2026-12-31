import { useTranslation } from 'react-i18next';
import { IoAdd } from 'react-icons/io5';

interface PlaylistListActionsProps {
  setIsCreateOpen: (value: boolean) => void;
}

export default function PlaylistListActions({ setIsCreateOpen }: PlaylistListActionsProps) {
  const { t } = useTranslation();
  return (
    <button
      onClick={() => setIsCreateOpen(true)}
      className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3 text-[12px] font-semibold text-on-primary transition-all duration-150 hover:opacity-90 active:scale-97"
    >
      <IoAdd className="text-[16px]" />
      {t('playlists.new')}
    </button>
  );
}
