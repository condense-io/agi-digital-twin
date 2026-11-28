/**
 * Bakes the landing page's pose clips offline from the real simulation core.
 *
 *   pnpm bake:landing   →   public/landing/clips/manifest.json + one Float32 .bin per clip
 *
 * Every clip is a deterministic slice of `runScenario` (7-DOF ride model, sensor layer, twin estimator)
 * read back with `frameAt`, resampled at 30 Hz. Only what the landing stage poses is kept: distance along
 * the road, the measured (physical) and the twin poses, and both lamp words. Clips are played back by
 * time on the landing — looping, never scrubbed by scroll.
 *
 * Clips are stitched from whole-sim segments; every seam sits where both sides are at rest or at the same
 * steady speed, and is cross-faded over 0.4 s (poses, speed, wheel rates) so playback never jumps. Looping
 * clips are cross-faded across their wrap the same way.
 *
 * One segment is not a scenario run: the motion clip's firm stop (≈ 0.6 g) comes from scripts/firmStop.ts —
 * the sim's own 7-DOF ride model driven through a firm stop, because the sim's driver only plans comfort
 * stops (≤ 1 m/s², whose 0.15° dive is invisible). The manifest names it as such.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { resolve } from 'node:path';
import type { CarPose, FaultSpec, RoadFeature } from '../src/core/contracts';
import { runScenario, type SimResult } from '../src/core/engine';
import { F, col, frameAt } from '../src/core/history';
import { VEHICLE } from '../src/core/vehicleSpec';
import { FIRM_STOP, firmStop, type FirmStopTrace } from './firmStop';

const HZ = 30;
const SEED = 1;
const BLEND = 0.4; // s
const OUT = resolve(process.cwd(), 'public/landing/clips');

/** Per-frame layout (Float32). Distance is clip-relative; spins are clip-relative and unwrapped. */
const POSE = ['heave', 'pitch', 'roll', 'lift0', 'lift1', 'lift2', 'lift3', 'spin0', 'spin1', 'spin2', 'spin3', 'steer', 'sw'] as const;
const FIELDS = ['s', ...POSE.map((k) => `p.${k}`), ...POSE.map((k) => `t.${k}`), 'p.lamps', 't.lamps'] as const;
const NF = FIELDS.length;
const I_S = 0;
const I_P = 1;
const I_T = 1 + POSE.length;
const I_PL = 1 + 2 * POSE.length;
const I_TL = I_PL + 1;
const SPIN0 = POSE.indexOf('spin0');
/** Fields integrated from per-frame rates when stitching (distance and wheel spin), not lerped as values. */
const RATE = new Set<number>([I_S, ...[0, 1, 2, 3].flatMap((k) => [I_P + SPIN0 + k, I_T + SPIN0 + k])]);
const LAMPS = new Set<number>([I_PL, I_TL]);

interface Segment {
  scenario: string;
  t0: number;
  t1: number;
  faults?: FaultSpec[];
  note: string;
  /** A segment integrated here instead of read from a scenario run: rows for `extra` frames past its end. */
  synth?: (extra: number) => Float32Array[];
}

interface Feature {
  /** Clip distance of the feature's centre, m. */
  s: number;
  /** Clip time window (s) in which the feature exists: its own segment (stitched clips join different roads). */
  t0: number;
  t1: number;
  length: number;
  height: number;
  kind: RoadFeature['kind'];
  label: string;
}

interface Baked {
  frames: Float32Array[]; // one row per frame
  features: Feature[];
  /** Clip time (s) where each segment's own footage starts (the middle of its incoming cross-fade). */
  marks: number[];
}

const runs = new Map<string, SimResult>();
function run(scenario: string, faults: FaultSpec[] = []): SimResult {
  const key = `${scenario}:${JSON.stringify(faults)}`;
  let r = runs.get(key);
  if (!r) {
    r = runScenario({ scenarioId: scenario, seed: SEED, faults });
    runs.set(key, r);
  }
  return r;
}

const lampBits = (l: CarPose['lamps']) =>
  (l.low ? 1 : 0) |
  (l.high ? 2 : 0) |
  (l.drl ? 4 : 0) |
  (l.brake ? 8 : 0) |
  (l.reverse ? 16 : 0) |
  (l.indicatorL ? 32 : 0) |
  (l.indicatorR ? 64 : 0) |
  (l.hazard ? 128 : 0) |
  (l.brakeL ? 256 : 0) |
  (l.brakeR ? 512 : 0);

function poseRow(row: Float32Array, base: number, p: CarPose) {
  row[base] = p.heave;
  row[base + 1] = p.pitch;
  row[base + 2] = p.roll;
  for (let k = 0; k < 4; k++) {
    row[base + 3 + k] = p.wheelLift[k]!;
    row[base + 7 + k] = p.wheelSpin[k]!;
  }
  row[base + 11] = p.steer;
  row[base + 12] = p.steeringWheel;
}

/** Raw 30 Hz rows of one segment, `extra` frames past its end (for a cross-fade into what follows). */
function sampleSegment(seg: Segment, extra: number): { rows: Float32Array[]; features: readonly RoadFeature[] } {
  if (seg.synth) return { rows: seg.synth(extra), features: [] };
  const sim = run(seg.scenario, seg.faults);
  const n = Math.round((seg.t1 - seg.t0) * HZ) + 1 + extra;
  const rows: Float32Array[] = [];
  for (let i = 0; i < n; i++) {
    const f = frameAt(sim.history, seg.t0 + i / HZ, null);
    const row = new Float32Array(NF);
    row[I_S] = f.s;
    poseRow(row, I_P, f.physical);
    poseRow(row, I_T, f.twin);
    row[I_PL] = lampBits(f.physical.lamps);
    row[I_TL] = lampBits(f.twin.lamps);
    rows.push(row);
  }
  return { rows, features: sim.track.features };
}

/** Clip rows of a firm-stop trace (measured = twin: nothing disagrees on a healthy car), `extra` rows held at rest. */
function firmStopRows(tr: FirmStopTrace, extra: number): Float32Array[] {
  const rows: Float32Array[] = [];
  const LIT = 1 | 4; // low beam + DRL (a night run, as the scenarios)
  const BRAKE = 8 | 256 | 512;
  for (let i = 0; i < tr.n + extra; i++) {
    const k = Math.min(i, tr.n - 1);
    const row = new Float32Array(NF);
    row[I_S] = tr.s[k]!;
    for (const base of [I_P, I_T]) {
      row[base] = tr.heave[k]!;
      row[base + 1] = tr.pitch[k]!;
      row[base + 2] = 0;
      for (let w = 0; w < 4; w++) {
        row[base + 3 + w] = tr.lift[w]![k]!;
        row[base + 7 + w] = tr.spin[w]![k]!;
      }
      row[base + 11] = 0;
      row[base + 12] = 0;
    }
    row[I_PL] = row[I_TL] = LIT | (tr.brake[k] ? BRAKE : 0);
    rows.push(row);
  }
  return rows;
}

const smooth = (x: number) => x * x * (3 - 2 * x);

/** Per-frame rates for RATE fields (difference to the previous row); values for the rest. */
function toRates(rows: Float32Array[]): Float32Array[] {
  return rows.map((r, i) => {
    const out = Float32Array.from(r);
    // a segment's first rate stands in for the step into it (only ever used inside a cross-fade)
    for (const c of RATE) out[c] = i === 0 ? rows[1]![c]! - r[c]! : r[c]! - rows[i - 1]![c]!;
    return out;
  });
}

function mix(a: Float32Array, b: Float32Array, w: number): Float32Array {
  const out = new Float32Array(NF);
  for (let c = 0; c < NF; c++) out[c] = LAMPS.has(c) ? (w < 0.5 ? a[c]! : b[c]!) : a[c]! + (b[c]! - a[c]!) * w;
  return out;
}

/**
 * Concatenate segments (rates), cross-fading `N` frames at every seam, then integrate the rate fields.
 * `loop`: also cross-fade the tail into the head, and append one wrap row (= first row + one step).
 */
function stitch(
  segments: Segment[],
  loop: boolean,
  featureFilter: (seg: number, f: RoadFeature) => boolean,
  featureFrom: (seg: number) => number,
  loopBlend = BLEND,
): Baked {
  const N = Math.round(BLEND * HZ);
  const NL = Math.round(loopBlend * HZ);
  const parts = segments.map((seg, i) => {
    const last = i === segments.length - 1;
    const { rows, features } = sampleSegment(seg, last ? (loop ? NL : 0) : N);
    return { seg, rates: toRates(rows), rows, features };
  });
  const out: Float32Array[] = [];
  const marks: number[] = [];
  const segStartRow: number[] = [];
  parts.forEach((p, i) => {
    const body = p.rates.length - (i === parts.length - 1 ? (loop ? NL : 0) : N);
    if (i === 0) {
      segStartRow.push(0);
      marks.push(0);
      for (let k = 0; k < body; k++) out.push(p.rates[k]!);
      return;
    }
    // the previous part left N overlap rows past its end: blend them with this part's first N rows
    const prev = parts[i - 1]!;
    const tail = prev.rates.slice(prev.rates.length - N);
    const start = out.length;
    for (let k = 0; k < N; k++) out.push(mix(tail[k]!, p.rates[k]!, smooth((k + 0.5) / N)));
    segStartRow.push(start);
    marks.push((start + N / 2) / HZ);
    for (let k = N; k < body; k++) out.push(p.rates[k]!);
  });
  if (loop) {
    // the last part's extra rows wrap onto the head of the clip
    const lastPart = parts[parts.length - 1]!;
    const tail = lastPart.rates.slice(lastPart.rates.length - NL);
    for (let k = 0; k < NL; k++) out[k] = mix(tail[k]!, out[k]!, smooth((k + 0.5) / NL));
  }
  // integrate distance and spins (the first row's rate is the step into frame 0, used for the wrap)
  const wrapStep = Float32Array.from(out[0]!);
  const acc = new Float64Array(NF);
  out.forEach((r, i) => {
    for (const c of RATE) {
      if (i > 0) acc[c] = acc[c]! + r[c]!;
      r[c] = acc[c]!;
    }
  });
  if (loop) {
    const wrap = Float32Array.from(out[0]!);
    for (const c of RATE) wrap[c] = acc[c]! + wrapStep[c]!;
    out.push(wrap);
  }
  // features in clip distance, anchored just after each segment's incoming cross-fade (pure sim from there)
  const features: Feature[] = [];
  const clipEnd = (loop ? out.length - 1 : out.length - 1) / HZ;
  parts.forEach((p, i) => {
    const t0 = marks[featureFrom(i)]!;
    const t1 = i + 1 < marks.length ? marks[i + 1]! : clipEnd;
    const sSim0 = p.rows[N]![I_S]!;
    const sClip0 = out[segStartRow[i]! + N]![I_S]!;
    for (const f of p.features) {
      if (f.height === 0 || !featureFilter(i, f)) continue;
      const mid = f.s + f.length / 2;
      if (mid < sSim0 - 20 || mid > p.rows[p.rows.length - 1]![I_S]! + 20) continue;
      features.push({ s: round(sClip0 + (mid - sSim0)), t0: round(t0), t1: round(t1), length: f.length, height: f.height, kind: f.kind, label: f.label });
    }
  });
  return { frames: out, features, marks };
}

const round = (x: number, k = 1000) => Math.round(x * k) / k;

/** Sim time at which the front axle reaches arc length `s` (from the recorded distance column). */
function frontAxleAt(sim: SimResult, s: number): number {
  const h = sim.history;
  for (let i = 0; i < h.n; i++) if (col(h, F.s, i) + VEHICLE.wheelbase / 2 >= s) return i / h.hz;
  throw new Error(`front axle never reaches s=${s}`);
}

// ------------------------------------------------------------------------------------------------
// The clips
// ------------------------------------------------------------------------------------------------

const city = run('city-breakers');
const breakers = city.track.features.filter((f) => f.kind === 'breaker');
const tBreaker2 = frontAxleAt(city, breakers[1]!.s); // crossed at a steady 10 km/h

/** The motion clip ends just past breaker #2; its firm stop picks up from exactly that speed (the loop wrap). */
const tBreakerExit = round(tBreaker2 + 1.9, 10);
const speedAt = (sim: SimResult, t: number) => frameAt(sim.history, t, null).speedKmh / 3.6;
const exitV = speedAt(city, tBreakerExit);
const exitA = (speedAt(city, tBreakerExit + 0.1) - speedAt(city, tBreakerExit - 0.1)) / 0.2;
const stop = firmStop({ ...FIRM_STOP, v0: exitV, a0: exitA }, HZ);


interface ClipDef {
  name: string;
  loop: boolean;
  segments: Segment[];
  features: (seg: number, f: RoadFeature) => boolean;
  /** Cross-fade across the loop seam (s); longer where the speeds on either side differ more. */
  loopBlend?: number;
  /** The segment from which a feature of segment `seg` is already in the world (default: its own). */
  featureFrom?: (seg: number) => number;
  /** Indices of the segments whose starts become the phase marks (motion only). */
  phases?: number[];
  /** Extra timing written to the manifest (motion: when the firm stop's pedal goes down, when it stands). */
  marks?: Record<string, number>;
}

const CLIPS: ClipDef[] = [
  {
    name: 'cruise',
    loop: true,
    segments: [{ scenario: 'city-breakers', t0: 26.0, t1: 34.0, note: 'steady 15 km/h on the first straight' }],
    features: () => false,
  },
  {
    // the scenario as scripted: ws.fl reads 0 from 0.2 s before speed breaker #2, for 8 s. The run slows to
    // ~10 km/h for the breaker and pulls away after it; the 1 s loop seam eases off for the next one.
    name: 'dropout',
    loop: true,
    loopBlend: 1.0,
    segments: [{ scenario: 'ws-fl-dropout', t0: round(tBreaker2 - 3.0, 10), t1: round(tBreaker2 + 4.0, 10), note: 'speed breaker #2; ws.fl → 0 at the breaker' }],
    features: (_, f) => f.kind === 'breaker',
  },
  {
    name: 'motion',
    loop: true,
    segments: [
      // Brake: pull away from the breaker's exit speed to 30 km/h, then a firm ≈ 0.6 g stop — the ride
      // model's dive, the stop's rebound — and hold it on the brake (lamps on)
      {
        scenario: 'firm-stop (src/core/ride.ts ride model, scripts/firmStop.ts)',
        t0: 0,
        t1: round((stop.n - 1) / HZ),
        note: `pull away to ${Math.round(FIRM_STOP.vCruise * 3.6)} km/h, firm stop at ${FIRM_STOP.decel} m/s², hold (the sim's driver only plans comfort stops)`,
        synth: (extra) => firmStopRows(stop, extra),
      },
      // Reverse: select R, back up, then the last metres into bay P7 (joined at a steady −5 km/h)
      { scenario: 'park-reverse', t0: 31.2, t1: 33.9, note: 'select R, reverse' },
      { scenario: 'park-reverse', t0: 68.6, t1: 71.8, note: 'reverse into bay P7, stop' },
      // Speed breaker: pull away, then city-breakers' breaker #2 at 10 km/h (front axle, then rear) — whose
      // exit speed is where the next loop's firm stop pulls away from
      { scenario: 'park-reverse', t0: 11.2, t1: 13.0, note: 'pull away in D' },
      { scenario: 'city-breakers', t0: round(tBreaker2 - 1.5, 10), t1: tBreakerExit, note: 'speed breaker #2, front then rear axle' },
    ],
    features: (seg, f) => seg === 4 && f.kind === 'breaker',
    // the breaker is on the road from the moment the car pulls away towards it (well out of shot)
    featureFrom: (seg) => (seg === 4 ? 3 : seg),
    phases: [0, 1, 3],
    // segment 0 starts the clip, so its frames are clip frames (the loop blend only touches its first 0.4 s)
    marks: { brakeOn: round(stop.iBrake / HZ), stop: round(stop.iStop / HZ) },
  },
];

mkdirSync(OUT, { recursive: true });
const manifest: Record<string, unknown> = {
  version: 1,
  hz: HZ,
  seed: SEED,
  fields: FIELDS,
  note: 'Baked by scripts/bake-landing.ts from src/core (runScenario + frameAt; the motion clip\'s firm stop: the src/core ride model via scripts/firmStop.ts). Distance and wheel spin are clip-relative.',
  clips: {} as Record<string, unknown>,
};
let total = 0;
let totalGz = 0;
for (const def of CLIPS) {
  const baked = stitch(def.segments, def.loop, def.features, def.featureFrom ?? ((i) => i), def.loopBlend);
  const rows = baked.frames;
  const data = new Float32Array(rows.length * NF);
  rows.forEach((r, i) => data.set(r, i * NF));
  const bytes = Buffer.from(data.buffer);
  writeFileSync(resolve(OUT, `${def.name}.bin`), bytes);
  const gz = gzipSync(bytes, { level: 9 }).length;
  total += bytes.length;
  totalGz += gz;
  const frames = def.loop ? rows.length - 1 : rows.length;
  const duration = def.loop ? frames / HZ : (frames - 1) / HZ;
  (manifest.clips as Record<string, unknown>)[def.name] = {
    file: `${def.name}.bin`,
    rows: rows.length,
    duration: round(duration),
    loop: def.loop,
    features: baked.features,
    phases: def.phases ? def.phases.map((i) => round(baked.marks[i]!)) : undefined,
    marks: def.marks,
    sources: def.segments.map((s) => ({ scenario: s.scenario, t0: s.t0, t1: s.t1, faults: s.faults?.map((f) => f.id), note: s.note })),
  };
  const speed = (rows[rows.length - 1]![I_S]! / duration) * 3.6;
  console.log(
    `${def.name.padEnd(8)} ${rows.length} rows · ${duration.toFixed(2)} s · ${(bytes.length / 1024).toFixed(1)} KB (${(gz / 1024).toFixed(1)} KB gz) · mean ${speed.toFixed(1)} km/h` +
      (def.phases ? ` · phases ${def.phases.map((i) => baked.marks[i]!.toFixed(2)).join(' / ')}` : '') +
      (baked.features.length ? ` · features ${baked.features.map((f) => `${f.kind}@${f.s}`).join(', ')}` : ''),
  );
}
writeFileSync(resolve(OUT, 'manifest.json'), JSON.stringify(manifest, null, 1) + '\n');
console.log(`total ${(total / 1024).toFixed(1)} KB raw, ${(totalGz / 1024).toFixed(1)} KB gzipped → ${OUT}`);
