import { MdAdd } from 'react-icons/md';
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
      className="inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-[8px] bg-primary px-3.5 text-[13px] font-semibold text-on-primary shadow-xs transition-all duration-150 hover:opacity-90 active:scale-97 disabled:opacity-40 disabled:pointer-events-none"
    >
      <MdAdd className="text-[17px]" />
      新建播放列表
    </button>
  );
}
