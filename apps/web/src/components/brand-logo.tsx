import React from 'react';

export function BrandMark({
  size = 30,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 128 128"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <rect
        width="128"
        height="128"
        rx="28"
        style={{ fill: 'var(--lp-btn, hsl(var(--primary)))' }}
      />
      <path
        d="M27 91L44 37H56L73 91H61L57.5 79H42.5L39 91H27ZM45.4 69H54.6L50 53L45.4 69Z"
        style={{ fill: 'var(--lp-btn-ink, hsl(var(--primary-foreground)))' }}
      />
      <path
        d="M84 37H96V74C96 86 88.5 93 77 93C74.2 93 71.8 92.5 69.8 91.6L72.6 81.4C74 82 75.4 82.3 76.8 82.3C81.6 82.3 84 79.6 84 73.8V37Z"
        style={{ fill: 'var(--lp-btn-ink, hsl(var(--primary-foreground)))' }}
      />
      <circle cx="90" cy="27" r="7" fill="#3ddc97" />
    </svg>
  );
}
