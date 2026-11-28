import {
  cloneElement,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

/** Delay before a tooltip appears on hover or focus (ms); it disappears at once. */
export const TOOLTIP_DELAY = 400;
/** Grace period so the pointer can move from the trigger onto the tooltip (WCAG 1.4.13, hoverable). */
const LEAVE_GRACE = 80;
const INTERACTIVE = new Set(['a', 'button', 'input', 'select', 'textarea', 'summary']);

type Handler<E> = ((e: E) => void) | undefined;
const chain =
  <E,>(a: Handler<E>, b: Handler<E>) =>
  (e: E) => {
    a?.(e);
    b?.(e);
  };

interface TriggerProps {
  'aria-describedby'?: string;
  tabIndex?: number;
  onPointerEnter?: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerLeave?: (e: ReactPointerEvent<HTMLElement>) => void;
  onPointerDown?: (e: ReactPointerEvent<HTMLElement>) => void;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onBlur?: (e: FocusEvent<HTMLElement>) => void;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  onKeyDown?: (e: ReactKeyboardEvent<HTMLElement>) => void;
}

export interface TooltipProps {
  /** Supplementary text (at most 120 characters); never the only place essential information appears. */
  content: ReactNode;
  /** One element: it gets aria-describedby and the hover / focus / tap handlers (non-interactive ones also tabIndex 0). */
  children: ReactElement<TriggerProps>;
  side?: 'top' | 'bottom';
  /** Render the trigger alone, without a tooltip (e.g. text that is not truncated). */
  disabled?: boolean;
}

/**
 * Tooltip on hover (after 400 ms), keyboard focus and tap (touch toggles it on non-interactive triggers).
 * Escape, blur, scrolling or a tap elsewhere dismiss it. Rendered in a portal above everything (z-popover),
 * placed above the trigger (or below when there is no room) and kept inside the viewport.
 */
export function Tooltip({ content, children, side = 'top', disabled }: TooltipProps) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLElement | null>(null);
  const tip = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const touch = useRef(false);

  const clear = () => window.clearTimeout(timer.current);
  const show = useCallback((delay: number) => {
    window.clearTimeout(timer.current);
    if (delay <= 0) setOpen(true);
    else timer.current = window.setTimeout(() => setOpen(true), delay);
  }, []);
  const hide = useCallback((delay = 0) => {
    window.clearTimeout(timer.current);
    if (delay <= 0) setOpen(false);
    else timer.current = window.setTimeout(() => setOpen(false), delay);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  // dismiss: Escape, scroll, a pointer down outside the trigger and the tooltip
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        hide();
      }
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node | null;
      if (t && (anchor.current?.contains(t) || tip.current?.contains(t))) return;
      hide();
    };
    const onScroll = () => hide();
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    window.addEventListener('scroll', onScroll, { capture: true, passive: true });
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open, hide]);

  // place it: above (or below) the trigger, centred, clamped 8 px inside the viewport
  useLayoutEffect(() => {
    const a = anchor.current;
    const t = tip.current;
    if (!open || !a || !t) return;
    const r = a.getBoundingClientRect();
    const w = t.offsetWidth;
    const h = t.offsetHeight;
    const above = side === 'top' ? r.top - h - 8 >= 8 : r.bottom + h + 8 > window.innerHeight - 8;
    const y = above ? r.top - h - 8 : r.bottom + 8;
    const x = Math.min(Math.max(8, r.left + r.width / 2 - w / 2), window.innerWidth - 8 - w);
    t.style.transform = `translate(${Math.round(x)}px, ${Math.round(y)}px)`;
    t.style.visibility = 'visible';
  }, [open, side, content]);

  if (disabled) return children;

  const p = children.props;
  const host = typeof children.type === 'string' ? children.type : '';
  const interactive = host === '' || INTERACTIVE.has(host);
  const described = [p['aria-describedby'], open ? id : undefined].filter(Boolean).join(' ') || undefined;

  const trigger = cloneElement<TriggerProps>(children, {
    'aria-describedby': described,
    tabIndex: p.tabIndex ?? (interactive ? undefined : 0),
    onPointerEnter: chain(p.onPointerEnter, (e) => {
      anchor.current = e.currentTarget;
      if (e.pointerType === 'mouse') show(TOOLTIP_DELAY);
    }),
    onPointerLeave: chain(p.onPointerLeave, (e) => {
      if (e.pointerType === 'mouse') hide(LEAVE_GRACE);
    }),
    onPointerDown: chain(p.onPointerDown, (e) => {
      touch.current = e.pointerType !== 'mouse';
    }),
    onFocus: chain(p.onFocus, (e) => {
      anchor.current = e.currentTarget;
      if (!touch.current) show(TOOLTIP_DELAY);
    }),
    onBlur: chain(p.onBlur, () => hide()),
    onClick: chain(p.onClick, (e) => {
      if (!touch.current || interactive) return;
      anchor.current = e.currentTarget;
      if (open) hide();
      else show(0);
    }),
  });

  return (
    <>
      {trigger}
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={tip}
              id={id}
              role="tooltip"
              onPointerEnter={clear}
              onPointerLeave={() => hide(LEAVE_GRACE)}
              style={{ visibility: 'hidden' }}
              className="fixed left-0 top-0 z-(--z-popover) max-w-70 rounded-control border border-line-strong bg-surface-overlay px-2 py-1.5 text-caption text-text-hi shadow-overlay"
            >
              {content}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
