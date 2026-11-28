import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { IconButton } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { Icon } from './icons';
import { MaximiseButton } from './ResizablePanel';
import { clamp, sheetKey, sheetSnaps, snapIndex } from './layout';
import { readStored, writeStored } from './storage';
import './panels.css';

const SNAP_NAMES = ['collapsed', 'half height', 'full height'];

function useViewportHeight(): number {
  const get = () => Math.round(window.visualViewport?.height ?? window.innerHeight);
  const [h, setH] = useState(get);
  useEffect(() => {
    const on = () => setH(get());
    window.addEventListener('resize', on);
    window.visualViewport?.addEventListener('resize', on);
    return () => {
      window.removeEventListener('resize', on);
      window.visualViewport?.removeEventListener('resize', on);
    };
  }, []);
  return h;
}

export interface SheetApi {
  /** 0 = peek (header only), 1 = ≈ 50 %, 2 = ≈ 90 % of the viewport. */
  index: number;
  setIndex: (i: number) => void;
  /** Open to at least half height (a tab or a selection asks for room). */
  open: () => void;
}

/** Snap state of a bottom sheet, remembered per viewer (a reload restores the last height). */
export function useSheet(storageKey: string, initial = 0): SheetApi {
  const [index, setIndexState] = useState<number>(() => {
    const v = readStored(storageKey);
    return typeof v === 'number' && Number.isInteger(v) ? clamp(v, 0, 2) : initial;
  });
  const setIndex = useCallback(
    (i: number) => {
      const n = clamp(Math.round(i), 0, 2);
      setIndexState(n);
      writeStored(storageKey, n);
    },
    [storageKey],
  );
  const open = useCallback(() => setIndexState((i) => (i === 0 ? 1 : i)), []);
  return { index, setIndex, open };
}

/**
 * Phone panels: a bottom sheet with snap points (peek ≈ the header, ≈ 50 %, ≈ 90 % of the viewport). Drag the
 * grabber or the header, fling to the next snap, or use the grabber's keys (Up / Down, Home / End, Enter). The
 * header also has explicit Expand / Maximise buttons. At peek the body is inert (nothing focusable hides
 * below the screen edge); content scrolls inside the sheet.
 */
export function BottomSheet({
  id,
  title,
  api,
  peek = 56,
  header,
  children,
  className,
}: {
  id: string;
  title: string;
  api: SheetApi;
  /** Height at the collapsed snap, px (the header row). */
  peek?: number;
  /** The header row's content (tabs, a title, actions); the sheet adds the grabber and its buttons. */
  header: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  const vh = useViewportHeight();
  const snaps = sheetSnaps(vh, peek + 18);
  const top = snaps.length - 1;
  const index = Math.min(api.index, top);
  const lastOpen = useRef(index > 0 ? index : 1);
  if (index > 0) lastOpen.current = index;
  const [dragH, setDragH] = useState<number | null>(null);
  const drag = useRef<{ y: number; h: number; t: number; v: number; pointer: number; moved: boolean } | null>(null);
  const height = dragH ?? snaps[index]!;
  const bodyId = `${id}-body`;

  const onDown = (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0) return;
    const t = e.target as HTMLElement;
    // buttons, tabs and links inside the header keep their own clicks
    if (t.closest('button:not([data-sheet-grabber]), a, input, select, [role="tab"]')) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: height, t: performance.now(), v: 0, pointer: e.pointerId, moved: false };
  };
  const onMove = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointer !== e.pointerId) return;
    const dy = d.y - e.clientY;
    if (!d.moved && Math.abs(dy) < 4) return;
    d.moved = true;
    const h = clamp(d.h + dy, snaps[0]!, snaps[top]!);
    const now = performance.now();
    d.v = (h - (dragH ?? d.h)) / Math.max(1, now - d.t);
    d.t = now;
    setDragH(h);
  };
  const onUp = (e: React.PointerEvent<HTMLElement>) => {
    const d = drag.current;
    drag.current = null;
    if (!d || d.pointer !== e.pointerId) return;
    if (d.moved && dragH !== null) api.setIndex(snapIndex(dragH, snaps, d.v));
    setDragH(null);
  };
  const atPeek = index === 0 && dragH === null;
  const valueNow = Math.round((height / Math.max(1, vh)) * 100);

  return (
    <section
      id={id}
      aria-label={title}
      data-snap={SNAP_NAMES[index]}
      data-dragging={dragH !== null || undefined}
      style={{ height }}
      className={cx(
        'q-sheet fixed inset-x-0 bottom-0 z-(--z-drawer) flex flex-col rounded-t-overlay border-t border-line-strong bg-base shadow-[0_-8px_24px_rgb(0_0_0/0.45)]',
        className,
      )}
    >
      {/* the sheet is a panel region: its sections (h3) sit under this title, as in the docked panels */}
      <h2 className="sr-only">{title}</h2>
      <div className="shrink-0 select-none" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
        <div className="flex justify-center pt-1.5">
          <div
            role="separator"
            tabIndex={0}
            data-sheet-grabber
            aria-orientation="horizontal"
            aria-controls={bodyId}
            aria-label={`Resize ${title}`}
            aria-valuemin={Math.round((snaps[0]! / Math.max(1, vh)) * 100)}
            aria-valuemax={Math.round((snaps[top]! / Math.max(1, vh)) * 100)}
            aria-valuenow={valueNow}
            aria-valuetext={`${title}: ${SNAP_NAMES[index]}`}
            onKeyDown={(e) => {
              const next = sheetKey(e.key, index, snaps.length, lastOpen.current);
              if (next === null) return;
              e.preventDefault();
              e.stopPropagation();
              api.setIndex(next);
            }}
            className="q-grabber flex h-5 w-16 cursor-row-resize items-center justify-center rounded-control"
          >
            <span aria-hidden="true" />
          </div>
        </div>
        <div className="flex min-h-9 items-center gap-1 pb-1 pl-2 pr-1.5">
          <div className="min-w-0 flex-1">{header}</div>
          <MaximiseButton title={title} maximised={index === top} onToggle={() => api.setIndex(index === top ? 1 : top)} />
          <IconButton
            size="sm"
            label={index === 0 ? `Expand ${title}` : `Collapse ${title}`}
            aria-expanded={index > 0}
            aria-controls={bodyId}
            icon={<Icon name={index === 0 ? 'chevron-up' : 'chevron-down'} />}
            onClick={() => api.setIndex(index === 0 ? lastOpen.current : 0)}
          />
        </div>
      </div>
      <div id={bodyId} inert={atPeek} className="q-scroll @container min-h-0 flex-1 overflow-y-auto overscroll-contain border-t border-line-subtle">
        {children}
      </div>
    </section>
  );
}
