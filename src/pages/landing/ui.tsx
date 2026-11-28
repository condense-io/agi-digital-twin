import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { buttonClass } from '@/ui/primitives';

/** Primary landing CTA (button lg). preload="intent" warms the /twin route chunk on hover, focus or touch start. */
export function LaunchLink({ children = 'Open the twin' }: { children?: ReactNode }) {
  return (
    <Link to="/twin" preload="intent" className={buttonClass('primary', 'lg')}>
      {children}
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d="M3 8h9M8.5 4.5 12 8l-3.5 3.5" fill="none" stroke="currentColor" strokeWidth="1.7" />
      </svg>
    </Link>
  );
}

/** Secondary landing CTA for in-page anchors (button lg, secondary). */
export function GhostLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className={buttonClass('secondary', 'lg')}>
      {children}
    </a>
  );
}
