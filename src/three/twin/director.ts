import * as THREE from 'three';
import type { DriveMode, Health, RoadFeature, TwinFrame } from '@/core/contracts';
import { DRIVER_EYE, VEHICLE, WHEEL_CENTERS } from '@/core/vehicleSpec';
import { lampsFor } from '@/pages/twin/sensorMeta';
import type { CamPin, CamStatus, ShotName } from '@/pages/twin/store';
import type { CarCabin } from '@/three/car';
import type { TrackSampler } from '@/three/env/trackSampler';

/**
 * Camera director (§4A.1). Listens to the TWIN (frame.mode, twin speed, twin pose) — never raw sensors.
 *
 * A shot is a "spec" in the CAR frame (target point + spherical offset + FOV). Transitions interpolate the
 * spec along the shortest azimuth while it rides with the car, so the camera arcs around the body instead
 * of cutting through it. Critically damped springs smooth the result (target 0.15 s, orbit 0.25 s, FOV 0.12 s).
 */

export interface Spec {
  t: THREE.Vector3;
  az: number; // rad, anticlockwise from car forward (90° = left side)
  el: number; // rad
  r: number; // m
  fov: number; // deg (vertical)
}

const D2R = Math.PI / 180;
const newSpec = (): Spec => ({ t: new THREE.Vector3(0, 0.7, 0), az: 35 * D2R, el: 8 * D2R, r: 7, fov: 38 });
const copySpec = (d: Spec, s: Spec) => {
  d.t.copy(s.t);
  d.az = s.az;
  d.el = s.el;
  d.r = s.r;
  d.fov = s.fov;
  return d;
};
const wrapPi = (a: number) => {
  let d = a % (2 * Math.PI);
  if (d > Math.PI) d -= 2 * Math.PI;
  if (d < -Math.PI) d += 2 * Math.PI;
  return d;
};

type Ease = (x: number) => number;
const easeInOutCubic: Ease = (x) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeInOutSine: Ease = (x) => -(Math.cos(Math.PI * x) - 1) / 2;
const easeOutQuart: Ease = (x) => 1 - Math.pow(1 - x, 4);

interface Vel {
  v: number;
}
/** Critically damped spring (Unity SmoothDamp, Game Programming Gems 4 §1.10). */
function damp(cur: number, target: number, vel: Vel, smooth: number, dt: number): number {
  const omega = 2 / Math.max(1e-4, smooth);
  const x = omega * dt;
  const exp = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
  const change = cur - target;
  const temp = (vel.v + omega * change) * dt;
  vel.v = (vel.v - omega * temp) * exp;
  return target + (change + temp) * exp;
}

const BASE_SHOT: Record<DriveMode, ShotName> = {
  PARKED: 'heroFront',
  STOPPED: 'frontQuarter',
  DRIVING: 'sideTrack',
  REVERSING: 'rearQuarter',
};

const BUMP_KINDS = new Set<RoadFeature['kind']>(['hump', 'breaker', 'pothole']);

export interface CarFrame {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface DirectorInput {
  now: number;
  dt: number;
  simT: number;
  playing: boolean;
  rate: number;
  frame: TwinFrame;
  car: CarFrame; // twin root, render space
  track: TrackSampler | null;
  originX: number;
  originZ: number;
  aspect: number;
  reduced: boolean;
  pin: CamPin;
  locked: boolean;
  focusId: string | null;
  focusSeq: number;
  interior: boolean;
  anchorOf: (id: string) => THREE.Vector3 | null;
  body: THREE.Object3D | null; // cabin reference (BodyPivot of the visible car)
  root: THREE.Object3D | null;
  /** the visible model's driver eye and windshield (body space); the q1 values are used when absent */
  cabin?: Pick<CarCabin, 'eye' | 'windshieldCenter' | 'windshieldNormal'> | null;
  look: { yaw: number; pitch: number; fov: number };
  camera: THREE.PerspectiveCamera;
  controlsTarget: THREE.Vector3; // current orbit target (used when leaving manual)
  /** clock for the hero drift; advances only while playing so a paused scene can idle */
  driftT: number;
}

export interface DirectorOutput {
  kind: 'pose' | 'manual';
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  target: THREE.Vector3;
  fov: number;
  near: number;
  /** 0..1 windshield fade for the interior fly-through */
  glass: number;
  inCabin: boolean;
}

interface Overlay {
  kind: 'bump' | 'fault' | 'focus';
  shot: ShotName;
  id?: string;
  since: number;
  until: number;
  prio: number;
  feature?: RoadFeature;
  corner?: number;
  anchorW?: THREE.Vector3; // world coords (floating-origin safe)
  cleared?: boolean;
}

interface Transition {
  from: Spec;
  t0: number;
  dur: number;
  ease: Ease;
}

type InteriorPhase = 'out' | 'entering' | 'in' | 'exiting';

// fallbacks when the input carries no cabin data (the rig's own eye_driver / windshield are preferred)
const WS_CENTRE_Q1 = new THREE.Vector3(0, 1.235, 0.545);
const WS_NORMAL_Q1 = new THREE.Vector3(0, 0.837, 0.547).normalize();
const EYE_Q1 = new THREE.Vector3(DRIVER_EYE[0], DRIVER_EYE[1] + 0.07, DRIVER_EYE[2] - 0.11);
const _eye = new THREE.Vector3();
const _wsC = new THREE.Vector3();
const _wsN = new THREE.Vector3();
function cabinPoints(inp: DirectorInput) {
  const c = inp.cabin;
  if (c) {
    _eye.set(c.eye[0], c.eye[1], c.eye[2]);
    _wsC.set(c.windshieldCenter[0], c.windshieldCenter[1], c.windshieldCenter[2]);
    _wsN.set(c.windshieldNormal[0], c.windshieldNormal[1], c.windshieldNormal[2]).normalize();
  } else {
    _eye.copy(EYE_Q1);
    _wsC.copy(WS_CENTRE_Q1);
    _wsN.copy(WS_NORMAL_Q1);
  }
  return { eye: _eye, wsC: _wsC, wsN: _wsN };
}
const FWD_LOOK = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI);

const _v1 = new THREE.Vector3();
const _v2 = new THREE.Vector3();
const _v3 = new THREE.Vector3();
const _v4 = new THREE.Vector3();
const _m = new THREE.Matrix4();
const _q1 = new THREE.Quaternion();
const _q2 = new THREE.Quaternion();
const _q3 = new THREE.Quaternion();
const _q4 = new THREE.Quaternion();
const _qYaw = new THREE.Quaternion();
const _qPitch = new THREE.Quaternion();
const _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0);

export class Director {
  private init = false;
  private lastSimT = 0;
  private car: CarFrame = { x: 0, y: 0, z: 0, yaw: 0 };
  private yawVel: Vel = { v: 0 };
  // base state
  private baseShot: ShotName = 'heroFront';
  private baseSince = -1e9;
  private lastChange = -1e9;
  private lastEventShot = -1e9;
  private lastBumpShot = -1e9;
  private overlay: Overlay | null = null;
  private pinPrev: CamPin = 'auto';
  private focusSeqPrev = 0;
  private prevHealth = new Map<string, Health>();
  /** this frame's sensors that just turned ALARM (reused every frame) */
  private readonly newAlarms: string[] = [];
  private trans: Transition | null = null;
  // springs
  private live = newSpec();
  private out = newSpec();
  private sv = { tx: { v: 0 }, ty: { v: 0 }, tz: { v: 0 }, az: { v: 0 }, el: { v: 0 }, r: { v: 0 }, fov: { v: 0 } };
  // dips (reduced motion / long jumps)
  private dip: { t0: number; dur: number; cut: boolean } | null = null;
  private frozen: { pos: THREE.Vector3; quat: THREE.Quaternion; fov: number } | null = null;
  // manual
  private manual = false;
  private manualLast = 0;
  // interior
  private phase: InteriorPhase = 'out';
  private phaseT0 = 0;
  private flyFrom = { pos: new THREE.Vector3(), quat: new THREE.Quaternion(), fov: 40 };
  private curve = new THREE.CatmullRomCurve3([new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]);
  private result: DirectorOutput = {
    kind: 'pose',
    pos: new THREE.Vector3(),
    quat: new THREE.Quaternion(),
    target: new THREE.Vector3(),
    fov: 40,
    near: 0.1,
    glass: 1,
    inCabin: false,
  };
  /** Written in place every frame: copy it before keeping it (the runtime publishes a fresh object). */
  readonly status: CamStatus = { mode: 'AUTO', shot: 'heroFront', resumeIn: null };

  private setStatus(mode: CamStatus['mode'], shot: ShotName, resumeIn: number | null) {
    const s = this.status;
    s.mode = mode;
    s.shot = shot;
    s.resumeIn = resumeIn;
  }

  /** User dragged (> 4 px) or zoomed: hand the camera to camera-controls. */
  enterManual(now: number) {
    if (this.phase !== 'out') return;
    this.manual = true;
    this.manualLast = now;
    this.overlay = null;
    this.trans = null;
  }
  noteManual(now: number) {
    if (this.manual) this.manualLast = now;
  }
  get isManual() {
    return this.manual;
  }
  /** A director move is under way (a shot transition, a dip-cut or a cabin fly-in / out): labels stay hidden. */
  get inFlight() {
    return this.trans !== null || this.dip !== null || this.phase === 'entering' || this.phase === 'exiting';
  }
  get interiorPhase() {
    return this.phase;
  }
  /** World → render shift after a floating-origin move. */
  shiftOrigin(dx: number, dz: number) {
    this.car.x -= dx;
    this.car.z -= dz;
    if (this.frozen) this.frozen.pos.x -= dx;
    if (this.frozen) this.frozen.pos.z -= dz;
  }
  dipAmount(now: number): number {
    if (!this.dip) return 0;
    const k = (now - this.dip.t0) / this.dip.dur;
    if (k >= 1) {
      this.dip = null;
      return 0;
    }
    return 1 - Math.abs(2 * k - 1);
  }

  update(inp: DirectorInput): DirectorOutput {
    const { now, dt, frame } = inp;
    // ── car frame (twin root). Position exact (camera never lags the car); yaw lightly smoothed.
    const expected = this.lastSimT + (inp.playing ? dt * inp.rate : 0);
    const jumped = this.init && Math.abs(inp.simT - expected) > Math.max(0.6, dt * inp.rate * 3);
    const snap = !this.init || jumped;
    this.init = true;
    this.lastSimT = inp.simT;
    this.car.x = inp.car.x;
    this.car.y = inp.car.y;
    this.car.z = inp.car.z;
    if (snap) {
      this.car.yaw = inp.car.yaw;
      this.yawVel.v = 0;
    } else {
      const target = this.car.yaw + wrapPi(inp.car.yaw - this.car.yaw);
      this.car.yaw = damp(this.car.yaw, target, this.yawVel, 0.12, dt);
    }

    // ── health transitions (events) — refreshed silently on snap
    const newAlarms = this.newAlarms;
    newAlarms.length = 0;
    for (let i = 0; i < frame.sensors.length; i++) {
      const r = frame.sensors[i]!;
      const prev = this.prevHealth.get(r.id);
      if (!snap && r.health === 'ALARM' && prev !== undefined && prev !== 'ALARM') newAlarms.push(r.id);
      if (prev !== r.health) this.prevHealth.set(r.id, r.health);
    }

    // ── interior has top priority
    if (inp.interior && (this.phase === 'out' || this.phase === 'exiting')) this.beginInterior(inp, true);
    else if (!inp.interior && (this.phase === 'in' || this.phase === 'entering')) this.beginInterior(inp, false);
    if (this.phase !== 'out') {
      const r = this.updateInterior(inp);
      if (r) return r;
    }

    // ── pins (C) and focus requests are user commands: they end manual control
    const pinChanged = inp.pin !== this.pinPrev;
    this.pinPrev = inp.pin;
    const focusReq = inp.focusSeq !== this.focusSeqPrev && inp.focusId !== null;
    this.focusSeqPrev = inp.focusSeq;
    if ((pinChanged || focusReq) && this.manual) this.leaveManual(inp, false);

    // ── manual: resume after 6 s idle unless locked
    if (this.manual) {
      const idle = now - this.manualLast;
      if (!inp.locked && inp.pin === 'auto' && idle >= 6) this.leaveManual(inp, true);
      else {
        this.setStatus(inp.locked ? 'LOCKED' : 'MANUAL', this.activeShot(inp), inp.locked ? null : Math.max(0, 6 - idle));
        this.result.kind = 'manual';
        this.result.inCabin = false;
        this.result.glass = 1;
        this.result.near = 0.1;
        return this.result;
      }
    }

    const auto = inp.pin === 'auto' && !inp.locked;
    const eventsOk = auto && !inp.reduced;

    // ── base shot from the twin's drive mode, debounced (dwell 2.5 s, ≤ 1 change / 1.2 s)
    const wantBase = BASE_SHOT[frame.mode];
    if (snap) {
      this.baseShot = wantBase;
      this.baseSince = now;
      this.trans = null;
      if (this.overlay?.kind !== 'focus') this.overlay = null;
    } else if (wantBase !== this.baseShot && auto && now - this.baseSince >= 2.5 && now - this.lastChange >= 1.2) {
      const intoParked = wantBase === 'heroFront';
      this.baseShot = wantBase;
      this.baseSince = now;
      if (!this.overlay) {
        this.lastChange = now;
        this.startTransition(inp, intoParked ? 2.0 : 1.4, intoParked ? easeInOutSine : easeInOutCubic);
      }
    }

    // ── focus (user selection) overlay
    if (focusReq && inp.focusId) {
      this.setOverlay(inp, { kind: 'focus', shot: 'sensorFocus', id: inp.focusId, since: now, until: now + 6, prio: 10 }, 0.9, easeOutQuart);
    }
    if (this.overlay?.kind === 'focus') {
      if (inp.focusId !== this.overlay.id) this.endOverlay(inp);
      else if (inp.locked) this.overlay.until = now + 6;
    }

    // ── event shots: new ALARM (fault) and bumps ahead
    if (eventsOk && !snap) {
      for (const id of newAlarms) {
        const high = lampsFor(id).some((l) => frame.tellTales[l] === 'RED');
        const prio = high ? 3 : 1;
        const cooldownOk = now - this.lastEventShot >= 8;
        if (inp.anchorOf(id) && (!this.overlay || this.overlay.prio < prio) && (cooldownOk || high)) {
          this.setOverlay(inp, { kind: 'fault', shot: 'sensorFocus', id, since: now, until: now + 3.5, prio }, 0.9, easeOutQuart);
          this.lastEventShot = now;
          break;
        }
      }
      if (!this.overlay && inp.track && now - this.lastBumpShot >= 3 && now - this.lastEventShot >= 8) {
        const v = Math.abs(frame.speedKmh) / 3.6;
        if (v > 1.5) {
          const front = frame.s + VEHICLE.wheelbase / 2;
          for (const f of inp.track.geo.features) {
            if (!BUMP_KINDS.has(f.kind)) continue;
            const ds = inp.track.delta(front, f.s);
            if (ds > 0 && ds / v < 1.35) {
              this.startBump(inp, f);
              break;
            }
          }
        }
      }
    }

    // ── overlay lifetime
    const ov = this.overlay;
    if (ov) {
      if (ov.kind === 'bump' && inp.track && ov.feature && !ov.cleared) {
        const rear = frame.s - VEHICLE.wheelbase / 2;
        if (inp.track.delta(ov.feature.s + ov.feature.length, rear) > 0) {
          ov.cleared = true;
          ov.until = Math.min(ov.until, now + 0.6);
        }
      }
      if (now >= ov.until || (!auto && ov.kind !== 'focus')) this.endOverlay(inp);
    }
    if (pinChanged) this.startTransition(inp, 1.4, easeInOutCubic);

    // ── evaluate the live spec of the active shot, blend any transition, spring it
    const shot = this.activeShot(inp);
    this.evalShot(shot, inp, this.live);
    let target = this.live;
    if (this.trans) {
      const k = (now - this.trans.t0) / this.trans.dur;
      if (k >= 1) this.trans = null;
      else target = this.blend(this.trans.from, this.live, this.trans.ease(Math.max(0, k)), _blend);
    }
    const resetSprings = snap || (this.dip !== null && this.dip.cut && now >= this.dip.t0 + this.dip.dur / 2);
    if (resetSprings && this.dip) this.dip.cut = false;
    this.spring(target, dt, resetSprings);

    // ── compose world pose
    const res = this.result;
    res.kind = 'pose';
    res.inCabin = false;
    res.glass = 1;
    res.near = 0.1;
    this.toWorld(this.out, res.pos, res.target);
    const floorY = inp.car.y - VEHICLE.hover;
    if (shot !== 'wheelLow') res.pos.y = Math.max(res.pos.y, floorY + 0.3);
    _m.lookAt(res.pos, res.target, UP);
    res.quat.setFromRotationMatrix(_m);
    res.fov = this.out.fov;

    // reduced motion / dip-cut: hold the old picture until the midpoint of the dip
    if (this.dip && this.dip.cut && this.frozen) {
      res.pos.copy(this.frozen.pos);
      res.quat.copy(this.frozen.quat);
      res.fov = this.frozen.fov;
    } else this.frozen = null;

    this.setStatus(inp.locked ? 'LOCKED' : inp.pin !== 'auto' ? 'PINNED' : 'AUTO', shot, null);
    return res;
  }

  // ───────────────────────── shots ─────────────────────────

  private activeShot(inp: DirectorInput): ShotName {
    if (this.overlay) return this.overlay.shot;
    if (inp.pin !== 'auto') return inp.pin;
    return this.baseShot;
  }

  private fitR(r: number, needW: number, fov: number, aspect: number) {
    const half = Math.atan(Math.tan((fov * D2R) / 2) * Math.max(0.3, aspect));
    return Math.max(r, needW / (2 * Math.tan(half)));
  }

  private evalShot(name: ShotName, inp: DirectorInput, out: Spec): Spec {
    const v = Math.abs(inp.frame.speedKmh);
    const a = inp.aspect;
    switch (name) {
      case 'heroFront': {
        const drift = inp.reduced ? 0 : 8 * Math.sin((2 * Math.PI * inp.driftT) / 24);
        out.t.set(0, 0.72, 1.55);
        out.az = (35 + drift) * D2R;
        out.el = 9 * D2R;
        out.fov = 38;
        out.r = this.fitR(6.2, 6.2, out.fov, a);
        break;
      }
      case 'frontQuarter':
        out.t.set(0, 0.75, 1.85);
        out.az = 25 * D2R;
        out.el = 5 * D2R;
        out.fov = 40;
        out.r = this.fitR(5.2, 5.6, out.fov, a);
        break;
      case 'sideTrack': {
        const lead = Math.min(0.03 * v, 2.5);
        out.t.set(0, 0.68, lead);
        out.az = 90 * D2R;
        out.el = 6 * D2R;
        out.fov = Math.min(45, 32 + 0.12 * v);
        out.r = this.fitR(5.5 + 0.06 * v, 6.8 + lead, out.fov, a);
        break;
      }
      case 'rearQuarter':
        out.t.set(0, 0.5, -5.0);
        out.az = 160 * D2R;
        out.el = 18 * D2R;
        out.fov = 42;
        out.r = this.fitR(6.5, 6.5, out.fov, a);
        break;
      case 'chase':
        out.t.set(0, 0.95, 2.2);
        out.az = 180 * D2R;
        out.el = 11 * D2R;
        out.fov = 48;
        out.r = this.fitR(8.0, 5.5, out.fov, a);
        break;
      case 'topDown':
        out.t.set(0, 0, 1.2);
        out.az = 180 * D2R;
        out.el = 66 * D2R;
        out.fov = 42;
        out.r = this.fitR(15, 9, out.fov, a);
        break;
      case 'wheelLow':
        this.evalWheelLow(inp, out);
        break;
      case 'sensorFocus':
        this.evalSensor(inp, out);
        break;
      case 'driverEye':
        break;
    }
    // No HUD compensation here: the runtime shifts the lens (camera view offset) so the target lands in
    // the middle of the band the HUD and the controls leave free (TwinRuntime.safe).
    return out;
  }

  private evalWheelLow(inp: DirectorInput, out: Spec) {
    const ov = this.overlay;
    if (!ov?.anchorW || !ov.feature || !inp.track) return this.evalShot('sideTrack', inp, out);
    const corner = ov.corner ?? 0;
    const side = corner % 2 === 0 ? 1 : -1;
    const mid = ov.feature.s + ov.feature.length / 2;
    // follow the wheel that is crossing: the front one until its axle is past the bump, then the rear one
    const ax = VEHICLE.wheelbase / 2;
    const frontPast = inp.track.delta(inp.frame.s + ax, mid) < -0.9;
    const wc = WHEEL_CENTERS[corner]!;
    out.t.set(side * Math.abs(wc[0]) * 0.8, 0.42, frontPast ? -ax : ax);
    // the camera is anchored in the world at the bump; express it as a spec around the moving target
    _v1.set(ov.anchorW.x - inp.originX, ov.anchorW.y, ov.anchorW.z - inp.originZ);
    this.worldToLocal(_v1, _v2);
    _v2.sub(out.t);
    out.r = Math.max(0.5, _v2.length());
    out.el = Math.asin(Math.max(-1, Math.min(1, _v2.y / out.r)));
    out.az = Math.atan2(_v2.x, _v2.z);
    out.fov = 38;
  }

  private evalSensor(inp: DirectorInput, out: Spec) {
    const id = this.overlay?.id;
    const a = id ? inp.anchorOf(id) : null;
    if (!a) return this.evalShot(BASE_SHOT[inp.frame.mode], inp, out);
    out.t.copy(a);
    let az: number;
    let el: number;
    let r: number;
    if (Math.abs(a.x) > 0.45 && Math.abs(a.z) < 1.9) {
      az = Math.sign(a.x) * (70 + (8 * a.z) / 1.25);
      el = 13;
      r = 3.2;
    } else if (a.z >= 1.5) {
      az = a.x >= 0 ? 24 : -24;
      el = 15;
      r = 3.4;
    } else if (a.z <= -1.5) {
      az = a.x >= 0 ? 152 : -152;
      el = 15;
      r = 3.4;
    } else {
      az = 50;
      el = 36;
      r = 3.9;
    }
    out.az = az * D2R;
    out.el = el * D2R;
    out.fov = 35;
    out.r = this.fitR(r, 2.6, out.fov, inp.aspect);
  }

  // ───────────────────────── overlays & transitions ─────────────────────────

  private setOverlay(inp: DirectorInput, ov: Overlay, dur: number, ease: Ease) {
    this.overlay = ov;
    this.lastChange = inp.now;
    this.startTransition(inp, dur, ease);
  }

  private endOverlay(inp: DirectorInput) {
    this.overlay = null;
    this.lastChange = inp.now;
    this.startTransition(inp, 0.9, easeInOutCubic);
  }

  private startBump(inp: DirectorInput, f: RoadFeature) {
    const track = inp.track!;
    const corner = f.side === 'right' ? 1 : 0;
    const side = corner === 0 ? 1 : -1;
    const s = { x: 0, y: 0, z: 0, yaw: 0 };
    track.sample(f.s + f.length / 2, s);
    const d = side * (VEHICLE.track / 2 + 3.7);
    const anchorW = new THREE.Vector3(s.x + Math.cos(s.yaw) * d, s.y + 0.35, s.z - Math.sin(s.yaw) * d);
    this.lastBumpShot = inp.now;
    this.lastEventShot = inp.now;
    this.overlay = { kind: 'bump', shot: 'wheelLow', since: inp.now, until: inp.now + 4, prio: 2, feature: f, corner, anchorW };
    this.lastChange = inp.now;
    // a long jump gets a 150 ms dip-cut instead of a fly-by
    _v1.set(anchorW.x - inp.originX, anchorW.y, anchorW.z - inp.originZ);
    const far = _v1.distanceTo(inp.camera.position) > 12;
    if (far) this.startDip(inp, 0.15);
    else this.startTransition(inp, 0.7, easeOutQuart);
  }

  private startTransition(inp: DirectorInput, dur: number, ease: Ease) {
    if (inp.reduced) {
      this.startDip(inp, 0.25);
      return;
    }
    this.trans = { from: copySpec(newSpec(), this.out), t0: inp.now, dur, ease };
  }

  private startDip(inp: DirectorInput, dur: number) {
    this.trans = null;
    this.dip = { t0: inp.now, dur, cut: true };
    this.frozen = { pos: inp.camera.position.clone(), quat: inp.camera.quaternion.clone(), fov: inp.camera.fov };
  }

  private leaveManual(inp: DirectorInput, resume: boolean) {
    this.manual = false;
    // capture the current camera as a car-frame spec so the hand-back is seamless
    this.captureSpec(inp.camera.position, inp.controlsTarget, inp.camera.fov, this.out);
    copySpec(this.live, this.out);
    for (const k of Object.values(this.sv)) k.v = 0;
    if (resume) this.trans = inp.reduced ? null : { from: copySpec(newSpec(), this.out), t0: inp.now, dur: 1.0, ease: easeInOutCubic };
    if (resume && inp.reduced) this.startDip(inp, 0.25);
  }

  private blend(a: Spec, b: Spec, k: number, out: Spec): Spec {
    out.t.lerpVectors(a.t, b.t, k);
    out.az = a.az + wrapPi(b.az - a.az) * k;
    out.el = a.el + (b.el - a.el) * k;
    out.r = a.r + (b.r - a.r) * k;
    out.fov = a.fov + (b.fov - a.fov) * k;
    return out;
  }

  private spring(target: Spec, dt: number, reset: boolean) {
    const o = this.out;
    if (reset) {
      copySpec(o, target);
      for (const k of Object.values(this.sv)) k.v = 0;
      return;
    }
    o.t.x = damp(o.t.x, target.t.x, this.sv.tx, 0.15, dt);
    o.t.y = damp(o.t.y, target.t.y, this.sv.ty, 0.15, dt);
    o.t.z = damp(o.t.z, target.t.z, this.sv.tz, 0.15, dt);
    o.az = damp(o.az, o.az + wrapPi(target.az - o.az), this.sv.az, 0.25, dt);
    o.el = damp(o.el, target.el, this.sv.el, 0.25, dt);
    o.r = damp(o.r, target.r, this.sv.r, 0.25, dt);
    o.fov = damp(o.fov, target.fov, this.sv.fov, 0.12, dt);
  }

  // ───────────────────────── frames ─────────────────────────

  private toWorld(spec: Spec, pos: THREE.Vector3, target: THREE.Vector3) {
    const c = Math.cos(this.car.yaw);
    const s = Math.sin(this.car.yaw);
    const { x: tx, y: ty, z: tz } = spec.t;
    target.set(this.car.x + tx * c + tz * s, this.car.y + ty, this.car.z - tx * s + tz * c);
    const ce = Math.cos(spec.el);
    const ox = spec.r * ce * Math.sin(spec.az);
    const oy = spec.r * Math.sin(spec.el);
    const oz = spec.r * ce * Math.cos(spec.az);
    pos.set(target.x + ox * c + oz * s, target.y + oy, target.z - ox * s + oz * c);
  }

  private worldToLocal(w: THREE.Vector3, out: THREE.Vector3) {
    const c = Math.cos(this.car.yaw);
    const s = Math.sin(this.car.yaw);
    const dx = w.x - this.car.x;
    const dz = w.z - this.car.z;
    return out.set(dx * c - dz * s, w.y - this.car.y, dx * s + dz * c);
  }

  private captureSpec(pos: THREE.Vector3, target: THREE.Vector3, fov: number, out: Spec) {
    this.worldToLocal(target, out.t);
    this.worldToLocal(pos, _v2);
    _v2.sub(out.t);
    out.r = Math.max(0.5, _v2.length());
    out.el = Math.asin(Math.max(-1, Math.min(1, _v2.y / out.r)));
    out.az = Math.atan2(_v2.x, _v2.z);
    out.fov = fov;
  }

  // ───────────────────────── interior (§4A.2) ─────────────────────────

  private beginInterior(inp: DirectorInput, enter: boolean) {
    const body = inp.reduced ? inp.root : inp.body;
    if (!body) return;
    body.updateWorldMatrix(true, false);
    _m.copy(body.matrixWorld).invert();
    this.flyFrom.pos.copy(inp.camera.position).applyMatrix4(_m);
    body.getWorldQuaternion(_q1);
    this.flyFrom.quat.copy(_q1.invert()).multiply(inp.camera.quaternion);
    this.flyFrom.fov = inp.camera.fov;
    this.phase = enter ? 'entering' : 'exiting';
    this.phaseT0 = inp.now;
    this.manual = false;
    this.overlay = null;
    this.trans = null;
    if (inp.reduced) this.startDip(inp, 0.25);
  }

  private updateInterior(inp: DirectorInput): DirectorOutput | null {
    const body = inp.reduced ? inp.root : inp.body;
    if (!body) {
      this.phase = 'out';
      return null;
    }
    body.updateWorldMatrix(true, false);
    const res = this.result;
    res.kind = 'pose';
    const now = inp.now;
    const bodyQ = body.getWorldQuaternion(_q1);
    const cab = cabinPoints(inp);
    const WS_CENTRE = cab.wsC;
    const WS_NORMAL = cab.wsN;
    // inside pose (body space): eye + look-around
    const eye = _v1.copy(cab.eye);
    if (inp.reduced) eye.y += 0; // level horizon: root has yaw only
    _qYaw.setFromAxisAngle(UP, inp.look.yaw);
    _e.set(inp.look.pitch, 0, 0);
    _qPitch.setFromEuler(_e);
    const insideQ = _q2.copy(_qYaw).multiply(FWD_LOOK).multiply(_qPitch);

    if (this.phase === 'entering' || this.phase === 'in') {
      const dur = 1.6;
      const k = this.phase === 'in' || inp.reduced ? 1 : Math.min(1, (now - this.phaseT0) / dur);
      if (k >= 1) this.phase = 'in';
      const u = easeInOutCubic(k);
      const p1 = _v3.copy(WS_CENTRE).addScaledVector(WS_NORMAL, 2.2);
      const pts = this.curve.points;
      pts[0]!.copy(this.flyFrom.pos);
      pts[1]!.copy(p1);
      pts[2]!.copy(WS_CENTRE);
      pts[3]!.copy(eye);
      const local = k >= 1 ? eye : this.curve.getPoint(u, _v2);
      const lq = k >= 1 ? insideQ : _qYaw.copy(this.flyFrom.quat).slerp(insideQ, u);
      res.pos.copy(local).applyMatrix4(body.matrixWorld);
      res.quat.copy(bodyQ).multiply(lq);
      res.fov = k >= 1 ? inp.look.fov : this.flyFrom.fov + (65 - this.flyFrom.fov) * u;
      res.near = k > 0.5 ? 0.02 : 0.1;
      res.glass = k >= 1 ? 0 : 1 - smoothstep(0.56, 0.69, k);
      res.inCabin = k > 0.5;
      _v2.set(0, 0, -1).applyQuaternion(res.quat);
      res.target.copy(res.pos).addScaledVector(_v2, 6);
      this.setStatus('CABIN', 'driverEye', null);
      return this.holdDuringDip(res, now, true);
    }

    // exiting: eye → windshield → above the hood → the director's current shot (live)
    const dur = 1.2;
    const k = inp.reduced ? 1 : Math.min(1, (now - this.phaseT0) / dur);
    const u = easeInOutCubic(k);
    const shot = this.activeShot(inp);
    this.baseShot = BASE_SHOT[inp.frame.mode];
    this.evalShot(shot === 'driverEye' ? this.baseShot : shot, inp, this.live);
    const wPos = _v2;
    const wTarget = _v3;
    this.toWorld(this.live, wPos, wTarget);
    _m.copy(body.matrixWorld).invert();
    const shotLocal = _v4.copy(wPos).applyMatrix4(_m);
    const pts = this.curve.points;
    pts[0]!.copy(this.flyFrom.pos);
    pts[1]!.copy(WS_CENTRE);
    pts[2]!.copy(WS_CENTRE).addScaledVector(WS_NORMAL, 2.2);
    pts[3]!.copy(shotLocal);
    const local = this.curve.getPoint(u, _v1);
    _m.lookAt(wPos, wTarget, UP);
    const shotQ = _q3.setFromRotationMatrix(_m);
    const shotLocalQ = _q4.copy(bodyQ).invert().multiply(shotQ);
    res.pos.copy(local).applyMatrix4(body.matrixWorld);
    res.quat.copy(bodyQ).multiply(_qYaw.copy(this.flyFrom.quat).slerp(shotLocalQ, u));
    res.fov = this.flyFrom.fov + (this.live.fov - this.flyFrom.fov) * u;
    res.near = k < 0.4 ? 0.02 : 0.1;
    res.glass = smoothstep(0.25, 0.45, k);
    res.inCabin = k < 0.4;
    res.target.copy(wTarget);
    if (k >= 1) {
      this.phase = 'out';
      copySpec(this.out, this.live);
      for (const v of Object.values(this.sv)) v.v = 0;
      this.baseSince = now;
    }
    this.setStatus('CABIN', 'driverEye', null);
    return this.holdDuringDip(res, now, false);
  }

  /** Reduced motion: keep the previous picture until the dip is fully dark, then cut. */
  private holdDuringDip(res: DirectorOutput, now: number, entering: boolean): DirectorOutput {
    if (!this.dip || !this.dip.cut) return res;
    if (now >= this.dip.t0 + this.dip.dur / 2) {
      this.dip.cut = false;
      return res;
    }
    if (this.frozen) {
      res.pos.copy(this.frozen.pos);
      res.quat.copy(this.frozen.quat);
      res.fov = this.frozen.fov;
      res.glass = entering ? 1 : 0;
      res.near = entering ? 0.1 : 0.02;
      res.inCabin = !entering;
    }
    return res;
  }
}

const _blend = newSpec();
function smoothstep(a: number, b: number, x: number) {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
