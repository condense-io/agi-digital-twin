import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';
import { rovingIndex } from './roving';

export interface TabItem<T extends string> {
  key: T;
  label: ReactNode;
  icon?: ReactNode;
  /** Optional trailing badge (e.g. a CountBadge). */
  badge?: ReactNode;
}

export interface TabsProps<T extends string> {
  /** Accessible name of the tablist. */
  label: string;
  /** Prefix for the ids: tab `${idBase}-tab-${key}`, panel `${idBase}-panel-${key}` (render the panel with `tabPanelProps`). */
  idBase: string;
  tabs: readonly TabItem<T>[];
  value: T;
  onChange: (k: T) => void;
  className?: string;
}

/** Props for the matching panel element: role, id and labelledby. */
export const tabPanelProps = (idBase: string, key: string) => ({
  role: 'tabpanel' as const,
  id: `${idBase}-panel-${key}`,
  'aria-labelledby': `${idBase}-tab-${key}`,
  tabIndex: 0,
});

/**
 * @deprecated Duplicate of the panel Tabs (@/ui/panels): new code uses that one; this file is deleted in the
 * post-integration cleanup (00-ARCHITECTURE §8).
 * Underline tabs (36 px): roving tabindex, arrows / Home / End move and activate, `aria-controls` points at the panel. */
export function Tabs<T extends string>({ label, idBase, tabs, value, onChange, className }: TabsProps<T>) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const idx = Math.max(0, tabs.findIndex((t) => t.key === value));
  const onKey = (e: KeyboardEvent) => {
    const next = rovingIndex(e.key, idx, tabs.length);
    if (next === null) return;
    e.preventDefault();
    onChange(tabs[next]!.key);
    refs.current[next]?.focus();
  };
  return (
    <div role="tablist" aria-label={label} onKeyDown={onKey} className={cx('flex items-end gap-1 border-b border-line-subtle', className)}>
      {tabs.map((t, i) => {
        const on = t.key === value;
        return (
          <button
            key={t.key}
            ref={(el) => {
              refs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`${idBase}-tab-${t.key}`}
            aria-selected={on}
            aria-controls={`${idBase}-panel-${t.key}`}
            tabIndex={on ? 0 : -1}
            onClick={() => onChange(t.key)}
            className={cx(
              '-mb-px inline-flex h-9 items-center gap-1.5 whitespace-nowrap rounded-t-control border-b-2 px-3 text-body-sm font-medium transition-colors duration-(--dur-fast)',
              on ? 'border-accent text-text-hi' : 'border-transparent text-text-mid hover:bg-surface-2 hover:text-text-hi',
            )}
          >
            {t.icon}
            {t.label}
            {t.badge}
          </button>
        );
      })}
    </div>
  );
}
