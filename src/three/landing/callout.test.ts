import { describe, expect, it } from 'vitest';
import {
  CALLOUT_GAP,
  LABEL_INSET,
  LEADER_MAX,
  LEADER_MAX_NARROW,
  PIN_CLEAR,
  inset,
  intersects,
  leaderLength,
  placeCallout,
  rect,
  segmentHits,
  type CalloutRules,
  type CalloutSpot,
  type Rect,
} from './layout';

/**
 * Callout chips: never on the car (any car), never on another pin, never on text, always inside the section's
 * stage region (inset 8 px, UI spec §4.7) — with the shortest leader available, and no flip-flopping between
 * spots while the camera drifts.
 */
const W = 1440;
const H = 900;
/** The 1440 × 900 stage slot of the 5 / 7 region grid (copy column 56–589, gutter 48, header 56, bottom 40). */
const STAGE = rect(637, 56, W - 56, H - 40);
const inStage = inset(STAGE, LABEL_INSET);
/** The collision rule itself is layout-agnostic: these cases use the whole viewport below the header. */
const bounds = rect(8, 62, W - 8, H - 8);
const car = rect(760, 300, 1340, 560);
const pinBox = (x: number, y: number) => rect(x - PIN_CLEAR, y - PIN_CLEAR, x + PIN_CLEAR, y + PIN_CLEAR);
const CHIP = { w: 180, h: 30 };

function place(px: number, py: number, avoid: Rect[], prev: CalloutSpot = 'none', within: Rect = bounds) {
  const out = rect(0, 0, 0, 0);
  const spot = placeCallout(px, py, CHIP.w, CHIP.h, car, [car, ...avoid], within, prev, out);
  return { spot, out };
}

describe('callout placement', () => {
  it('puts the chip off the car, on the side nearest its pin', () => {
    // a pin low on the car (a wheel): the chip goes below; a pin high up (the roof): above
    const low = place(900, 540, []);
    expect(low.spot.startsWith('below')).toBe(true);
    expect(intersects(low.out, car)).toBe(false);
    expect(low.out.y0).toBeGreaterThanOrEqual(car.y1 + CALLOUT_GAP - 0.01);
    const high = place(1000, 320, []);
    expect(high.spot.startsWith('above')).toBe(true);
    expect(intersects(high.out, car)).toBe(false);
    // the leader is short: about the gap plus the pin's distance to that edge of the car
    expect(leaderLength(1000, 320, high.out)).toBeLessThan(320 - car.y0 + CALLOUT_GAP + 1);
    for (const c of [low, high]) expect(leaderLength(c === low ? 900 : 1000, c === low ? 540 : 320, c.out)).toBeLessThanOrEqual(LEADER_MAX);
  });

  it('stays inside the stage region: a chip that cannot fit there is not drawn', () => {
    // a car filling the stage leaves no room around it inside the region: no chip, rather than one on the copy
    const big = rect(STAGE.x0 + 4, STAGE.y0 + 30, STAGE.x1 - 4, STAGE.y1 - 30);
    const out = rect(0, 0, 0, 0);
    expect(placeCallout(1000, 400, CHIP.w, CHIP.h, big, [big], inStage, 'none', out)).toBe('none');
    // with room, every placement lies inside the stage
    for (const [px, py] of [
      [800, 320],
      [1300, 540],
      [1000, 430],
    ] as const) {
      const { spot, out: o } = place(px, py, [], 'none', inStage);
      expect(spot).not.toBe('none');
      expect(o.x0).toBeGreaterThanOrEqual(STAGE.x0);
      expect(o.x1).toBeLessThanOrEqual(STAGE.x1);
      expect(o.y0).toBeGreaterThanOrEqual(STAGE.y0);
      expect(o.y1).toBeLessThanOrEqual(STAGE.y1);
    }
  });

  it('clears text, other cars and other pins, and stays in the viewport', () => {
    const text = rect(700, 180, 1440, 290); // copy right above the car
    const twin = rect(560, 560, 760, 700); // a second car down-left
    const pins = [pinBox(980, 300), pinBox(1100, 560)];
    for (const [px, py] of [
      [980, 300],
      [1100, 560],
      [770, 420],
      [1330, 420],
    ] as const) {
      const { spot, out } = place(px, py, [text, twin, ...pins]);
      expect(spot).not.toBe('none');
      for (const r of [car, text, twin, ...pins]) expect(intersects(out, r)).toBe(false);
      expect(out.x0).toBeGreaterThanOrEqual(bounds.x0);
      expect(out.x1).toBeLessThanOrEqual(bounds.x1);
      expect(out.y0).toBeGreaterThanOrEqual(bounds.y0);
      expect(out.y1).toBeLessThanOrEqual(bounds.y1);
    }
  });

  it('keeps its spot while the pin drifts (hysteresis), and gives up only when nothing fits', () => {
    let prev: CalloutSpot = 'none';
    const seen = new Set<CalloutSpot>();
    for (let k = 0; k <= 40; k++) {
      // a slow orbit drift moves the pin across the car's middle band
      const { spot } = place(900 + 6 * k, 420 + 3 * Math.sin(k / 4), [], prev);
      seen.add(spot);
      prev = spot;
    }
    expect(seen.size).toBe(1);
    // boxed in: car fills the viewport → no chip rather than a chip on the car
    const out = rect(0, 0, 0, 0);
    expect(placeCallout(700, 400, CHIP.w, CHIP.h, rect(0, 40, W, H), [rect(0, 40, W, H)], bounds, 'none', out)).toBe('none');
  });
});

/**
 * The leader rules (product decision 2026-11-28: show the sensor rather than hide it). A chip hugging the car
 * may have a drawn leader up to LEADER_MAX (240 px; 140 on phones) when the leader crosses no text and no
 * other pin; past that it docks to the stage edge nearest the pin with a straight leader. It is hidden only
 * when even a docked chip would overlap something.
 */
describe('callout leader rules', () => {
  const RING = 11;
  const rules = (leaderAvoid: Rect[] = [], maxLeader = LEADER_MAX): CalloutRules => ({ maxLeader, ring: RING, leaderAvoid });
  /** The drawn leader of a chip at `o` for the pin (px, py): ring edge to the chip's nearest point. */
  const drawn = (px: number, py: number, o: Rect) => {
    const qx = Math.min(Math.max(px, o.x0), o.x1);
    const qy = Math.min(Math.max(py, o.y0), o.y1);
    const len = Math.hypot(qx - px, qy - py);
    return { len: len - RING, sx: px + ((qx - px) / len) * RING, sy: py + ((qy - py) / len) * RING, qx, qy };
  };
  const placeIn = (px: number, py: number, home: Rect, avoid: Rect[], r: CalloutRules, prev: CalloutSpot = 'none') => {
    const out = rect(0, 0, 0, 0);
    const spot = placeCallout(px, py, CHIP.w, CHIP.h, home, [home, ...avoid], inStage, prev, out, r);
    return { spot, out };
  };

  it('detects segment–rect crossings', () => {
    const box = rect(100, 100, 200, 200);
    expect(segmentHits(50, 150, 250, 150, box)).toBe(true); // straight through
    expect(segmentHits(50, 50, 250, 250, box)).toBe(true); // diagonal through
    expect(segmentHits(50, 50, 90, 250, box)).toBe(false); // passes left of it
    expect(segmentHits(150, 150, 160, 160, box)).toBe(true); // inside
    expect(segmentHits(210, 50, 210, 250, box)).toBe(false); // parallel, outside
  });

  it('hugs the car when the drawn leader fits the cap (240 px desktop, 140 px phone)', () => {
    expect(LEADER_MAX).toBe(240);
    expect(LEADER_MAX_NARROW).toBe(140);
    // a 300 px-tall car with a pin in its middle: 150 + 14 − 11 = 153 px, within the desktop cap
    const tall = rect(760, 260, 1300, 560);
    const { spot, out } = placeIn(1000, 410, tall, [], rules());
    expect(spot).not.toBe('none');
    expect(spot.startsWith('dock')).toBe(false);
    expect(drawn(1000, 410, out).len).toBeLessThanOrEqual(LEADER_MAX);
    expect(intersects(out, tall)).toBe(false);
    // the phone cap is tighter: the same geometry must dock instead
    const phone = placeIn(1000, 410, tall, [], rules([], 100));
    expect(phone.spot.startsWith('dock')).toBe(true);
  });

  it('docks to the stage edge nearest the pin instead of hiding when no hugging leader fits', () => {
    // high three-quarter shot: the car's box fills most of the stage, the pin sits mid-body (~300 px from any side)
    const huge = rect(700, 140, 1320, 760);
    const px = 1000;
    const py = 450;
    const { spot, out } = placeIn(px, py, huge, [], rules());
    expect(spot).toBe('dockT'); // the top edge is the nearest
    expect(out.y0).toBe(inStage.y0);
    // inside the stage region, clear of the car
    for (const k of ['x0', 'y0'] as const) expect(out[k]).toBeGreaterThanOrEqual(inStage[k]);
    for (const k of ['x1', 'y1'] as const) expect(out[k]).toBeLessThanOrEqual(inStage[k]);
    expect(intersects(out, huge, 4)).toBe(false);
    // the straight leader goes to the chip's nearest point
    const d = drawn(px, py, out);
    expect(d.len).toBeGreaterThan(LEADER_MAX);
    expect(d.qx).toBeCloseTo(px, 0);
  });

  it('never lets the leader cross text or another pin', () => {
    // another pin sits right above the pin, in the path of the shortest hugging leader (straight up)
    const home = rect(760, 300, 1340, 560);
    const other = rect(1000 - PIN_CLEAR, 330 - PIN_CLEAR, 1000 + PIN_CLEAR, 330 + PIN_CLEAR);
    const text = rect(637, 900, 1384, 950); // (text never sits in the stage; kept in the set regardless)
    const r = rules([other, text]);
    const { spot, out } = placeIn(1000, 380, home, [other], r);
    expect(spot).not.toBe('none');
    const d = drawn(1000, 380, out);
    for (const a of r.leaderAvoid) expect(segmentHits(d.sx, d.sy, d.qx, d.qy, a)).toBe(false);
    expect(intersects(out, other)).toBe(false);
  });

  it('never draws a hugging leader past the cap, and prefers hugging whenever it fits', () => {
    // the only hugging spot here is below the car (no room above or beside it inside the stage)
    const home = rect(700, 100, 1320, 700);
    const r = rules();
    // drawn leader 227 + 14 − 11 = 230 px: inside the cap → it hugs, with a straight vertical leader
    const near = placeIn(1010, 700 - 227, home, [], r);
    expect(near.spot).toBe('belowC');
    expect(drawn(1010, 700 - 227, near.out).len).toBeLessThanOrEqual(LEADER_MAX);
    // 241 + 14 − 11 = 244 px: past the cap → it docks instead, even if it was hugging before (the cap is hard)
    const far = placeIn(1010, 700 - 241, home, [], r);
    expect(far.spot.startsWith('dock')).toBe(true);
    const was = placeIn(1010, 700 - 241, home, [], r, 'belowC');
    expect(was.spot.startsWith('dock')).toBe(true);
  });

  it('keeps a docked chip steady while the pin drifts (no hug ↔ dock flicker)', () => {
    const huge = rect(700, 140, 1320, 760);
    let prev: CalloutSpot = 'none';
    const seen = new Set<CalloutSpot>();
    for (let k = 0; k <= 30; k++) {
      const { spot } = placeIn(990 + 2 * k, 450 + Math.sin(k / 3) * 4, huge, [], rules(), prev);
      seen.add(spot);
      prev = spot;
    }
    expect(seen.size).toBe(1);
  });
});
