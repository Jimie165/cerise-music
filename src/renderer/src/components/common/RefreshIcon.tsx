import clsx from 'clsx';
import { IoRefresh } from 'react-icons/io5';

/**
 * A refresh icon that can spin while something reloads. The rotation sits on an HTML wrapper
 * rather than the SVG, so the compositor runs it and it stays smooth while the page re-renders.
 */
export default function RefreshIcon({
  spinning = false,
  className,
}: {
  spinning?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={clsx(
        'inline-grid place-items-center',
        spinning && 'animate-spin motion-reduce:animate-none',
      )}
    >
      <IoRefresh className={className} />
    </span>
  );
}
