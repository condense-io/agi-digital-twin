/** Layout class, reduced motion and the "/" shortcut of the DTC library. */
import { useEffect, useState, type RefObject } from 'react';

export type DtcLayout = 'wide' | 'mid' | 'narrow';

const layoutNow = (): DtcLayout => (window.matchMedia('(min-width: 1280px)').matches ? 'wide' : window.matchMedia('(min-width: 1024px)').matches ? 'mid' : 'narrow');

/** 'wide' from 1280 px, 'mid' from 1024 px, else 'narrow' (like the twin). */
export function useDtcLayout(): DtcLayout {
  const [l, setL] = useState<DtcLayout>(layoutNow);
  useEffect(() => {
    const qs = [window.matchMedia('(min-width: 1280px)'), window.matchMedia('(min-width: 1024px)')];
    const on = () => setL(layoutNow());
    qs.forEach((q) => q.addEventListener('change', on));
    return () => qs.forEach((q) => q.removeEventListener('change', on));
  }, []);
  return l;
}

export function usePrefersReducedMotion(): boolean {
  const [r, setR] = useState(() => window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => {
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setR(q.matches);
    on();
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return r;
}

/** "/" anywhere (not while typing, no modifier) focuses and selects the search field. */
export function useSlashFocus(input: RefObject<HTMLInputElement | null>): void {
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const t = e.target as HTMLElement | null;
      if (t && (t.closest('input, textarea, select') || t.isContentEditable)) return;
      const el = input.current;
      if (!el) return;
      e.preventDefault();
      el.focus();
      el.select();
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, [input]);
}
