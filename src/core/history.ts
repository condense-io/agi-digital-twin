/**
 * Columnar frame history (typed arrays, transferable) and frame reconstruction with interpolation.
 * Layout is static (derived from EXPOSED_SENSORS), so worker and main thread agree without a schema.
 * Column c of a block occupies [c·n, (c+1)·n) of that block's array.
 */
import type {
  CarPose,
  DriveMode,
  Gear,
  Health,
  LampState,
  RoadFeature,
  RoadFeatureAhead,
  SensorReading,
  TellTaleId,
  TellTaleState,
  TrackGeometry,
  TwinEvent,
  TwinFrame,
} from './contracts';
import { TELL_TALES } from './contracts';
import { EXPOSED_SENSORS, limitReason } from './sensors';
import { VEHICLE } from './vehicleSpec';

export const SENSOR_COUNT = EXPOSED_SENSORS.length;
export const POSE_STRIDE = 13; // heave, pitch, roll, lift×4, spin×4, steer, steeringWheel
export const PO = { heave: 0, pitch: 1, roll: 2, lift: 3, spin: 7, steer: 11, sw: 12 } as const;

export const F = {
  s: 0,
  x: 1,
  z: 2,
  yaw: 3,
  hover: 4,
  phys: 5,
  twin: 5 + POSE_STRIDE,
  speed: 5 + 2 * POSE_STRIDE,
  accLong: 6 + 2 * POSE_STRIDE,
  accLat: 7 + 2 * POSE_STRIDE,
  accVert: 8 + 2 * POSE_STRIDE,
  yawRate: 9 + 2 * POSE_STRIDE,
  swDeg: 10 + 2 * POSE_STRIDE,
  brakeBar: 11 + 2 * POSE_STRIDE,
  soc: 12 + 2 * POSE_STRIDE,
  packV: 13 + 2 * POSE_STRIDE,
  packA: 14 + 2 * POSE_STRIDE,
  powerKw: 15 + 2 * POSE_STRIDE,
  tMax: 16 + 2 * POSE_STRIDE,
  /** per sensor: measured, twin, residual */
  sensors: 17 + 2 * POSE_STRIDE,
} as const;
/** Raw (pre-validation) value per sensor, appended after the measured / twin / residual triplets. */
export const F_RAW = F.sensors + 3 * SENSOR_COUNT;
export const F32_COLS = F_RAW + SENSOR_COUNT;

export const U8 = { mode: 0, gear: 1, health: 2, flags: 2 + SENSOR_COUNT, tell: 2 + 2 * SENSOR_COUNT } as const;
/** Reading quality per sensor (QUALITY_CODES), appended after the tell-tales. */
export const U8_QUALITY = U8.tell + TELL_TALES.length;
export const U8_COLS = U8_QUALITY + SENSOR_COUNT;
export const QUALITY_CODES = ['ok', 'implausible', 'missing'] as const;

export const U16 = { physLamps: 0, twinLamps: 1, persist: 2, persistOf: 2 + SENSOR_COUNT } as const;
export const U16_COLS = U16.persistOf + SENSOR_COUNT;

export const HEALTH_CODES: readonly Health[] = ['NORMAL', 'PENDING', 'ALARM', 'STALE', 'NO_DATA'];
export const MODE_CODES: readonly DriveMode[] = ['PARKED', 'DRIVING', 'STOPPED', 'REVERSING'];
export const TELL_CODES: readonly TellTaleState[] = ['OFF', 'INFO', 'YELLOW', 'RED', 'NOT_AVAILABLE'];
export const DIAG_CODES = [undefined, 'SENSOR', 'PROCESS', 'AMBIGUOUS'] as const;
const GEARS: readonly Gear[] = ['P', 'R', 'N', 'D'];

export const FLAG_VIRTUAL = 1;

export interface FrameHistory {
  hz: number;
  n: number;
  durationS: number;
  time: Float64Array;
  f32: Float32Array;
  u8: Uint8Array;
  u16: Uint16Array;
  events: TwinEvent[];
}

export function allocHistory(n: number, hz: number): FrameHistory {
  return {
    hz,
    n,
    durationS: (n - 1) / hz,
    time: new Float64Array(n),
    f32: new Float32Array(F32_COLS * n),
    u8: new Uint8Array(U8_COLS * n),
    u16: new Uint16Array(U16_COLS * n),
    events: [],
  };
}

/** Buffers to transfer from the worker (zero-copy). */
export function historyTransferables(h: FrameHistory): ArrayBuffer[] {
  return [h.time.buffer, h.f32.buffer, h.u8.buffer, h.u16.buffer] as ArrayBuffer[];
}

const lampsFromBits = (b: number): LampState => ({
  low: (b & 1) !== 0,
  high: (b & 2) !== 0,
  drl: (b & 4) !== 0,
  brake: (b & 8) !== 0,
  reverse: (b & 16) !== 0,
  indicatorL: (b & 32) !== 0,
  indicatorR: (b & 64) !== 0,
  hazard: (b & 128) !== 0,
  brakeL: (b & 256) !== 0,
  brakeR: (b & 512) !== 0,
});

/** Next road feature ahead of the leading axle (behind the car when reversing). */
export function nextFeatureAt(features: readonly RoadFeature[], s: number, reversing: boolean): RoadFeatureAhead | null {
  const half = VEHICLE.wheelbase / 2;
  let best: RoadFeature | null = null;
  let bestD = Number.POSITIVE_INFINITY;
  if (!reversing) {
    const front = s + half;
    for (const f of features) {
      if (f.s + f.length < front) continue;
      const d = Math.max(0, f.s - front);
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
  } else {
    const rear = s - half;
    for (const f of features) {
      if (f.s > rear) continue;
      const d = Math.max(0, rear - (f.s + f.length));
      if (d < bestD) {
        bestD = d;
        best = f;
      }
    }
  }
  return best ? { kind: best.kind, distanceM: bestD, heightM: best.height, label: best.label } : null;
}

/** Read one sample of a column (no interpolation). */
export function col(h: FrameHistory, c: number, i: number): number {
  return h.f32[c * h.n + i]!;
}

/**
 * Interpolated frame at time t: numbers lerp, booleans / states / sensor readings step (floor frame).
 * Wheel spin and yaw are stored unwrapped, so they lerp correctly.
 */
export function frameAt(h: FrameHistory, t: number, track: TrackGeometry | null): TwinFrame {
  const n = h.n;
  const u = Math.min(Math.max(t * h.hz, 0), n - 1);
  const i = Math.floor(u);
  const j = Math.min(i + 1, n - 1);
  const f = u - i;
  const a = h.f32;
  const lerp = (c: number) => {
    const x = a[c * n + i]!;
    return x + (a[c * n + j]! - x) * f;
  };
  const u8 = (c: number) => h.u8[c * n + i]!;
  const u16 = (c: number) => h.u16[c * n + i]!;

  const shared = { x: lerp(F.x), z: lerp(F.z), yaw: lerp(F.yaw), hover: lerp(F.hover) };
  const pose = (base: number, lampBits: number): CarPose => ({
    ...shared,
    heave: lerp(base + PO.heave),
    pitch: lerp(base + PO.pitch),
    roll: lerp(base + PO.roll),
    wheelLift: [lerp(base + PO.lift), lerp(base + PO.lift + 1), lerp(base + PO.lift + 2), lerp(base + PO.lift + 3)],
    wheelSpin: [lerp(base + PO.spin), lerp(base + PO.spin + 1), lerp(base + PO.spin + 2), lerp(base + PO.spin + 3)],
    steer: lerp(base + PO.steer),
    steeringWheel: lerp(base + PO.sw),
    lamps: lampsFromBits(lampBits),
  });

  const sensors: SensorReading[] = EXPOSED_SENSORS.map((d, k) => {
    const m = a[(F.sensors + 3 * k) * n + i]!;
    const tw = a[(F.sensors + 3 * k + 1) * n + i]!;
    const r = a[(F.sensors + 3 * k + 2) * n + i]!;
    const health = HEALTH_CODES[u8(U8.health + k)] ?? 'NO_DATA';
    const flags = u8(U8.flags + k);
    const diag = DIAG_CODES[(flags >> 1) & 3];
    const reading: SensorReading = {
      id: d.id,
      label: d.label,
      group: d.group,
      unit: d.unit,
      measured: Number.isNaN(m) ? null : m,
      twin: Number.isNaN(tw) ? null : tw,
      residual: Number.isNaN(r) ? null : r,
      health,
      virtual: (flags & FLAG_VIRTUAL) !== 0,
    };
    const rawV = a[(F_RAW + k) * n + i]!;
    const quality = QUALITY_CODES[u8(U8_QUALITY + k)] ?? 'ok';
    reading.raw = Number.isNaN(rawV) ? null : rawV;
    reading.quality = quality;
    if (d.valid) reading.validRange = [d.valid[0], d.valid[1]];
    if (quality === 'implausible' && d.valid && !Number.isNaN(rawV)) reading.reason = limitReason(d.valid, d.unit, rawV);
    else if (quality === 'missing') reading.reason = 'No value reported';
    if (health === 'PENDING') reading.persist = { count: u16(U16.persist + k), of: u16(U16.persistOf + k) };
    if (diag && health !== 'NORMAL' && health !== 'NO_DATA') reading.diagnosis = diag;
    return reading;
  });

  const tellTales = {} as Record<TellTaleId, TellTaleState>;
  TELL_TALES.forEach((id, k) => {
    tellTales[id] = TELL_CODES[u8(U8.tell + k)] ?? 'OFF';
  });

  const s = lerp(F.s);
  const gear = GEARS[u8(U8.gear)] ?? 'P';
  const mode = MODE_CODES[u8(U8.mode)] ?? 'PARKED';
  const time = h.time[i]! + (h.time[j]! - h.time[i]!) * f;
  return {
    t: time,
    s,
    physical: pose(F.phys, u16(U16.physLamps)),
    twin: pose(F.twin, u16(U16.twinLamps)),
    mode,
    gear,
    speedKmh: lerp(F.speed),
    accel: { long: lerp(F.accLong), lat: lerp(F.accLat), vert: lerp(F.accVert) },
    yawRateDps: lerp(F.yawRate),
    steeringWheelDeg: lerp(F.swDeg),
    brakeBar: lerp(F.brakeBar),
    battery: { soc: lerp(F.soc), packV: lerp(F.packV), packA: lerp(F.packA), powerKw: lerp(F.powerKw), tMaxC: lerp(F.tMax) },
    sensors,
    tellTales,
    nextFeature: track ? nextFeatureAt(track.features, s, gear === 'R' || mode === 'REVERSING') : null,
  };
}
