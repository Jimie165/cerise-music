import type { IconBaseProps } from 'react-icons';

export function AddToLibraryIcon(props: IconBaseProps) {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M12 2.5v19M2.5 12h19"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function AddToQueueIcon(props: IconBaseProps) {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M15 4h7M15 10h7M2 16h20M2 22h20M2 12v-1a4 4 0 0 1 4-4h4"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path d="M8 2.5 13.5 7 8 11.5v-9Z" fill="currentColor" />
    </svg>
  );
}

export function AddToPlaylistIcon(props: IconBaseProps) {
  return (
    <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" aria-hidden="true" {...props}>
      <path
        d="M15 4h7M15 10h7M2 16h20M2 22h20"
        stroke="currentColor"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        fill="currentColor"
        fillRule="evenodd"
        d="M12 5.5a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0ZM5.5 2.25h2V4.5h2.25v2H7.5v2.25h-2V6.5H3.25v-2H5.5V2.25Z"
      />
    </svg>
  );
}
