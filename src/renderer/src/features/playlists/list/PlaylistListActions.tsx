import { IoAdd } from 'react-icons/io5';
import { useSelectionStore } from '@/store/useSelectionStore';

interface PlaylistListActionsProps {
  setIsCreateOpen: (value: boolean) => void;
}

export default function PlaylistListActions({ setIsCreateOpen }: PlaylistListActionsProps) {
  const disabled = useSelectionStore((state) => state.isSelectionMode);
  return (
    <button
      disabled={disabled}
      onClick={() => setIsCreateOpen(true)}
      className="inline-flex h-7 shrink-0 items-center justify-center gap-1 rounded-full bg-primary px-3 text-[12px] font-semibold text-on-primary transition-all duration-150 hover:opacity-90 active:scale-97 disabled:opacity-40 disabled:pointer-events-none"
    >
      <IoAdd className="text-[16px]" />
      新建播放列表
    </button>
  );
}
