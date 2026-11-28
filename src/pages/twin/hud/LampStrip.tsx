import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { TELL_TALES, type TellTaleId, type TellTaleState } from '@/core/contracts';
import { cx } from '@/ui/primitives/cx';
import { TellTaleIcon } from '@/ui/TellTaleIcon';
import { TELL_TALE_NAME, TELL_TALE_SHORT } from '@/ui/tellTaleGlyphs';
import { LAMP_STATE_WORD } from '../names';
import { useSimSelector } from '../simHooks';
import { useTwinUi } from '../store';
import { LampPopover } from './LampPopover';

const eq = (a: Record<TellTaleId, TellTaleState> | null, b: Record<TellTaleId, TellTaleState> | null) =>
  a === b || (!!a && !!b && TELL_TALES.every((k) => a[k] === b[k]));

/** A lamp that is on (warning, malfunction or info): what the compact strip shows. */
export const lampActive = (st: TellTaleState | undefined) => st === 'RED' || st === 'YELLOW' || st === 'INFO';

const OPEN_DELAY_MS = 120;
const CLOSE_GRACE_MS = 220;
type Via = 'hover' | 'focus' | 'touch';

/**
 * Warning lamps (spec §4.5: their own docked 36 px row, fixed 15-slot order that never reflows; codes 11 px).
 * Hovering, focusing or tapping a lamp opens its popover: its state, the channels that feed it (live values) and
 * why it is lit; its channels light up in the 3D view while it is open. Clicking a lamp (mouse / keyboard)
 * filters the alarm list to it. `compact` (narrow screens): only the lamps that are on, plus "+N" to show all.
 */
export function LampStrip({ compact = false }: { compact?: boolean }) {
  const lamps = useSimSelector((_, f) => (f ? { ...f.tellTales } : null), 10, eq);
  const filter = useTwinUi((s) => s.lampFilter);
  const set = useTwinUi((s) => s.set);
  const [expanded, setExpanded] = useState(false);
  const [open, setOpen] = useState<{ lamp: TellTaleId; via: Via } | null>(null);
  const strip = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const buttons = useRef(new Map<TellTaleId, HTMLButtonElement>());
  const openT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeT = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointer = useRef<string>('mouse');
  /** Escape hands focus back to the lamp: that focus must not reopen the popover. */
  const quietFocus = useRef(false);
  const popId = useId();
  const full = !compact || expanded;
  const lit = TELL_TALES.filter((id) => lampActive(lamps?.[id]));
  const shown = full ? TELL_TALES : TELL_TALES.filter((id) => lampActive(lamps?.[id]) || id === filter || id === open?.lamp);
  const hidden = TELL_TALES.length - shown.length;

  const clearTimers = () => {
    if (openT.current) clearTimeout(openT.current);
    if (closeT.current) clearTimeout(closeT.current);
    openT.current = closeT.current = null;
  };
  const show = useCallback((lamp: TellTaleId, via: Via) => {
    clearTimers();
    setOpen({ lamp, via });
  }, []);
  const hide = useCallback(() => {
    clearTimers();
    setOpen(null);
  }, []);
  const hideSoon = () => {
    if (openT.current) clearTimeout(openT.current);
    openT.current = null;
    closeT.current ??= setTimeout(() => hide(), CLOSE_GRACE_MS);
  };
  const keepOpen = () => {
    if (closeT.current) clearTimeout(closeT.current);
    closeT.current = null;
  };

  // the 3D view highlights the open lamp's channels
  useEffect(() => {
    useTwinUi.getState().set({ lampFocus: open?.lamp ?? null });
  }, [open?.lamp]);
  useEffect(
    () => () => {
      clearTimers();
      useTwinUi.getState().set({ lampFocus: null });
    },
    [],
  );

  const rows = () => [...(panel.current?.querySelectorAll<HTMLElement>('[data-lamp-row]') ?? [])];
  const onLampKey = (e: ReactKeyboardEvent<HTMLButtonElement>, id: TellTaleId) => {
    // the strip is one stop in the tab order's eyes, but every lamp stays reachable: arrows move along it
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      const i = shown.indexOf(id);
      const next = shown[(i + (e.key === 'ArrowRight' ? 1 : -1) + shown.length) % shown.length];
      if (next) {
        e.preventDefault();
        e.stopPropagation();
        buttons.current.get(next)?.focus();
      }
      return;
    }
    if (open?.lamp !== id) return;
    if (e.key === 'ArrowDown' || (e.key === 'Tab' && !e.shiftKey)) {
      const first = rows()[0];
      if (first) {
        e.preventDefault();
        first.focus();
      }
    }
  };
  const onPanelKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const list = rows();
    const i = list.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
    } else if (e.key === 'Tab') {
      // the popover lives at the end of the page (a portal): Tab leaves it back into the strip
      if (e.shiftKey && i <= 0) {
        e.preventDefault();
        if (open) buttons.current.get(open.lamp)?.focus();
      } else if (!e.shiftKey && i === list.length - 1 && open) {
        e.preventDefault();
        const next = shown[shown.indexOf(open.lamp) + 1];
        hide();
        (next ? buttons.current.get(next) : buttons.current.get(open.lamp))?.focus();
      }
    }
  };

  const anchor = open ? buttons.current.get(open.lamp) : undefined;
  return (
    <div
      ref={strip}
      className={cx('flex items-center gap-0.5', compact ? 'flex-nowrap' : 'h-10 min-w-0 overflow-x-auto px-2')}
      role="group"
      aria-label="Warning lamps"
    >
      {shown.map((id) => {
        const st: TellTaleState = lamps?.[id] ?? 'NOT_AVAILABLE';
        const on = st === 'RED' || st === 'YELLOW';
        const isOpen = open?.lamp === id;
        return (
          <button
            key={id}
            ref={(el) => {
              if (el) buttons.current.set(id, el);
              else buttons.current.delete(id);
            }}
            type="button"
            aria-label={`${TELL_TALE_NAME[id]}: ${LAMP_STATE_WORD[st]}`}
            aria-pressed={filter === id}
            aria-haspopup="dialog"
            aria-expanded={isOpen}
            aria-controls={isOpen ? popId : undefined}
            onPointerDown={(e) => {
              lastPointer.current = e.pointerType;
              if (e.pointerType === 'touch') {
                if (isOpen) hide();
                else show(id, 'touch');
              }
            }}
            onPointerEnter={(e) => {
              if (e.pointerType === 'touch') return;
              if (open && open.via !== 'hover' && open.lamp !== id) return; // a focused / tapped popover stays
              keepOpen();
              if (open?.lamp === id) return;
              if (openT.current) clearTimeout(openT.current);
              openT.current = setTimeout(() => show(id, 'hover'), open ? 0 : OPEN_DELAY_MS);
            }}
            onPointerLeave={(e) => {
              if (e.pointerType !== 'touch' && (open?.via === 'hover' || !open)) hideSoon();
            }}
            onFocus={(e) => {
              if (quietFocus.current) {
                quietFocus.current = false;
                return;
              }
              if (e.currentTarget.matches(':focus-visible')) show(id, 'focus');
            }}
            onBlur={(e) => {
              const to = e.relatedTarget as Node | null;
              if (open?.via === 'focus' && !(to && (panel.current?.contains(to) || strip.current?.contains(to)))) hide();
            }}
            onKeyDown={(e) => onLampKey(e, id)}
            onClick={() => {
              if (lastPointer.current === 'touch') {
                lastPointer.current = 'mouse';
                return; // a tap opens the popover (its "Filter alarms" button filters)
              }
              set({ lampFilter: filter === id ? null : id });
            }}
            className={cx(
              'flex h-[34px] w-9 shrink-0 flex-col items-center justify-center gap-0.5 rounded-control transition-colors duration-(--dur-fast) hover:bg-surface-2',
              (filter === id || isOpen) && 'bg-surface-3 ring-1 ring-inset ring-accent-line',
            )}
          >
            <span key={`${id}:${st}`} className={on ? 'tt-pulse' : undefined}>
              <TellTaleIcon id={id} state={st} size={18} />
            </span>
            <span className={cx('num text-data-xs leading-none', on ? 'text-text-hi' : 'text-text-dim')}>{TELL_TALE_SHORT[id]}</span>
          </button>
        );
      })}
      {compact && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-label={expanded ? 'Show only the lamps that are on' : `Show all ${TELL_TALES.length} lamps`}
          onClick={() => setExpanded((x) => !x)}
          className="flex h-8 shrink-0 items-center justify-center gap-1 rounded-control px-2 text-caption font-medium text-text-mid hover:bg-surface-2 hover:text-text-hi"
        >
          {expanded ? (
            'Fewer lamps'
          ) : (
            <>
              {lit.length === 0 && <span>All lamps off</span>}
              <span className="num">+{hidden}</span>
            </>
          )}
        </button>
      )}
      {open && anchor && (
        <LampPopover
          lamp={open.lamp}
          id={popId}
          anchor={anchor}
          strip={strip}
          panelRef={panel}
          onClose={(reason) => {
            if (reason === 'escape') quietFocus.current = true; // the popover hands focus back to the lamp
            hide();
          }}
          onPointerEnter={keepOpen}
          onPointerLeave={() => {
            if (open.via === 'hover') hideSoon();
          }}
          onKeyDown={onPanelKey}
        />
      )}
    </div>
  );
}

/** Wide and mid layouts: the lamps in their own docked row, with the colour key when there is room. */
export function LampsRow() {
  return (
    <div className="flex h-10 min-w-0 items-center justify-between gap-3 border-b border-line-subtle bg-base">
      <LampStrip />
      <div className="flex shrink-0 items-center gap-4 pr-3">
        <p className="hidden items-center gap-3 text-caption text-text-dim @min-[1040px]:flex" aria-hidden="true">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-state-alarm" /> Red: warning
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-state-pending" /> Amber: malfunction
          </span>
        </p>
      </div>
    </div>
  );
}
