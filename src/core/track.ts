/**
 * Route spline + road surface for the cyber-zone track.
 *
 * The centre line is built from straights and arcs whose curvature is eased in and out with a
 * smoothstep ramp (a clothoid-like transition), integrated finely and sampled every `step` metres.
 * Heading follows the contract: yaw 0 faces +Z, positive yaw = turning LEFT, forward = (sin ψ, cos ψ).
 * The grid is flat (elevation 0); local features (humps, breakers, potholes, rumble strips) form the
 * road height h(s, lateral), so each wheel track gets its own profile.
 */
import type { RoadFeature, TrackGeometry } from './contracts';
import { VEHICLE } from './vehicleSpec';

export type RouteSeg =
  | { type: 'straight'; length: number }
  | { type: 'arc'; radius: number; angleDeg: number; /** curvature ease-in/out length, m */ ease?: number };

export interface TurnInfo {
  s0: number;
  s1: number;
  /** +1 = left, −1 = right */
  dir: 1 | -1;
  radius: number;
  angleDeg: number;
}

export const ROAD_HALF_WIDTH = 3.5;
/** Lateral offset of the left wheel track (right = −). */
export const WHEEL_TRACK_LAT = VEHICLE.track / 2;
export const POTHOLE_WIDTH = 0.8;
export const RUMBLE_PITCH = 0.5;
export const RUMBLE_BAR = 0.15;
/** Tyre-enveloping moving-average length, m. */
export const TYRE_ENVELOPE_M = 0.2;

const smoothstep = (x: number) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));

/** Along-track weight with soft edges (rise over `edge` m at both ends). */
function edgeWeight(u: number, len: number, edge: number): number {
  if (u <= 0 || u >= len) return 0;
  const e = Math.min(edge, len / 2);
  return smoothstep(u / e) * smoothstep((len - u) / e);
}

/** Height contribution of one feature at arc length s and lateral offset lat (+ = left). */
export function featureHeight(f: RoadFeature, s: number, lat: number): number {
  const u = s - f.s;
  if (u <= 0 || u >= f.length || f.height === 0) return 0;
  switch (f.kind) {
    case 'hump': {
      // IRC:99 circular hump: chord c, rise H, radius R = (c²/4 + H²) / (2H).
      const c = f.length;
      const H = f.height;
      const R = (c * c) / 4 / (2 * H) + H / 2;
      const x = u - c / 2;
      return Math.max(0, Math.sqrt(Math.max(0, R * R - x * x)) - (R - H));
    }
    case 'breaker':
      // Half-cosine (one half period of the cosine): H·cos(π(u − L/2)/L) = H·sin(πu/L).
      return f.height * Math.sin((Math.PI * u) / f.length);
    case 'pothole': {
      const centre = f.side === 'right' ? -WHEEL_TRACK_LAT : f.side === 'left' ? WHEEL_TRACK_LAT : 0;
      const d = Math.abs(lat - centre);
      const half = POTHOLE_WIDTH / 2;
      if (d >= half) return 0;
      const wLat = d <= half - 0.1 ? 1 : 0.5 * (1 + Math.cos((Math.PI * (d - (half - 0.1))) / 0.1));
      return f.height * edgeWeight(u, f.length, 0.12) * wLat;
    }
    case 'rumble': {
      const phase = u % RUMBLE_PITCH;
      if (phase >= RUMBLE_BAR) return 0;
      return f.height * edgeWeight(phase, RUMBLE_BAR, 0.03);
    }
    default:
      return 0; // curve, bay: no height
  }
}

/** Raw road height h(s, lat) from the feature list (flat grid elsewhere). Usable by the renderer. */
export function roadHeight(features: readonly RoadFeature[], s: number, lat: number): number {
  let h = 0;
  for (const f of features) if (s > f.s && s < f.s + f.length) h += featureHeight(f, s, lat);
  return h;
}

export const LANE_LEFT = 0;
export const LANE_RIGHT = 1;
export const LANE_CENTRE = 2;
export type Lane = typeof LANE_LEFT | typeof LANE_RIGHT | typeof LANE_CENTRE;
const LANE_LAT = [WHEEL_TRACK_LAT, -WHEEL_TRACK_LAT, 0] as const;

/**
 * Road input profiles along the two wheel tracks and the centre line, sampled every 2 cm and filtered
 * by the tyre-enveloping moving average (a point-follower tyre would turn pothole edges into
 * impossible accelerations).
 */
export class RoadProfile {
  static readonly DS = 0.02;
  readonly n: number;
  readonly lanes: [Float32Array, Float32Array, Float32Array];
  readonly raw: [Float32Array, Float32Array, Float32Array];

  constructor(features: readonly RoadFeature[], length: number, envelopeM = TYRE_ENVELOPE_M) {
    const ds = RoadProfile.DS;
    this.n = Math.ceil(length / ds) + 2;
    this.raw = [new Float32Array(this.n), new Float32Array(this.n), new Float32Array(this.n)];
    for (const f of features) {
      if (f.height === 0) continue;
      const i0 = Math.max(0, Math.floor(f.s / ds));
      const i1 = Math.min(this.n - 1, Math.ceil((f.s + f.length) / ds));
      for (let lane = 0; lane < 3; lane++) {
        const arr = this.raw[lane]!;
        const lat = LANE_LAT[lane]!;
        for (let i = i0; i <= i1; i++) arr[i] = arr[i]! + featureHeight(f, i * ds, lat);
      }
    }
    const half = Math.max(0, Math.round(envelopeM / ds / 2));
    this.lanes = [
      movingAverage(this.raw[0], half),
      movingAverage(this.raw[1], half),
      movingAverage(this.raw[2], half),
    ];
  }

  /** Enveloped height at arc length s on a lane (linear interpolation; 0 off the ends). */
  height(lane: Lane, s: number): number {
    const u = s / RoadProfile.DS;
    if (!(u >= 0) || u >= this.n - 1) return 0;
    const i = Math.floor(u);
    const arr = this.lanes[lane];
    const a = arr[i]!;
    return a + (arr[i + 1]! - a) * (u - i);
  }
}

function movingAverage(src: Float32Array, half: number): Float32Array {
  const n = src.length;
  if (half === 0) return Float32Array.from(src);
  const prefix = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i]! + src[i]!;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - half);
    const b = Math.min(n - 1, i + half);
    // Window is always 2·half+1 wide (zero padding off the ends keeps the filter symmetric).
    out[i] = (prefix[b + 1]! - prefix[a]!) / (2 * half + 1);
  }
  return out;
}

interface Piece {
  s0: number;
  len: number;
  k0: number; // signed peak curvature
  ease: number;
}

function curvatureAt(pieces: readonly Piece[], s: number, hint: { i: number }): number {
  let i = hint.i;
  while (i < pieces.length - 1 && s >= pieces[i]!.s0 + pieces[i]!.len) i++;
  while (i > 0 && s < pieces[i]!.s0) i--;
  hint.i = i;
  const p = pieces[i]!;
  if (p.k0 === 0) return 0;
  const u = s - p.s0;
  if (u <= 0 || u >= p.len) return 0;
  if (p.ease <= 0) return p.k0;
  if (u < p.ease) return p.k0 * smoothstep(u / p.ease);
  if (u > p.len - p.ease) return p.k0 * smoothstep((p.len - u) / p.ease);
  return p.k0;
}

/** Track geometry plus the lookups the physics and the twin need. */
export class TrackModel {
  constructor(
    readonly geometry: TrackGeometry,
    readonly kappa: Float32Array,
    readonly profile: RoadProfile,
    readonly turns: readonly TurnInfo[],
  ) {}

  get length(): number {
    return this.geometry.length;
  }

  private index(s: number): { i: number; f: number } {
    const g = this.geometry;
    const n = g.yaw.length;
    const u = Math.min(Math.max(s / g.step, 0), n - 1);
    const i = Math.min(Math.floor(u), n - 2);
    return { i, f: u - i };
  }

  kappaAt(s: number): number {
    const { i, f } = this.index(s);
    const a = this.kappa[i]!;
    return a + (this.kappa[i + 1]! - a) * f;
  }

  /** Centre-line pose at arc length s (clamped to the track). */
  poseAt(s: number, out: { x: number; z: number; yaw: number } = { x: 0, z: 0, yaw: 0 }) {
    const g = this.geometry;
    const { i, f } = this.index(s);
    const p = g.points;
    const x0 = p[3 * i]!;
    const z0 = p[3 * i + 2]!;
    out.x = x0 + (p[3 * i + 3]! - x0) * f;
    out.z = z0 + (p[3 * i + 5]! - z0) * f;
    const y0 = g.yaw[i]!;
    out.yaw = y0 + (g.yaw[i + 1]! - y0) * f;
    // Extrapolate along the heading beyond the ends (rare: reversing past s = 0).
    const len = g.length;
    if (s < 0 || s > len) {
      const d = s < 0 ? s : s - len;
      out.x += Math.sin(out.yaw) * d;
      out.z += Math.cos(out.yaw) * d;
    }
    return out;
  }
}

export interface BuildTrackOptions {
  step?: number;
  halfWidth?: number;
  /** Turns with |angle| ≥ this get a 'curve' feature (for the next-feature label). */
  curveFeatureMinDeg?: number;
}

/** Sample a route (straights + eased arcs) into a TrackModel with the given road features. */
export function buildTrack(segs: readonly RouteSeg[], features: readonly RoadFeature[], opts: BuildTrackOptions = {}): TrackModel {
  const step = opts.step ?? 0.5;
  const pieces: Piece[] = [];
  const turns: TurnInfo[] = [];
  let s = 0;
  for (const seg of segs) {
    if (seg.type === 'straight') {
      pieces.push({ s0: s, len: seg.length, k0: 0, ease: 0 });
      s += seg.length;
    } else {
      const ang = (Math.abs(seg.angleDeg) * Math.PI) / 180;
      const arc = ang * seg.radius;
      const ease = Math.min(seg.ease ?? Math.min(8, 0.35 * arc), arc);
      // Each smoothstep ramp delivers half the heading of a full-curvature run of equal length,
      // so the eased piece is |A|·R + ease long for the same total heading change A.
      const len = arc + ease;
      const dir: 1 | -1 = seg.angleDeg >= 0 ? 1 : -1;
      pieces.push({ s0: s, len, k0: dir / seg.radius, ease });
      turns.push({ s0: s, s1: s + len, dir, radius: seg.radius, angleDeg: seg.angleDeg });
      s += len;
    }
  }
  // Make the length an exact multiple of the sample step (extend the final straight).
  const length = Math.ceil(s / step - 1e-9) * step;
  if (length > s) pieces.push({ s0: s, len: length - s, k0: 0, ease: 0 });

  const n = Math.round(length / step) + 1;
  const points = new Float32Array(3 * n);
  const yaw = new Float32Array(n);
  const kappa = new Float32Array(n);
  const sub = 10;
  const h = step / sub;
  const hint = { i: 0 };
  let x = 0;
  let z = 0;
  let psi = 0;
  for (let i = 0; i < n; i++) {
    const si = i * step;
    points[3 * i] = x;
    points[3 * i + 1] = 0;
    points[3 * i + 2] = z;
    yaw[i] = psi;
    kappa[i] = curvatureAt(pieces, si, hint);
    if (i === n - 1) break;
    for (let k = 0; k < sub; k++) {
      const sm = si + (k + 0.5) * h;
      const km = curvatureAt(pieces, sm, hint);
      const psiMid = psi + km * h * 0.5;
      x += Math.sin(psiMid) * h;
      z += Math.cos(psiMid) * h;
      psi += km * h;
    }
  }

  const minDeg = opts.curveFeatureMinDeg ?? 30;
  const all: RoadFeature[] = [...features];
  for (const t of turns) {
    if (Math.abs(t.angleDeg) < minDeg) continue;
    all.push({
      kind: 'curve',
      s: t.s0,
      length: t.s1 - t.s0,
      height: 0,
      side: t.dir > 0 ? 'left' : 'right',
      label: `${t.dir > 0 ? 'Left' : 'Right'} turn · ${Math.round(Math.abs(t.angleDeg))}° R${Math.round(t.radius)}`,
    });
  }
  all.sort((a, b) => a.s - b.s);

  const geometry: TrackGeometry = {
    points,
    yaw,
    step,
    length,
    halfWidth: opts.halfWidth ?? ROAD_HALF_WIDTH,
    closed: false,
    features: all,
  };
  return new TrackModel(geometry, kappa, new RoadProfile(all, length), turns);
}

/** Centre-line pose at arc length s from a plain TrackGeometry (renderer-side helper). */
export function sampleTrack(g: TrackGeometry, s: number): { x: number; y: number; z: number; yaw: number } {
  const n = g.yaw.length;
  const u = Math.min(Math.max(s / g.step, 0), n - 1);
  const i = Math.min(Math.floor(u), Math.max(0, n - 2));
  const f = u - i;
  const j = Math.min(i + 1, n - 1);
  const p = g.points;
  const lerp = (a: number, b: number) => a + (b - a) * f;
  return {
    x: lerp(p[3 * i]!, p[3 * j]!),
    y: lerp(p[3 * i + 1]!, p[3 * j + 1]!),
    z: lerp(p[3 * i + 2]!, p[3 * j + 2]!),
    yaw: lerp(g.yaw[i]!, g.yaw[j]!),
  };
}
