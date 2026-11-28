/**
 * Camera shots for the landing stage, in the car frame (+Z forward, +X left, +Y up).
 * A shot orbits a target: azimuth from +Z toward +X (90° = left side), elevation, vertical FOV, and
 * `span` — the metres of scene that must fit across the shot's screen region. The director turns span +
 * region into a distance and an off-axis lens shift, so framing holds on any aspect ratio.
 *
 * Each beat owns one shot. The director flies between them on a timer when the beat changes; nothing
 * here depends on the scroll position.
 */
import type { StageSection } from '@/pages/landing/story';

export type RegionId = 'hero' | 'side' | 'failures' | 'pair';
type Quad = [number, number, number, number];
/**
 * Preferred screen region (NDC: x0, x1, y0, y1) for the car, per layout. At run time it is carved around
 * the section's text (layout.ts `carve`), so these only express intent: the right ~55 % on desktop, a band
 * above or below the copy on narrow screens.
 */
export const REGIONS: Record<RegionId, { wide: Quad; narrow: Quad }> = {
  hero: { wide: [-0.02, 0.98, -0.62, 0.42], narrow: [-0.96, 0.96, -0.98, -0.16] },
  side: { wide: [0.02, 0.98, -0.5, 0.5], narrow: [-0.96, 0.96, 0.02, 0.74] },
  failures: { wide: [0.08, 0.98, -0.2, 0.62], narrow: [-0.96, 0.96, -0.02, 0.5] },
  pair: { wide: [-0.1, 0.98, -0.94, 0.94], narrow: [-0.97, 0.97, -0.2, 0.86] },
};

export interface Shot {
  az: number;
  el: number;
  /** Metres of scene across the region's width … */
  span: number;
  /** … and up its height (default: half the width, a car seen from the side). */
  spanH?: number;
  t: [number, number, number];
  fov: number;
  region: RegionId;
}

const shot = (az: number, el: number, span: number, t: [number, number, number], fov = 30, region: RegionId = 'side', spanH?: number): Shot => ({
  az,
  el,
  span,
  spanH,
  t,
  fov,
  region,
});

/** Lateral offset (m, toward −X) of the open-loop model's lane in the Model beat: two lanes over. */
export const MODEL_LANE = 8;
/** Link card: the twin's estimate drives on in the next lane over (m, toward +X) while the frozen car falls back. */
export const LINK_LANE = 5;
/** … and the measured car, frozen, falls up to this far behind it (m). */
export const LINK_LAG = 3.6;

export const HERO_SHOT = shot(36, 4.5, 4.9, [0, 0.66, 0.15], 30, 'hero');
/**
 * Physical · Model · Twin. The Model shot stays low (22°, a long lens) and puts the model two lanes over: the
 * far lane rises clear of the solid car's roofline on screen at every viewport, with the model drifted
 * anywhere in its 0–2 m range (framing.test.ts checks it in screen space) — no top-down, toy-car look.
 */
export const TWIN_SHOTS: readonly Shot[] = [
  shot(90, 5, 5.0, [0, 0.62, 0.05], 28), // side: one solid car in its lane
  shot(86, 22, 6.8, [-MODEL_LANE / 2, 0.7, -0.9], 24, 'pair', 5.6), // both lanes, from a little above
  shot(68, 12, 5.9, [0, 0.62, -0.1], 29), // three-quarter: the twin rides locked on
];

export const SENSOR_OVERVIEW = shot(38, 24, 5.4, [0, 0.55, 0.05], 30);
/** One framing per sensor family, in the order of content.ts SENSORS. */
export const SENSOR_SHOTS: readonly Shot[] = [
  shot(32, 28, 5.0, [0, 0.5, 0.1], 30), // IMU
  shot(58, 22, 5.4, [0, 0.45, 0], 30), // wheel speed ×4
  shot(72, 12, 5.2, [0, 0.45, 0], 30), // TPMS ×4
  shot(24, 26, 4.3, [-0.1, 0.8, 0.45], 31), // steering angle
  shot(-36, 22, 4.8, [-0.1, 0.65, 0.75], 30), // brake pressure
  shot(-62, 28, 5.2, [0, 1.0, -0.4], 30), // GNSS
  shot(16, 9, 4.8, [0, 0.6, 0.9], 30), // radar
  shot(22, 16, 4.4, [0, 1.05, 0.5], 31), // camera
  shot(150, 14, 5.0, [0, 0.6, -0.9], 30), // parking sensors (rear bank pinned)
  shot(40, 50, 5.2, [0, 0.35, 0], 30), // BMS
  shot(68, 9, 5.4, [0, 0.42, 0], 30), // ride height ×4: low side, the four links through the shell
  shot(-38, 32, 3.6, [-0.32, 0.5, 0.85], 31), // pedal sensors in the (right-hand-drive) footwell
  shot(32, 24, 3.9, [0.05, 0.55, 1.3], 31), // drive-unit temperatures: motor and inverter at the front axle
  shot(36, 14, 4.4, [-0.05, 0.32, 0.7], 30), // battery coolant loop: pump, flow meter, cooling plate
  shot(-30, 46, 3.9, [-0.08, 0.36, 0.7], 30), // isolation monitor on the pack
  shot(24, 8, 3.8, [0.3, 0.4, 1.6], 30), // ambient sensor in the front bumper
  shot(42, 30, 3.8, [0.3, 0.68, 1.45], 31), // 12 V battery under the bonnet
];

export const FAILURE_SHOTS: readonly Shot[] = [
  shot(38, 7, 5.0, [0.3, 0.5, 0.5], 30, 'failures'), // wheel-speed dropout at a breaker
  shot(86, 4, 5.4, [0, 0.62, 0], 28, 'failures'), // IMU stuck: side, to read the pitch
  shot(16, 22, 4.6, [0, 0.45, 0.9], 30, 'failures'), // steering bias: front wheels
  shot(44, 34, 5.0, [0, 0.4, 0.05], 30, 'failures'), // thermal: battery through the shell
  // link: from behind, the twin drives on in the next lane while the frozen car drops back toward us
  shot(155, 12, 7.4, [LINK_LANE / 2, 0.62, -1.8], 26, 'failures'),
];

/**
 * Brake (low, nearly side-on: the dive reads against the horizon, the brake lamps just in view) · Reverse
 * (from behind) · Speed breaker (low side: axle by axle).
 */
export const MOTION_SHOTS: readonly Shot[] = [
  shot(112, 3, 5.6, [0, 0.62, -0.2], 26),
  shot(158, 15, 5.2, [0, 0.72, -0.8], 30),
  shot(90, 3, 6.2, [0, 0.55, 0.3], 26),
];

export const CTA_SHOT = shot(-34, 7, 5.3, [0, 0.64, 0.2], 30);

/** The framing of a beat. `motionPhase` picks the motion beat's sub-shot (brake / reverse / breaker). */
export function beatShot(section: StageSection, index: number, motionPhase: number): Shot {
  switch (section) {
    case 'hero':
      return HERO_SHOT;
    case 'twin':
      return TWIN_SHOTS[index] ?? TWIN_SHOTS[0]!;
    case 'sensors':
      return index > 0 ? (SENSOR_SHOTS[index - 1] ?? SENSOR_OVERVIEW) : SENSOR_OVERVIEW;
    case 'failures':
      return FAILURE_SHOTS[index] ?? FAILURE_SHOTS[0]!;
    case 'motion':
      return MOTION_SHOTS[motionPhase] ?? MOTION_SHOTS[0]!;
    case 'cta':
      return CTA_SHOT;
  }
}

/** Resolved, interpolatable camera numbers (the director tweens these). */
export interface CamParams {
  az: number;
  el: number;
  span: number;
  spanH: number;
  tx: number;
  ty: number;
  tz: number;
  fov: number;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

export const CAM_KEYS = ['az', 'el', 'span', 'spanH', 'tx', 'ty', 'tz', 'fov', 'x0', 'x1', 'y0', 'y1'] as const satisfies readonly (keyof CamParams)[];

/**
 * Writes a shot's numbers for the current layout into `out` (narrow layouts get a slightly wider lens).
 * `region` (NDC) overrides the shot's preferred region — the director passes it carved around the text.
 */
export function resolveShot(s: Shot, narrow: boolean, out: CamParams, region?: { x0: number; x1: number; y0: number; y1: number }): CamParams {
  const r = REGIONS[s.region][narrow ? 'narrow' : 'wide'];
  out.az = s.az;
  out.el = s.el;
  out.span = s.span;
  out.spanH = s.spanH ?? s.span * 0.5;
  out.tx = s.t[0];
  out.ty = s.t[1];
  out.tz = s.t[2];
  out.fov = s.fov * (narrow ? 1.12 : 1);
  out.x0 = region ? region.x0 : r[0];
  out.x1 = region ? region.x1 : r[1];
  out.y0 = region ? region.y0 : r[2];
  out.y1 = region ? region.y1 : r[3];
  return out;
}

/** The shot's preferred region (NDC) for a layout. */
export function shotRegion(s: Shot, narrow: boolean): { x0: number; x1: number; y0: number; y1: number } {
  const r = REGIONS[s.region][narrow ? 'narrow' : 'wide'];
  return { x0: r[0], x1: r[1], y0: r[2], y1: r[3] };
}

/** Signed shortest angle (degrees) from `from` to `to`. */
export function shortestTurn(from: number, to: number): number {
  const d = (((to - from) % 360) + 540) % 360 - 180;
  return d;
}

/** Where the camera sits for a resolved shot: position, look-at target, vertical FOV and lens shift (NDC). */
export interface CameraPose {
  px: number;
  py: number;
  pz: number;
  tx: number;
  ty: number;
  tz: number;
  fov: number;
  shiftX: number;
  shiftY: number;
}

const DEG = Math.PI / 180;

/**
 * Frame a shot on a viewport of `aspect` (w / h): orbit `az` / `el` (degrees, drift included) around the
 * target at the distance where `span` metres fill the shot's region (× `dolly`). The lens shift puts the
 * target at the centre of the region. Pure numbers: the director, the framing tests and the audit share it.
 */
export function cameraPose(c: CamParams, aspect: number, az: number, el: number, dolly: number, out: CameraPose): CameraPose {
  const vfov = c.fov * DEG;
  const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspect);
  const fullW = (c.span * dolly) / ((c.x1 - c.x0) / 2);
  const fullH = (c.spanH * dolly) / ((c.y1 - c.y0) / 2);
  const d = Math.max(fullW / 2 / Math.tan(hfov / 2), fullH / 2 / Math.tan(vfov / 2));
  const a = az * DEG;
  const e = el * DEG;
  out.px = c.tx + d * Math.sin(a) * Math.cos(e);
  out.py = c.ty + d * Math.sin(e);
  out.pz = c.tz + d * Math.cos(a) * Math.cos(e);
  out.tx = c.tx;
  out.ty = c.ty;
  out.tz = c.tz;
  out.fov = c.fov;
  out.shiftX = -(c.x0 + c.x1) / 2;
  out.shiftY = -(c.y0 + c.y1) / 2;
  return out;
}

/**
 * The car's silhouette hull in its own frame (m): the Q1 body (±0.90 m up to 1.10 m) and its tapering
 * cabin (±0.67 m at the 1.60 m roof), measured from the rig's geometry and padded. Screen-space framing,
 * the overlap gate and label placement project these 16 points — conservative, never inside the outline.
 */
export const CAR_HULL: readonly (readonly [number, number, number])[] = [-1, 1].flatMap((sx) => [
  [0.92 * sx, 0, -2.05],
  [0.92 * sx, 0, 2.05],
  [0.92 * sx, 1.12, -2.05],
  [0.92 * sx, 1.12, 2.05],
  [0.84 * sx, 1.26, -1.94],
  [0.84 * sx, 1.26, 0.94],
  [0.7 * sx, 1.66, -1.66],
  [0.7 * sx, 1.66, 0.66],
] as const);
