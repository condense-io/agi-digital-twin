/**
 * App controls the primitives do not cover yet (spec §5), built on the tokens: Segmented (radio group), Switch,
 * underline Tabs and the panel Section with its sticky label-caps header.
 */
import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from '@/ui/primitives/cx';

// ───────────────────────────── segmented ─────────────────────────────

export interface SegOption<T> {
  value: T;
  label: ReactNode;
  /** Tooltip / description (title). */
  title?: string;
}

/**
 * Segmented control: a radio group (arrow keys move the selection). Track surface-2 with a line-control
 * border; items 28 px high, body-sm 500; selected = surface-3, text-hi, inset accent-line. Labels are never
 * abbreviated (use a menu when space runs out).
 */
export function Segmented<T extends string | number>({
  label,
  value,
  options,
  onChange,
  size = 'md',
  className,
}: {
  label: string;
  value: T;
  options: readonly SegOption<T>[];
  onChange: (v: T) => void;
  /** 'auto': compact below 880 px of container width (the twin centre column), regular above. */
  size?: 'sm' | 'md' | 'auto';
  className?: string;
}) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(
    0,
    options.findIndex((o) => o.value === value),
  );
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft' && e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
    e.preventDefault();
    e.stopPropagation();
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : -1;
    const next = (idx + d + options.length) % options.length;
    onChange(options[next]!.value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKey} className={cx('inline-flex shrink-0 items-center rounded-control border border-line-control bg-surface-2 p-0.5', className)}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button
            key={String(o.value)}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="radio"
            aria-checked={on}
            tabIndex={on ? 0 : -1}
            title={o.title}
            onClick={() => onChange(o.value)}
            className={cx(
              'inline-flex items-center whitespace-nowrap rounded-[5px] font-medium transition-colors duration-(--dur-fast)',
              size === 'sm' ? 'h-6 px-2 text-caption' : size === 'auto' ? 'h-6 px-2 text-caption @min-[880px]:h-7 @min-[880px]:px-2.5 @min-[880px]:text-body-sm' : 'h-7 px-2.5 text-body-sm',
              on ? 'bg-surface-3 text-text-hi ring-1 ring-inset ring-accent-line' : 'text-text-mid hover:text-text-hi',
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

// ───────────────────────────── switch ─────────────────────────────

/** On/off setting: the state is in the knob AND in words ("On" / "Off"); the label stays on one line. */
export function Switch({ label, on, onChange, description }: { label: string; on: boolean; onChange: (v: boolean) => void; description?: string }) {
  const id = useId();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-describedby={description ? `${id}-d` : undefined}
      onClick={() => onChange(!on)}
      className="flex w-full items-center justify-between gap-3 rounded-control px-1 py-1 text-left text-body-sm text-text-mid hover:text-text-hi"
    >
      <span className="whitespace-nowrap">{label}</span>
      {description && (
        <span id={`${id}-d`} hidden>
          {description}
        </span>
      )}
      <span className="inline-flex shrink-0 items-center gap-2" aria-hidden="true">
        <span className="num w-6 text-right text-data-xs text-text-hi">{on ? 'On' : 'Off'}</span>
        <span className={cx('relative inline-block h-4 w-7 rounded-full border', on ? 'border-accent bg-accent' : 'border-line-control bg-surface-2')}>
          <span className={cx('absolute top-[1px] size-3 rounded-full transition-[left] duration-(--dur-fast)', on ? 'left-[13px] bg-on-accent' : 'left-[1px] bg-text-mid')} />
        </span>
      </span>
    </button>
  );
}

// ───────────────────────────── tabs ─────────────────────────────

export interface TabDef<K extends string> {
  key: K;
  label: string;
  /** e.g. an alarm count, shown after the label and announced with it. */
  badge?: { count: number; text: string };
}

/**
 * Tabs (spec §5): 32 px, body-sm 500; the selected tab is text-hi with a 2 px accent underline. Arrow keys move
 * between tabs (automatic activation), Home / End jump.
 */
export function Tabs<K extends string>({ label, tabs, value, onChange, idBase, className }: { label: string; tabs: readonly TabDef<K>[]; value: K; onChange: (k: K) => void; idBase: string; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(
    0,
    tabs.findIndex((t) => t.key === value),
  );
  const onKey = (e: KeyboardEvent) => {
    let n = -1;
    if (e.key === 'ArrowRight') n = (idx + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') n = (idx - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') n = 0;
    else if (e.key === 'End') n = tabs.length - 1;
    if (n < 0) return;
    e.preventDefault();
    e.stopPropagation();
    onChange(tabs[n]!.key);
    refs.current[n]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className={cx('q-scroll flex items-end gap-1 overflow-x-auto', className)}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            role="tab"
            type="button"
            id={`${idBase}-tab-${t.key}`}
            aria-selected={on}
            aria-controls={`${idBase}-panel-${t.key}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={cx(
              'relative inline-flex h-8 shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-body-sm font-medium transition-colors duration-(--dur-fast)',
              on ? 'text-text-hi after:absolute after:inset-x-2 after:bottom-0 after:h-0.5 after:rounded-full after:bg-accent' : 'text-text-mid hover:text-text-hi',
            )}
          >
            {t.label}
            {t.badge && t.badge.count > 0 && (
              <span className="num inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-state-alarm px-1 text-data-xs text-on-accent">
                <span className="sr-only">, </span>
                {t.badge.count}
                <span className="sr-only"> {t.badge.text}</span>
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ───────────────────────────── section ─────────────────────────────

/**
 * A panel section: a sticky label-caps header (with an optional right slot) over its content. Padding 16, label
 * to content 8, sections 24 apart (spec §3.3). `id` goes on the heading (rail buttons jump to it).
 */
export function Section({ id, title, right, level = 3, children, className }: { id: string; title: ReactNode; right?: ReactNode; level?: 2 | 3 | 4; children: ReactNode; className?: string }) {
  const H = level === 2 ? 'h2' : level === 3 ? 'h3' : 'h4';
  return (
    <section aria-labelledby={id} className={cx('pb-2', className)}>
      <div className="sticky top-0 z-(--z-content) flex min-h-10 items-center justify-between gap-2 bg-base px-4 pb-2 pt-4">
        <H id={id} tabIndex={-1} className="label-caps outline-none">
          {title}
        </H>
        {right}
      </div>
      {children}
    </section>
  );
}

/** A 1 px divider between sections, 16 px in from the panel edges. */
export function Divider() {
  return <div aria-hidden="true" className="mx-4 my-2 border-t border-line-subtle" />;
}
