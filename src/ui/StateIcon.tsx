import type { Health } from '@/core/contracts';
import { HEALTH_COLOR, HEALTH_LABEL } from './health';
import { TOKENS } from './tokens';

interface StateIconProps {
  health: Health;
  size?: number;
  /** PENDING persistence progress 0..1, drawn as an outer arc. */
  progress?: number;
  /** When set, the icon is announced; otherwise it is decorative (pair it with a visible label). */
  title?: string;
}

/** ● NORMAL · ◐ PENDING · ▲ ALARM · ◌ STALE · ○ NO DATA (shape and colour). */
export function StateIcon({ health, size = 12, progress, title }: StateIconProps) {
  const c = HEALTH_COLOR[health];
  const a11y = title ? { role: 'img' as const, 'aria-label': title } : { 'aria-hidden': true as const };
  const arc = progress !== undefined && health === 'PENDING' ? Math.max(0.001, Math.min(1, progress)) : null;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="shrink-0" {...a11y}>
      {health === 'NORMAL' && <circle cx="8" cy="8" r="5" fill={c} />}
      {health === 'PENDING' && (
        <>
          <circle cx="8" cy="8" r="4.4" fill="none" stroke={c} strokeWidth="1.6" />
          <path d="M8 3.6 A4.4 4.4 0 0 0 8 12.4 Z" fill={c} />
          {arc !== null && (
            <circle
              cx="8"
              cy="8"
              r="7.1"
              fill="none"
              stroke={c}
              strokeWidth="1.3"
              strokeDasharray={`${(arc * 2 * Math.PI * 7.1).toFixed(2)} 99`}
              transform="rotate(-90 8 8)"
              strokeLinecap="round"
            />
          )}
        </>
      )}
      {health === 'ALARM' && <path d="M8 1.6 L14.6 13.6 H1.4 Z" fill={c} strokeLinejoin="round" />}
      {health === 'STALE' && (
        <circle cx="8" cy="8" r="4.6" fill="none" stroke={c} strokeWidth="1.7" strokeDasharray="2.4 1.9" />
      )}
      {health === 'NO_DATA' && <circle cx="8" cy="8" r="4.6" fill="none" stroke={c} strokeWidth="1.7" />}
    </svg>
  );
}

export function VirtualIcon({ size = 12, title }: { size?: number; title?: string }) {
  const a11y = title ? { role: 'img' as const, 'aria-label': title } : { 'aria-hidden': true as const };
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="shrink-0" {...a11y}>
      <path d="M8 1.5 L14.5 8 L8 14.5 L1.5 8 Z" fill={TOKENS.twin} />
    </svg>
  );
}

/** Icon + text label; the label always carries the state so colour is never the only channel. */
export function StateBadge({ health, progress, compact }: { health: Health; progress?: number; compact?: boolean }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <StateIcon health={health} progress={progress} size={compact ? 11 : 13} />
      <span className={compact ? 'text-[11px] text-text-mid' : 'text-[12px] text-text-hi'}>{HEALTH_LABEL[health]}</span>
    </span>
  );
}
