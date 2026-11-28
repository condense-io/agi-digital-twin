/**
 * The twin: sensors → analytical-redundancy cross-checks → residuals → RuleState per sensor → health,
 * diagnosis (SENSOR / PROCESS / AMBIGUOUS), virtual substitution, tell-tales, drive mode, and the two
 * poses that the 3D view renders:
 *   - physical: built from MEASURED channels only (a frozen wheel-speed sensor freezes that solid wheel);
 *   - twin:     built from the twin estimates (keeps spinning, steering and pitching correctly).
 * The twin never reads truth except where a real twin has the same information: map-matched position
 * (x / z / yaw / s are shared by both poses), the road map, BCM lamp commands and the BMS contactor state.
 */
import type { FaultSpec, Health, TellTaleId, TellTaleState, TwinEvent } from './contracts';
import { TELL_TALES } from './contracts';
import { thermalStep } from './battery';
import { allocHistory, F, F_RAW, FLAG_VIRTUAL, type FrameHistory, HEALTH_CODES, MODE_CODES, PO, QUALITY_CODES, TELL_CODES, U16, U8, U8_QUALITY } from './history';
import { fmtNumber, fmtRange, withUnit } from './format';
import { LAMP_SOURCES } from './lamps';
import { USS_MOUNTS } from './obstacles';
import { G, RIDE_GAINS, RideModel } from './ride';
import { RuleState } from './rules';
import type { ScenarioDef } from './scenarios';
import { ALL_SENSORS, ChannelSampler, faultActive, faultHits, RIDE_HEIGHT_IDS, type SensorDef } from './sensors';
import { LANE_LEFT, LANE_RIGHT } from './track';
import { createExpandedTwin, isExpandedId, type ExpandedTick } from './twinExpanded';
import { GEAR_CODE, LAMP, POWERTRAIN, rollingResistance, type TruthHistory, wheelKinFactor } from './vehicle';
import { VEHICLE } from './vehicleSpec';

export const TWIN_HZ = 100;
export const FRAME_HZ = 50;
/**
 * Deceleration (m/s², from the force balance) above which the twin is in its firm-braking regime. Comfort
 * stops (the scenarios' driver, ≤ 1.6 m/s²) never reach it; the opt-in firm stops (≈ 6 m/s²) do.
 */
export const FIRM_DECEL = 2.25;
/** The lag-free estimate starts blending in here (comfort stops peak at ≈ 1.6 m/s² from the force balance). */
export const FIRM_BLEND = 1.85;

const DEG = Math.PI / 180;
const RAD2DEG = 180 / Math.PI;
const L = VEHICLE.wheelbase;
const HALF_WB = L / 2;
const R0 = VEHICLE.wheelRadius;
const RATIO = VEHICLE.steeringRatio;
const GR = VEHICLE.gearRatio;
const RPM = 60 / (2 * Math.PI);

type DriveModeCode = 0 | 1 | 2 | 3; // PARKED, DRIVING, STOPPED, REVERSING
type Diag = 0 | 1 | 2 | 3; // none, SENSOR, PROCESS, AMBIGUOUS
const DIAG_NAME = ['—', 'SENSOR', 'PROCESS', 'AMBIGUOUS'] as const;

interface Channel {
  def: SensorDef;
  sampler: ChannelSampler;
  truth: (k: number) => number;
  faults: FaultSpec[];
  active: FaultSpec[];
}

interface Exposed extends Channel {
  idx: number;
  rule: RuleState;
  persistN: number;
  persistBumpN: number;
  twin: number | null;
  residual: number | null;
  health: Health;
  diag: Diag;
  virtual: boolean;
  /** Physical validation: consecutive implausible samples, valid samples since, alarm latched, event emitted. */
  badN: number;
  goodN: number;
  implActive: boolean;
  implEvent: boolean;
  /** Implausible samples needed to ALARM: >= 0.3 s or 3 samples at the channel rate, whichever is longer. */
  needN: number;
}

/** Median of the finite values in buf[0..count) (sorts in place); NaN when none. */
function median(buf: number[], count: number): number {
  let m = 0;
  for (let i = 0; i < count; i++) {
    const x = buf[i]!;
    if (Number.isFinite(x)) buf[m++] = x;
  }
  if (m === 0) return Number.NaN;
  for (let i = 1; i < m; i++) {
    const x = buf[i]!;
    let j = i - 1;
    while (j >= 0 && buf[j]! > x) {
      buf[j + 1] = buf[j]!;
      j--;
    }
    buf[j + 1] = x;
  }
  return m % 2 ? buf[(m - 1) / 2]! : 0.5 * (buf[m / 2 - 1]! + buf[m / 2]!);
}

const lp = (dt: number, tau: number) => dt / (tau + dt);

/** Drive mode with the §4A.1 hysteresis, driven by the TWIN speed and the selected gear. */
class ModeMachine {
  mode: DriveModeCode = 0;
  private gear = -1;
  private gearT = 2;
  private tFast = 0;
  private tSlow = 0;
  private tNeg = 0;

  step(dt: number, v: number, gear: number): DriveModeCode {
    if (gear !== this.gear) {
      if (this.gear >= 0) this.gearT = 0;
      this.gear = gear;
    } else this.gearT += dt;
    this.tFast = v > 2.0 ? this.tFast + dt : 0;
    this.tSlow = Math.abs(v) < 0.5 ? this.tSlow + dt : 0;
    this.tNeg = v < -0.2 ? this.tNeg + dt : 0;
    const m = this.mode;
    let next: DriveModeCode = m;
    if (gear === GEAR_CODE.P && this.gearT >= 2.0) next = 0;
    else if ((gear === GEAR_CODE.R && this.gearT >= 0.4) || this.tNeg >= 0.5) next = 3;
    else if (gear !== GEAR_CODE.P && this.tFast >= 0.8) next = 1;
    else if (m === 1 && this.tSlow >= 1.5) next = 2;
    else if (m === 3 && gear !== GEAR_CODE.R && gear !== GEAR_CODE.P && this.gearT >= 0.4 && this.tSlow >= 1.5) next = 2;
    this.mode = next;
    return next;
  }
}

/** Reference-s ranges where a map-known road feature is under either axle (+ margin). */
function bumpMask(def: ScenarioDef): (s: number) => boolean {
  const res = 0.25;
  const n = Math.ceil(def.track.length / res) + 1;
  const mask = new Uint8Array(n);
  for (const f of def.track.geometry.features) {
    if (f.kind !== 'hump' && f.kind !== 'breaker' && f.kind !== 'pothole' && f.kind !== 'rumble') continue;
    const a = Math.max(0, Math.floor((f.s - HALF_WB - 1.5) / res));
    const b = Math.min(n - 1, Math.ceil((f.s + f.length + HALF_WB + 1.5) / res));
    for (let i = a; i <= b; i++) mask[i] = 1;
  }
  return (s: number) => {
    const i = Math.round(s / res);
    return i >= 0 && i < n && mask[i] === 1;
  };
}

/** Run sensors + twin over a truth history; returns the recorded frame history (FRAME_HZ). */
export function runTwin(def: ScenarioDef, truth: TruthHistory, faults: readonly FaultSpec[]): FrameHistory {
  const n = truth.n;
  const dt = 1 / TWIN_HZ;
  const frameDiv = TWIN_HZ / FRAME_HZ;
  const nFrames = Math.floor((n - 1) / frameDiv) + 1;
  const hist = allocHistory(nFrames, FRAME_HZ);
  const events: TwinEvent[] = hist.events;
  const track = def.track;
  const profile = track.profile;
  const tAmb = def.ambient.tAmbC;
  const inBump = bumpMask(def);
  const P = POWERTRAIN;

  // ── truth accessors (what each physical sensor would see) ──
  const T: Record<string, (k: number) => number> = {
    motor: (k) => truth.motorOmega[k]! * RPM,
    'inverter.tq': (k) => truth.motorTorque[k]!,
    imu: (k) => truth.ax[k]! + G * Math.sin(truth.pitch[k]!),
    'imu.ay': (k) => truth.ay[k]! + G * Math.sin(truth.roll[k]!),
    'imu.az': (k) => truth.az[k]!,
    'imu.gx': (k) => truth.rollRate[k]!,
    'imu.gy': (k) => truth.pitchRate[k]!,
    'imu.gz': (k) => truth.yawRate[k]! * RAD2DEG,
    sas: (k) => truth.delta[k]! * RATIO * RAD2DEG,
    brake: (k) => truth.brakeBar[k]!,
    gnss: (k) => Math.abs(truth.v[Math.max(0, k - 10)]!) * 3.6, // 100 ms receiver latency
    'bms.pack': (k) => truth.packI[k]!,
    'bms.v': (k) => truth.packV[k]!,
    'bms.soc': (k) => truth.soc[k]! * 100,
    'lamp.brake_l': (k) => ((truth.lamps[k]! & LAMP.brakeL) !== 0 ? P.lampCurrentA : 0),
    'lamp.brake_r': (k) => ((truth.lamps[k]! & LAMP.brakeR) !== 0 ? P.lampCurrentA : 0),
    gear: (k) => truth.gear[k]!,
  };
  ['fl', 'fr', 'rl', 'rr'].forEach((c, i) => {
    // Active (Hall) sensors with a direction bit; below ~0.3 km/h they report 0.
    T[`ws.${c}`] = (k) => {
      const v = truth.omega[i]![k]! * R0 * 3.6;
      return Math.abs(v) < 0.3 ? 0 : v;
    };
    T[`tpms.${c}`] = (k) => truth.tyreP[i]![k]!;
    T[`susp.${c}`] = (k) => truth.lift[i]![k]!;
  });
  for (let m = 1; m <= 8; m++) T[`bms.mod${m}`] = (k) => truth.modT[m - 1]![k]!;
  // expanded suite
  ['fl', 'fr', 'rl', 'rr'].forEach((c, i) => {
    T[`rh.${c}`] = (k) => truth.travel[i]![k]! * 1000;
  });
  T['pedal.acc'] = (k) => truth.pedalAcc[k]!;
  T['pedal.brk'] = (k) => truth.brakeSwitch[k]!;
  T['motor.temp'] = (k) => truth.motorT[k]!;
  T['inv.temp'] = (k) => truth.invT[k]!;
  T['cool.tin'] = (k) => truth.coolTin[k]!;
  T['cool.flow'] = (k) => truth.coolFlow[k]!;
  T['cool.pump'] = (k) => truth.pumpDuty[k]!;
  T['bms.vmin'] = (k) => truth.cellMin[k]!;
  T['bms.vmax'] = (k) => truth.cellMax[k]!;
  T['hv.iso'] = (k) => truth.isoKohm[k]!;
  USS_MOUNTS.forEach((m, j) => {
    T[m.id] = (k) => truth.uss[j]![k]!;
  });
  T['camera.fc'] = (k) => truth.camCount[k]!;
  T['radar.tgt'] = (k) => truth.radarCount[k]!;
  T['amb.temp'] = (k) => truth.ambT[k]!;
  T['lv.batt'] = (k) => truth.lvV[k]!;

  const chans = new Map<string, Channel>();
  const exposed: Exposed[] = [];
  for (const d of ALL_SENSORS) {
    const fn = T[d.id];
    if (!fn) throw new Error(`No truth accessor for sensor '${d.id}'`);
    const c: Channel = {
      def: d,
      sampler: new ChannelSampler(d, def.seed, TWIN_HZ),
      truth: fn,
      faults: faults.filter((f) => faultHits(f.target, d.id)),
      active: [],
    };
    chans.set(d.id, c);
    if (d.exposed && d.rule) {
      const persistN = Math.max(1, Math.round(d.rule.persistS * d.rateHz));
      const persistBumpN = Math.max(1, Math.round((d.rule.persistBumpS ?? d.rule.persistS) * d.rateHz));
      exposed.push(
        Object.assign(c, {
          idx: exposed.length,
          rule: new RuleState({
            id: `${d.id}:residual`,
            feature: `${d.id}.residual`,
            op: 'absGt' as const,
            threshold: d.rule.threshold,
            clear: d.rule.clear,
            persist: persistN,
            severity: d.rule.severity,
          }),
          persistN,
          persistBumpN,
          twin: null,
          residual: null,
          health: 'NO_DATA' as Health,
          diag: 0 as Diag,
          virtual: false,
          badN: 0,
          goodN: 0,
          implActive: false,
          implEvent: false,
          needN: Math.max(3, Math.ceil(0.3 * d.rateHz - 1e-9)),
        }),
      );
    }
  }
  const E = (id: string) => {
    const e = exposed.find((x) => x.def.id === id);
    if (!e) throw new Error(`exposed channel ${id}`);
    return e;
  };
  const C = (id: string) => chans.get(id)!.sampler;
  const ws = [E('ws.fl'), E('ws.fr'), E('ws.rl'), E('ws.rr')];
  const motor = E('motor');
  const imu = E('imu');
  const imuAy = E('imu.ay');
  const imuGz = E('imu.gz');
  const sas = E('sas');
  const brake = E('brake');
  const gnss = E('gnss');
  const tpms = [E('tpms.fl'), E('tpms.fr'), E('tpms.rl'), E('tpms.rr')];
  const pack = E('bms.pack');
  const mod5 = E('bms.mod5');
  const lampL = E('lamp.brake_l');
  const lampR = E('lamp.brake_r');
  const invTq = C('inverter.tq');
  const imuAz = C('imu.az');
  const imuGx = C('imu.gx');
  const imuGy = C('imu.gy');
  const bmsV = C('bms.v');
  const bmsSoc = C('bms.soc');
  const gearCh = C('gear');
  const mods = [1, 2, 3, 4, 5, 6, 7, 8].map((m) => C(`bms.mod${m}`));
  const susp = ['fl', 'fr', 'rl', 'rr'].map((c) => C(`susp.${c}`));
  // expanded suite (twinExpanded.ts)
  const rh = RIDE_HEIGHT_IDS.map((id) => E(id));
  const pedalAcc = E('pedal.acc');
  const pedalBrk = E('pedal.brk');
  const motorTemp = E('motor.temp');
  const invTemp = E('inv.temp');
  const coolTin = E('cool.tin');
  const coolFlow = E('cool.flow');
  const coolPump = E('cool.pump');
  const vmin = E('bms.vmin');
  const vmax = E('bms.vmax');
  const hvIso = E('hv.iso');
  const uss = USS_MOUNTS.map((m) => E(m.id));
  const camFc = E('camera.fc');
  const radarTgt = E('radar.tgt');
  const ambT = E('amb.temp');
  const lvBatt = E('lv.batt');
  const xt = createExpandedTwin(
    { rh, pedalAcc, pedalBrk, motorTemp, invTemp, coolTin, coolFlow, coolPump, vmin, vmax, hvIso, uss, camera: camFc, radar: radarTgt, amb: ambT, lv: lvBatt },
    track.geometry,
    tAmb,
  );
  const xTick: ExpandedTick = {
    k: 0,
    t: 0,
    dt,
    ign: true,
    gear: 0,
    bcm: 0,
    vTwin: 0,
    pose: { x: 0, z: 0, yaw: 0 },
    twinRide: null as unknown as RideModel,
    tq: null,
    rpm: null,
    packI: 0,
    packV: null,
    modT: [],
    brakeBar: null,
    imuNormal: true,
    brakeNormal: true,
  };
  const modVals: (number | null)[] = [null, null, null, null, null, null, null, null];
  // Firm braking (opt-in firm stops, > 2.6 m/s² from the force balance): comfort stops never get there (≤ 1.5).
  // While firm, the IMU and the ride model use the lag-free force-balance deceleration instead of the
  // differentiated wheel speeds (≈ 0.14 s behind), and the brake rule skips the pressure ramps.
  let firmUntil = -1;
  let axPhys = 0;
  const axPhysHist = new Float64Array(31);
  let brakeRampUntil = -1;
  // a firm stop's last ~40 ms: the wheel sensors read 0 below 0.3 km/h while the car still decelerates
  let stopGateUntil = -1;
  let vRefPrev = 0;
  // a stuck IMU repeats its value exactly (its noise never does): keeps an alarm from toggling as the residual
  // passes through zero
  let imuLast = Number.NaN;
  let imuSame = 0;

  // ── twin state ──
  const buf: number[] = [0, 0, 0, 0, 0];
  const uW = [0, 0, 0, 0];
  const twinWs = [0, 0, 0, 0];
  let vTwin = 0;
  let axTwin = 0;
  const vHist = new Float64Array(11);
  let rW = 0;
  let rSas = Number.NaN;
  let rMap = 0;
  let rGyro = Number.NaN;
  const rr = [1, 1, 1, 1];
  const pCold = [0, 0, 0, 0];
  const pCal = [false, false, false, false];
  const tyreT = [tAmb, tAmb, tAmb, tAmb];
  const modTwin = new Float64Array(8);
  const modCal = [false, false, false, false, false, false, false, false];
  const modRes = new Float64Array(8);
  const curRes = new Float64Array(50);
  let curN = 0;
  let curSum = 0;
  let lastV = 0;
  let lastITwin = 0;
  let lampOutageL = false;
  let lampOutageR = false;
  const twinRide = new RideModel();
  const road = new Float64Array(4);
  const mode = new ModeMachine();
  let prevMode: DriveModeCode = 0;
  let redSince = -1;

  // ── physical-pose state (measured channels only) ──
  const physSpin = [0, 0, 0, 0];
  const twinSpin = [0, 0, 0, 0];
  let sasHeld = 0;
  let pitchHat = 0;
  let rollHat = 0;
  let vh = 0;
  let hv = 0;
  let azMean = 0; // slow mean of a_z: removes accelerometer bias before the double integration
  const liftHeld = [0, 0, 0, 0];
  const Kp = RIDE_GAINS.pitchPerDecel;
  const Kr = RIDE_GAINS.rollPerLatAccel;
  const aAtt = 1 - lp(dt, 2.0); // complementary filter: gyro above ≈ 0.08 Hz, dive model below
  // Heave: 2nd-order complementary observer — IMU a_z above ≈ 0.2 Hz, measured wheel positions below.
  const wH = 2 * Math.PI * 0.2;
  const kH1 = wH * wH;
  const kH2 = 2 * 0.7 * wH;

  const aV = lp(dt, 0.04);
  const aA = lp(dt, 0.05);
  const aR = lp(dt, 0.15);

  // Fault / feature event bookkeeping.
  const started = new Set<string>();
  const ended = new Set<string>();
  const feats = track.geometry.features;
  const hitFwd = new Uint8Array(feats.length);
  const hitRev = new Uint8Array(feats.length);

  const diagnose = (id: string): Diag => {
    const xd = xt.diagnose(id);
    if (xd !== null) return xd;
    const wsBad = (except: number) => ws.some((w, j) => j !== except && w.rule.state !== 'NORMAL');
    if (id.startsWith('ws.')) return wsBad(ws.findIndex((w) => w.def.id === id)) ? 3 : 1;
    switch (id) {
      case 'motor':
        return wsBad(-1) ? 3 : 1;
      case 'imu':
        return ws.some((w) => w.rule.state === 'ALARM') ? 3 : 1;
      case 'imu.ay':
        return Math.abs(rW - rMap) < 0.02 ? 1 : 3;
      case 'imu.gz':
        return Number.isFinite(rSas) && Math.abs(rSas - rW) < 0.02 ? 1 : 3;
      case 'sas':
        return Number.isFinite(rGyro) && Math.abs(rGyro - rW) < 0.02 ? 1 : 3;
      case 'brake': {
        const ax = imu.sampler.value;
        return ax !== null && imu.rule.state === 'NORMAL' && Math.abs(ax - (imu.twin ?? 0)) < 0.7 ? 1 : 3;
      }
      case 'bms.pack':
        return motor.rule.state === 'NORMAL' ? 1 : 3;
      case 'bms.mod5':
        return Math.abs(modRes[3]!) > 0.5 || Math.abs(modRes[5]!) > 0.5 ? 2 : 1;
      case 'lamp.brake_l':
        return lampOutageL ? 2 : 1;
      case 'lamp.brake_r':
        return lampOutageR ? 2 : 1;
      default:
        if (id.startsWith('tpms.')) {
          const i = tpms.findIndex((c) => c.def.id === id);
          return Math.abs(1 - rr[i]!) > 0.003 ? 2 : 1;
        }
        return 1; // gnss and others: isolated against the wheel consensus
    }
  };

  // Feeding-group liveness (a whole stream group gone stale = link outage → NOT_AVAILABLE; a single
  // dead sensor inside a live group is a sensor fault → amber).
  // (evaluated lazily, once per group and tick: tell() only asks about groups whose channels are stale)
  const groupMembers = new Map<string, Channel[]>();
  for (const c of chans.values()) {
    const g = groupMembers.get(c.def.group);
    if (g) g.push(c);
    else groupMembers.set(c.def.group, [c]);
  }
  const groupAlive = new Map<string, boolean>();
  let groupT = Number.NaN;
  const refreshGroups = (t: number) => {
    groupT = t;
    groupAlive.clear();
  };
  const isGroupAlive = (group: string): boolean => {
    let alive = groupAlive.get(group);
    if (alive === undefined) {
      alive = false;
      for (const c of groupMembers.get(group) ?? []) {
        const smp = c.sampler;
        if (smp.everValid && groupT - smp.lastValidT <= c.def.staleAfterS) {
          alive = true;
          break;
        }
      }
      groupAlive.set(group, alive);
    }
    return alive;
  };
  // the channels of each lamp, in TELL_TALES order (lamps.ts is the mapping)
  const lampChans = TELL_TALES.map((id) => LAMP_SOURCES[id].ids.map((sid) => E(sid)));
  /** The vehicle-network lamp: amber on a message timeout (a STALE channel); n/a when every stream is gone. */
  const timeoutLamp = (chs: readonly Exposed[]): TellTaleState => {
    if (chs.every((c) => (c.health === 'STALE' || c.health === 'NO_DATA') && !isGroupAlive(c.def.group))) return 'NOT_AVAILABLE';
    return chs.some((c) => c.health === 'STALE') ? 'YELLOW' : 'OFF';
  };
  const tell = (chs: readonly Exposed[], redOnProcess = false, redOnHigh = false): TellTaleState => {
    if (chs.every((c) => (c.health === 'STALE' || c.health === 'NO_DATA') && !isGroupAlive(c.def.group))) return 'NOT_AVAILABLE';
    let st: TellTaleState = 'OFF';
    for (const c of chs) {
      if (c.health === 'ALARM') {
        if ((redOnProcess && c.diag === 2) || (redOnHigh && c.def.rule?.severity === 'high')) return 'RED';
        st = 'YELLOW';
      } else if (c.health === 'STALE') st = 'YELLOW';
    }
    return st;
  };

  const push = (e: TwinEvent) => events.push(e);
  const t2 = (t: number) => Math.round(t * 1000) / 1000;

  for (let k = 0; k < n; k++) {
    const t = k / TWIN_HZ;

    // ── fault onset / end ──
    for (const f of faults) {
      if (!started.has(f.id) && t >= f.atS) {
        started.add(f.id);
        push({ t: t2(t), kind: 'fault', id: f.id, to: 'ACTIVE', severity: 'medium', message: `Fault ${f.kind} injected on ${f.target}` });
      }
      if (f.durationS !== undefined && started.has(f.id) && !ended.has(f.id) && t >= f.atS + f.durationS) {
        ended.add(f.id);
        push({ t: t2(t), kind: 'fault', id: f.id, from: 'ACTIVE', to: 'CLEARED', message: `Fault ${f.kind} on ${f.target} ended` });
      }
    }

    // ── sampling (each channel at its own rate, sample-and-hold) ──
    for (const c of chans.values()) {
      c.active.length = 0;
      for (const f of c.faults) if (faultActive(f, t)) c.active.push(f);
      c.sampler.sample(k, t, c.truth, c.active);
    }

    const s = truth.s[k]!; // map-matched position (shared by both poses)
    const kap = track.kappaAt(s);
    const bump = inBump(s);
    const ign = truth.ignition[k] === 1; // BMS contactor status
    const gear = gearCh.value ?? truth.gear[k]!;
    const kinF = Math.sqrt(1 + L * L * kap * kap);

    // ── speed consensus: 4 yaw-compensated wheel speeds + motor (open differential) ──
    for (let i = 0; i < 4; i++) {
      const w = ws[i]!.sampler.value;
      uW[i] = w !== null && !ws[i]!.virtual ? w / 3.6 / wheelKinFactor(i, kap) : Number.NaN;
    }
    const rpm = motor.sampler.value;
    const uM = rpm !== null && !motor.virtual ? ((rpm / RPM / GR) * R0) / kinF : Number.NaN;
    buf[0] = uW[0]!;
    buf[1] = uW[1]!;
    buf[2] = uW[2]!;
    buf[3] = uW[3]!;
    buf[4] = uM;
    const vCons = median(buf, 5);
    vTwin += ((Number.isFinite(vCons) ? vCons : vTwin) - vTwin) * aV;
    vHist[k % 11] = vTwin;
    const axRaw = k >= 10 ? (vTwin - vHist[(k - 10) % 11]!) / 0.1 : 0;
    axTwin += (axRaw - axTwin) * aA;

    // ── firm braking: the lag-free deceleration from the force balance (motor torque, brake line, drag) ──
    {
      const vRef = Number.isFinite(vCons) ? vCons : vTwin;
      const pB = brake.sampler.value;
      const sgn = Math.abs(vRef) < 0.05 ? 0 : Math.sign(vRef);
      const fMot = ((invTq.value ?? 0) * GR * P.gearEff) / R0;
      axPhys = (fMot - P.brakeGainNPerBar * (pB !== null && !brake.virtual ? pB : 0) * sgn - rollingResistance(vRef)) / P.mEff;
      if (axPhys < -FIRM_DECEL) firmUntil = t + 1.0;
      if (t < firmUntil && Math.abs(vRefPrev) > 0.05 && Math.abs(vRef) <= 0.05) stopGateUntil = t + 0.15;
      vRefPrev = vRef;
      if (k >= 30 && Math.abs(axPhys - axPhysHist[(k - 30) % 31]!) > 0.6) brakeRampUntil = t + 0.25;
      axPhysHist[k % 31] = axPhys;
    }
    const firm = t < firmUntil;
    // blended in from FIRM_BLEND (weight exactly 0 below it, so comfort driving is untouched), full once firm
    const wFirm = firm ? 1 : Math.min(1, Math.max(0, (-axPhys - FIRM_BLEND) / (FIRM_DECEL - FIRM_BLEND)));
    const axBest = wFirm > 0 && brake.rule.state === 'NORMAL' && !brake.virtual && brake.sampler.value !== null ? axTwin + wFirm * (axPhys - axTwin) : axTwin;

    // ── yaw rate: rear (undriven) wheel difference, SAS kinematics, map; 2-of-3 by median ──
    const wl = ws[2]!.sampler.value;
    const wr = ws[3]!.sampler.value;
    const rearOk = wl !== null && wr !== null && !ws[2]!.virtual && !ws[3]!.virtual;
    rW += ((rearOk ? (wr - wl) / 3.6 / VEHICLE.track : vTwin * kap) - rW) * aR;
    const sasV = sas.sampler.value;
    rSas = sasV !== null && !sas.virtual ? (vTwin * Math.tan((sasV / RATIO) * DEG)) / L : Number.NaN;
    rMap = vTwin * kap;
    buf[0] = rW;
    buf[1] = rSas;
    buf[2] = rMap;
    const rTwin = median(buf, 3);
    const gzV = imuGz.sampler.value;
    rGyro = gzV !== null && !imuGz.virtual ? gzV * DEG : Number.NaN;

    // Road-wheel angle from yaw rate (δ = atan(L·r / v)), the rear wheels and the map.
    const fast = Math.abs(vTwin) >= 3;
    buf[0] = Math.atan(L * kap);
    buf[1] = fast && Number.isFinite(rGyro) ? Math.atan((L * rGyro) / vTwin) : Number.NaN;
    buf[2] = fast ? Math.atan((L * rW) / vTwin) : Number.NaN;
    const dTwin = median(buf, 3);

    // ── residuals (rules step on each new sample of their channel) ──
    const spd = Math.abs(vTwin) * 3.6;
    for (let i = 0; i < 4; i++) {
      const c = ws[i]!;
      let m = 0;
      for (let j = 0; j < 4; j++) if (j !== i) buf[m++] = uW[j]!;
      buf[m++] = uM;
      const ref = median(buf, m);
      c.twin = (Number.isFinite(ref) ? ref : vTwin) * wheelKinFactor(i, kap) * 3.6;
      twinWs[i] = c.twin;
      if (c.sampler.fresh) {
        const meas = c.sampler.value;
        c.residual = meas === null ? null : meas - c.twin;
        const thr = Math.max(3.6, 0.1 * spd);
        c.rule.rule.threshold = thr;
        c.rule.rule.clear = thr / 2;
        c.rule.rule.persist = bump ? c.persistBumpN : c.persistN;
        c.rule.step(spd < 3 ? null : c.residual);
        // Rolling-radius ratio (TPMS cross-check): straight, unbraked-ish, healthy, fast.
        if (meas !== null && Math.abs(vTwin) > 5 && !bump && Math.abs(kap) < 0.01 && c.rule.state === 'NORMAL' && Math.abs(meas - c.twin) < 1.5) {
          rr[i] = rr[i]! + (c.twin / meas - rr[i]!) * (0.02 / 30);
        }
      }
    }
    {
      let m = 0;
      for (let j = 0; j < 4; j++) buf[m++] = uW[j]!;
      const ref = median(buf, m);
      motor.twin = ((Number.isFinite(ref) ? ref : vTwin) * kinF * GR * RPM) / R0;
      if (motor.sampler.fresh) {
        motor.residual = rpm === null ? null : rpm - motor.twin;
        motor.rule.rule.persist = bump ? motor.persistBumpN : motor.persistN;
        motor.rule.step(spd < 3 ? null : motor.residual);
      }
    }
    imu.twin = axBest + G * Math.sin(twinRide.th);
    if (imu.sampler.fresh) {
      const meas = imu.sampler.value;
      imu.residual = meas === null ? null : meas - imu.twin;
      if (meas !== null) {
        imuSame = meas === imuLast ? imuSame + 1 : 0;
        imuLast = meas;
      }
      const latched = imu.rule.state !== 'NORMAL' && imuSame >= 20; // flat-lined while already suspect
      imu.rule.step(bump || t < stopGateUntil ? null : latched ? Math.sign(imu.residual ?? 1) * 2 * imu.rule.rule.threshold : imu.residual);
    }
    imuAy.twin = vTwin * rW + G * Math.sin(twinRide.ph);
    if (imuAy.sampler.fresh) {
      const meas = imuAy.sampler.value;
      imuAy.residual = meas === null ? null : meas - imuAy.twin;
      imuAy.rule.step(spd < 3 || bump ? null : imuAy.residual);
    }
    imuGz.twin = (Number.isFinite(rTwin) ? rTwin : rMap) * RAD2DEG;
    if (imuGz.sampler.fresh) {
      imuGz.residual = gzV === null ? null : gzV - imuGz.twin;
      imuGz.rule.step(spd < 3 || bump ? null : imuGz.residual);
    }
    sas.twin = dTwin * RATIO * RAD2DEG;
    if (sas.sampler.fresh) {
      sas.residual = sasV === null ? null : sasV - sas.twin;
      sas.rule.step(sas.residual);
    }
    // Brake pressure from the longitudinal force balance.
    const tq = invTq.value ?? 0;
    const fM = (tq * GR * P.gearEff) / R0;
    const fB = (fM - rollingResistance(vTwin) - P.mEff * axTwin) * Math.sign(vTwin);
    const pFB = Math.max(0, fB) / P.brakeGainNPerBar;
    if (brake.sampler.fresh) {
      const meas = brake.sampler.value;
      // (a firm stop's pressure ramps outrun the differentiated wheel speeds: skip them, like bumps)
      const gated = Math.abs(vTwin) < 1.5 || bump || (firm && t < brakeRampUntil);
      brake.twin = gated ? (meas !== null && !brake.virtual ? meas : pFB) : pFB;
      brake.residual = meas === null ? null : meas - brake.twin;
      brake.rule.step(gated ? null : brake.residual);
    }
    if (gnss.sampler.fresh) {
      gnss.twin = Math.abs(k >= 10 ? vHist[(k - 10) % 11]! : vTwin) * 3.6;
      const meas = gnss.sampler.value;
      gnss.residual = meas === null ? null : meas - gnss.twin;
      gnss.rule.step(gnss.residual);
    }
    for (let i = 0; i < 4; i++) {
      tyreT[i] = tyreT[i]! + ((tAmb + P.tyreHeatPerMps * Math.abs(vTwin) - tyreT[i]!) * dt) / P.tyreTau;
      const c = tpms[i]!;
      const warm = (273.15 + tyreT[i]!) / (273.15 + tAmb);
      const meas = c.sampler.value;
      if (c.sampler.fresh && !pCal[i] && meas !== null) {
        pCold[i] = meas / warm;
        pCal[i] = true;
      }
      const corr = Math.min(0.3, Math.max(-0.3, (1 - rr[i]!) / P.radiusPerPressure));
      c.twin = pCal[i] ? pCold[i]! * warm * (1 - corr) : meas;
      if (c.sampler.fresh) {
        c.residual = meas === null || c.twin === null ? null : meas - c.twin;
        c.rule.step(c.residual);
      }
    }
    // Pack current from the power balance (inverter DC power + auxiliaries) at the BMS sample instants.
    if (pack.sampler.fresh) {
      const V = bmsV.value ?? lastV;
      if (bmsV.value !== null) lastV = bmsV.value;
      const rpmBest = motor.virtual || rpm === null ? (motor.twin ?? 0) : rpm;
      const pMech = tq * (rpmBest / RPM);
      const pElec = pMech >= 0 ? pMech / P.etaDrive : pMech * P.etaRegen;
      const iTwin = ign && V > 1 ? -(pElec + P.auxW) / V : 0;
      lastITwin = iTwin;
      pack.twin = iTwin;
      const meas = pack.sampler.value;
      if (meas !== null) {
        const r = meas - iTwin;
        if (curN >= curRes.length) curSum -= curRes[curN % curRes.length]!;
        curRes[curN % curRes.length] = r;
        curSum += r;
        curN++;
      }
      const cnt = Math.min(curN, curRes.length);
      pack.residual = cnt >= 10 ? curSum / cnt : null;
      pack.rule.step(pack.residual);
      // Module thermal models (lumped, calibrated offsets) integrated at 10 Hz.
      const iBest = pack.virtual || meas === null ? iTwin : meas;
      for (let m = 0; m < 8; m++) if (modCal[m]) modTwin[m] = thermalStep(modTwin[m]!, iBest, tAmb, 0.1);
    }
    for (let m = 0; m < 8; m++) {
      const smp = mods[m]!;
      if (!smp.fresh || smp.value === null) continue;
      if (!modCal[m]) {
        modTwin[m] = smp.value;
        modCal[m] = true;
      }
      modRes[m] = smp.value - modTwin[m]!;
    }
    mod5.twin = modCal[4] ? modTwin[4]! : null;
    if (mod5.sampler.fresh) {
      mod5.residual = mod5.sampler.value === null || mod5.twin === null ? null : mod5.sampler.value - mod5.twin;
      mod5.rule.step(mod5.residual);
    }
    // Brake lamps: BCM command vs lamp current sense. The rule only sees evidence (command ON, or current
    // while OFF), so a lamp outage latches until the lamp draws current again.
    const cmdBrake = (truth.lamps[k]! & LAMP.brake) !== 0;
    for (let side = 0; side < 2; side++) {
      const c = side === 0 ? lampL : lampR;
      c.twin = cmdBrake ? P.lampCurrentA : 0;
      if (!c.sampler.fresh) continue;
      const meas = c.sampler.value;
      c.residual = meas === null ? null : meas - c.twin;
      const evidence = meas === null ? null : cmdBrake ? c.residual : meas > 0.2 ? c.residual : null;
      c.rule.step(evidence);
      if (meas !== null && cmdBrake) {
        if (side === 0) lampOutageL = meas < 0.1;
        else lampOutageR = meas < 0.1;
      }
    }

    // ── expanded suite: ride height, pedals, thermal, coolant, cells, isolation, ultrasonic, camera, radar,
    //    ambient, 12 V (twinExpanded.ts) ──
    {
      const xk = xTick;
      xk.k = k;
      xk.t = t;
      xk.ign = ign;
      xk.gear = gear;
      xk.bcm = truth.lamps[k]!;
      xk.vTwin = vTwin;
      track.poseAt(s, xk.pose);
      xk.twinRide = twinRide;
      xk.tq = invTq.value;
      xk.rpm = motor.virtual || rpm === null ? (motor.twin ?? null) : rpm;
      xk.packI = pack.virtual || pack.sampler.value === null ? lastITwin : pack.sampler.value;
      xk.packV = bmsV.value ?? (lastV > 1 ? lastV : null);
      for (let m = 0; m < 8; m++) modVals[m] = mods[m]!.value;
      xk.modT = modVals;
      xk.brakeBar = brake.virtual ? brake.twin : brake.sampler.value;
      xk.imuNormal = imu.rule.state === 'NORMAL';
      xk.brakeNormal = brake.rule.state === 'NORMAL' && !brake.virtual;
      xt.step(xk);
    }

    // ── health, diagnosis, virtual substitution ──
    for (const c of exposed) {
      const smp = c.sampler;
      // physical validation of the reading: impossible values drive health directly
      if (smp.fresh && smp.quality === 'implausible') {
        c.badN++;
        c.goodN = 0;
        if (!c.implActive && c.badN >= c.needN) c.implActive = true;
        if (!c.implEvent) {
          c.implEvent = true;
          const r = smp.raw as number;
          push({
            t: t2(t),
            kind: 'validation',
            id: c.def.id,
            severity: 'medium',
            message:
              `${c.def.label} reading ${withUnit(fmtNumber(r, c.def.valid), c.def.unit)} rejected: outside the valid range ${withUnit(fmtRange(c.def.valid!), c.def.unit)}.` +
              (c.twin !== null && Number.isFinite(c.twin) ? ` Using the twin estimate ${withUnit(fmtNumber(c.twin, c.def.valid), c.def.unit)}.` : ''),
          });
        }
      } else if (smp.fresh && smp.quality === 'ok' && c.badN > 0) {
        c.goodN++;
        if (c.goodN >= (c.implActive ? c.needN : 1)) {
          c.badN = 0;
          c.goodN = 0;
          c.implActive = false;
          if (c.implEvent) {
            c.implEvent = false;
            push({ t: t2(t), kind: 'validation', id: c.def.id, severity: 'medium', message: `${c.def.label} readings valid again.` });
          }
        }
      }
      let health: Health;
      if (!smp.everValid) health = 'NO_DATA';
      else if (t - smp.lastValidT > c.def.staleAfterS) health = 'STALE';
      else health = c.rule.state;
      const implausible = c.badN > 0 && health !== 'STALE';
      if (implausible) health = c.implActive || health === 'ALARM' ? 'ALARM' : 'PENDING';
      let diag: Diag = 0;
      if (health === 'STALE') diag = 1;
      else if (health === 'PENDING' || health === 'ALARM') {
        // latched at onset (an expanded channel may still resolve an AMBIGUOUS onset as evidence arrives)
        if (health === 'ALARM' && c.health === 'ALARM' && c.diag !== 0 && !(c.diag === 3 && isExpandedId(c.def.id))) diag = c.diag;
        else diag = diagnose(c.def.id);
      }
      if (implausible) diag = 1; // an impossible reading is a SENSOR fault by definition
      // (The first sample of every channel, NO_DATA → NORMAL, is not an event.)
      if (health !== c.health && !(c.health === 'NO_DATA' && health === 'NORMAL')) {
        const sev = c.def.rule?.severity;
        push({
          t: t2(t),
          kind: health === 'STALE' || c.health === 'STALE' ? 'gap' : 'rule',
          id: c.def.id,
          from: c.health,
          to: health,
          severity: sev,
          message:
            `${c.def.label}: ${c.health} → ${health}` +
            (c.residual !== null && health !== 'STALE' ? ` (residual ${c.residual.toFixed(2)} ${c.def.unit})` : '') +
            (diag ? ` · ${DIAG_NAME[diag]}` : ''),
        });
      }
      c.health = health;
      c.diag = diag;
      c.virtual = (health === 'ALARM' && diag === 1) || health === 'STALE';
    }

    // ── tell-tales (§5.2): PENDING → OFF; ALARM high → RED; SENSOR on a safety function → YELLOW ──
    refreshGroups(t);
    // every lamp from the one lamp → sensor table (lamps.ts), which the UI explains with the same mapping
    const tt = {} as Record<TellTaleId, TellTaleState>;
    for (let j = 0; j < TELL_TALES.length; j++) {
      const id = TELL_TALES[j]!;
      const src = LAMP_SOURCES[id];
      tt[id] = src.timeouts ? timeoutLamp(lampChans[j]!) : tell(lampChans[j]!, src.redOnProcess, src.redOnHigh);
    }
    const anyRed = TELL_TALES.some((id) => tt[id] === 'RED');
    if (anyRed) {
      if (redSince < 0) redSince = t;
    } else redSince = -1;
    const twinHazard = anyRed;
    const physHazard = anyRed && t - redSince >= 2.0; // the driver reacts ~2 s after a RED lamp

    // ── drive mode (twin speed + selected gear) ──
    const md = mode.step(dt, vTwin, gear);
    if (md !== prevMode) {
      push({ t: t2(t), kind: 'mode', id: 'mode', from: MODE_CODES[prevMode], to: MODE_CODES[md], message: `Mode ${MODE_CODES[prevMode]} → ${MODE_CODES[md]}` });
      prevMode = md;
    }

    // ── road-feature events (leading axle reaches a map feature) ──
    for (let i = 0; i < feats.length; i++) {
      const f = feats[i]!;
      if (vTwin > 0.3 && !hitFwd[i] && s + HALF_WB >= f.s && s + HALF_WB < f.s + f.length + 1) {
        hitFwd[i] = 1;
        push({ t: t2(t), kind: 'feature', id: `feature:${i}`, to: f.kind, message: `Front axle at ${f.label}` });
      } else if (vTwin < -0.3 && !hitRev[i] && s - HALF_WB <= f.s + f.length && s - HALF_WB > f.s - 1) {
        hitRev[i] = 1;
        push({ t: t2(t), kind: 'feature', id: `feature:${i}`, to: f.kind, message: `Rear axle at ${f.label}` });
      }
    }

    // ── physical pose: measured channels only ──
    for (let i = 0; i < 4; i++) {
      const w = ws[i]!.sampler.value;
      if (w !== null) physSpin[i] = physSpin[i]! + (w / 3.6 / R0) * dt;
      twinSpin[i] = twinSpin[i]! + (twinWs[i]! / 3.6 / R0) * dt;
      const lv = susp[i]!.value;
      if (lv !== null) liftHeld[i] = lv;
    }
    if (sasV !== null) sasHeld = sasV;
    const axm = imu.sampler.value;
    const aym = imuAy.sampler.value;
    const gy = imuGy.value ?? 0;
    const gx = imuGx.value ?? 0;
    const pitchQs = axm !== null ? (-Kp * axm) / (1 - G * Kp) : pitchHat;
    const rollQs = aym !== null ? (Kr * aym) / (1 + G * Kr) : rollHat;
    pitchHat = aAtt * (pitchHat + gy * dt) + (1 - aAtt) * pitchQs;
    rollHat = aAtt * (rollHat + gx * dt) + (1 - aAtt) * rollQs;
    const azv = imuAz.value ?? azMean;
    azMean += ((azv - azMean) * dt) / 5;
    const zLF = 0.25 * (liftHeld[0]! + liftHeld[1]! + liftHeld[2]! + liftHeld[3]!); // body rides on the wheels at LF
    const eH = zLF - hv;
    vh += (azv - azMean + kH1 * eH) * dt;
    hv += (vh + kH2 * eH) * dt;

    const bcm = truth.lamps[k]!;
    const iL = lampL.sampler.value;
    const iR = lampR.sampler.value;
    let physLamps = bcm & (LAMP.low | LAMP.high | LAMP.drl | LAMP.reverse | LAMP.indicatorL | LAMP.indicatorR);
    if (iL !== null && iL > 0.2) physLamps |= LAMP.brakeL;
    if (iR !== null && iR > 0.2) physLamps |= LAMP.brakeR;
    if (physLamps & (LAMP.brakeL | LAMP.brakeR)) physLamps |= LAMP.brake;
    if (physHazard) physLamps |= LAMP.hazard;
    const twinLamps = bcm | (twinHazard ? LAMP.hazard : 0);

    // ── record (FRAME_HZ) ──
    if (k % frameDiv === 0) {
      const fi = k / frameDiv;
      const nf = nFrames;
      const a = hist.f32;
      const set = (c: number, v: number) => {
        a[c * nf + fi] = v;
      };
      hist.time[fi] = t;
      const pose = track.poseAt(s);
      set(F.s, s);
      set(F.x, pose.x);
      set(F.z, pose.z);
      set(F.yaw, pose.yaw);
      set(F.hover, VEHICLE.hover); // flat grid: no centre-line elevation
      // physical
      set(F.phys + PO.heave, hv);
      set(F.phys + PO.pitch, pitchHat);
      set(F.phys + PO.roll, rollHat);
      for (let i = 0; i < 4; i++) {
        set(F.phys + PO.lift + i, liftHeld[i]!);
        set(F.phys + PO.spin + i, physSpin[i]!);
        set(F.twin + PO.lift + i, twinRide.zu[i]!);
        set(F.twin + PO.spin + i, twinSpin[i]!);
      }
      set(F.phys + PO.steer, (sasHeld / RATIO) * DEG);
      set(F.phys + PO.sw, sasHeld * DEG);
      // twin
      set(F.twin + PO.heave, twinRide.heaveAtOrigin());
      set(F.twin + PO.pitch, twinRide.th);
      set(F.twin + PO.roll, twinRide.ph);
      set(F.twin + PO.steer, dTwin);
      set(F.twin + PO.sw, dTwin * RATIO);
      // scalars (best value: measured unless virtual)
      const best = (c: Exposed) => (c.virtual || c.sampler.value === null ? (c.twin ?? Number.NaN) : c.sampler.value);
      set(F.speed, vTwin * 3.6); // signed: negative when reversing
      set(F.accLong, best(imu));
      set(F.accLat, best(imuAy));
      set(F.accVert, twinRide.az);
      set(F.yawRate, best(imuGz));
      set(F.swDeg, best(sas));
      set(F.brakeBar, best(brake));
      const packV = bmsV.value ?? lastV;
      const packA = best(pack);
      set(F.soc, bmsSoc.value === null ? Number.NaN : bmsSoc.value / 100); // fraction 0..1
      set(F.packV, packV);
      set(F.packA, Number.isFinite(packA) ? packA : lastITwin);
      set(F.powerKw, (-packV * (Number.isFinite(packA) ? packA : lastITwin)) / 1000);
      let tMax = Number.NEGATIVE_INFINITY;
      for (const m of mods) if (m.value !== null) tMax = Math.max(tMax, m.value);
      set(F.tMax, Number.isFinite(tMax) ? tMax : Number.NaN);
      for (const c of exposed) {
        const b = F.sensors + 3 * c.idx;
        set(b, c.sampler.value ?? Number.NaN);
        set(b + 1, c.twin ?? Number.NaN);
        set(b + 2, c.residual ?? Number.NaN);
        hist.u8[(U8.health + c.idx) * nf + fi] = HEALTH_CODES.indexOf(c.health);
        hist.u8[(U8.flags + c.idx) * nf + fi] = (c.virtual ? FLAG_VIRTUAL : 0) | (c.diag << 1);
        const rw = c.sampler.raw;
        a[(F_RAW + c.idx) * nf + fi] = rw === null ? Number.NaN : rw;
        hist.u8[(U8_QUALITY + c.idx) * nf + fi] = QUALITY_CODES.indexOf(c.sampler.quality);
        hist.u16[(U16.persist + c.idx) * nf + fi] = c.badN > 0 && !c.implActive ? c.badN : c.rule.count;
        hist.u16[(U16.persistOf + c.idx) * nf + fi] = c.badN > 0 && !c.implActive ? c.needN : c.rule.rule.persist;
      }
      hist.u8[U8.mode * nf + fi] = md;
      hist.u8[U8.gear * nf + fi] = gear;
      TELL_TALES.forEach((id, j) => {
        hist.u8[(U8.tell + j) * nf + fi] = TELL_CODES.indexOf(tt[id]);
      });
      hist.u16[U16.physLamps * nf + fi] = physLamps;
      hist.u16[U16.twinLamps * nf + fi] = twinLamps;
    }

    // ── advance the twin ride model to the next tick (map road input at the twin position) ──
    const s1 = k + 1 < n ? truth.s[k + 1]! : s;
    const ayRide = vTwin * (Number.isFinite(rTwin) ? rTwin : rMap);
    for (let j = 1; j <= 10; j++) {
      const ss = s + ((s1 - s) * j) / 10;
      road[0] = profile.height(LANE_LEFT, ss + HALF_WB);
      road[1] = profile.height(LANE_RIGHT, ss + HALF_WB);
      road[2] = profile.height(LANE_LEFT, ss - HALF_WB);
      road[3] = profile.height(LANE_RIGHT, ss - HALF_WB);
      twinRide.step(dt / 10, road, axBest, ayRide);
    }
  }
  return hist;
}
