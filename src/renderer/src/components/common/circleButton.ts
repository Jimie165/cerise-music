export const circleButtonShadow =
  'shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08),0_1px_3px_rgb(0_0_0/0.08)]';

export const circleButtonSurface = `${circleButtonShadow} bg-black/6 text-primary hover:bg-black/10 dark:bg-white/10 dark:hover:bg-white/16`;

/** Round tinted icon button; the caller adds its size. */
export const circleButtonClassName = `circle-button ${circleButtonSurface} flex items-center justify-center rounded-full transition-[background-color,scale] active:scale-95`;

/** Grey play and shuffle buttons of a page that is not tinted by its cover. */
export const basePlayButtonColors =
  'base-theme:bg-on-surface/[0.07] base-theme:text-primary base-theme:enabled:hover:bg-on-surface/[0.11]';

/** The same buttons, filled once the page is tinted by its cover. */
export const playButtonColors = `${basePlayButtonColors} bg-primary text-on-primary enabled:hover:opacity-90 base-theme:enabled:hover:opacity-100`;
