import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';
import { rovingIndex } from './roving';

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  /** Optional leading icon. */
  icon?: ReactNode;
}

export interface SegmentedControlProps<T extends string> {
  /** Accessible name of the group. */
  label: string;
  value: T;
  options: readonly SegmentedOption<T>[];
  onChange: (v: T) => void;
  className?: string;
}

/**
 * @deprecated Duplicate of the panel Segmented (@/ui/panels): new code uses that one; this file is deleted in the
 * post-integration cleanup (00-ARCHITECTURE §8).
 * Radio-group segmented control: roving tabindex, arrows (and Home / End) move and select. Track 32 px, 6 px radius.
 */
export function SegmentedControl<T extends string>({ label, value, options, onChange, className }: SegmentedControlProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, options.findIndex((o) => o.value === value));
  const onKey = (e: KeyboardEvent) => {
    const next = rovingIndex(e.key, idx, options.length, true);
    if (next === null) return;
    e.preventDefault();
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKey} className={cx('inline-flex h-8 shrink-0 items-center rounded-control border border-line-subtle bg-surface-2 p-0.5', className)}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={o.value}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex h-6.5 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-2.5 text-body-sm font-medium transition-colors duration-(--dur-fast)',
              on ? 'bg-surface-3 text-text-hi ring-1 ring-inset ring-accent-line' : 'text-text-mid hover:bg-surface-1 hover:text-text-hi',
            )}
          >
            {o.icon}
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
