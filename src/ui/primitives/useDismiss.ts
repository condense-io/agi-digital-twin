import { useEffect, type RefObject } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** The panel's focusable descendants, in DOM order (hidden ones excluded). */
export function focusables(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
}

export interface DismissOptions {
  /** Keep Tab / Shift+Tab inside the panel while it is open (menus and modal sheets; not non-modal drawers). */
  trap?: boolean;
  /** Close on a pointer down outside the panel and the trigger (default true). */
  outside?: boolean;
  /** Move focus to the panel's first focusable element on open (default true). */
  autoFocus?: boolean;
}

/**
 * Disclosure behaviour for menus, popovers and drawers: Escape closes and returns focus to the trigger, a pointer
 * down outside closes, focus moves into the panel on open and, with `trap`, Tab cycles inside it.
 */
export function useDismiss(
  open: boolean,
  close: () => void,
  panel: RefObject<HTMLElement | null>,
  trigger: RefObject<HTMLElement | null>,
  { trap = false, outside = true, autoFocus = true }: DismissOptions = {},
): void {
  useEffect(() => {
    if (!open) return;
    const p = panel.current;
    if (autoFocus && p) focusables(p)[0]?.focus();
    const onKey = (e: KeyboardEvent) => {
      const el = panel.current;
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close();
        trigger.current?.focus();
        return;
      }
      if (!trap || e.key !== 'Tab' || !el) return;
      const list = focusables(el);
      const t = trigger.current;
      // the trigger (the menu button) stays in the cycle so the menu can be closed from the keyboard
      const ring = t && !el.contains(t) ? [t, ...list] : list;
      if (!ring.length) return;
      const first = ring[0]!;
      const last = ring[ring.length - 1]!;
      const active = document.activeElement as HTMLElement | null;
      const inside = active !== null && ring.includes(active);
      if (e.shiftKey && (active === first || !inside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || !inside)) {
        e.preventDefault();
        first.focus();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t || panel.current?.contains(t) || trigger.current?.contains(t)) return;
      close();
    };
    document.addEventListener('keydown', onKey, true);
    if (outside) document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, close, panel, trigger, trap, outside, autoFocus]);
}
