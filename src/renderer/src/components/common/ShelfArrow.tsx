import type { ButtonHTMLAttributes } from 'react';
import clsx from 'clsx';
import '@/components/common/ShelfArrow.css';

export default function ShelfArrow({
  direction,
  className,
  ...props
}: { direction: 'previous' | 'next' } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type="button" className={clsx('shelf-arrow', className)} {...props}>
      <svg aria-hidden="true" viewBox="0 0 24 48">
        <path d={direction === 'previous' ? 'M15 5 7 24 15 43' : 'm9 5 8 19-8 19'} />
      </svg>
    </button>
  );
}
