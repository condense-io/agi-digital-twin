/**
 * 16 px stroke icons for the panel system (1.5 px stroke, round caps, currentColor). Decorative: the control that
 * shows one always carries its own accessible name.
 */
import type { ReactNode } from 'react';

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false" className="shrink-0">
      {children}
    </svg>
  );
}

export type IconName =
  | 'chevron-left'
  | 'chevron-right'
  | 'chevron-up'
  | 'chevron-down'
  | 'maximise'
  | 'restore'
  | 'close'
  | 'scenario'
  | 'fault'
  | 'health'
  | 'alarm'
  | 'channel'
  | 'events'
  | 'vehicle'
  | 'feeds'
  | 'quality'
  | 'live'
  | 'plus'
  | 'minus'
  | 'fit'
  | 'settings'
  | 'more'
  | 'grip';

const PATHS: Record<IconName, ReactNode> = {
  'chevron-left': <path d="M10 3.5 5.5 8l4.5 4.5" />,
  'chevron-right': <path d="M6 3.5 10.5 8 6 12.5" />,
  'chevron-up': <path d="M3.5 10 8 5.5l4.5 4.5" />,
  'chevron-down': <path d="M3.5 6 8 10.5 12.5 6" />,
  maximise: <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />,
  restore: <path d="M13.5 6.5h-4v-4M2.5 9.5h4v4M9.5 6.5 14 2M6.5 9.5 2 14" />,
  close: <path d="M4 4l8 8M12 4l-8 8" />,
  scenario: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <path d="M6.8 6.2v3.6L9.8 8z" fill="currentColor" stroke="none" />
    </>
  ),
  fault: <path d="M9 1.8 3.8 9h3.6L6.6 14.2 12.2 6.8H8.4z" />,
  health: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" />
      <rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </>
  ),
  alarm: (
    <>
      <path d="M8 2.2 14 13H2z" />
      <path d="M8 6.5v3" />
      <circle cx="8" cy="11.2" r="0.4" fill="currentColor" />
    </>
  ),
  channel: (
    <>
      <circle cx="8" cy="8" r="5.5" />
      <circle cx="8" cy="8" r="2" />
    </>
  ),
  events: <path d="M2.5 4h1.5M2.5 8h1.5M2.5 12h1.5M6.5 4h7M6.5 8h7M6.5 12h7" />,
  vehicle: (
    <>
      <path d="M2.5 10.5V8.3l1.6-3.3h7.8l1.6 3.3v2.2z" />
      <circle cx="5" cy="11" r="1.3" />
      <circle cx="11" cy="11" r="1.3" />
    </>
  ),
  feeds: (
    <>
      <path d="M3 12.5a6 6 0 0 1 0-9M13 3.5a6 6 0 0 1 0 9M5.4 10.4a3 3 0 0 1 0-4.8M10.6 5.6a3 3 0 0 1 0 4.8" />
      <circle cx="8" cy="8" r="1" fill="currentColor" />
    </>
  ),
  quality: (
    <>
      <path d="M3 2.5v11" />
      <path d="M3 3h8.5l-1.8 2.8 1.8 2.7H3" />
    </>
  ),
  live: (
    <>
      <circle cx="8" cy="8" r="2" fill="currentColor" stroke="none" />
      <path d="M4.6 11.4a4.8 4.8 0 0 1 0-6.8M11.4 4.6a4.8 4.8 0 0 1 0 6.8" />
    </>
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  minus: <path d="M3 8h10" />,
  fit: <path d="M2.5 6V2.5H6M10 2.5h3.5V6M13.5 10v3.5H10M6 13.5H2.5V10" />,
  settings: (
    <>
      <circle cx="8" cy="8" r="2" />
      <path d="M8 1.8v1.7M8 12.5v1.7M14.2 8h-1.7M3.5 8H1.8M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2M12.4 12.4l-1.2-1.2M4.8 4.8 3.6 3.6" />
    </>
  ),
  more: (
    <>
      <circle cx="3.5" cy="8" r="0.9" fill="currentColor" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
      <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
    </>
  ),
  grip: <path d="M6 4.5h.01M10 4.5h.01M6 8h.01M10 8h.01M6 11.5h.01M10 11.5h.01" strokeWidth="2" />,
};

export function Icon({ name, size }: { name: IconName; size?: number }) {
  return <Svg size={size}>{PATHS[name]}</Svg>;
}
