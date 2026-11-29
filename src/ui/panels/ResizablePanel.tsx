import { isValidElement, useEffect, useId, useRef, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { IconButton } from '@/ui/primitives/Button';
import { cx } from '@/ui/primitives/cx';
import { Icon, type IconName } from './icons';
import { dragResize, separatorKey, type PanelEdge } from './layout';
import { Tip } from './Tip';
import type { PanelApi } from './usePanel';
import './panels.css';

// ───────────────────────────── resize handle ─────────────────────────────

/**
 * Window-splitter handle on a panel's inner edge (role="separator", focusable): drag with a pointer, or use
 * the arrow keys (16 px, Shift 64 px), Home / End (smallest / largest) and Enter (collapse / restore). A drag
 * far below the minimum folds the panel to its rail; a double-click restores the initial size.
 */
export function ResizeHandle({ panelId, label, edge, api, size }: { panelId: string; label: string; edge: PanelEdge; api: PanelApi; size: number }) {
  const { bounds, dispatch, state } = api;
  const drag = useRef<{ start: number; size: number; pointer: number } | null>(null);
  const raf = useRef(0);
  const el = useRef<HTMLDivElement>(null);
  const vertical = edge !== 'bottom';
  // pointer travel in +x (left / right panels) or +y (bottom panel); a left panel grows to the right
  const grow: 1 | -1 = edge === 'left' ? 1 : -1;
  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      delete document.body.dataset.qResizing;
    },
    [],
  );
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const a = separatorKey(e.key, e.shiftKey, edge, bounds);
    if (!a) return;
    e.preventDefault();
    e.stopPropagation();
    dispatch(a);
  };
  return (
    <div
      ref={el}
      role="separator"
      tabIndex={0}
      aria-orientation={vertical ? 'vertical' : 'horizontal'}
      aria-controls={panelId}
      aria-label={`Resize ${label}`}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      aria-valuenow={state.collapsed ? bounds.min : Math.round(size)}
      aria-valuetext={state.collapsed ? `${label} collapsed` : `${Math.round(size)} pixels`}
      data-dragging={drag.current ? 'true' : undefined}
      onKeyDown={onKeyDown}
      onDoubleClick={() => dispatch({ type: 'reset' })}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { start: vertical ? e.clientX : e.clientY, size, pointer: e.pointerId };
        e.currentTarget.dataset.dragging = 'true';
        document.body.dataset.qResizing = vertical ? 'col' : 'row';
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || d.pointer !== e.pointerId) return;
        const at = vertical ? e.clientX : e.clientY;
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(() => dispatch(dragResize(d.size, at - d.start, grow, bounds)));
      }}
      onPointerUp={(e) => {
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
        delete document.body.dataset.qResizing;
      }}
      onPointerCancel={(e) => {
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
        delete document.body.dataset.qResizing;
      }}
      className={cx('q-handle', edge === 'left' ? '-right-[5px]' : edge === 'right' ? '-left-[5px]' : '-top-[5px]')}
    />
  );
}

// ───────────────────────────── rail ─────────────────────────────

export interface RailItem {
  /** id of the section the item jumps to (focused after the panel expands). */
  target: string;
  label: string;
  /** a panel glyph name, or any icon element (for example a lucide icon through the primitives Icon) */
  icon: IconName | ReactElement;
  /** e.g. the alarm count; `tone` colours the badge, `text` is announced ("2 active alarms"). */
  badge?: { count: number; tone: 'alarm' | 'pending' | 'neutral'; text: string };
}

const BADGE: Record<NonNullable<RailItem['badge']>['tone'], string> = {
  alarm: 'bg-state-alarm text-on-accent',
  pending: 'bg-state-pending text-on-accent',
  neutral: 'bg-surface-3 text-text-hi',
};

/** Jump to a section once its panel has expanded: scroll it into view and move focus to its heading. */
export function revealSection(target: string) {
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      const el = document.getElementById(target);
      if (!el) return;
      // the section, not its heading: a heading inside a sticky header would land one header-padding too far
      (el.closest('section') ?? el).scrollIntoView({ block: 'start' });
      const h = el.matches('h2, h3, [tabindex]') ? el : el.querySelector<HTMLElement>('h2, h3');
      if (h) {
        if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
        h.focus({ preventScroll: true });
      }
    }),
  );
}

/**
 * A collapsed panel: a 44 px icon rail. The first button expands the panel (aria-expanded="false"); the others
 * expand it AND jump to their section. Badges keep alarm counts visible while collapsed; names and counts are in
 * the accessible names and in tooltips.
 */
export function CollapsibleRail({ panelId, title, edge, items, onExpand }: { panelId: string; title: string; edge: PanelEdge; items: readonly RailItem[]; onExpand: () => void }) {
  const tipSide = edge === 'left' ? 'right' : edge === 'right' ? 'left' : 'top';
  return (
    <div role="group" aria-label={`${title} (collapsed)`} className={cx('flex items-center gap-1 p-1.5', edge === 'bottom' ? 'h-full flex-row' : 'w-full flex-col')}>
      <Tip content={`Expand ${title.toLowerCase()}`} side={tipSide}>
        <IconButton
          label={`Expand ${title}`}
          aria-expanded={false}
          aria-controls={panelId}
          icon={<Icon name={edge === 'left' ? 'chevron-right' : edge === 'right' ? 'chevron-left' : 'chevron-up'} />}
          onClick={onExpand}
        />
      </Tip>
      <span aria-hidden="true" className={edge === 'bottom' ? 'mx-1 h-5 w-px bg-line-subtle' : 'my-1 h-px w-5 bg-line-subtle'} />
      {items.map((it) => (
        <Tip key={it.target} content={it.badge ? `${it.label}: ${it.badge.text}` : it.label} side={tipSide}>
          <IconButton
            label={it.badge ? `${it.label}, ${it.badge.text}` : it.label}
            icon={
              <span className="relative inline-flex">
                {isValidElement(it.icon) ? it.icon : <Icon name={it.icon as IconName} />}
                {it.badge && it.badge.count > 0 && (
                  <span aria-hidden="true" className={cx('num absolute -right-2.5 -top-2 inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-data-xs', BADGE[it.badge.tone])}>
                    {it.badge.count > 99 ? '99+' : it.badge.count}
                  </span>
                )}
              </span>
            }
            onClick={() => {
              onExpand();
              revealSection(it.target);
            }}
          />
        </Tip>
      ))}
    </div>
  );
}

// ───────────────────────────── maximise ─────────────────────────────

/**
 * Maximise / restore toggle (a toggle button: constant name, aria-pressed carries the state). A maximised panel
 * covers its workspace; Escape or this button restores it. Shared by docked panels and bottom sheets.
 */
export function MaximiseButton({ title, maximised, onToggle }: { title: string; maximised: boolean; onToggle: () => void }) {
  return (
    <Tip content={maximised ? 'Restore the panel (Esc)' : `Maximise ${title.toLowerCase()}`}>
      <IconButton size="sm" label={`Maximise ${title}`} pressed={maximised} icon={<Icon name={maximised ? 'restore' : 'maximise'} />} onClick={onToggle} />
    </Tip>
  );
}

// ───────────────────────────── panel ─────────────────────────────

export interface ResizablePanelProps {
  /** DOM id of the panel (the target of aria-controls). */
  id: string;
  /** Visible title (sentence case); also the region's name. */
  title: string;
  edge: PanelEdge;
  api: PanelApi;
  /** Rendered width (side panels) or height (bottom), px: the page fits it around the centre (fitPanels). */
  extent: number;
  /** The window is too narrow for this panel: drawn as its rail even though the viewer left it open. */
  forcedCollapsed?: boolean;
  rail: readonly RailItem[];
  /** Extra controls in the header, before maximise / collapse. */
  headerRight?: ReactNode;
  /** Heading level of the title (sections inside use the next level). */
  level?: 2 | 3;
  className?: string;
  children: ReactNode;
}

/**
 * A docked side (or bottom) panel: titled header with Maximise and Collapse, a scrolling body, and a resize
 * handle on the inner edge. Collapsed, it becomes a 44 px icon rail; maximised, it covers its workspace (the
 * nearest positioned ancestor) until restored (the button or Escape), while a same-size placeholder keeps the
 * page layout still underneath. Long content scrolls inside the body; nothing is clipped.
 */
export function ResizablePanel({ id, title, edge, api, extent, forcedCollapsed, rail, headerRight, level = 2, className, children }: ResizablePanelProps) {
  const { state, dispatch } = api;
  const bodyId = useId();
  const H = level === 2 ? 'h2' : 'h3';
  const collapsed = state.collapsed || (!!forcedCollapsed && !state.maximised);
  const sideBorder = edge === 'left' ? 'border-r' : edge === 'right' ? 'border-l' : 'border-t';
  const size = edge === 'bottom' ? { height: extent } : { width: extent };
  const onKeyDown = (e: KeyboardEvent<HTMLElement>) => {
    if (e.key === 'Escape' && state.maximised) {
      e.preventDefault();
      e.stopPropagation();
      dispatch({ type: 'restore' });
    }
  };
  const panel = (
    <section
      id={id}
      aria-label={title}
      data-panel-edge={edge}
      data-collapsed={collapsed || undefined}
      data-maximised={state.maximised || undefined}
      onKeyDown={onKeyDown}
      style={state.maximised ? undefined : size}
      className={cx(
        'flex min-h-0 min-w-0 flex-col bg-base',
        state.maximised ? 'q-maximised absolute inset-0 z-(--z-drawer) shadow-drawer' : cx('relative shrink-0 border-line-subtle', sideBorder),
        className,
      )}
    >
      {collapsed ? (
        <CollapsibleRail
          panelId={id}
          title={title}
          edge={edge}
          items={rail}
          onExpand={() => {
            dispatch({ type: 'expand' });
            requestAnimationFrame(() => document.getElementById(`${id}-collapse`)?.focus());
          }}
        />
      ) : (
        <>
          <div className="flex h-11 shrink-0 items-center gap-1 border-b border-line-subtle pl-4 pr-1.5">
            <H className="min-w-0 flex-1 text-title-sm text-text-hi">{title}</H>
            {headerRight}
            <MaximiseButton title={title} maximised={state.maximised} onToggle={() => dispatch({ type: 'toggleMaximise' })} />
            <Tip content={`Collapse ${title.toLowerCase()} to icons`}>
              <IconButton
                id={`${id}-collapse`}
                size="sm"
                label={`Collapse ${title}`}
                aria-expanded={true}
                aria-controls={bodyId}
                icon={<Icon name={edge === 'left' ? 'chevron-left' : edge === 'right' ? 'chevron-right' : 'chevron-down'} />}
                onClick={() => dispatch({ type: 'collapse' })}
              />
            </Tip>
          </div>
          <div id={bodyId} className="q-scroll @container min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {children}
          </div>
          {!state.maximised && <ResizeHandle panelId={id} label={title} edge={edge} api={api} size={extent} />}
        </>
      )}
    </section>
  );
  if (!state.maximised) return panel;
  // the placeholder keeps the docked width, so the stage does not resize under the maximised panel
  return (
    <>
      <div aria-hidden="true" style={size} className={cx('shrink-0 border-line-subtle bg-base', sideBorder)} />
      {panel}
    </>
  );
}
