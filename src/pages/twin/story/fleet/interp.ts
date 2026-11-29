/**
 * FleetTrack → typed arrays, and the per-frame interpolation the fleet map's animation loop uses. Everything
 * called per animation frame (bracketInto, positionsInto) allocates nothing. Pure, DOM-free (unit-tested).
 */
import type { FleetStatus, FleetTrack } from '@/story/contracts';
import { FLEET_STATUS_META, FLEET_STATUSES, STATUS_CODE, type SiteState } from './vocab';

export interface TrackArrays {
  /** vehicles */
  n: number;
  /** key frames */
  f: number;
  times: Float64Array;
  /** km, index = frame * n + vehicle */
  xs: Float32Array;
  ys: Float32Array;
  /** index into FLEET_STATUSES */
  status: Uint8Array;
  /** state of charge 0–1, NaN when the frame has none */
  soc: Float32Array;
  /** the focus (3D) vehicle's index, or −1 */
  focus: number;
}

export function buildTrackArrays(track: FleetTrack): TrackArrays {
  const n = track.vehicles.length;
  const f = track.frames.length;
  const a: TrackArrays = {
    n,
    f,
    times: new Float64Array(f),
    xs: new Float32Array(f * n),
    ys: new Float32Array(f * n),
    status: new Uint8Array(f * n),
    soc: new Float32Array(f * n),
    focus: track.vehicles.findIndex((v) => v.focus),
  };
  track.frames.forEach((fr, i) => {
    a.times[i] = fr.t;
    for (let k = 0; k < n; k++) {
      const s = fr.vehicles[k];
      const o = i * n + k;
      a.xs[o] = s?.x ?? 0;
      a.ys[o] = s?.y ?? 0;
      a.status[o] = STATUS_CODE[s?.status ?? 'ok'];
      a.soc[o] = s?.soc ?? Number.NaN;
    }
  });
  return a;
}

export interface Bracket {
  /** key frame before (or at) t */
  i: number;
  /** key frame after t (= i at the ends) */
  j: number;
  /** blend 0–1 from i to j */
  u: number;
}
export const newBracket = (): Bracket => ({ i: 0, j: 0, u: 0 });

/** Same semantics as keyFramesAt (src/story/engine/player.ts), written into `out` (no allocation). */
export function bracketInto(times: ArrayLike<number>, t: number, out: Bracket): Bracket {
  const len = times.length;
  if (len === 0 || t <= times[0]!) {
    out.i = 0;
    out.j = 0;
    out.u = 0;
    return out;
  }
  if (t >= times[len - 1]!) {
    out.i = len - 1;
    out.j = len - 1;
    out.u = 0;
    return out;
  }
  let lo = 0;
  let hi = len - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (times[mid]! <= t) lo = mid;
    else hi = mid;
  }
  const ta = times[lo]!;
  const tb = times[hi]!;
  out.i = lo;
  out.j = hi;
  out.u = tb > ta ? (t - ta) / (tb - ta) : 0;
  return out;
}

/** The key frame in force at t: the last with time ≤ t (0 before the first). Statuses and notes hold from it. */
export function frameIndexAt(times: ArrayLike<number>, t: number): number {
  let lo = 0;
  let hi = times.length - 1;
  if (hi < 0 || t < times[0]!) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (times[mid]! <= t + 1e-6) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/** Interpolated positions (km) of every vehicle at t into outX / outY; reduced motion holds key frame i. */
export function positionsInto(a: TrackArrays, t: number, reduced: boolean, br: Bracket, outX: Float32Array, outY: Float32Array): void {
  bracketInto(a.times, t, br);
  const u = reduced ? 0 : br.u;
  const oi = br.i * a.n;
  const oj = br.j * a.n;
  for (let k = 0; k < a.n; k++) {
    const xa = a.xs[oi + k]!;
    const ya = a.ys[oi + k]!;
    outX[k] = xa + (a.xs[oj + k]! - xa) * u;
    outY[k] = ya + (a.ys[oj + k]! - ya) * u;
  }
}

export const statusAt = (a: TrackArrays, frame: number, vehicle: number): FleetStatus => FLEET_STATUSES[a.status[frame * a.n + vehicle]!]!;

/** Site states at a key frame: a site keeps its last stated state; never stated = online. */
export function siteStatesAt(track: FleetTrack, frame: number): Record<string, SiteState> {
  const out: Record<string, SiteState> = {};
  for (const s of track.map.sites) out[s.id] = 'online';
  for (let i = 0; i <= frame && i < track.frames.length; i++) {
    const st = track.frames[i]!.sites;
    if (st) for (const id of Object.keys(st)) out[id] = st[id]!;
  }
  return out;
}

/** KPI values in force at t (the last kpis entry with t ≤ now), or null before the first. */
export function kpiValuesAt(track: FleetTrack, t: number): Readonly<Record<string, number>> | null {
  const list = track.kpis ?? [];
  let out: Readonly<Record<string, number>> | null = null;
  for (const k of list) {
    if (k.t <= t + 1e-6) out = k.values;
    else break;
  }
  return out;
}

/** Vehicles per status at a key frame. */
export function statusCounts(a: TrackArrays, frame: number): Map<FleetStatus, number> {
  const out = new Map<FleetStatus, number>();
  const o = frame * a.n;
  for (let k = 0; k < a.n; k++) {
    const s = FLEET_STATUSES[a.status[o + k]!]!;
    out.set(s, (out.get(s) ?? 0) + 1);
  }
  return out;
}

/** Statuses that occur anywhere in the track, in legend order. */
export function statusesInTrack(a: TrackArrays): FleetStatus[] {
  const seen = new Set<number>();
  for (let i = 0; i < a.status.length; i++) seen.add(a.status[i]!);
  return FLEET_STATUSES.filter((_, code) => seen.has(code));
}

/** Per region: the attention-weighted share of the vehicles inside it at a key frame (null = no vehicles). */
export function regionShares(track: FleetTrack, a: TrackArrays, frame: number): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  const o = frame * a.n;
  for (const r of track.map.regions ?? []) {
    let inside = 0;
    let weight = 0;
    for (let k = 0; k < a.n; k++) {
      const x = a.xs[o + k]!;
      const y = a.ys[o + k]!;
      if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) continue;
      inside++;
      weight += FLEET_STATUS_META[FLEET_STATUSES[a.status[o + k]!]!].attention;
    }
    out[r.id] = inside ? weight / inside : null;
  }
  return out;
}

/**
 * The remaining planned route of each vehicle that is 'rerouted' at key frame `frame`: its key-frame positions from
 * `frame` until its status stops being 'rerouted' (inclusive of the first frame after, which ends at the site).
 */
export function routesAt(a: TrackArrays, frame: number): { vehicle: number; points: [number, number][] }[] {
  const out: { vehicle: number; points: [number, number][] }[] = [];
  const rer = STATUS_CODE.rerouted;
  for (let k = 0; k < a.n; k++) {
    if (a.status[frame * a.n + k] !== rer) continue;
    const pts: [number, number][] = [];
    for (let i = frame; i < a.f; i++) {
      const o = i * a.n + k;
      pts.push([a.xs[o]!, a.ys[o]!]);
      if (a.status[o] !== rer) break;
    }
    if (pts.length > 1) out.push({ vehicle: k, points: pts });
  }
  return out;
}
