/**
 * AR card placement (UI spec §4.7 adapted for cards): every card sits inside the stage bounds, outside the car's
 * screen rectangle and clear of the cards placed before it, with a leader to its anchor. Greedy by priority; each
 * card tries its full size, then its compact size; four sides of the car, sliding along the free axis; the side it
 * used last frame gets a bonus. A dial card that finds no side falls back to a stage corner. No fit, no card.
 *
 * Pure and allocation-free, so it can run every frame. V8 boxes a double whenever it is stored in a module-level
 * `let`, passed as an argument to or returned from a function that is not inlined; so helpers here take objects and
 * small integers only and leave their results in the scratch object S.
 */
import { CLOSE_UP_SHARE, overlaps, type Rect, type Side } from '@/three/twin/labelLayout';

export type CardKind = 'dial' | 'callout' | 'tag' | 'focus';

export interface PlaceCard {
  // ── in ──
  prio: number;
  kind: CardKind;
  /** anchor in canvas css px, and whether it is on screen */
  ax: number;
  ay: number;
  anchorOn: boolean;
  /** sizes in whole css px */
  wFull: number;
  hFull: number;
  wCompact: number;
  hCompact: number;
  /** side used last frame ('none' for a new card) */
  prevSide: Side;
  // ── out ──
  shown: boolean;
  compact: boolean;
  side: Side;
  x: number;
  y: number;
  w: number;
  h: number;
  /** leader end on the card edge (NaN when there is no leader) */
  lx: number;
  ly: number;
}

export interface PlaceOptions {
  /** gap between the car rectangle and a card */
  gap: number;
  /** spacing between cards */
  spacing: number;
  /** leader-length bonus for keeping last frame's side */
  sticky: number;
  /** longest leader, anchor to card edge */
  maxLeader: number;
  /** most cards shown */
  cap: number;
  /** slide step along rows (top / bottom), px */
  rowStep: number;
}

export const PLACE_DEFAULTS: Readonly<PlaceOptions> = { gap: 12, spacing: 8, sticky: 40, maxLeader: 220, cap: 6, rowStep: 16 };

export function newPlaceCard(): PlaceCard {
  return { prio: 0, kind: 'tag', ax: 0, ay: 0, anchorOn: false, wFull: 0, hFull: 0, wCompact: 0, hCompact: 0, prevSide: 'none', shown: false, compact: false, side: 'none', x: NaN, y: NaN, w: 0, h: 0, lx: NaN, ly: NaN };
}

const MAX = 16;
const ORDER = new Int16Array(MAX);
const PLACED: Rect[] = Array.from({ length: MAX }, () => ({ x0: 0, y0: 0, x1: 0, y1: 0 }));
const CAND: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
const BEST: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
const CAR: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
const PAD: Rect = { x0: 0, y0: 0, x1: 0, y1: 0 };
/** scratch: start position and size of the box being slid, results */
const S = { placedN: 0, hasCar: false, useCar: false, x: 0, y: 0, w: 0, h: 0, slid: 0, cost: 0, bestCost: Infinity, bestSide: 'none' as Side };

function inside(r: Rect, b: Rect): boolean {
  return r.x0 >= b.x0 - 0.5 && r.x1 <= b.x1 + 0.5 && r.y0 >= b.y0 - 0.5 && r.y1 <= b.y1 + 0.5;
}

/** CAND is inside the bounds, off the (padded) car when S.useCar, and clear of every placed card. */
function free(bounds: Rect, o: PlaceOptions): boolean {
  if (!inside(CAND, bounds)) return false;
  if (S.useCar && overlaps(CAND, PAD)) return false;
  for (let i = 0; i < S.placedN; i++) if (overlaps(CAND, PLACED[i]!, o.spacing * 0.5)) return false;
  return true;
}

/** Slide the S.w × S.h box from (S.x, S.y) along one axis (0, +1, −1, +2, … steps) to the first free slot (CAND, S.slid). */
function slide(alongY: boolean, step: number, bounds: Rect, o: PlaceOptions): boolean {
  const lo = alongY ? bounds.y0 : bounds.x0;
  const hi = alongY ? bounds.y1 - S.h : bounds.x1 - S.w;
  if (hi < lo) return false;
  const from = alongY ? S.y : S.x;
  const start = Math.min(Math.max(from, lo), hi);
  const steps = Math.ceil((hi - lo) / step) + 1;
  for (let k = 0; k <= 2 * steps; k++) {
    const v = start + (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * step;
    if (v < lo - 0.01 || v > hi + 0.01) continue;
    CAND.x0 = alongY ? S.x : v;
    CAND.y0 = alongY ? v : S.y;
    CAND.x1 = CAND.x0 + S.w;
    CAND.y1 = CAND.y0 + S.h;
    if (free(bounds, o)) {
      S.slid = Math.abs(v - from);
      return true;
    }
  }
  return false;
}

/** Keep CAND as the best candidate if its leader is short enough and cheaper. */
function consider(c: PlaceCard, side: Side, o: PlaceOptions): void {
  const nx = Math.min(Math.max(c.ax, CAND.x0), CAND.x1);
  const ny = Math.min(Math.max(c.ay, CAND.y0), CAND.y1);
  const dx = nx - c.ax;
  const dy = ny - c.ay;
  const len = Math.sqrt(dx * dx + dy * dy);
  if (len > o.maxLeader) return;
  const cost = len + S.slid * 0.15 - (c.prevSide === side ? o.sticky : 0);
  if (cost < S.bestCost) {
    S.bestCost = cost;
    S.bestSide = side;
    BEST.x0 = CAND.x0;
    BEST.y0 = CAND.y0;
    BEST.x1 = CAND.x1;
    BEST.y1 = CAND.y1;
  }
}

/** Four sides of the car (or two sides of the anchor without a car) for a card of size (w, h). */
function trySides(c: PlaceCard, compact: boolean, bounds: Rect, o: PlaceOptions): boolean {
  const w = compact ? c.wCompact : c.wFull;
  const h = compact ? c.hCompact : c.hFull;
  S.bestCost = Infinity;
  S.bestSide = 'none';
  S.w = w;
  S.h = h;
  S.useCar = S.hasCar;
  if (S.hasCar) {
    S.x = CAR.x1 + o.gap;
    S.y = c.ay - h / 2;
    if (slide(true, h + o.spacing, bounds, o)) consider(c, 'right', o);
    S.x = CAR.x0 - o.gap - w;
    if (slide(true, h + o.spacing, bounds, o)) consider(c, 'left', o);
    S.x = c.ax - w / 2;
    S.y = CAR.y0 - o.gap - h;
    if (slide(false, o.rowStep, bounds, o)) consider(c, 'top', o);
    S.y = CAR.y1 + o.gap;
    if (slide(false, o.rowStep, bounds, o)) consider(c, 'bottom', o);
  } else {
    S.x = c.ax + o.gap;
    S.y = c.ay - h / 2;
    if (slide(true, h + o.spacing, bounds, o)) consider(c, 'right', o);
    S.x = c.ax - o.gap - w;
    if (slide(true, h + o.spacing, bounds, o)) consider(c, 'left', o);
  }
  return S.bestSide !== 'none';
}

/** The free stage corner nearest the anchor (compact size); avoidCar false ignores the car. */
function tryCorners(c: PlaceCard, avoidCar: boolean, bounds: Rect, o: PlaceOptions): boolean {
  S.bestCost = Infinity;
  S.bestSide = 'none';
  S.useCar = avoidCar && S.hasCar;
  for (let k = 0; k < 4; k++) {
    CAND.x0 = k & 1 ? bounds.x1 - c.wCompact : bounds.x0;
    CAND.y0 = k & 2 ? bounds.y1 - c.hCompact : bounds.y0;
    CAND.x1 = CAND.x0 + c.wCompact;
    CAND.y1 = CAND.y0 + c.hCompact;
    if (!free(bounds, o)) continue;
    let cost = k;
    if (c.anchorOn) {
      const dx = Math.min(Math.max(c.ax, CAND.x0), CAND.x1) - c.ax;
      const dy = Math.min(Math.max(c.ay, CAND.y0), CAND.y1) - c.ay;
      cost = Math.sqrt(dx * dx + dy * dy);
    }
    if (cost < S.bestCost) {
      S.bestCost = cost;
      S.bestSide = 'corner';
      BEST.x0 = CAND.x0;
      BEST.y0 = CAND.y0;
      BEST.x1 = CAND.x1;
      BEST.y1 = CAND.y1;
    }
  }
  return S.bestSide !== 'none';
}

function accept(c: PlaceCard, compact: boolean): void {
  c.shown = true;
  c.compact = compact;
  c.side = S.bestSide;
  c.x = BEST.x0;
  c.y = BEST.y0;
  c.w = BEST.x1 - BEST.x0;
  c.h = BEST.y1 - BEST.y0;
  if (c.anchorOn) {
    c.lx = Math.min(Math.max(c.ax, BEST.x0), BEST.x1);
    c.ly = Math.min(Math.max(c.ay, BEST.y0), BEST.y1);
  } else {
    c.lx = NaN;
    c.ly = NaN;
  }
  const p = PLACED[S.placedN++]!;
  p.x0 = BEST.x0;
  p.y0 = BEST.y0;
  p.x1 = BEST.x1;
  p.y1 = BEST.y1;
}

/** Place cards[0..n) in priority order (ties: lower index first); writes every card's `out` fields. */
export function placeCards(cards: readonly PlaceCard[], n: number, car: Rect | null, bounds: Rect, o: PlaceOptions = PLACE_DEFAULTS): void {
  const count = Math.min(n, MAX);
  for (let i = 0; i < count; i++) {
    let j = i;
    while (j > 0 && cards[ORDER[j - 1]!]!.prio < cards[i]!.prio) {
      ORDER[j] = ORDER[j - 1]!;
      j--;
    }
    ORDER[j] = i;
  }
  S.placedN = 0;
  S.hasCar = !!car && car.x1 - car.x0 > 2 && car.y1 - car.y0 > 2;
  if (S.hasCar && car) {
    CAR.x0 = car.x0;
    CAR.y0 = car.y0;
    CAR.x1 = car.x1;
    CAR.y1 = car.y1;
    PAD.x0 = car.x0 - o.gap * 0.5;
    PAD.y0 = car.y0 - o.gap * 0.5;
    PAD.x1 = car.x1 + o.gap * 0.5;
    PAD.y1 = car.y1 + o.gap * 0.5;
  }
  // the car's share of the stage, inline (labelLayout.carShare returns a double: a call could box it)
  let closeUp = !S.hasCar;
  if (S.hasCar) {
    const cw = Math.max(0, Math.min(CAR.x1, bounds.x1) - Math.max(CAR.x0, bounds.x0));
    const ch = Math.max(0, Math.min(CAR.y1, bounds.y1) - Math.max(CAR.y0, bounds.y0));
    closeUp = (cw * ch) / Math.max(1, (bounds.x1 - bounds.x0) * (bounds.y1 - bounds.y0)) >= CLOSE_UP_SHARE;
  }
  let shown = 0;
  for (let k = 0; k < count; k++) {
    const c = cards[ORDER[k]!]!;
    c.shown = false;
    c.compact = false;
    c.side = 'none';
    c.x = NaN;
    c.y = NaN;
    c.lx = NaN;
    c.ly = NaN;
    if (shown >= o.cap) continue;
    if (!c.anchorOn && c.kind !== 'dial') continue;
    if (closeUp) {
      if (c.kind !== 'dial' && shown >= 1) continue;
      if (tryCorners(c, true, bounds, o) || (c.kind === 'dial' && tryCorners(c, false, bounds, o))) {
        accept(c, true);
        shown++;
      }
      continue;
    }
    if (c.anchorOn && trySides(c, false, bounds, o)) accept(c, false);
    else if (c.anchorOn && trySides(c, true, bounds, o)) accept(c, true);
    else if (c.kind === 'dial' && (tryCorners(c, true, bounds, o) || tryCorners(c, false, bounds, o))) accept(c, true);
    else continue;
    shown++;
  }
  for (let i = count; i < n; i++) cards[i]!.shown = false;
}
