import clsx from 'clsx';
import SectionChevron from '@/components/common/SectionChevron';

export default function SectionTitleButton({
  children,
  caption,
  className,
  onClick,
}: {
  children: string;
  caption?: string;
  className?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className={clsx('block w-fit min-w-0 max-w-full cursor-pointer text-left', className)}
      onClick={onClick}
    >
      {caption && (
        <span className="block text-[15px] leading-5 font-normal tracking-normal text-on-surface-variant">
          {caption}
        </span>
      )}
      <span className="flex items-center gap-1">
        {/* Leave room for descenders inside the ellipsis clipping box. */}
        <span className="my-[-0.15em] truncate py-[0.15em]">{children}</span>
        <SectionChevron className="relative top-[0.075em] h-[1em] w-auto shrink-0 text-on-surface-variant" />
      </span>
    </button>
  );
}
