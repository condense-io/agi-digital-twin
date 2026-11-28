import { useRef, type KeyboardEvent, type ReactNode } from 'react';
import { cx } from './cx';

/**
 * `role="toolbar"` with arrow-key navigation (focus moves across the enabled buttons inside; Home / End jump).
 * Children stay ordinary buttons; the toolbar only moves focus. Radio groups inside keep their own arrows.
 */
export function Toolbar({ label, orientation = 'horizontal', className, children }: { label: string; orientation?: 'horizontal' | 'vertical'; className?: string; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null);
  const onKey = (e: KeyboardEvent) => {
    const prev = orientation === 'horizontal' ? 'ArrowLeft' : 'ArrowUp';
    const next = orientation === 'horizontal' ? 'ArrowRight' : 'ArrowDown';
    if (e.key !== prev && e.key !== next && e.key !== 'Home' && e.key !== 'End') return;
    const list = Array.from(root.current?.querySelectorAll<HTMLElement>('button:not([role="radio"]):not([aria-disabled="true"])') ?? []);
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    const t = e.key === 'Home' ? 0 : e.key === 'End' ? list.length - 1 : (i + (e.key === next ? 1 : -1) + list.length) % list.length;
    list[t]?.focus();
  };
  return (
    <div ref={root} role="toolbar" aria-label={label} aria-orientation={orientation} onKeyDown={onKey} className={cx('flex items-center gap-1', orientation === 'vertical' && 'flex-col', className)}>
      {children}
    </div>
  );
}
