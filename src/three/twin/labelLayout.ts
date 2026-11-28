/**
 * Callout layout for the stage's sensor labels (spec §4.7): every label is placed OUTSIDE the projected car
 * silhouette (its screen rectangle), inside the stage region inset by 12 px, without overlapping another label
 * or an obstacle (the camera chip, the road-feature tag); a thin leader joins it to its hotspot.
 *
 * Greedy and deterministic: labels go in priority order; each tries the four sides of the car (columns
 * left/right at the anchor's height, rows above/below at the anchor's x), sliding along the free axis to
 * dodge what is already placed, and keeps the candidate with the shortest leader. The side a label used last
 * frame gets a bonus, so labels do not flip sides while the car moves.
 *
 * No fit, no label: a label with no free candidate (or whose leader would exceed `maxLeader`) is not drawn
 * (side 'none'); it stays listed in the alarm list and the channel-health table. Close-ups (the car covers
 * ≥ 60 % of the stage) use closeUpLabel() instead: only the selected label, in the nearest stage corner.
 * Pure: no DOM, no three.
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export type Side = 'left' | 'right' | 'top' | 'bottom' | 'corner' | 'none';

export interface LabelIn {
  key: string;
  /** hotspot (anchor) position, css px */
  ax: number;
  ay: number;
  /** label size, css px */
  w: number;
  h: number;
  /** higher = placed first (selected > alarm > pending > …) */
  prio: number;
}

export interface LabelOut {
  key: string;
  /** top-left corner of the label, css px (NaN when side is 'none') */
  x: number;
  y: number;
  side: Side;
  /** leader: from the anchor (ax, ay) to this point on the label's edge */
  lx: number;
  ly: number;
}

export interface LayoutOptions {
  /** gap between the car rectangle and a label */
  gap?: number;
  /** spacing between stacked labels */
  spacing?: number;
  /** bonus (px of leader length) for keeping last frame's side */
  stickiness?: number;
  /** longest allowed leader, anchor to label edge (px); a label that needs more is not drawn */
  maxLeader?: number;
}

/** The car covers at least this share of the stage: a close-up (spec §4.7 rule 6). */
export const CLOSE_UP_SHARE = 0.6;

export const overlaps = (a: Rect, b: Rect, pad = 0) => a.x0 < b.x1 + pad && b.x0 < a.x1 + pad && a.y0 < b.y1 + pad && b.y0 < a.y1 + pad;

/** Nearest point of rect r to (x, y). */
function nearest(r: Rect, x: number, y: number): [number, number] {
  return [Math.min(Math.max(x, r.x0), r.x1), Math.min(Math.max(y, r.y0), r.y1)];
}

const within = (r: Rect, b: Rect) => r.x0 >= b.x0 - 0.5 && r.x1 <= b.x1 + 0.5 && r.y0 >= b.y0 - 0.5 && r.y1 <= b.y1 + 0.5;

/** Share of the stage covered by the car's rectangle (clipped to the stage); 1 when there is no rectangle. */
export function carShare(car: Rect | null, stage: Rect): number {
  if (!car) return 1;
  const w = Math.max(0, Math.min(car.x1, stage.x1) - Math.max(car.x0, stage.x0));
  const h = Math.max(0, Math.min(car.y1, stage.y1) - Math.max(car.y0, stage.y0));
  const area = Math.max(1, (stage.x1 - stage.x0) * (stage.y1 - stage.y0));
  return (w * h) / area;
}

interface Candidate {
  r: Rect;
  side: Side;
  slide: number;
}

/**
 * First free slot when sliding a w×h box from (x, y) along `axis` in steps of `step` (0, +1, −1, +2, …),
 * kept inside `bounds`; null when every slot is taken.
 */
function slide(x: number, y: number, w: number, h: number, axis: 'x' | 'y', step: number, bounds: Rect, ok: (r: Rect) => boolean): { r: Rect; d: number } | null {
  const lo = axis === 'y' ? bounds.y0 : bounds.x0;
  const hi = axis === 'y' ? bounds.y1 - h : bounds.x1 - w;
  if (hi < lo) return null;
  const start = Math.min(Math.max(axis === 'y' ? y : x, lo), hi);
  const steps = Math.ceil((hi - lo) / step) + 1;
  for (let k = 0; k <= 2 * steps; k++) {
    const d = (k % 2 === 1 ? 1 : -1) * Math.ceil(k / 2) * step;
    const v = start + d;
    if (v < lo - 0.01 || v > hi + 0.01) continue;
    const r: Rect = axis === 'y' ? { x0: x, y0: v, x1: x + w, y1: v + h } : { x0: v, y0: y, x1: v + w, y1: y + h };
    if (ok(r)) return { r, d: Math.abs(v - (axis === 'y' ? y : x)) };
  }
  return null;
}

const NONE = (key: string): LabelOut => ({ key, x: Number.NaN, y: Number.NaN, side: 'none', lx: Number.NaN, ly: Number.NaN });

export function layoutLabels(
  labels: readonly LabelIn[],
  car: Rect | null,
  bounds: Rect,
  obstacles: readonly Rect[] = [],
  prevSide: ReadonlyMap<string, Side> = new Map(),
  opts: LayoutOptions = {},
): LabelOut[] {
  const gap = opts.gap ?? 10;
  const spacing = opts.spacing ?? 4;
  const sticky = opts.stickiness ?? 36;
  const maxLeader = opts.maxLeader ?? Infinity;
  const order = labels.map((_, i) => i).sort((a, b) => labels[b]!.prio - labels[a]!.prio || labels[a]!.ay - labels[b]!.ay || a - b);
  const placed: Rect[] = [...obstacles];
  const out: LabelOut[] = new Array<LabelOut>(labels.length);
  const carBox = car && car.x1 - car.x0 > 2 && car.y1 - car.y0 > 2 ? car : null;
  const clearOfLabels = (r: Rect) => !placed.some((p) => overlaps(r, p, spacing * 0.5));
  const outsideCar = (r: Rect) => within(r, bounds) && (!carBox || !overlaps(r, carBox, gap * 0.5)) && clearOfLabels(r);

  for (const i of order) {
    const l = labels[i]!;
    let best: Candidate | null = null;
    let bestCost = Infinity;
    const tries: [Side, number, number, 'x' | 'y', number][] = carBox
      ? [
          ['left', carBox.x0 - gap - l.w, l.ay - l.h / 2, 'y', l.h + spacing],
          ['right', carBox.x1 + gap, l.ay - l.h / 2, 'y', l.h + spacing],
          ['top', l.ax - l.w / 2, carBox.y0 - gap - l.h, 'x', 12],
          ['bottom', l.ax - l.w / 2, carBox.y1 + gap, 'x', 12],
        ]
      : // no car on screen: beside the hotspot itself
        [
          ['right', l.ax + gap, l.ay - l.h / 2, 'y', l.h + spacing],
          ['left', l.ax - gap - l.w, l.ay - l.h / 2, 'y', l.h + spacing],
        ];
    for (const [side, x, y, axis, step] of tries) {
      const s = slide(x, y, l.w, l.h, axis, step, bounds, outsideCar);
      if (!s) continue;
      const [nx, ny] = nearest(s.r, l.ax, l.ay);
      const len = Math.hypot(nx - l.ax, ny - l.ay);
      if (len > maxLeader) continue;
      const cost = len + s.d * 0.15 - (prevSide.get(l.key) === side ? sticky : 0);
      if (cost < bestCost) {
        bestCost = cost;
        best = { r: s.r, side, slide: s.d };
      }
    }
    if (!best) {
      out[i] = NONE(l.key);
      continue;
    }
    placed.push(best.r);
    const [lx, ly] = nearest(best.r, l.ax, l.ay);
    out[i] = { key: l.key, x: best.r.x0, y: best.r.y0, side: best.side, lx, ly };
  }
  return out;
}

/**
 * Close-up (the car fills the stage): the selected label goes to the stage corner nearest its hotspot that is
 * free of obstacles, with a leader; null when no corner is free.
 */
export function closeUpLabel(l: LabelIn, bounds: Rect, obstacles: readonly Rect[] = []): LabelOut | null {
  const corners: Rect[] = [
    { x0: bounds.x0, y0: bounds.y0, x1: bounds.x0 + l.w, y1: bounds.y0 + l.h },
    { x0: bounds.x1 - l.w, y0: bounds.y0, x1: bounds.x1, y1: bounds.y0 + l.h },
    { x0: bounds.x0, y0: bounds.y1 - l.h, x1: bounds.x0 + l.w, y1: bounds.y1 },
    { x0: bounds.x1 - l.w, y0: bounds.y1 - l.h, x1: bounds.x1, y1: bounds.y1 },
  ];
  let best: Rect | null = null;
  let bestD = Infinity;
  for (const c of corners) {
    if (!within(c, bounds)) continue;
    // a corner taken by an obstacle (the camera chip) slides along the edge, below or above it
    let r: Rect | null = c;
    for (const o of obstacles)
      if (r && overlaps(r, o, 4)) {
        const down: Rect = { ...r, y0: o.y1 + 8, y1: o.y1 + 8 + l.h };
        const up: Rect = { ...r, y0: o.y0 - 8 - l.h, y1: o.y0 - 8 };
        r = c.y0 <= bounds.y0 + 0.5 ? (within(down, bounds) ? down : null) : within(up, bounds) ? up : null;
      }
    if (!r || obstacles.some((o) => overlaps(r!, o, 4))) continue;
    const [nx, ny] = nearest(r, l.ax, l.ay);
    const d = Math.hypot(nx - l.ax, ny - l.ay);
    if (d < bestD) {
      bestD = d;
      best = r;
    }
  }
  if (!best) return null;
  const [lx, ly] = nearest(best, l.ax, l.ay);
  return { key: l.key, x: best.x0, y: best.y0, side: 'corner', lx, ly };
}
