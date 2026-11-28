/**
 * Baked simulation clips for the landing stage (see scripts/bake-landing.ts): poses read back from the
 * real sim core at 30 Hz, lazy-loaded after first paint and played back by TIME — looping per beat,
 * never scrubbed by scroll. Until they arrive (or if they fail) the stage falls back to scripted motion.
 */

/** Row layout, in the manifest's `fields` order (checked on load). */
const POSE = ['heave', 'pitch', 'roll', 'lift0', 'lift1', 'lift2', 'lift3', 'spin0', 'spin1', 'spin2', 'spin3', 'steer', 'sw'] as const;
export const CLIP_FIELDS = ['s', ...POSE.map((k) => `p.${k}`), ...POSE.map((k) => `t.${k}`), 'p.lamps', 't.lamps'];
const NF = CLIP_FIELDS.length;
const P = 1;
const T = 1 + POSE.length;
const PL = 1 + 2 * POSE.length;

export type ClipName = 'cruise' | 'dropout' | 'motion';

export interface ClipFeature {
  /** Clip distance of the feature's centre, m. */
  s: number;
  /** Clip time window (s) in which the feature exists (stitched clips join different roads). */
  t0: number;
  t1: number;
  length: number;
  height: number;
  kind: string;
  label: string;
}

export interface Clip {
  name: ClipName;
  hz: number;
  /** Rows; looping clips carry one extra wrap row (= first row, one step on). */
  rows: number;
  duration: number;
  loop: boolean;
  features: ClipFeature[];
  /** Phase starts (s), for clips told in parts (motion: brake · reverse · breaker). */
  phases?: number[];
  data: Float32Array;
}

export type ClipSet = Record<ClipName, Clip>;

export interface PoseSample {
  heave: number;
  pitch: number;
  roll: number;
  lift: number[];
  spin: number[];
  steer: number;
  sw: number;
  lamps: number;
}

export interface ClipSample {
  /** Distance along the road, m (clip-relative, continuous across the loop via `wraps`). */
  s: number;
  p: PoseSample;
  t: PoseSample;
}

export const emptyPose = (): PoseSample => ({ heave: 0, pitch: 0, roll: 0, lift: [0, 0, 0, 0], spin: [0, 0, 0, 0], steer: 0, sw: 0, lamps: 0 });
export const emptySample = (): ClipSample => ({ s: 0, p: emptyPose(), t: emptyPose() });

interface Manifest {
  hz: number;
  fields: string[];
  clips: Record<string, { file: string; rows: number; duration: number; loop: boolean; features: ClipFeature[]; phases?: number[] }>;
}

let pending: Promise<ClipSet | null> | null = null;

/** Fetches the manifest and every clip once (≈100 KB gzipped); resolves null if anything is off. */
export function loadClips(): Promise<ClipSet | null> {
  pending ??= (async () => {
    try {
      const base = `${import.meta.env.BASE_URL}landing/clips/`;
      const res = await fetch(`${base}manifest.json`);
      if (!res.ok) return null;
      const m = (await res.json()) as Manifest;
      if (m.fields.length !== NF || m.fields.some((f, i) => f !== CLIP_FIELDS[i])) return null;
      const names: ClipName[] = ['cruise', 'dropout', 'motion'];
      const clips = await Promise.all(
        names.map(async (name) => {
          const c = m.clips[name];
          if (!c) throw new Error(`clip ${name} missing`);
          const r = await fetch(base + c.file);
          if (!r.ok) throw new Error(`clip ${name}: ${r.status}`);
          const data = new Float32Array(await r.arrayBuffer());
          if (data.length !== c.rows * NF) throw new Error(`clip ${name}: size`);
          return { name, hz: m.hz, rows: c.rows, duration: c.duration, loop: c.loop, features: c.features, phases: c.phases, data } satisfies Clip;
        }),
      );
      return Object.fromEntries(clips.map((c) => [c.name, c])) as ClipSet;
    } catch {
      return null;
    }
  })();
  return pending;
}

function readPose(d: Float32Array, a: number, b: number, f: number, base: number, lamps: number, out: PoseSample) {
  const g = (k: number) => {
    const x = d[a + base + k]!;
    return x + (d[b + base + k]! - x) * f;
  };
  out.heave = g(0);
  out.pitch = g(1);
  out.roll = g(2);
  for (let k = 0; k < 4; k++) {
    out.lift[k] = g(3 + k);
    out.spin[k] = g(7 + k);
  }
  out.steer = g(11);
  out.sw = g(12);
  out.lamps = d[(f < 0.5 ? a : b) + lamps]!;
}

/** The clip at time `t` (s, clamped to the clip), interpolated between rows. Allocation-free. */
export function sampleClip(c: Clip, t: number, out: ClipSample): ClipSample {
  const last = c.rows - 1;
  const u = Math.min(Math.max(t * c.hz, 0), last);
  const i = Math.min(Math.floor(u), last - 1);
  const f = u - i;
  const a = i * NF;
  const b = (i + 1) * NF;
  const d = c.data;
  out.s = d[a]! + (d[b]! - d[a]!) * f;
  readPose(d, a, b, f, P, PL, out.p);
  readPose(d, a, b, f, T, PL + 1, out.t);
  return out;
}

/** Distance and spin advanced over one full loop (the wrap row minus the first row). */
export function loopAdvance(c: Clip, field: number): number {
  return c.data[(c.rows - 1) * NF + field]! - c.data[field]!;
}

/** Field indices for loop bookkeeping. */
export const FIELD = { s: 0, pSpin: P + 7, tSpin: T + 7 } as const;
