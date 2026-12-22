import { useLayoutEffect } from 'react';

export default function ResetSubmenuOnOpen({ open, reset }: { open: boolean; reset: () => void }) {
  useLayoutEffect(() => {
    // Reset before the opening frame is painted; leave closing content untouched.
    if (open) reset();
  }, [open, reset]);
  return null;
}
