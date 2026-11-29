/**
 * When the base drive reaches a point: integrates the vehicle simulation's own speed plan (SpeedProfile) over each
 * forward drive phase and adds a calibrated driver lag. Pure and deterministic; it never runs the truth simulation.
 * Accuracy against the truth run: within 0.6 s for every road feature (test/dtwin.models.test.ts).
 */
import type { RoadFeature } from '@/core/contracts';
import type { ScenarioDef } from '@/core/scenarios';
import { SpeedProfile } from '@/core/vehicle';
import { VEHICLE } from '@/core/vehicleSpec';

/** Lag of the simulated driver behind the plan, s, for forward drive phase 0, 1 and 2 or later (each stop adds lag). */
export const PLAN_LAG_S: readonly number[] = [0, 0.8, 1.9];
/** Park → drive: 0.4 s standstill wait plus 0.6 s gear dwell before the first drive phase. */
export const SHIFT_FROM_PARK_S = 1.0;

export interface PlanSample {
  /** story time, s */
  t: number;
  /** mid-wheelbase arc length, m */
  s: number;
  /** planned speed, m/s */
  v: number;
  /** planned acceleration, m/s² */
  a: number;
}

export interface DrivePlan {
  /** one sample every 0.25 m of forward travel, chronological */
  readonly samples: readonly PlanSample[];
  /** time the mid-wheelbase reaches arc length s (null outside the forward drive phases) */
  timeAt(s: number): number | null;
  /** planned speed at arc length s, m/s (null outside) */
  speedAt(s: number): number | null;
  /** mid-wheelbase arc length at time t (clamped to the first and last sample) */
  positionAt(t: number): number;
}

export function planDrive(def: ScenarioDef): DrivePlan {
  const samples: PlanSample[] = [];
  let t = 0;
  let s = def.startS;
  let inDrive = false;
  let drives = 0;
  for (const ph of def.phases) {
    if (ph.kind === 'park') {
      if (ph.durationS === undefined) break;
      t += ph.durationS;
      inDrive = false;
      continue;
    }
    if (ph.kind === 'hold') {
      t += ph.durationS;
      continue;
    }
    if (ph.kind !== 'drive') break;
    if (!inDrive) {
      t += SHIFT_FROM_PARK_S;
      inDrive = true;
    }
    const prof = new SpeedProfile(def, s, ph.toS, undefined, ph.stopDecel);
    const lag = PLAN_LAG_S[Math.min(drives, PLAN_LAG_S.length - 1)]!;
    let tt = t;
    for (let i = 0; i < prof.n; i++) {
      if (i > 0) tt += prof.ds / Math.max(0.05, (prof.v[i - 1]! + prof.v[i]!) / 2);
      samples.push({ t: tt + lag, s: s + i * prof.ds, v: prof.v[i]!, a: prof.a[i]! });
    }
    t = tt;
    s = ph.toS;
    drives++;
  }
  const bySlast = (q: number): number => {
    if (!samples.length || q < samples[0]!.s || q > samples[samples.length - 1]!.s) return -1;
    let lo = 0;
    let hi = samples.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (samples[mid]!.s <= q) lo = mid;
      else hi = mid;
    }
    return lo;
  };
  return {
    samples,
    timeAt(q) {
      const i = bySlast(q);
      if (i < 0) return null;
      const a = samples[i]!;
      const b = samples[Math.min(i + 1, samples.length - 1)]!;
      const k = b.s > a.s ? (q - a.s) / (b.s - a.s) : 0;
      return a.t + (b.t - a.t) * k;
    },
    speedAt(q) {
      const i = bySlast(q);
      return i < 0 ? null : samples[i]!.v;
    },
    positionAt(time) {
      if (!samples.length) return def.startS;
      if (time <= samples[0]!.t) return samples[0]!.s;
      for (let i = 1; i < samples.length; i++) if (samples[i]!.t >= time) return samples[i]!.s;
      return samples[samples.length - 1]!.s;
    },
  };
}

export type FeatureKind = 'breaker' | 'hump' | 'pothole' | 'rumble';

export interface Crossing {
  feature: RoadFeature;
  kind: FeatureKind;
  /** 1-based number within its kind, in route order (matches "Speed breaker #n") */
  n: number;
  /** front axle reaches the feature, s */
  tFront: number;
  /** rear axle reaches the feature, s */
  tRear: number;
  /** planned speed at the feature, m/s */
  vMs: number;
  /** planned speed 45 m before the feature, m/s */
  vApproachMs: number;
}

/** Breakers, humps, potholes and rumble strips the drive crosses, in route order. */
export function featureCrossings(def: ScenarioDef, plan: DrivePlan): Crossing[] {
  const half = VEHICLE.wheelbase / 2;
  const count: Record<FeatureKind, number> = { breaker: 0, hump: 0, pothole: 0, rumble: 0 };
  const out: Crossing[] = [];
  for (const f of def.track.geometry.features) {
    if (f.kind !== 'breaker' && f.kind !== 'hump' && f.kind !== 'pothole' && f.kind !== 'rumble') continue;
    const tFront = plan.timeAt(f.s - half);
    const tRear = plan.timeAt(f.s + half);
    const v = plan.speedAt(f.s - half);
    if (tFront === null || tRear === null || v === null) continue;
    count[f.kind]++;
    out.push({ feature: f, kind: f.kind, n: count[f.kind], tFront, tRear, vMs: v, vApproachMs: plan.speedAt(f.s - half - 45) ?? v });
  }
  return out;
}

export interface MotionInterval {
  kind: 'traction' | 'regen';
  t0: number;
  t1: number;
}

/**
 * Traction and regen intervals of the plan inside [from, to]: regen where a < −0.25 m/s² and v > 1 m/s, traction
 * where a ≥ −0.25 m/s² and v > 1 m/s. Intervals shorter than 1.5 s drop; then same-kind neighbours closer than 1.6 s merge.
 */
export function motionIntervals(plan: DrivePlan, from: number, to: number): MotionInterval[] {
  const raw: MotionInterval[] = [];
  let cur: MotionInterval | null = null;
  let lastT = from;
  for (const sm of plan.samples) {
    if (sm.t < from || sm.t > to) continue;
    const kind: MotionInterval['kind'] | null = sm.v > 1 ? (sm.a < -0.25 ? 'regen' : 'traction') : null;
    if (cur && (kind !== cur.kind || sm.t - lastT > 0.5)) {
      raw.push(cur);
      cur = null;
    }
    if (kind && !cur) cur = { kind, t0: sm.t, t1: sm.t };
    if (cur) cur.t1 = sm.t;
    lastT = sm.t;
  }
  if (cur) raw.push(cur);
  const kept = raw.filter((iv) => iv.t1 - iv.t0 >= 1.5);
  const merged: MotionInterval[] = [];
  for (const iv of kept) {
    const last = merged[merged.length - 1];
    if (last && last.kind === iv.kind && iv.t0 - last.t1 < 1.6) last.t1 = iv.t1;
    else merged.push({ kind: iv.kind, t0: iv.t0, t1: iv.t1 });
  }
  return merged.map((iv) => ({ kind: iv.kind, t0: Math.max(from, iv.t0), t1: Math.min(to, iv.t1) }));
}
