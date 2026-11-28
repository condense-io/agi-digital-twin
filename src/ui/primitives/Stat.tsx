import type { ReactNode } from 'react';
import { cx } from './cx';

export interface StatProps {
  /** The number (at most 6 characters), set in mono. */
  value: ReactNode;
  /** Unit, rendered after a no-break space in caption size (e.g. "s", "%", "Hz"). */
  unit?: string;
  /** What the number measures (at most 36 characters). */
  label: ReactNode;
  /** `landing` = text-stat (32 px, 24 px on phones); `kpi` = text-data-xl (28 px). */
  size?: 'landing' | 'kpi';
  className?: string;
}

/** One statistic as a dt/dd pair (use inside a `<dl>`): value and unit on top (aligned across a row), label below. */
export function Stat({ value, unit, label, size = 'landing', className }: StatProps) {
  return (
    <div className={cx('flex flex-col-reverse justify-end', className)}>
      <dt className={cx('mt-1 text-pretty text-text-mid', size === 'landing' ? 'text-body-sm' : 'text-caption')}>{label}</dt>
      <dd className="text-text-hi">
        <span className={cx('num', size === 'landing' ? 'text-stat' : 'text-data-xl')}>{value}</span>
        {unit ? <span className="text-caption text-text-mid">{' ' + unit}</span> : null}
      </dd>
    </div>
  );
}
