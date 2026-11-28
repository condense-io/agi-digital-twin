/**
 * What the car, the ghosts and the world do on the landing stage. Scroll never appears here: a beat is
 * chosen by the scroll position, everything that moves runs on the clock.
 *
 *  - `Look` is the state a beat settles into: camera framing, ghost opacity and offsets, x-ray, cruise
 *    speed and the weights of the fault / motion layers. When the beat changes, the director tweens the
 *    current look to `beatLook(...)` with a fixed-duration GSAP timeline (`beatTiming` per channel),
 *    interruptible from wherever it is.
 *  - The car's own motion comes from baked simulation clips (clips.ts) — the 7-DOF ride model, sensors and
 *    twin estimator, replayed by time. `stageFrame` adds what the clips cannot know: the open-loop model's
 *    drift, the twin's lock-on, and the illustrative fault overlays of the failure cards. Until the clips
 *    load (or if they fail) it also scripts the motion itself (`scripted`).
 *
 * No three.js and no GSAP in here: plain numbers, unit-tested in choreo.test.ts / framing.test.ts.
 */
import type { StageSection } from '@/pages/landing/story';
import { MOTION_BRAKE, MOTION_SEQ, motionPhase } from '@/pages/landing/beats';
import { VEHICLE } from '@/core/vehicleSpec';
import { LINK_LAG, LINK_LANE, MODEL_LANE, type CamParams } from './shots';

/** The cruise clip's speed: 15 km/h, steady (city-breakers' first straight). */
export const CRUISE = 15 / 3.6;
const HALF_WB = VEHICLE.wheelbase / 2;
const TAU = Math.PI * 2;

/** The twin rides this far ahead when locked: the residual the chip reports (m). */
export const TWIN_RESIDUAL = 0.02;
/** How far the open-loop model falls behind over the Model beat (m), and how fast (s). */
const DRIFT_MAX = 1.9;
const DRIFT_TAU = 2.6;

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const ss = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
const mod = (x: number, m: number) => ((x % m) + m) % m;

/* ------------------------------------------------------------------------------------------------
 * Look: the tweenable state of a beat
 * ------------------------------------------------------------------------------------------------ */

export interface Look extends CamParams {
  /** Slow orbit-drift amplitude (hero and closing shot; a touch while inspecting sensors). */
  drift: number;
  /** Cruise speed (m/s) the car settles at: the cruise clip plays at speed / CRUISE. */
  speed: number;
  xray: number;
  /** Measured front-wheel steer offset (rad): the steering-bias card. */
  steer: number;
  /** Module-5 thermal alarm, 0..1. */
  hot: number;
  twinA: number;
  /** The twin ghost's offset from the solid car (m): it glides in from the model's lane and locks on. */
  twinDx: number;
  twinDz: number;
  /** 0 = estimate gliding in (full ghost), 1 = locked: a crisp rim around the solid car. */
  twinRim: number;
  modelA: number;
  /** Failure-card layer weights, 0..1: each card's loop fades in and out with its beat. */
  f0: number;
  f1: number;
  f2: number;
  f3: number;
  f4: number;
  /** Motion-sequence layer weight, 0..1. */
  seq: number;
}

export const STATE_KEYS = [
  'drift',
  'speed',
  'xray',
  'steer',
  'hot',
  'twinA',
  'twinDx',
  'twinDz',
  'twinRim',
  'modelA',
  'f0',
  'f1',
  'f2',
  'f3',
  'f4',
  'seq',
] as const satisfies readonly (keyof Look)[];
export type StateKey = (typeof STATE_KEYS)[number];

export function createLook(): Look {
  return {
    az: 0,
    el: 0,
    span: 5,
    spanH: 2.5,
    tx: 0,
    ty: 0.6,
    tz: 0,
    fov: 30,
    x0: -1,
    x1: 1,
    y0: -1,
    y1: 1,
    drift: 0,
    speed: 0,
    xray: 0,
    steer: 0,
    hot: 0,
    twinA: 0,
    twinDx: 0,
    twinDz: TWIN_RESIDUAL,
    twinRim: 1,
    modelA: 0,
    f0: 0,
    f1: 0,
    f2: 0,
    f3: 0,
    f4: 0,
    seq: 0,
  };
}

/** The state a beat settles into (the camera comes from shots.ts). Reduced motion parks the car. */
export function beatLook(section: StageSection, index: number, reduced: boolean, out: Look): Look {
  out.drift = 0;
  out.speed = 0;
  out.xray = 0;
  out.steer = 0;
  out.hot = 0;
  out.twinA = 0;
  out.twinDx = 0;
  out.twinDz = TWIN_RESIDUAL;
  out.twinRim = 1;
  out.modelA = 0;
  out.f0 = out.f1 = out.f2 = out.f3 = out.f4 = 0;
  out.seq = 0;
  switch (section) {
    case 'hero':
      out.drift = 1;
      break;
    case 'twin': // Physical · Model · Twin, all while driving
      out.speed = CRUISE;
      if (index === 1) out.modelA = 1; // its own lane, drifting (stageFrame)
      if (index === 2) out.twinA = 1; // glides over from the model's lane and locks on
      break;
    case 'sensors': // parked and x-rayed
      out.xray = 1;
      out.drift = 0.22;
      break;
    case 'failures':
      out.speed = index === 3 ? 0 : CRUISE; // thermal: the twin recommends a safe stop
      out.twinA = 0.92;
      if (index === 0) out.f0 = 1;
      else if (index === 1) {
        out.f1 = 1;
        out.xray = 0.42; // the solid car dims, so the twin's dive shows through it (and the IMU inside)
      } else if (index === 2) {
        out.f2 = 1;
        out.steer = 0.136; // 0.39° at the road × 20 visual gain
      } else if (index === 3) {
        out.f3 = 1;
        out.xray = 0.8;
        out.hot = 1;
      } else {
        out.f4 = 1;
        // the estimate drives on in its own lane (a full ghost, not a rim) while the frozen car drops back
        out.twinDx = LINK_LANE;
        out.twinRim = 0;
      }
      break;
    case 'motion':
      out.speed = CRUISE;
      out.seq = 1;
      break;
    case 'cta':
      out.drift = 1;
      out.twinA = 0.55;
      break;
  }
  if (reduced) {
    out.speed = 0;
    out.drift = 0;
  }
  return out;
}

export interface Timing {
  /** Seconds. */
  dur: number;
  /** A GSAP ease name. */
  ease: string;
  /** Offset (s) from the start of the transition. */
  delay: number;
}
const T = (dur: number, ease: string, delay = 0): Timing => ({ dur, ease, delay });

/** A camera flight from rest. */
export const CAM_FLIGHT = T(1.4, 'power3.inOut');
/** Retargeting a flight already under way: front-loaded, so it never stalls on a quick scroll. */
export const CAM_RETARGET = T(1.1, 'power2.out');
/** Model → Twin: hold the two-lane view while the twin glides across, then settle on the locked pair. */
export const CAM_AFTER_LOCK = T(1.6, 'power2.inOut', 1.05);
/** Reduced motion: short cross-fades for what fades; everything else cuts. */
export const REDUCED_FADE = T(0.2, 'power1.out');
export const FADES: ReadonlySet<StateKey> = new Set<StateKey>(['twinA', 'modelA', 'xray', 'hot']);

const FADE = T(0.9, 'power2.out');
const OFFSET = T(1.2, 'power3.out');
const SPEED = T(1.8, 'power2.inOut');
const LAYER = T(0.7, 'power2.out');
const COAST = T(2.0, 'power2.out');
const XRAY = T(1.2, 'power2.inOut');
/** Model beat: the model car only shows once the camera has risen over both lanes (see also the gate). */
const MODEL_IN = T(0.45, 'power2.out', 1.05);
const MODEL_OUT = T(0.35, 'power2.out');
/** Twin beat: the estimate appears where the model was, glides across and locks on. */
const TWIN_IN = T(0.35, 'power2.out');
const LOCK_ON = T(1.2, 'expo.out', 0.15);
const RIM_ON = T(0.4, 'power2.out', 1.0);

const DEFAULT_TIMING: Record<StateKey, Timing> = {
  drift: FADE,
  speed: SPEED,
  xray: FADE,
  steer: OFFSET,
  hot: FADE,
  twinA: FADE,
  twinDx: OFFSET,
  twinDz: OFFSET,
  twinRim: FADE,
  modelA: MODEL_OUT,
  f0: LAYER,
  f1: LAYER,
  f2: LAYER,
  f3: LAYER,
  f4: LAYER,
  seq: LAYER,
};

/** Duration, ease and offset of one channel when moving into a beat. */
export function beatTiming(section: StageSection, index: number, key: StateKey): Timing {
  switch (section) {
    case 'twin':
      if (index === 1 && key === 'modelA') return MODEL_IN;
      if (index === 1 && key === 'twinA') return MODEL_OUT;
      if (index === 2 && key === 'twinA') return TWIN_IN;
      if (index === 2 && (key === 'twinDx' || key === 'twinDz')) return LOCK_ON;
      if (index === 2 && key === 'twinRim') return RIM_ON;
      break;
    case 'sensors':
      if (key === 'xray') return XRAY;
      if (key === 'speed') return COAST;
      break;
    case 'failures':
      if (index === 3 && key === 'xray') return XRAY;
      if (index === 3 && key === 'speed') return T(3.0, 'power2.out'); // rolling to a safe stop
      break;
    case 'cta':
      if (key === 'speed') return COAST;
      break;
  }
  return DEFAULT_TIMING[key];
}

/* ------------------------------------------------------------------------------------------------
 * Scripted fallback for the motion beat (used until the baked `motion` clip is loaded): brake → reverse
 * → speed breaker on the same MOTION_SEQ table, so the copy stays in step either way.
 * ------------------------------------------------------------------------------------------------ */

/**
 * The firm stop's steady dive (rad): the ride model's pitch per m/s² (src/core/ride.ts RIDE_GAINS) × 6 m/s² —
 * the baked clip's stop (scripts/firmStop.ts); test/firmStop.test.ts keeps the two in step.
 */
export const FIRM_DIVE = 0.0219;
const FIRM_DECEL = 6;
const BRAKE_ON = MOTION_BRAKE.on; // cruise in, then a firm stop …
const STOP = BRAKE_ON + CRUISE / FIRM_DECEL; // … the body rebounding on its springs as it stands
const REV_ON = MOTION_SEQ.reverse + 0.3; // reverse lamps lead the move
const REV_OFF = MOTION_SEQ.breaker - 1.7;
const GO = MOTION_SEQ.breaker + 0.2; // pull away over the breaker, front axle then rear
const GO_END = MOTION_SEQ.cycle - 1.4;
const V_REV = (2 * 3) / (REV_OFF - REV_ON); // backs up 3 m
const SQUAT = 0.002; // body pitch per m/s² (nose down under deceleration)
/** Where the scripted breaker appears (m ahead) as the car pulls away: just outside the low side shot. */
export const MOTION_BUMP_Z = 5.6;

export interface Kinematics {
  /** Signed speed (m/s). */
  v: number;
  pitch: number;
  heave: number;
  brake: boolean;
  reverse: boolean;
}

/** The scripted sequence at time `t` (s). Speed and body pitch are continuous everywhere, the loop seam included. */
export function seqKinematics(t: number, out: Kinematics): Kinematics {
  const p = mod(t, MOTION_SEQ.cycle);
  out.v = CRUISE;
  out.pitch = 0;
  out.heave = 0;
  if (p >= BRAKE_ON && p < STOP) {
    const x = (p - BRAKE_ON) / (STOP - BRAKE_ON);
    out.v = CRUISE * (1 - x);
    out.pitch = FIRM_DIVE * ss(0, 0.3, x);
  } else if (p >= STOP && p < REV_ON) {
    // standing: the nose springs back up past level and settles (the ride model: ≈ 0.6 s period, 0.2 s decay)
    const tau = p - STOP;
    out.v = 0;
    out.pitch = FIRM_DIVE * Math.exp(-tau / 0.2) * Math.cos((TAU * tau) / 0.6);
  } else if (p >= REV_ON && p < REV_OFF) {
    const d = REV_OFF - REV_ON;
    const x = (p - REV_ON) / d;
    const s = Math.sin(Math.PI * x);
    out.v = -V_REV * s * s;
    out.pitch = SQUAT * V_REV * (Math.PI / d) * Math.sin(TAU * x); // −k·a
  } else if (p >= REV_OFF && p < GO) {
    out.v = 0;
  } else if (p >= GO && p < GO_END) {
    const d = GO_END - GO;
    const x = (p - GO) / d;
    out.v = CRUISE * x * x * (3 - 2 * x);
    out.pitch = -SQUAT * (CRUISE / d) * 6 * x * (1 - x);
  }
  out.brake = p >= BRAKE_ON && p < MOTION_SEQ.reverse;
  out.reverse = p >= MOTION_SEQ.reverse && p < MOTION_SEQ.breaker;
  return out;
}

/* ------------------------------------------------------------------------------------------------
 * The per-frame stage: the look plus everything that runs on the clock
 * ------------------------------------------------------------------------------------------------ */

const DROPOUT_LOOP = 3.4; // s, scripted fallback: a breaker every loop; the FL wheel-speed sensor dies on it
const DROPOUT_BUMP_Z = 7.5;
const IMU_LOOP = 4.0; // s: cruise, hard brake, release
const LINK_LOOP = 6.6; // s: …
const LINK_OUT = 5.2; // … of which the link is out (then the burst arrives and it snaps back)

export interface StageFrame {
  /** Scripted mode: signed speed over the ground (m/s). */
  speed: number;
  /** Clip mode: playback rate of the cruise clip (its speed is CRUISE). */
  rate: number;
  /** Measured body pose additions (rad, m) and front-wheel steer (rad). */
  pitch: number;
  heave: number;
  steer: number;
  lamps: { drl: boolean; low: boolean; brake: boolean; reverse: boolean; hazard: boolean };
  twin: { dx: number; dz: number; pitch: number; heave: number };
  /** The open-loop model car: its lane, drift and weave, and its speed relative to the road. */
  model: { dx: number; dz: number; yaw: number; vRel: number };
  fault: {
    /** Scripted: front-left wheel-speed dropout armed (it freezes once the front axle meets the breaker). */
    dropout: boolean;
    /** Link outage, 0..1: the measured car freezes and greys. */
    stale: number;
    /** How far (m) the frozen measured car has fallen behind (negative). */
    staleLag: number;
  };
  /** Scripted: a breaker to lay ahead of the car: each new id spawns one `spawnZ` m ahead; −1 = none. */
  spawn: number;
  spawnZ: number;
  /** Reduced motion: a breaker held still under the car (m, car frame), or null. */
  bumpStill: number | null;
  /** Sensor called out (content.ts index) or −1. */
  sensor: number;
  /** Failure card acted out or −1. */
  failure: number;
  /** Motion sub-beat (0 brake, 1 reverse, 2 breaker), −1 outside the motion beat. */
  phase: number;
  /** Visual gain on the measured body's pitch and heave (1 = true scale; the brake phase: MOTION_GAIN). */
  gain: number;
}

/**
 * The brake phase's body motion is drawn ×3 — labelled "dive ×3" in its copy: a true 0.6 g dive is 1.3°, a
 * few pixels on screen. The gain eases in while the car pulls away and out while it stands, so it never pops.
 */
export const MOTION_GAIN = 3;

/** 0..1: how much of MOTION_GAIN applies at motion-sequence time `t` (s). */
export function motionGainWeight(t: number): number {
  const p = mod(t, MOTION_SEQ.cycle);
  return ss(0.3, 1.1, p) * (1 - ss(MOTION_SEQ.reverse - 0.9, MOTION_SEQ.reverse - 0.3, p));
}

export interface Clocks {
  /** Director time (s): drives the loops and wander. */
  t: number;
  /** Seconds since the motion sequence (re)started (wall clock: the copy reads the same one). */
  seq: number;
  /** Seconds since each failure card last became active. */
  card: number[];
  /** Seconds since the Model beat last began (the open-loop drift restarts with it). */
  model: number;
}

export function emptyFrame(): StageFrame {
  return {
    speed: 0,
    rate: 0,
    pitch: 0,
    heave: 0,
    steer: 0,
    lamps: { drl: true, low: true, brake: false, reverse: false, hazard: false },
    twin: { dx: 0, dz: 0, pitch: 0, heave: 0 },
    model: { dx: -MODEL_LANE, dz: 0, yaw: 0, vRel: 0 },
    fault: { dropout: false, stale: 0, staleLag: 0 },
    spawn: -1,
    spawnZ: 0,
    bumpStill: null,
    sensor: -1,
    failure: -1,
    phase: -1,
    gain: 1,
  };
}

function resetFrame(f: StageFrame): void {
  f.speed = f.rate = f.pitch = f.heave = f.steer = 0;
  const L = f.lamps;
  L.drl = L.low = true;
  L.brake = L.reverse = L.hazard = false;
  f.twin.dx = f.twin.dz = f.twin.pitch = f.twin.heave = 0;
  f.model.dx = -MODEL_LANE;
  f.model.dz = f.model.yaw = f.model.vRel = 0;
  f.fault.dropout = false;
  f.fault.stale = f.fault.staleLag = 0;
  f.spawn = -1;
  f.spawnZ = 0;
  f.bumpStill = null;
  f.sensor = f.failure = f.phase = -1;
  f.gain = 1;
}

const KIN: Kinematics = { v: 0, pitch: 0, heave: 0, brake: false, reverse: false };

/**
 * One frame of the stage for the active beat. `scripted`: no clips yet — also script the base motion
 * (speed, body, motion sequence, breakers). `still` (reduced motion): nothing drives; every loop is held at
 * a representative pose instead.
 */
export function stageFrame(
  section: StageSection,
  index: number,
  look: Look,
  c: Clocks,
  still: boolean,
  scripted: boolean,
  f: StageFrame,
): StageFrame {
  resetFrame(f);
  const failure = section === 'failures' ? index : -1;
  f.failure = failure;
  f.sensor = section === 'sensors' && index > 0 ? index - 1 : -1;
  f.steer = look.steer;
  let v = still ? 0 : look.speed;

  // 0 · wheel-speed dropout at a breaker (the clip has it from the sim; scripted: a breaker every loop)
  if (failure === 0 && scripted) {
    f.fault.dropout = true;
    if (still) f.bumpStill = HALF_WB;
    else {
      f.spawn = Math.floor((c.card[0] ?? 0) / DROPOUT_LOOP);
      f.spawnZ = DROPOUT_BUMP_Z;
    }
  }

  // 1 · IMU stuck in a hard brake: the twin dives (×5 visual gain), the measured body stays level
  if (look.f1 > 0.001) {
    const ph = still ? 1.4 : mod(c.card[1] ?? 0, IMU_LOOP);
    const dive = ss(0.5, 0.8, ph) * (1 - ss(2.0, 2.5, ph));
    f.twin.pitch += 0.085 * dive * look.f1;
    f.twin.heave -= 0.025 * dive * look.f1;
    v *= 1 - 0.7 * look.f1 * ss(0.5, 2.0, ph) * (1 - ss(2.3, 3.8, ph));
    if (failure === 1 && ph >= 0.5 && ph < 2.2) f.lamps.brake = true;
  }

  // 3 · thermal precursor: hazards on (x-ray, the module alarm and the safe stop live in the look)
  if (failure === 3) f.lamps.hazard = true;

  // 4 · link outage: the measured car freezes, greys and falls behind; the burst snaps it back
  if (look.f4 > 0.001) {
    const ph = still ? 3.2 : mod(c.card[4] ?? 0, LINK_LOOP);
    const out = ph < LINK_OUT ? 1 : Math.exp(-(ph - LINK_OUT) / 0.12);
    const lag = Math.min(LINK_LAG, Math.min(ph, LINK_OUT) * CRUISE * 0.75);
    f.fault.stale = out * look.f4;
    f.fault.staleLag = -lag * out * look.f4;
  }

  // motion · brake → reverse → breaker (the clip plays it; scripted / reduced motion fall back here)
  if (section === 'motion' && still) {
    f.phase = index;
    if (index === 0) {
      f.pitch += FIRM_DIVE; // held in the firm stop's steady dive
      f.lamps.brake = true;
    } else if (index === 1) f.lamps.reverse = true;
    else f.bumpStill = HALF_WB;
  } else if (!still && look.seq > 0.001) {
    if (section === 'motion') f.phase = motionPhase(c.seq);
    if (scripted) {
      const k = seqKinematics(c.seq, KIN);
      v += (k.v - v) * look.seq;
      f.pitch += k.pitch * look.seq;
      f.heave += k.heave * look.seq;
      if (look.seq > 0.5) {
        f.lamps.brake ||= k.brake;
        f.lamps.reverse = k.reverse;
      }
      if (f.phase === 2) {
        f.spawn = Math.floor(c.seq / MOTION_SEQ.cycle);
        f.spawnZ = MOTION_BUMP_Z;
      }
    }
  }
  if (section === 'motion' && look.seq > 0.001) {
    const w = still ? (index === 0 ? 1 : 0) : motionGainWeight(c.seq);
    f.gain = 1 + (MOTION_GAIN - 1) * w * look.seq;
  }
  f.speed = v;
  f.rate = v / CRUISE;

  // the open-loop model: its own lane; it falls behind (speed error) and weaves (heading error)
  const tm = still ? 4 : c.model;
  const drift = DRIFT_MAX * (1 - Math.exp(-tm / DRIFT_TAU));
  const w = still ? 0 : 0.9 * tm;
  f.model.dz = -drift;
  f.model.dx = -MODEL_LANE + (still ? 0 : 0.12 * Math.sin(w));
  f.model.yaw = still ? 0 : (0.12 * 0.9 * Math.cos(w)) / Math.max(1, CRUISE);
  f.model.vRel = still ? 0 : -(DRIFT_MAX / DRIFT_TAU) * Math.exp(-tm / DRIFT_TAU);

  // scripted only: a touch of road texture (the sim's smooth road has none, so clips stay honest)
  if (scripted && !still) {
    const a = Math.min(1, Math.abs(v) / CRUISE);
    const t = c.t;
    const bh = a * (0.0045 * Math.sin(t * TAU * 1.45) + 0.0025 * Math.sin(t * TAU * 2.7 + 1.3));
    const bp = a * (0.0022 * Math.sin(t * TAU * 1.1 + 0.6) + 0.0012 * Math.sin(t * TAU * 2.3 + 2.1));
    const live = 1 - f.fault.stale; // a frozen measurement does not bob
    f.heave += bh * live;
    f.pitch += bp * live;
    f.twin.heave += bh;
    f.twin.pitch += bp;
  }
  // the estimate's residual wanders a little while it is still converging; locked, it holds still
  f.twin.dx = look.twinDx;
  f.twin.dz = look.twinDz + (still ? 0 : 0.012 * (1 - look.twinRim) * Math.sin(c.t * 0.9));

  if (f.fault.stale > 0.5) f.lamps.drl = f.lamps.low = false;
  return f;
}

/** Breaker profile, the sim's half-sine (src/core/track.ts), in metres; x = distance from its centre. */
export function bumpProfile(x: number, length: number, height: number): number {
  const h = length / 2;
  if (x <= -h || x >= h) return 0;
  return height * Math.cos((Math.PI * x) / length);
}

/** Wheel-centre lift for a breaker (`length` × `height`) centred at `bumpZ` (car frame), per corner FL, FR, RL, RR. */
export function wheelLifts(bumpZ: number | null, length: number, height: number, halfWheelbase: number, out: number[]): number[] {
  if (bumpZ === null) {
    out[0] = out[1] = out[2] = out[3] = 0;
    return out;
  }
  const front = bumpProfile(halfWheelbase - bumpZ, length, height);
  const rear = bumpProfile(-halfWheelbase - bumpZ, length, height);
  out[0] = out[1] = front;
  out[2] = out[3] = rear;
  return out;
}
