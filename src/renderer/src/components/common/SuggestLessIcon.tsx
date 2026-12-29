import type { IconBaseProps } from 'react-icons';

export default function SuggestLessIcon({
  filled = false,
  ...props
}: IconBaseProps & { filled?: boolean }) {
  return (
    <svg
      width="1em"
      height="1em"
      viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'}
      aria-hidden="true"
      {...props}
    >
      <path
        d="M15.8 3.4 6 2.4C4.4 2.2 3.5 3.2 3.8 4.8L4 6.2C2.7 7 2.7 8.8 3.4 9.7 2.3 11 3.1 13.4 4.8 13.4H7.2C7.8 13.4 8.1 13.9 7.9 14.5L6.8 18.6C6.4 20.2 7 21.3 8.1 21.1 8.8 21 9.2 20.3 9.6 19.6L13.8 14.6C15.8 12.5 17 10 17 7.4V5.5C17 4.3 16.7 3.6 15.8 3.4Z"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d={
          filled
            ? 'M18.1 3.3C21.2 3.6 22.2 6.9 20.7 10.5 20 11.8 19.1 12.4 17.8 12.4 18.6 10.2 18.9 6.5 18.1 3.3Z'
            : 'M15.8 3.4C20.7 2.3 23 6.4 20.7 10.5 19.9 12 18.8 12.7 16 12.4'
        }
        stroke={filled ? 'none' : 'currentColor'}
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function FilledSuggestLessIcon(props: IconBaseProps) {
  return <SuggestLessIcon {...props} filled />;
}
