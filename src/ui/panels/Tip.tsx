import { cloneElement, useEffect, useId, useRef, useState, type ReactElement, type ReactNode } from 'react';
import { cx } from '@/ui/primitives/cx';
import type { Side } from './layout';
import { Popover } from './Popover';

const HOVER_DELAY_MS = 400;

type Describable = ReactElement<{ 'aria-describedby'?: string }>;

/**
 * Tooltip (spec §5): surface-overlay, line-strong, rounded-control, padding 6/8, caption text, max 280 px. It
 * opens 400 ms after the pointer arrives or at once on keyboard focus, and closes at once. The text is also the
 * trigger's accessible description (aria-describedby), so it is never the only place the information lives.
 */
export function Tip({ content, children, side = 'top', className }: { content: ReactNode; children: Describable; side?: Side; className?: string }) {
  const id = useId();
  const wrap = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  const describedBy = [children.props['aria-describedby'], `${id}-d`].filter(Boolean).join(' ');
  return (
    <span
      ref={wrap}
      className={cx('inline-flex max-w-full', className)}
      onPointerEnter={(e) => {
        if (e.pointerType === 'touch') return;
        clear();
        timer.current = setTimeout(() => setOpen(true), HOVER_DELAY_MS);
      }}
      onPointerLeave={() => {
        clear();
        setOpen(false);
      }}
      onFocus={(e) => {
        if ((e.target as HTMLElement).matches?.(':focus-visible')) setOpen(true);
      }}
      onBlur={() => {
        clear();
        setOpen(false);
      }}
      onPointerDown={() => {
        clear();
        setOpen(false);
      }}
    >
      {cloneElement(children, { 'aria-describedby': describedBy })}
      <span id={`${id}-d`} hidden>
        {content}
      </span>
      <Popover
        anchor={wrap.current}
        open={open}
        onClose={() => setOpen(false)}
        visualOnly
        side={side}
        className="pointer-events-none max-w-[280px] rounded-control px-2 py-1.5 text-caption text-text-hi"
      >
        {content}
      </Popover>
    </span>
  );
}

/**
 * Text that has to fit a fixed slot (a telemetry cell, a chip, a table cell): the slot shows `children` (a
 * short form that still wraps), and the FULL text appears on hover, keyboard focus or a tap, in a popover that
 * wraps and scrolls. The full text is the control's accessible description, so screen readers always get it.
 * Never ellipsises: there is nothing hidden that the reader cannot reach.
 */
export function TextReveal({ full, children, className, side = 'bottom', label }: { full: string; children: ReactNode; className?: string; side?: Side; label?: string }) {
  const id = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState<'hover' | 'pinned' | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clear = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  return (
    <>
      <button
        ref={btn}
        type="button"
        aria-label={label}
        aria-describedby={`${id}-d`}
        onPointerEnter={(e) => {
          if (e.pointerType === 'touch' || open === 'pinned') return;
          clear();
          timer.current = setTimeout(() => setOpen('hover'), 300);
        }}
        onPointerLeave={() => {
          clear();
          setOpen((o) => (o === 'hover' ? null : o));
        }}
        onFocus={(e) => {
          if (e.currentTarget.matches(':focus-visible')) setOpen((o) => o ?? 'hover');
        }}
        onBlur={() => {
          clear();
          setOpen(null);
        }}
        onClick={() => {
          clear();
          setOpen((o) => (o === 'pinned' ? null : 'pinned'));
        }}
        className={cx('min-w-0 max-w-full cursor-help rounded-control text-left underline decoration-line-control decoration-dotted underline-offset-4', className)}
      >
        {children}
      </button>
      <span id={`${id}-d`} hidden>
        {full}
      </span>
      <Popover
        anchor={btn.current}
        open={open !== null}
        id={`${id}-p`}
        onClose={() => setOpen(null)}
        visualOnly
        side={side}
        className="max-w-[320px] text-body-sm text-text-hi"
      >
        <span className="block whitespace-normal break-words">{full}</span>
      </Popover>
    </>
  );
}
