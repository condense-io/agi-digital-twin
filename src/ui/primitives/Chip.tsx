import type { ReactNode } from 'react';
import type { Health } from '@/core/contracts';
import { StateIcon, VirtualIcon } from '@/ui/StateIcon';
import { cx } from './cx';

/** 22 px high for one line; a label longer than the slot wraps (the chip grows) rather than being cut off. */
const CHIP = 'inline-flex min-h-5.5 max-w-full shrink-0 items-center gap-1.5 rounded-control border px-2 py-0.5 text-caption font-medium';

/** Neutral chip: surface-2, subtle border, text-mid (tags, metadata, filters). At most 24 characters. */
export function Chip({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cx(CHIP, 'border-line-subtle bg-surface-2 text-text-mid', className)}>{children}</span>;
}

/** Source chip ("Synthetic data" with a dot): says plainly where the data comes from. */
const HIDE_SOURCE_CHIP = true;

export function SourceChip({ children = 'Synthetic data', className }: { children?: ReactNode; className?: string }) {
  if (HIDE_SOURCE_CHIP) return null; // demo build: chip hidden by request
  return (
    <span className={cx(CHIP, 'border-line-strong text-text-mid', className)}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-text-dim" />
      {children}
    </span>
  );
}

/** Count badge: min 18 px, mono (e.g. alarm counts in tabs and filters). */
export function CountBadge({ count, label, className }: { count: number; label?: string; className?: string }) {
  return (
    <span
      aria-label={label}
      className={cx(
        'num inline-flex h-4.5 min-w-4.5 items-center justify-center rounded-control bg-surface-3 px-1 text-data-xs text-text-hi',
        className,
      )}
    >
      {count}
    </span>
  );
}

export type ChipState = Health | 'VIRTUAL';

const STATE: Record<ChipState, { name: string; tone: string }> = {
  NORMAL: { name: 'Normal', tone: 'border-state-normal/55 bg-state-normal-subtle' },
  PENDING: { name: 'Pending', tone: 'border-state-pending/55 bg-state-pending-subtle' },
  ALARM: { name: 'Alarm', tone: 'border-state-alarm/55 bg-state-alarm-subtle' },
  STALE: { name: 'Stale', tone: 'border-state-stale/55 bg-state-stale-subtle' },
  NO_DATA: { name: 'No data', tone: 'border-state-nodata/55 bg-surface-2' },
  VIRTUAL: { name: 'Virtual value', tone: 'border-twin/55 bg-twin/10' },
};

/**
 * State chip: glyph + word, never colour alone (55 % state border, 10 % tint, text-hi). The state name is
 * announced first unless the visible label already starts with it. At most 24 characters.
 */
export function StateChip({ state, children, className }: { state: ChipState; children?: ReactNode; className?: string }) {
  const s = STATE[state];
  const label = children ?? s.name;
  const named = typeof label === 'string' && label.toLowerCase().startsWith(s.name.toLowerCase());
  return (
    <span className={cx(CHIP, 'text-text-hi', s.tone, className)}>
      {state === 'VIRTUAL' ? <VirtualIcon size={11} /> : <StateIcon health={state} size={11} />}
      {named ? null : <span className="sr-only">{s.name}: </span>}
      <span className="min-w-0 text-pretty">{label}</span>
    </span>
  );
}
