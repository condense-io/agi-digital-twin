/**
 * Pure helpers for the RCA scenario files (data side): rounding, linear keys, evidence and action builders, link
 * hops and seeded probabilities. No React, no DOM, no clock; randomness only from the composer's seeded streams.
 */
import type { Rng } from '@/core/rng';
import type { CanBus, Evidence, EventSource, LinkHop, StoryAction, TrackBuilder } from '@/story/contracts';

/** [t, value] keys sorted by t (story seconds, display units). */
export type Keys = readonly (readonly [number, number])[];

export const roundTo = (v: number, dp: number): number => {
  const k = 10 ** dp;
  return Math.round(v * k) / k;
};
export const r1 = (v: number): number => roundTo(v, 1);
export const r2 = (v: number): number => roundTo(v, 2);
/** Fixed-decimal text for story copy. */
export const f1 = (v: number): string => r1(v).toFixed(1);
export const f2 = (v: number): string => r2(v).toFixed(2);
/** Whole percent, for example pct(0.564) === 56. */
export const pct = (fraction: number): number => Math.round(fraction * 100);

/** Linear interpolation over keys; clamps to the first / last value outside them. */
export function valueAt(keys: Keys, t: number): number {
  if (!keys.length) throw new Error('valueAt: no keys');
  const first = keys[0]!;
  if (t <= first[0]) return first[1];
  for (let i = 1; i < keys.length; i++) {
    const b = keys[i]!;
    if (t <= b[0]) {
      const a = keys[i - 1]!;
      return b[0] > a[0] ? a[1] + ((b[1] - a[1]) * (t - a[0])) / (b[0] - a[0]) : b[1];
    }
  }
  return keys[keys.length - 1]![1];
}

/** Total seconds during which the piecewise-linear keys are above `level`. */
export function secondsAbove(keys: Keys, level: number): number {
  let total = 0;
  for (let i = 1; i < keys.length; i++) {
    const [t0, v0] = keys[i - 1]!;
    const [t1, v1] = keys[i]!;
    const dt = t1 - t0;
    if (dt <= 0) continue;
    const a0 = v0 > level;
    const a1 = v1 > level;
    if (a0 && a1) total += dt;
    else if (a0 !== a1) {
      const tc = t0 + ((level - v0) / (v1 - v0)) * dt;
      total += a0 ? tc - t0 : t1 - tc;
    }
  }
  return total;
}

/** Add every key to a track builder (the compiler sorts them). */
export function applyKeys(b: TrackBuilder, keys: Keys): TrackBuilder {
  for (const [t, v] of keys) b.at(t, v);
  return b;
}

/** `log` evidence sources: each maps to one RCA input of the requirements (see derive.ts inputOf). */
export const LOG = { drive: 'Drive cycle', event: 'Event data', health: 'Health data', rules: 'Rulebook' } as const;
export type LogSource = (typeof LOG)[keyof typeof LOG];

export const sig = (channel: string, label: string, value: number, unit: string, limit?: number): Evidence =>
  limit === undefined ? { kind: 'signal', channel, label, value, unit } : { kind: 'signal', channel, label, value, unit, limit };
export const dtcEv = (code: string, status: 'pending' | 'confirmed' | 'permanent' | 'cleared'): Evidence => ({ kind: 'dtc', code, status });
export const canEv = (frameId: string, bus: CanBus, note: string): Evidence => ({ kind: 'can', frameId, bus, note });
export const logEv = (source: LogSource, line: string): Evidence => ({ kind: 'log', source, line });
export const fleetEv = (metric: string, value: number, unit: string): Evidence => ({ kind: 'fleet', metric, value, unit });
export const noteEv = (text: string): Evidence => ({ kind: 'note', text });

export const act = (id: string, label: string, by: EventSource, kind: StoryAction['kind'], status: StoryAction['status'] = 'done'): StoryAction => ({ id, label, by, kind, status });
export const rule = (id: string, version = 1): { id: string; version: number } => ({ id, version });

/** Simulated hops on the secured link (sizes and latencies are illustrative). */
export const LINK = {
  telemetry: { dir: 'up', payload: 'telemetry', bytes: 1536, latencyMs: 85 },
  freezeFrame: { dir: 'up', payload: 'freeze-frame', bytes: 12288, latencyMs: 140 },
  alert: { dir: 'up', payload: 'alert', bytes: 768, latencyMs: 90 },
  scene: { dir: 'up', payload: 'scene', bytes: 184320, latencyMs: 420 },
  ackUp: { dir: 'up', payload: 'ack', bytes: 256, latencyMs: 80 },
  ackDown: { dir: 'down', payload: 'ack', bytes: 2048, latencyMs: 110 },
  command: { dir: 'down', payload: 'command', bytes: 1024, latencyMs: 120 },
  rulebook: { dir: 'down', payload: 'rulebook', bytes: 3072, latencyMs: 150 },
} as const satisfies Record<string, LinkHop>;

/**
 * Seeded cause probabilities that keep their order: the top cause gains d (rounded to 0.01, |d| ≤ max) from the
 * second. Preconditions (checked by the tests): bases sum to 1, bases[0] − bases[1] > 2·max, bases[1] − max ≥ bases[2].
 */
export function shiftTop2(rng: Rng, bases: readonly number[], max = 0.03): number[] {
  const d = r2(rng.uniform(-max, max));
  return bases.map((b, i) => (i === 0 ? r2(b + d) : i === 1 ? r2(b - d) : b));
}

/** Seeded noise (±amp) on history points with x < beforeX and a non-zero value; every value rounded to dp. */
export function jitter(rng: Rng, points: Keys, amp: number, beforeX: number, dp = 1): [number, number][] {
  return points.map(([x, v]) => [x, roundTo(x < beforeX && v !== 0 ? v + rng.uniform(-amp, amp) : v, dp)]);
}

/** Counts in prose: words for one to nine (UI spec §6.2), numerals from 10. */
export function countWord(n: number, capital = false): string {
  const w = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n];
  const s = Number.isInteger(n) && n >= 0 && w !== undefined ? w : String(n);
  return capital ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** A quality-case id, for example "QC-26-4821". */
export const caseId = (rng: Rng): string => `QC-26-${rng.int(1000, 9999)}`;
