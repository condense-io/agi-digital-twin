/**
 * Pure layout math for the panel system (no DOM, no React): docked-panel state and its keyboard model, fitting
 * side panels around a centre that must keep a minimum width, bottom-sheet snapping and collision-aware
 * popover placement. Everything here is unit-tested (test/panels.test.ts).
 */

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// ───────────────────────────── docked panels ─────────────────────────────

export interface PanelBounds {
  /** Smallest expanded size, px. */
  min: number;
  /** Largest expanded size, px. */
  max: number;
  /** Size on first visit and after "reset" (double-click on the handle), px. */
  initial: number;
  /** Width of the icon rail when collapsed, px. */
  rail: number;
}

export interface PanelState {
  /** Expanded size, px (kept while collapsed or maximised, so restoring returns to it). */
  size: number;
  collapsed: boolean;
  maximised: boolean;
}

export type PanelAction =
  | { type: 'resize'; size: number }
  | { type: 'resizeBy'; delta: number }
  | { type: 'collapse' }
  | { type: 'expand' }
  | { type: 'toggleCollapse' }
  | { type: 'maximise' }
  | { type: 'restore' }
  | { type: 'toggleMaximise' }
  | { type: 'reset' };

/** How far below `min` a drag must go before the panel snaps to its rail. */
export const COLLAPSE_DRAG_PX = 48;

export function initialPanel(b: PanelBounds, collapsed = false): PanelState {
  return { size: clamp(b.initial, b.min, b.max), collapsed, maximised: false };
}

/**
 * The one reducer for a docked panel. Resizing always lands inside [min, max] and expands a collapsed panel;
 * collapsing and maximising are exclusive (collapsing restores, maximising expands); sizes survive both.
 */
export function panelReducer(s: PanelState, a: PanelAction, b: PanelBounds): PanelState {
  switch (a.type) {
    case 'resize':
      return { ...s, size: clamp(Math.round(a.size), b.min, b.max), collapsed: false };
    case 'resizeBy': {
      const from = s.collapsed ? b.min : s.size;
      return { ...s, size: clamp(Math.round(from + a.delta), b.min, b.max), collapsed: false };
    }
    case 'collapse':
      return { ...s, collapsed: true, maximised: false };
    case 'expand':
      return { ...s, collapsed: false };
    case 'toggleCollapse':
      return s.collapsed ? { ...s, collapsed: false } : { ...s, collapsed: true, maximised: false };
    case 'maximise':
      return { ...s, maximised: true, collapsed: false };
    case 'restore':
      return { ...s, maximised: false };
    case 'toggleMaximise':
      return s.maximised ? { ...s, maximised: false } : { ...s, maximised: true, collapsed: false };
    case 'reset':
      return initialPanel(b);
  }
}

/** Where the panel sits; decides which arrow keys move its splitter and which way "grow" is. */
export type PanelEdge = 'left' | 'right' | 'bottom';

export const KEY_STEP_PX = 16;
export const KEY_STEP_LARGE_PX = 64;

/**
 * Keyboard model of a panel's resize handle (WAI-ARIA window splitter): arrows move the splitter by 16 px
 * (Shift: 64), Home / End give the panel its smallest / largest size, Enter collapses or restores it. A left
 * panel grows with ArrowRight, a right panel with ArrowLeft, a bottom panel with ArrowUp. Keys that do not
 * belong to the splitter's orientation return null (the page keeps them).
 */
export function separatorKey(key: string, shift: boolean, edge: PanelEdge, b: PanelBounds): PanelAction | null {
  const step = shift ? KEY_STEP_LARGE_PX : KEY_STEP_PX;
  if (key === 'Home') return { type: 'resize', size: b.min };
  if (key === 'End') return { type: 'resize', size: b.max };
  if (key === 'Enter') return { type: 'toggleCollapse' };
  if (edge === 'bottom') {
    if (key === 'ArrowUp') return { type: 'resizeBy', delta: step };
    if (key === 'ArrowDown') return { type: 'resizeBy', delta: -step };
    return null;
  }
  const grow = edge === 'left' ? 'ArrowRight' : 'ArrowLeft';
  const shrink = edge === 'left' ? 'ArrowLeft' : 'ArrowRight';
  if (key === grow) return { type: 'resizeBy', delta: step };
  if (key === shrink) return { type: 'resizeBy', delta: -step };
  return null;
}

/**
 * A pointer drag on a handle: the new size from the drag distance (`grow` = +1 when moving the pointer in
 * +x / +y grows the panel). Dragging well below the minimum collapses the panel to its rail.
 */
export function dragResize(startSize: number, travel: number, grow: 1 | -1, b: PanelBounds): PanelAction {
  const raw = startSize + travel * grow;
  if (raw < b.min - COLLAPSE_DRAG_PX) return { type: 'collapse' };
  return { type: 'resize', size: raw };
}

export interface FitInput {
  state: PanelState;
  bounds: PanelBounds;
  /** Lower = gives up space first when the centre is too narrow. */
  priority: number;
}

export interface FitOutput {
  /** Rendered width of each panel (the rail width when collapsed), px. */
  widths: number[];
  /** Panels drawn as their rail because the window is too narrow (their stored state is unchanged). */
  forcedCollapsed: boolean[];
}

/**
 * Side-panel widths for a workspace `total` px wide whose centre (the 3D stage, the map) must keep `centreMin`
 * px. Panels first give back space down to their minimum, lowest priority first; if that is still not enough
 * they fold to their rail, lowest priority first. Maximised panels are laid out separately (as an overlay), so
 * they count at their normal size here. Never returns widths that overlap the centre minimum unless every panel
 * is already a rail.
 */
export function fitPanels(total: number, centreMin: number, panels: readonly FitInput[]): FitOutput {
  const widths = panels.map((p) => (p.state.collapsed ? p.bounds.rail : clamp(p.state.size, p.bounds.min, p.bounds.max)));
  const forcedCollapsed = panels.map(() => false);
  const room = () => total - widths.reduce((a, w) => a + w, 0);
  const order = panels.map((_, i) => i).sort((a, b) => panels[a]!.priority - panels[b]!.priority || b - a);
  // 1. shrink towards the minimum, lowest priority first
  for (const i of order) {
    const deficit = centreMin - room();
    if (deficit <= 0) break;
    const p = panels[i]!;
    if (p.state.collapsed) continue;
    const give = Math.min(deficit, widths[i]! - p.bounds.min);
    if (give > 0) widths[i] = widths[i]! - give;
  }
  // 2. fold to the rail, lowest priority first
  for (const i of order) {
    if (centreMin - room() <= 0) break;
    const p = panels[i]!;
    if (p.state.collapsed) continue;
    widths[i] = p.bounds.rail;
    forcedCollapsed[i] = true;
  }
  return { widths, forcedCollapsed };
}

// ───────────────────────────── bottom sheet ─────────────────────────────

/** Sheet heights in px for a viewport `vh` px tall: [peek, ≈50 %, ≈90 %], increasing and distinct. */
export function sheetSnaps(vh: number, peekPx: number, fractions: readonly number[] = [0.5, 0.9]): number[] {
  const out = [Math.round(peekPx)];
  for (const f of fractions) {
    const h = Math.round(vh * f);
    if (h > out[out.length - 1]! + 24) out.push(h);
  }
  return out;
}

/**
 * The snap a released sheet settles on: a fling (|velocity| ≥ 0.5 px/ms) goes one snap further in its
 * direction, otherwise the nearest snap. Positive velocity = growing.
 */
export function snapIndex(height: number, snaps: readonly number[], velocity = 0): number {
  if (!snaps.length) return 0;
  let nearest = 0;
  for (let i = 1; i < snaps.length; i++) if (Math.abs(snaps[i]! - height) < Math.abs(snaps[nearest]! - height)) nearest = i;
  if (Math.abs(velocity) < 0.5) return nearest;
  if (velocity > 0) {
    const up = snaps.findIndex((s) => s > height + 1);
    return up < 0 ? snaps.length - 1 : up;
  }
  let down = -1;
  for (let i = snaps.length - 1; i >= 0; i--)
    if (snaps[i]! < height - 1) {
      down = i;
      break;
    }
  return down < 0 ? 0 : down;
}

/** Keyboard model of the sheet's handle: Up / Down step between snaps, Home / End jump, Enter toggles. */
export function sheetKey(key: string, index: number, count: number, lastOpen: number): number | null {
  if (count <= 0) return null;
  if (key === 'ArrowUp' || key === 'PageUp') return Math.min(count - 1, index + 1);
  if (key === 'ArrowDown' || key === 'PageDown') return Math.max(0, index - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return count - 1;
  if (key === 'Enter' || key === ' ') return index === 0 ? clamp(lastOpen || 1, 1, count - 1) : 0;
  return null;
}

// ───────────────────────────── popover placement ─────────────────────────────

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';

export interface Placement {
  left: number;
  top: number;
  side: Side;
  /** The popover scrolls inside these limits instead of leaving the boundary. */
  maxWidth: number;
  maxHeight: number;
}

const OPPOSITE: Record<Side, Side> = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

/**
 * Collision-aware placement for a popover of `size` next to `anchor`, inside `boundary` (inset by `margin`):
 * the preferred side unless the content does not fit there and the opposite side has more room; aligned on the
 * cross axis, then shifted to stay inside; the main-axis size is capped by the room on the chosen side, so a
 * tall popover scrolls rather than covering its anchor or leaving the window.
 */
export function placePopover(
  anchor: Box,
  size: { w: number; h: number },
  boundary: Box,
  opts: { side?: Side; align?: Align; gap?: number; margin?: number } = {},
): Placement {
  const gap = opts.gap ?? 8;
  const m = opts.margin ?? 8;
  const b = { left: boundary.left + m, top: boundary.top + m, right: boundary.right - m, bottom: boundary.bottom - m };
  const room: Record<Side, number> = {
    top: anchor.top - gap - b.top,
    bottom: b.bottom - anchor.bottom - gap,
    left: anchor.left - gap - b.left,
    right: b.right - anchor.right - gap,
  };
  const want = opts.side ?? 'bottom';
  const need = (s: Side) => (s === 'top' || s === 'bottom' ? size.h : size.w);
  let side = want;
  if (room[want] < need(want) && room[OPPOSITE[want]] > room[want]) side = OPPOSITE[want];
  const vertical = side === 'top' || side === 'bottom';
  const align = opts.align ?? 'center';
  const maxWidth = Math.max(0, vertical ? b.right - b.left : room[side]);
  const maxHeight = Math.max(0, vertical ? room[side] : b.bottom - b.top);
  const w = Math.min(size.w, maxWidth);
  const h = Math.min(size.h, maxHeight);
  let left: number;
  let top: number;
  if (vertical) {
    left = align === 'start' ? anchor.left : align === 'end' ? anchor.right - w : (anchor.left + anchor.right) / 2 - w / 2;
    left = clamp(left, b.left, Math.max(b.left, b.right - w));
    top = side === 'bottom' ? anchor.bottom + gap : anchor.top - gap - h;
  } else {
    top = align === 'start' ? anchor.top : align === 'end' ? anchor.bottom - h : (anchor.top + anchor.bottom) / 2 - h / 2;
    top = clamp(top, b.top, Math.max(b.top, b.bottom - h));
    left = side === 'right' ? anchor.right + gap : anchor.left - gap - w;
  }
  return { left: Math.round(left), top: Math.round(top), side, maxWidth: Math.floor(maxWidth), maxHeight: Math.floor(maxHeight) };
}

// ───────────────────────────── persistence ─────────────────────────────

/** Validate a stored panel state against its bounds (anything malformed falls back to `fallback`). */
export function parsePanelState(raw: unknown, b: PanelBounds, fallback: PanelState): PanelState {
  if (typeof raw !== 'object' || raw === null) return fallback;
  const r = raw as Record<string, unknown>;
  const size = typeof r.size === 'number' && Number.isFinite(r.size) ? clamp(Math.round(r.size), b.min, b.max) : fallback.size;
  const collapsed = typeof r.collapsed === 'boolean' ? r.collapsed : fallback.collapsed;
  // a maximised panel is a momentary view: never restored on the next visit
  return { size, collapsed, maximised: false };
}
