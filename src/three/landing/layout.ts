/**
 * Screen-space layout for the landing stage, in CSS px. Pure functions, unit-tested.
 *
 * Safe-area framing: the car's screen region is the shot's preferred region carved around every text
 * block of the section (copy column, legend, card track) and the site header, so the car is never framed
 * behind body text — on desktop it ends up right of the copy, on mobile in the band above or below it.
 * Labels then pick, per frame, the first candidate position that clears cars, text, other labels and the
 * viewport, preferring the one they already hold (so they do not flicker between sides).
 */
import type { Rect } from '@/pages/landing/story';

export type { Rect };

export const rect = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x0, y0, x1, y1 });

/** Text is never framed closer than this to the car's region (px). */
export const GUTTER = 20;
/**
 * Stage-region contract (UI spec §4.4): the subject is framed STAGE_INSET px inside its section's stage slot,
 * and every label (pins, callout, tags) stays LABEL_INSET px inside it.
 */
export const STAGE_INSET = 16;
export const LABEL_INSET = 8;

/** `r` shrunk by `d` px on every side, with `top` / `bottom` px more taken off (e.g. room for car tags). */
export function inset(r: Rect, d: number, top = 0, bottom = 0): Rect {
  return { x0: r.x0 + d, y0: r.y0 + d + top, x1: r.x1 - d, y1: r.y1 - d - bottom };
}
/** Room kept above the cars for their tags in the twin story (px). */
export const TAG_ROOM = 38;
/** The model car shows only with at least this much clear screen to the solid car (px): fades in across. */
export const GATE_CLEAR = [10, 24] as const;

export function intersects(a: Rect, b: Rect, margin = 0): boolean {
  return a.x0 < b.x1 + margin && b.x0 < a.x1 + margin && a.y0 < b.y1 + margin && b.y0 < a.y1 + margin;
}

/** Signed gap between two rects (px): > 0 means separated by that much along the clearer axis. */
export function gap(a: Rect, b: Rect): number {
  return Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1);
}

const area = (r: Rect) => Math.max(0, r.x1 - r.x0) * Math.max(0, r.y1 - r.y0);

/**
 * Shrink `region` until no obstacle (inflated by `gutter`) intersects it: for each obstacle, cut away the
 * side (left / right / top / bottom of the obstacle) that keeps the most area.
 */
export function carve(region: Rect, obstacles: readonly Rect[], gutter: number): Rect {
  let r = { ...region };
  for (const o of obstacles) {
    if (!intersects(r, o, gutter)) continue;
    const cuts = [
      { ...r, x0: Math.max(r.x0, o.x1 + gutter) },
      { ...r, x1: Math.min(r.x1, o.x0 - gutter) },
      { ...r, y0: Math.max(r.y0, o.y1 + gutter) },
      { ...r, y1: Math.min(r.y1, o.y0 - gutter) },
    ];
    let best = r;
    let bestA = -1;
    for (const c of cuts) {
      const a = c.x1 > c.x0 && c.y1 > c.y0 ? area(c) : -1;
      if (a > bestA) {
        bestA = a;
        best = c;
      }
    }
    if (bestA <= 0) return r; // nothing sensible left: keep what we had rather than framing into nothing
    r = best;
  }
  return r;
}

/**
 * The car's screen region (px): the shot's preferred region `pref`, inside the viewport and below the
 * header (`top`, plus `room` for tags above the cars), carved around the section's text.
 * `scale` maps obstacle rects measured at another viewport size onto this one.
 */
export function safeRegion(
  pref: Rect,
  w: number,
  h: number,
  top: number,
  room: number,
  obstacles: readonly Rect[],
  gutter: number,
  scale: { x: number; y: number } = { x: 1, y: 1 },
): Rect {
  const region = rect(Math.max(pref.x0, 12), Math.max(pref.y0, top + 8 + room), Math.min(pref.x1, w - 12), Math.min(pref.y1, h - 12));
  const obs = scale.x === 1 && scale.y === 1 ? obstacles : obstacles.map((o) => rect(o.x0 * scale.x, o.y0 * scale.y, o.x1 * scale.x, o.y1 * scale.y));
  return carve(region, obs, gutter);
}

/** px → NDC for a viewport (y up). */
export function toNdc(r: Rect, w: number, h: number): Rect {
  return { x0: (r.x0 / w) * 2 - 1, x1: (r.x1 / w) * 2 - 1, y0: 1 - (r.y1 / h) * 2, y1: 1 - (r.y0 / h) * 2 };
}

/** NDC → px. */
export function toPx(r: Rect, w: number, h: number): Rect {
  return { x0: ((r.x0 + 1) / 2) * w, x1: ((r.x1 + 1) / 2) * w, y0: ((1 - r.y1) / 2) * h, y1: ((1 - r.y0) / 2) * h };
}

/** Candidate spots for a label around its car's box, in order of preference. */
const SPOTS = ['above', 'below', 'aboveRight', 'aboveLeft', 'right', 'left'] as const;
export type Spot = (typeof SPOTS)[number] | 'none';

/** px between a car and its label; the tight value is tried when nothing fits at the comfortable one. */
const LIFTS = [10, 5] as const; // the tight one still clears the 4 px avoidance margin to its own car

/** Writes the label box for `spot` into `o` (no allocation: called many times per frame). */
function spotRect(spot: Spot, car: Rect, w: number, h: number, lift: number, o: Rect): Rect {
  const cx = (car.x0 + car.x1) / 2;
  const cy = (car.y0 + car.y1) / 2;
  let x0 = 0;
  let y0 = 0;
  switch (spot) {
    case 'above':
      x0 = cx - w / 2;
      y0 = car.y0 - lift - h;
      break;
    case 'below':
      x0 = cx - w / 2;
      y0 = car.y1 + lift;
      break;
    case 'aboveRight':
      x0 = car.x1 - w;
      y0 = car.y0 - lift - h;
      break;
    case 'aboveLeft':
      x0 = car.x0;
      y0 = car.y0 - lift - h;
      break;
    case 'right':
      x0 = car.x1 + lift;
      y0 = cy - h / 2;
      break;
    case 'left':
      x0 = car.x0 - lift - w;
      y0 = cy - h / 2;
      break;
  }
  o.x0 = x0;
  o.y0 = y0;
  o.x1 = x0 + w;
  o.y1 = y0 + h;
  return o;
}

const scratch = rect(0, 0, 0, 0);

const inside = (r: Rect, b: Rect) => r.x0 >= b.x0 && r.y0 >= b.y0 && r.x1 <= b.x1 && r.y1 <= b.y1;

/**
 * Place a `w` × `h` label next to `car`, clear of `avoid` (other cars, text, labels) and within `bounds`.
 * Keeps `prev` while it fits at any lift (hysteresis), then tries every spot at the comfortable lift, then
 * at the tight one; returns 'none' when nothing fits — then hide the label rather than overlap anything.
 */
export function placeLabel(car: Rect, w: number, h: number, avoid: readonly Rect[], bounds: Rect, prev: Spot, out: Rect): Spot {
  if (prev !== 'none') for (const lift of LIFTS) if (fits(prev, lift, car, w, h, avoid, bounds, out)) return prev;
  for (const lift of LIFTS) for (const s of SPOTS) if (s !== prev && fits(s, lift, car, w, h, avoid, bounds, out)) return s;
  return 'none';
}

function fits(s: Spot, lift: number, car: Rect, w: number, h: number, avoid: readonly Rect[], bounds: Rect, out: Rect): boolean {
  return clear(spotRect(s, car, w, h, lift, scratch), avoid, bounds, out);
}

/** The label collision rule shared by tags and callouts: inside `bounds`, 4 px clear of everything in `avoid`. */
function clear(r: Rect, avoid: readonly Rect[], bounds: Rect, out: Rect): boolean {
  if (!inside(r, bounds)) return false;
  for (const a of avoid) if (intersects(r, a, 4)) return false;
  out.x0 = r.x0;
  out.y0 = r.y0;
  out.x1 = r.x1;
  out.y1 = r.y1;
  return true;
}

/* ------------------------------------------------------------------------------------------------
 * Callouts: a chip off the car, tied to its pin by a leader line
 * ------------------------------------------------------------------------------------------------ */

/** px between the car's box and a callout chip. */
export const CALLOUT_GAP = 14;
/**
 * Longest drawn leader (ring edge to chip, px) for a chip that hugs the car: 240 on desktop, 140 on phones.
 * UI spec §4.7 rule 8 sets 160 / 96 and hides the label past it; the product decision (2026-11-28) is to show
 * the sensor instead, so past the cap the chip docks to the nearest edge of the stage region (placeCallout).
 */
export const LEADER_MAX = 240;
export const LEADER_MAX_NARROW = 140;
/** Half the size of the box a pin keeps free around its centre (ring radius 11 + margin). */
export const PIN_CLEAR = 14;
/** A callout keeps its spot while its leader is at most this much longer than the best one (px): no flicker. */
const CALLOUT_STICK = 90;
/** Step (px) a docked chip slides along the stage edge, away from the pin's projection, to clear obstacles. */
const DOCK_STEP = 24;
/** Room (px) the framing keeps free under the car on callout beats, so a chip can always hug it from below. */
export const CALLOUT_ROOM = 44;

/** Leader rules for a callout. Every field is mutable so the director can reuse one object per frame. */
export interface CalloutRules {
  /** Longest drawn leader for a chip that hugs the car; past it the chip docks to the stage edge. */
  maxLeader: number;
  /** The pin's ring radius: the drawn leader starts this far from the pin's centre. */
  ring: number;
  /** What the leader itself may not cross: text, the other pins, other labels. */
  leaderAvoid: Rect[];
}
const FREE: CalloutRules = { maxLeader: Infinity, ring: 0, leaderAvoid: [] };

/**
 * Candidate spots, each a side of the car's box and an alignment to the pin: above / below (centred on the
 * pin, or starting / ending just past it), right / left (level with the pin, or just above / below it).
 */
const CALLOUT_SPOTS = ['aboveC', 'aboveR', 'aboveL', 'belowC', 'belowR', 'belowL', 'rightC', 'rightU', 'rightD', 'leftC', 'leftU', 'leftD'] as const;
/** Docked to the top / bottom / left / right edge of the bounds (the stage region), nearest the pin. */
const DOCK_SPOTS = ['dockT', 'dockB', 'dockL', 'dockR'] as const;
export type CalloutSpot = (typeof CALLOUT_SPOTS)[number] | (typeof DOCK_SPOTS)[number] | 'none';

function calloutRect(spot: CalloutSpot, px: number, py: number, car: Rect, w: number, h: number, o: Rect): Rect {
  let x0 = 0;
  let y0 = 0;
  const side = spot.slice(0, -1);
  const align = spot.slice(-1);
  if (side === 'above' || side === 'below') {
    x0 = align === 'C' ? px - w / 2 : align === 'R' ? px + 10 : px - 10 - w;
    y0 = side === 'above' ? car.y0 - CALLOUT_GAP - h : car.y1 + CALLOUT_GAP;
  } else {
    x0 = side === 'right' ? car.x1 + CALLOUT_GAP : car.x0 - CALLOUT_GAP - w;
    y0 = align === 'C' ? py - h / 2 : align === 'U' ? py - 8 - h : py + 8;
  }
  o.x0 = x0;
  o.y0 = y0;
  o.x1 = x0 + w;
  o.y1 = y0 + h;
  return o;
}

/** Distance (px) from a point to the nearest point of a rect: the leader's length. */
export function leaderLength(px: number, py: number, r: Rect): number {
  const dx = Math.max(r.x0 - px, 0, px - r.x1);
  const dy = Math.max(r.y0 - py, 0, py - r.y1);
  return Math.hypot(dx, dy);
}

/** Does the segment (x0, y0)–(x1, y1) touch rect `r`? Liang–Barsky clipping; no allocation (runs per frame). */
export function segmentHits(x0: number, y0: number, x1: number, y1: number, r: Rect): boolean {
  const dx = x1 - x0;
  const dy = y1 - y0;
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    const p = i === 0 ? -dx : i === 1 ? dx : i === 2 ? -dy : dy;
    const q = i === 0 ? x0 - r.x0 : i === 1 ? r.x1 - x0 : i === 2 ? y0 - r.y0 : r.y1 - y0;
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) {
      if (t > t1) return false;
      if (t > t0) t0 = t;
    } else {
      if (t < t0) return false;
      if (t < t1) t1 = t;
    }
  }
  return true;
}

/**
 * The drawn leader for a chip at `r`: from the pin's ring edge (`ring` px out from (px, py)) to the chip's
 * nearest point. Its length, or Infinity when it crosses anything in `rules.leaderAvoid`.
 */
function drawnLeader(px: number, py: number, r: Rect, rules: CalloutRules): number {
  const qx = Math.min(Math.max(px, r.x0), r.x1);
  const qy = Math.min(Math.max(py, r.y0), r.y1);
  const len = Math.hypot(qx - px, qy - py);
  const ux = len > 0 ? (qx - px) / len : 0;
  const uy = len > 0 ? (qy - py) / len : 0;
  const sx = px + ux * rules.ring;
  const sy = py + uy * rules.ring;
  for (const a of rules.leaderAvoid) if (segmentHits(sx, sy, qx, qy, a)) return Infinity;
  return Math.max(0, len - rules.ring);
}

/**
 * A chip docked to one edge of `bounds`: at the point of that edge nearest the pin, sliding along the edge
 * (DOCK_STEP at a time, alternately away on either side) until it clears `avoid` and its leader clears
 * `rules.leaderAvoid`. Writes the chip into `o` and returns the drawn leader length, or Infinity.
 */
function dockRect(spot: (typeof DOCK_SPOTS)[number], px: number, py: number, w: number, h: number, avoid: readonly Rect[], bounds: Rect, rules: CalloutRules, o: Rect): number {
  const horizontal = spot === 'dockT' || spot === 'dockB';
  const lo = horizontal ? bounds.x0 : bounds.y0;
  const hi = (horizontal ? bounds.x1 - w : bounds.y1 - h);
  if (hi < lo) return Infinity;
  const base = Math.min(Math.max((horizontal ? px - w / 2 : py - h / 2), lo), hi);
  const fixed = spot === 'dockT' ? bounds.y0 : spot === 'dockB' ? bounds.y1 - h : spot === 'dockL' ? bounds.x0 : bounds.x1 - w;
  const steps = Math.ceil((hi - lo) / DOCK_STEP) + 1;
  for (let k = 0; k <= 2 * steps; k++) {
    // 0, +1, −1, +2, −2 … steps from the pin's projection, clamped to the edge (so both ends are tried)
    const a = Math.min(Math.max(base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * DOCK_STEP, lo), hi);
    scratchDock.x0 = horizontal ? a : fixed;
    scratchDock.y0 = horizontal ? fixed : a;
    scratchDock.x1 = scratchDock.x0 + w;
    scratchDock.y1 = scratchDock.y0 + h;
    if (!clear(scratchDock, avoid, bounds, o)) continue;
    const len = drawnLeader(px, py, o, rules);
    if (len < Infinity) return len;
  }
  return Infinity;
}

const cand = rect(0, 0, 0, 0);
const best = rect(0, 0, 0, 0);
const scratchDock = rect(0, 0, 0, 0);

/**
 * Writes spot `s`'s chip into `o` and returns its drawn leader length, or Infinity when the spot is not allowed
 * (a hugging spot's drawn leader must be within `rules.maxLeader`; a docked one only has to be clear).
 */
function evalSpot(s: CalloutSpot, px: number, py: number, w: number, h: number, car: Rect, avoid: readonly Rect[], bounds: Rect, rules: CalloutRules, o: Rect): number {
  if (s === 'none') return Infinity;
  if (s === 'dockT' || s === 'dockB' || s === 'dockL' || s === 'dockR') return dockRect(s, px, py, w, h, avoid, bounds, rules, o);
  if (!clear(calloutRect(s, px, py, car, w, h, o), avoid, bounds, o)) return Infinity;
  const len = drawnLeader(px, py, o, rules);
  return len <= rules.maxLeader ? len : Infinity;
}

/**
 * Place a `w` × `h` callout chip for the pin at (`px`, `py`) on a car whose screen box is `car`, never on the
 * car or anything in `avoid` (cars, text, pins, labels; 4 px clear) and always inside `bounds` (the stage
 * region). First choice: a spot hugging the car from outside whose drawn leader is at most `rules.maxLeader`
 * and crosses nothing in `rules.leaderAvoid`; the shortest wins. Otherwise the chip docks to the stage edge
 * nearest the pin, with a straight leader that still crosses nothing. The previous spot is kept while it is
 * allowed and its leader is not much longer than the best one (hysteresis). 'none' only when even docking
 * would overlap something: then hide the chip.
 */
export function placeCallout(
  px: number,
  py: number,
  w: number,
  h: number,
  car: Rect,
  avoid: readonly Rect[],
  bounds: Rect,
  prev: CalloutSpot,
  out: Rect,
  rules: CalloutRules = FREE,
): CalloutSpot {
  let pick: CalloutSpot = 'none';
  let pickLen = Infinity;
  // hug the car first; dock to the stage edge only when no hugging spot is allowed
  for (let pass = 0; pass < 2 && pick === 'none'; pass++) {
    const spots: readonly CalloutSpot[] = pass === 0 ? CALLOUT_SPOTS : DOCK_SPOTS;
    for (const s of spots) {
      const len = evalSpot(s, px, py, w, h, car, avoid, bounds, rules, cand);
      if (len < pickLen) {
        pick = s;
        pickLen = len;
        best.x0 = cand.x0;
        best.y0 = cand.y0;
        best.x1 = cand.x1;
        best.y1 = cand.y1;
      }
    }
  }
  if (pick === 'none') return 'none';
  if (prev !== 'none' && prev !== pick) {
    const len = evalSpot(prev, px, py, w, h, car, avoid, bounds, rules, cand);
    if (len <= pickLen + CALLOUT_STICK) {
      out.x0 = cand.x0;
      out.y0 = cand.y0;
      out.x1 = cand.x1;
      out.y1 = cand.y1;
      return prev;
    }
  }
  out.x0 = best.x0;
  out.y0 = best.y0;
  out.x1 = best.x1;
  out.y1 = best.y1;
  return pick;
}
