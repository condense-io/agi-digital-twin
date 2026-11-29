import type { Rng } from '@/core/rng';
import type { OtaCohortMetrics, OtaRollout } from '@/story/contracts';
import { round1 } from './model';

/** 0, step, 2·step, … ≤ durationS (integer multiples, no float accumulation). */
export function frameTimes(durationS: number, stepS: number): number[] {
  const out: number[] = [];
  for (let i = 0; i * stepS <= durationS + 1e-9; i++) out.push(i * stepS);
  return out;
}

/** Cumulative integer counts: 0 at or before t0, exactly `total` at or after t1, smoothstep between with seeded
 *  jitter, never decreasing, never above total. One rng.next() per time strictly between t0 and t1. */
export function rampCounts(times: readonly number[], t0: number, t1: number, total: number, rng: Rng, jitter = 0.12): number[] {
  let prev = 0;
  return times.map((t) => {
    if (t <= t0) return 0;
    if (t >= t1) {
      prev = total;
      return total;
    }
    const u = (t - t0) / (t1 - t0);
    const s = u * u * (3 - 2 * u);
    const v = Math.round(total * s * (1 + jitter * (rng.next() - 0.5)));
    prev = Math.min(total, Math.max(prev, v));
    return prev;
  });
}

/** Step function over sorted [t, value] keys: the value of the last key with key.t ≤ t (0 before the first). */
export function stepValue(keys: readonly (readonly [number, number])[], t: number): number {
  let v = 0;
  for (const [kt, kv] of keys) {
    if (kt <= t + 1e-9) v = kv;
    else break;
  }
  return v;
}

export interface CohortSpec {
  /** cohortKey(stageId, version) */
  key: string;
  /** the cohort appears in frames with t ≥ fromS */
  fromS: number;
  installs: { t0: number; t1: number; total: number };
  /** total install failures drawn with rng.failures.int(min, max); spread over the installs */
  failRange: readonly [number, number];
  rollback?: { t0: number; t1: number; total: number };
  /** affected vehicles (active incidents) as step keys [t, count]; rate = count / installed × 10 000 */
  regenLoss?: readonly (readonly [number, number])[];
  falseWarn?: readonly (readonly [number, number])[];
}
export interface SeriesSpec {
  durationS: number;
  stepS: number;
  cohorts: readonly CohortSpec[];
  /** control group rates (constant): vehicles still on the previous version */
  control: { regenPer10k: number; warnPer10k: number };
}
export interface SeriesRngs { installs: Rng; failures: Rng; noise: Rng }

export function buildSeries(spec: SeriesSpec, rng: SeriesRngs): OtaRollout['series'] {
  const times = frameTimes(spec.durationS, spec.stepS);
  const tracks = spec.cohorts.map((c) => {
    const installed = rampCounts(times, c.installs.t0, c.installs.t1, c.installs.total, rng.installs);
    const failTotal = rng.failures.int(c.failRange[0], c.failRange[1]);
    const failed = installed.map((n) => (c.installs.total > 0 ? Math.floor((n * failTotal) / c.installs.total) : 0));
    const rolledBack = c.rollback ? rampCounts(times, c.rollback.t0, c.rollback.t1, c.rollback.total, rng.installs) : times.map(() => 0);
    return { c, installed, failed, rolledBack };
  });
  return times.map((t, k) => {
    const cohorts: Record<string, OtaCohortMetrics> = {};
    for (const { c, installed, failed, rolledBack } of tracks) {
      const nRegen = rng.noise.uniform(0, 1.2); // always drawn, in this order, even when the cohort is absent
      const nWarn = rng.noise.uniform(0.8, 2.8);
      if (t < c.fromS) continue;
      const inst = installed[k]!;
      const r = c.regenLoss ? stepValue(c.regenLoss, t) : 0;
      const w = c.falseWarn ? stepValue(c.falseWarn, t) : 0;
      cohorts[c.key] = {
        installed: inst,
        failed: failed[k]!,
        rolledBack: Math.min(rolledBack[k]!, inst),
        regenLossPer10k: round1(r > 0 && inst > 0 ? (r / inst) * 10000 : nRegen),
        falseWarnPer10k: round1(w > 0 && inst > 0 ? (w / inst) * 10000 : nWarn),
      };
    }
    return { t, cohorts, control: { installed: 0, failed: 0, rolledBack: 0, regenLossPer10k: spec.control.regenPer10k, falseWarnPer10k: spec.control.warnPer10k } };
  });
}
