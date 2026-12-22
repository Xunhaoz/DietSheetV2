export interface LogoMarkProps {
  size?: number;
  className?: string;
}

export default function LogoMark({ size = 21, className }: LogoMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      {/* Rounded vertical sheet outline with crisp flat lower-right cutout */}
      <path
        d="M12.2 26.8H7.3A2.8 2.8 0 0 1 4.5 24V6.2A2.8 2.8 0 0 1 7.3 3.4H20.1A2.8 2.8 0 0 1 22.9 6.2V14.4"
        stroke="currentColor"
        strokeWidth="2.25"
        strokeLinecap="butt"
        strokeLinejoin="round"
      />
      {/* Three crisp horizontal nutrition bars */}
      <rect x="8.3" y="8.1" width="10.8" height="2" rx="0.2" fill="currentColor" />
      <rect x="8.3" y="12.1" width="10.0" height="2" rx="0.2" fill="currentColor" />
      <rect x="8.3" y="16.1" width="6.2" height="2" rx="0.2" fill="currentColor" />
      {/* 45-degree minimalist chicken drumstick silhouette */}
      <g transform="translate(22.4 22.2) rotate(45)">
        <path
          d="M0 -7.6C2.65 -7.6 4.45 -5.4 4.45 -2.8C4.45 -0.25 2.7 1.35 1.35 2.65C1.08 2.9 0.98 3.25 0.98 3.7V5.45C1.62 5.45 2.2 5.9 2.28 6.52C2.38 7.25 1.82 7.88 1.08 7.88C0.6 7.88 0.2 7.6 0 7.18C-0.2 7.6 -0.6 7.88 -1.08 7.88C-1.82 7.88 -2.38 7.25 -2.28 6.52C-2.2 5.9 -1.62 5.45 -0.98 5.45V3.7C-0.98 3.25 -1.08 2.9 -1.35 2.65C-2.7 1.35 -4.45 -0.25 -4.45 -2.8C-4.45 -5.4 -2.65 -7.6 0 -7.6Z"
          fill="currentColor"
        />
      </g>
    </svg>
  );
}
