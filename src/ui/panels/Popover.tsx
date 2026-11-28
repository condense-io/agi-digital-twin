import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { cx } from '@/ui/primitives/cx';
import { placePopover, type Align, type Box, type Placement, type Side } from './layout';

const viewportBox = (): Box => ({ left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight });
const boxOf = (el: Element): Box => {
  const r = el.getBoundingClientRect();
  return { left: r.left, top: r.top, right: r.right, bottom: r.bottom };
};

export interface PopoverProps {
  /** The element the popover points at (focus returns to it on Escape). */
  anchor: HTMLElement | null;
  open: boolean;
  /** 'escape' (focus goes back to the anchor), 'outside' (a pointer down elsewhere). */
  onClose: (reason: 'escape' | 'outside') => void;
  id?: string;
  role?: 'dialog' | 'tooltip' | 'menu' | 'group';
  /** A purely visual duplicate of text the anchor already exposes (its aria-describedby): hidden from assistive tech. */
  visualOnly?: boolean;
  'aria-label'?: string;
  'aria-labelledby'?: string;
  side?: Side;
  align?: Align;
  /** Preferred width, px (capped by the boundary). */
  width?: number;
  /** Where the popover must stay (default: the window). */
  boundary?: () => Box;
  /** Elements whose pointer-downs do not count as "outside" (e.g. the strip that owns the anchor). */
  inside?: readonly RefObject<HTMLElement | null>[];
  panelRef?: RefObject<HTMLDivElement | null>;
  className?: string;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onKeyDown?: (e: KeyboardEvent<HTMLDivElement>) => void;
  children: ReactNode;
}

/**
 * Anchored, collision-aware popover (spec §5: surface-overlay, line-strong, rounded-surface, shadow-overlay): it
 * opens on its preferred side, flips when that side lacks room, shifts to stay inside the boundary and scrolls
 * inside instead of overflowing. Rendered in a portal with position: fixed above everything (z-popover).
 * Escape (capture phase, so page shortcuts do not also fire) and light dismiss close it.
 */
export function Popover({
  anchor,
  open,
  onClose,
  id,
  role = 'dialog',
  visualOnly = false,
  side = 'bottom',
  align = 'center',
  width,
  boundary,
  inside,
  panelRef,
  className,
  onPointerEnter,
  onPointerLeave,
  onKeyDown,
  children,
  ...aria
}: PopoverProps) {
  const own = useRef<HTMLDivElement>(null);
  const ref = panelRef ?? own;
  const [place, setPlace] = useState<Placement | null>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const boundaryRef = useRef(boundary);
  boundaryRef.current = boundary;

  useLayoutEffect(() => {
    if (!open || !anchor) {
      setPlace(null);
      return;
    }
    let raf = 0;
    const update = () => {
      const el = ref.current;
      if (!el || !anchor.isConnected) return;
      // scrollHeight is the full content height even while capped by max-height
      const w = width ?? el.offsetWidth;
      const h = el.scrollHeight + 2; // + the 1 px borders
      const next = placePopover(boxOf(anchor), { w, h }, boundaryRef.current?.() ?? viewportBox(), { side, align });
      setPlace((p) => (p && p.left === next.left && p.top === next.top && p.maxHeight === next.maxHeight && p.maxWidth === next.maxWidth && p.side === next.side ? p : next));
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    update();
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    const ro = new ResizeObserver(schedule);
    ro.observe(anchor);
    if (ref.current) ro.observe(ref.current);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
      ro.disconnect();
    };
  }, [open, anchor, side, align, width, ref]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      closeRef.current('escape');
      anchor?.focus();
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      if (inside?.some((r) => r.current?.contains(t))) return;
      closeRef.current('outside');
    };
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
    };
  }, [open, anchor, inside, ref]);

  if (!open || !anchor) return null;
  const style: CSSProperties = place
    ? { left: place.left, top: place.top, maxHeight: place.maxHeight, maxWidth: place.maxWidth, width }
    : { left: 0, top: 0, width, visibility: 'hidden' };
  return createPortal(
    <div
      ref={ref}
      id={id}
      role={visualOnly ? undefined : role}
      aria-hidden={visualOnly || undefined}
      {...(visualOnly ? {} : aria)}
      data-side={place?.side}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onKeyDown={onKeyDown}
      style={style}
      className={cx(
        'q-scroll fixed z-(--z-popover) overflow-y-auto overscroll-contain rounded-surface border border-line-strong bg-surface-overlay p-3 text-body-sm text-text-mid shadow-overlay',
        className,
      )}
    >
      {children}
    </div>,
    document.body,
  );
}
