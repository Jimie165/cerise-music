import { createContext, useContext, useState } from 'react';
import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';
import clsx from 'clsx';
import { useNavigationStore } from '@/store/useNavigationStore';

const BackgroundTarget = createContext<HTMLDivElement | null>(null);

export function ContentSurface({ children }: { children: ReactNode }) {
  const hidePageBackground = useNavigationStore((state) => state.hasOverlay);
  const [target, setTarget] = useState<HTMLDivElement | null>(null);

  return (
    <div className="relative isolate flex flex-1 min-w-0 overflow-hidden bg-background dark:bg-background transition-colors duration-300">
      <div
        ref={setTarget}
        aria-hidden
        className={clsx(
          'pointer-events-none absolute inset-0 overflow-hidden',
          hidePageBackground && 'invisible',
        )}
      />
      <BackgroundTarget.Provider value={target}>{children}</BackgroundTarget.Provider>
    </div>
  );
}

export function ContentBackground({ children }: { children: ReactNode }) {
  const target = useContext(BackgroundTarget);
  return target ? createPortal(children, target) : null;
}
