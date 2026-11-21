import clsx from 'clsx';
import '@/components/common/LoadingRing.css';

const progressWave =
  Array.from({ length: 289 }, (_, index) => {
    const angle = (index / 288) * Math.PI * 2;
    const radius = 22 - 1.6 + Math.cos(angle * 9) * 1.6;
    return `${index === 0 ? 'M' : 'L'}${24 + Math.cos(angle) * radius},${24 + Math.sin(angle) * radius}`;
  }).join(' ') + 'Z';

export default function LoadingRing({
  className = 'size-8 text-primary',
  label,
}: {
  className?: string;
  label?: string;
}) {
  return (
    <>
      <svg
        aria-hidden="true"
        viewBox="0 0 48 48"
        className={clsx('loading-ring inline-block shrink-0 align-middle', className)}
        fill="none"
        stroke="currentColor"
        strokeWidth="4"
        strokeLinecap="round"
      >
        <g className="loading-ring-spin">
          <circle cx="24" cy="24" r="22" pathLength="100" className="loading-ring-track" />
          <path d={progressWave} pathLength="100" className="loading-ring-arc" />
        </g>
      </svg>
      {label && <span className="sr-only">{label}</span>}
    </>
  );
}
