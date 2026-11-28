/**
 * Twin-style cross-checks on live telemetry (pure TS: no DOM, no Node; runs in the browser, the
 * live sim and Node tests).
 *
 * Each check compares one signal with what the other signals (or simple physics) say it should be,
 * turns the mismatch into an exceedance ratio e (e ≥ 1 = violation), and runs it through the same
 * persistence / hysteresis state machine as the rules engine (src/core/rules.ts `RuleState`):
 *
 *   NORMAL → PENDING (exceeds, not yet persistent) → ALARM after `persist` consecutive samples;
 *   ALARM clears only once e drops below CLEAR; a sample without the needed signals holds the state.
 *
 * Physically impossible readings (SoC 0 % while drawing traction power, negative coolant flow, a pack
 * temperature outside −30…80 °C) alarm on the first sample ("immediate"), like a persist-1 rule.
 *
 * Diagnosis follows the twin's convention: SENSOR = the channel itself is wrong, PROCESS = the vehicle
 * really is in that state, AMBIGUOUS = the evidence cannot separate the two.
 */
import type { Health, SensorGroup, SensorReading } from '../contracts';
import { RuleState, type RuleDef } from '../rules';
import { limitReason } from '../sensors';
import type { ImplausibleSignal, LiveSample } from './sample';

export type Diagnosis = 'SENSOR' | 'PROCESS' | 'AMBIGUOUS';

export type CheckId =
  | 'wheel_speed'
  | 'vehicle_speed'
  | 'soc'
  | 'coolant'
  | 'brake_lamp'
  | 'roll'
  | 'steer_lat'
  | 'batt_temp'
  | 'gear'
  | 'staleness';

export interface DiagnosticRow extends SensorReading {
  check: CheckId;
  /** Reason code of the active (or held) violation, e.g. 'soc_zero_moving'; null when NORMAL. */
  code: string | null;
  /** Plain-language explanation of the current state. */
  explanation: string;
  /** Producer time (epoch s) of the sample the row describes; null when there is none. */
  at: number | null;
}

export interface DiagnosticsOptions {
  /** Current time, epoch seconds (server clock when known). */
  now: number;
  /** Data older than this is STALE (default 30 s). */
  staleAfterS?: number;
}

// ── calibration constants (documented, shared with the live twin) ──

export const LIVE_STALE_AFTER_S = 30;
/** Steering-wheel to road-wheel ratio. */
export const STEERING_RATIO = 15.5;
/**
 * Effective wheelbase for the steady-state v²·κ check, m. The fleet's lateral response fits
 * aLat = v²·tan(δ)/L with L ≈ 2.6 m (least-squares over ~4k cornering samples; includes mild understeer).
 */
export const EFFECTIVE_WHEELBASE_M = 2.6;
/**
 * Body roll as suspension travel: left − right travel per m/s² of lateral acceleration, m (sign: the
 * OUTER side compresses, so a left turn (+aLat) gives right > left). 0.023 m/(m/s²) over a 1.54 m track
 * is ≈ 8.4°/g, a typical soft-SUV roll gradient; fitted to the fleet data (median ratio).
 */
export const ROLL_TRAVEL_M_PER_MPS2 = 0.023;
/** Nominal coolant pump curve: flow ≈ 12 L/min × duty (fleet: 8.4 L/min at 70 %). */
export const PUMP_LPM_PER_DUTY = 12;
/** Pack model for the temperature check: internal resistance and lumped heat capacity (~400 kg). */
export const PACK_R_OHM = 0.1;
export const PACK_HEAT_CAPACITY_J_PER_K = 400_000;
export const PACK_NOMINAL_V = 400;
/** Fastest believable change of the pack AVERAGE temperature, °C/min (≈ 15× the I²R worst case). */
export const MAX_PACK_TEMP_RATE_C_PER_MIN = 3;
/** UNECE R13-H style stop-lamp thresholds: lamp required above 1.3 m/s² deceleration. */
export const BRAKE_LAMP_REQUIRED_DECEL = 1.3;
/** Lamp lit while accelerating harder than this is suspicious. */
export const BRAKE_LAMP_MAX_ACCEL = 0.5;

/**
 * Physical limits applied to live VSS values (display units of each row). A value outside them is physically
 * impossible, so the row says 'implausible' with a reason instead of presenting it as data.
 * Sign conventions checked first: wheel speed is a magnitude on this fleet (Vehicle.Speed ± 0.5 km/h, never
 * negative, gear always forward); motor current is + = motoring and NEGATIVE = regeneration, so a negative
 * motor current is legitimate and is not flagged; SoC is a fraction (0..1), shown here as 0..100 %.
 */
export const LIVE_LIMITS = {
  wheelKmh: [0, 250],
  soc: [0, 100],
  coolantLpm: [0, 40],
  battTempC: [-30, 80],
} as const satisfies Record<string, readonly [number, number]>;

/** Which signals of one sample are physically impossible (same limits and sign conventions as the checks). */
export function implausibleSignals(s: LiveSample): ImplausibleSignal[] {
  const out: ImplausibleSignal[] = [];
  const add = (signal: string, raw: number, range: readonly [number, number], unit: string) =>
    out.push({ signal, raw, quality: 'implausible', reason: limitReason(range, unit, raw) });
  const reversing = (s.gear !== null && s.gear < 0) || (s.speedKmh !== null && s.speedKmh < -0.5);
  s.wheelKmh.forEach((w, i) => {
    if (isNum(w) && !reversing && w < -0.5) add(`wheelKmh[${i}]`, w, LIVE_LIMITS.wheelKmh, 'km/h');
  });
  if (isNum(s.soc) && (s.soc < -0.005 || s.soc > 1.005)) add('soc', s.soc * 100, LIVE_LIMITS.soc, '%');
  if (isNum(s.coolantFlowLpm) && (s.coolantFlowLpm < 0 || s.coolantFlowLpm > LIVE_LIMITS.coolantLpm[1])) add('coolantFlowLpm', s.coolantFlowLpm, LIVE_LIMITS.coolantLpm, 'L/min');
  if (isNum(s.battTempC) && (s.battTempC < LIVE_LIMITS.battTempC[0] || s.battTempC > LIVE_LIMITS.battTempC[1])) add('battTempC', s.battTempC, LIVE_LIMITS.battTempC, '°C');
  return out;
}

const CLEAR = 0.75;
const MAX_HISTORY = 240;

// ── helpers ──

const MINUS = '−';
/** Fixed decimals with a typographic minus; never "-0". */
export function fmtNum(v: number, dp = 1): string {
  const r = Number(v.toFixed(dp));
  const s = Math.abs(r).toFixed(dp);
  return r < 0 ? MINUS + s : s;
}
const isNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

function median(xs: readonly number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

interface Ctx {
  s: LiveSample;
  i: number;
  samples: readonly LiveSample[];
}

/** The most recent earlier sample (within maxAgeS) whose `pick` is a number. */
function prevWith(ctx: Ctx, pick: (x: LiveSample) => number | null, maxAgeS: number): { s: LiveSample; v: number } | null {
  for (let j = ctx.i - 1; j >= 0; j--) {
    const p = ctx.samples[j]!;
    if (ctx.s.t - p.t > maxAgeS) return null;
    const v = pick(p);
    if (isNum(v)) return { s: p, v };
  }
  return null;
}

/** Speed slope from the previous sample (m/s²), or null. */
function speedSlope(ctx: Ctx): number | null {
  const v = ctx.s.speedKmh;
  if (!isNum(v)) return null;
  const p = prevWith(ctx, (x) => x.speedKmh, 30);
  if (!p) return null;
  const dt = ctx.s.t - p.s.t;
  return dt > 0 ? (v - p.v) / 3.6 / dt : null;
}

/** Pack temperature slope from the previous sample (°C/min), or null. */
function tempRate(ctx: Ctx): number | null {
  const T = ctx.s.battTempC;
  if (!isNum(T)) return null;
  const p = prevWith(ctx, (x) => x.battTempC, 180);
  if (!p) return null;
  const dt = ctx.s.t - p.s.t;
  return dt > 0 ? ((T - p.v) / dt) * 60 : null;
}

interface Ev {
  /** Exceedance ratio (≥ 1 = violation); null = not evaluable on this sample (holds the state). */
  e: number | null;
  measured: number | null;
  twin: number | null;
  residual: number | null;
  diagnosis?: Diagnosis;
  code?: string;
  text: string;
  /** Physically impossible: alarm on the first sample. */
  immediate?: boolean;
  /** Set when `measured` is outside the channel's physical limits: it is then not presented as a value. */
  invalid?: { raw: number; range: readonly [number, number]; unit: string };
}

const invalidOf = (raw: number, range: readonly [number, number], unit: string): Ev['invalid'] => ({ raw, range, unit });

const NA = (text: string): Ev => ({ e: null, measured: null, twin: null, residual: null, text });

interface CheckSpec {
  id: string;
  check: CheckId;
  label: string;
  group: SensorGroup;
  unit: string;
  persist: number;
  evaluate(ctx: Ctx): Ev;
}

// ── checks ──

const WHEEL_NAMES = ['front-left', 'front-right', 'rear-left', 'rear-right'] as const;
const WHEEL_IDS = ['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr'] as const;
const WHEEL_LABELS = ['Wheel speed FL', 'Wheel speed FR', 'Wheel speed RL', 'Wheel speed RR'] as const;

const speedTol = (v: number) => Math.max(2, 0.04 * Math.abs(v));

function wheelCheck(k: 0 | 1 | 2 | 3): CheckSpec {
  return {
    id: WHEEL_IDS[k],
    check: 'wheel_speed',
    label: WHEEL_LABELS[k],
    group: 'chassis',
    unit: 'km/h',
    persist: 2,
    evaluate({ s }) {
      const w = s.wheelKmh[k];
      if (!isNum(w)) return NA('Wheel speed not reported in this sample.');
      const reversing = (isNum(s.gear) && s.gear < 0) || (isNum(s.speedKmh) && s.speedKmh < -0.5);
      if (!reversing && w < -0.5) {
        return {
          e: 10,
          immediate: true,
          measured: w,
          twin: null,
          residual: null,
          diagnosis: 'SENSOR',
          code: 'wheel_negative',
          invalid: invalidOf(w, LIVE_LIMITS.wheelKmh, 'km/h'),
          text: `The ${WHEEL_NAMES[k]} wheel reads ${fmtNum(w)} km/h. This fleet reports wheel speed as a magnitude and the car is not reversing, so a negative value is physically impossible and was rejected.`,
        };
      }
      const pool = s.wheelKmh.filter((x, j): x is number => j !== k && isNum(x));
      if (isNum(s.speedKmh)) pool.push(s.speedKmh);
      if (pool.length < 2) return NA('Not enough other speed signals to form a consensus.');
      const c = median(pool);
      const r = w - c;
      if (Math.max(Math.abs(c), Math.abs(w)) < 3) {
        return { e: 0, measured: w, twin: c, residual: r, text: 'Standing still: nothing to compare.' };
      }
      const tol = speedTol(c);
      const e = Math.abs(r) / tol;
      const all = s.wheelKmh.filter(isNum);
      const allRef = median(isNum(s.speedKmh) ? [...all, s.speedKmh] : all);
      const outliers = all.filter((x) => Math.abs(x - allRef) > speedTol(allRef)).length;
      const diagnosis: Diagnosis = outliers <= 1 ? 'SENSOR' : 'AMBIGUOUS';
      const name = WHEEL_NAMES[k];
      const text =
        e >= 1
          ? `The ${name} wheel reads ${fmtNum(w)} km/h, ${fmtNum(Math.abs(r))} km/h ${r < 0 ? 'below' : 'above'} the consensus of the other wheels and the vehicle speed (${fmtNum(c)} km/h, tolerance ±${fmtNum(tol)}). ` +
            (diagnosis === 'SENSOR'
              ? 'The other wheels agree with each other, so this wheel-speed sensor is suspect.'
              : 'Several wheels disagree at once (slip, lock or a common-mode fault), so no single sensor can be blamed.')
          : `Within ±${fmtNum(tol)} km/h of the consensus (${fmtNum(c)} km/h).`;
      return { e, measured: w, twin: c, residual: r, diagnosis, code: e >= 1 ? 'wheel_outlier' : undefined, text };
    },
  };
}

const vehicleSpeedCheck: CheckSpec = {
  id: 'veh.speed',
  check: 'vehicle_speed',
  label: 'Vehicle speed vs wheels',
  group: 'chassis',
  unit: 'km/h',
  persist: 2,
  evaluate({ s }) {
    const v = s.speedKmh;
    const wheels = s.wheelKmh.filter(isNum);
    if (!isNum(v)) return NA('Vehicle speed not reported in this sample.');
    if (wheels.length < 2) return NA('Wheel speeds not reported in this sample.');
    const m = median(wheels);
    const r = v - m;
    if (Math.max(Math.abs(m), Math.abs(v)) < 3) return { e: 0, measured: v, twin: m, residual: r, text: 'Standing still: nothing to compare.' };
    const tol = speedTol(m);
    const e = Math.abs(r) / tol;
    const spread = Math.max(...wheels) - Math.min(...wheels);
    const diagnosis: Diagnosis = spread <= tol ? 'SENSOR' : 'AMBIGUOUS';
    const text =
      e >= 1
        ? `Vehicle speed ${fmtNum(v)} km/h differs from the wheel median ${fmtNum(m)} km/h by ${fmtNum(r)} km/h (tolerance ±${fmtNum(tol)}). ` +
          (diagnosis === 'SENSOR'
            ? 'The four wheels agree with each other, so the speed signal (or its calibration) is suspect.'
            : 'The wheels also disagree among themselves: slip, lock or a common-mode fault.')
        : `Matches the wheel median (${fmtNum(m)} km/h) within ±${fmtNum(tol)} km/h.`;
    return { e, measured: v, twin: m, residual: r, diagnosis, code: e >= 1 ? 'speed_mismatch' : undefined, text };
  },
};

const socCheck: CheckSpec = {
  id: 'bms.soc',
  check: 'soc',
  label: 'State of charge',
  group: 'battery',
  unit: '%',
  persist: 2,
  evaluate(ctx) {
    const { s } = ctx;
    const soc = s.soc;
    if (!isNum(soc)) return NA('State of charge not reported in this sample.');
    const pct = soc * 100;
    const prev = prevWith(ctx, (x) => x.soc, 120);
    // no model estimate of the charge itself; the previous reading only matters for the jump check
    const base = { measured: pct, twin: null, residual: null };
    if (soc < -0.005 || soc > 1.005) {
      return { ...base, e: 10, immediate: true, diagnosis: 'SENSOR', code: 'soc_out_of_range', invalid: invalidOf(pct, LIVE_LIMITS.soc, '%'), text: `SoC reads ${fmtNum(pct)} %, outside the physical 0–100 % range (the producer reports a 0..1 fraction), so it was rejected.` };
    }
    const v = s.speedKmh ?? 0;
    const drawing = s.powerKw === null || s.powerKw > 1;
    if (soc <= 0.005 && v > 5 && drawing) {
      const p = isNum(s.powerKw) ? ` while drawing ${fmtNum(s.powerKw)} kW` : '';
      return {
        ...base,
        e: 10,
        immediate: true,
        diagnosis: 'SENSOR',
        code: 'soc_zero_moving',
        text: `SoC reads 0 % while the car drives at ${fmtNum(v, 0)} km/h${p}. An empty pack cannot deliver traction power, so the value is a reporting defect, not the real charge.`,
      };
    }
    const step = prev ? pct - prev.v * 100 : null;
    if (prev && step !== null && Math.abs(step) > 5) {
      const dt = s.t - prev.s.t;
      return {
        ...base,
        twin: prev.v * 100,
        residual: step,
        e: 2,
        diagnosis: 'SENSOR',
        code: 'soc_jump',
        text: `SoC jumped ${fmtNum(step)} points in ${fmtNum(dt, 0)} s, faster than driving or charging can move it (BMS reset or estimator re-sync).`,
      };
    }
    return { ...base, e: 0, text: `SoC ${fmtNum(pct)} % is plausible for the current state.` };
  },
};

const coolantCheck: CheckSpec = {
  id: 'cool.flow',
  check: 'coolant',
  label: 'Coolant flow vs pump duty',
  group: 'battery',
  unit: 'L/min',
  persist: 2,
  evaluate(ctx) {
    const { s } = ctx;
    const flow = s.coolantFlowLpm;
    const duty = s.pumpDuty;
    if (!isNum(flow)) return NA('Coolant flow not reported in this sample.');
    const expected = isNum(duty) ? PUMP_LPM_PER_DUTY * duty : null;
    const base = { measured: flow, twin: expected, residual: expected === null ? null : flow - expected };
    if (flow < 0) {
      return {
        ...base,
        e: 10,
        immediate: true,
        diagnosis: 'SENSOR',
        code: 'flow_negative',
        invalid: invalidOf(flow, LIVE_LIMITS.coolantLpm, 'L/min'),
        text: `Coolant flow reads ${fmtNum(flow, 2)} L/min. The pump only pushes one way, so a negative flow is a sensor offset or sign fault and the reading was rejected.`,
      };
    }
    if (flow > LIVE_LIMITS.coolantLpm[1]) {
      return {
        ...base,
        e: 10,
        immediate: true,
        diagnosis: 'SENSOR',
        code: 'flow_out_of_range',
        invalid: invalidOf(flow, LIVE_LIMITS.coolantLpm, 'L/min'),
        text: `Coolant flow reads ${fmtNum(flow)} L/min, above the ${LIVE_LIMITS.coolantLpm[1]} L/min any battery pump can deliver, so the reading was rejected.`,
      };
    }
    if (!isNum(duty) || expected === null) return { ...base, e: 0, text: 'Pump duty not reported; only the sign of the flow can be checked.' };
    const dutyPct = fmtNum(duty * 100, 0);
    if (duty <= 0.2) return { ...base, e: 0, text: `Pump at low duty (${dutyPct} %); flow not checked against it.` };
    if (flow <= 0.05) {
      const rate = tempRate(ctx);
      const warming = rate !== null && rate > 0.3;
      return {
        ...base,
        e: 2,
        diagnosis: warming ? 'PROCESS' : 'AMBIGUOUS',
        code: 'flow_zero',
        text:
          `No coolant flow although the pump runs at ${dutyPct} % duty. ` +
          (warming
            ? 'The pack is warming at the same time, so cooling has really stopped (pump, blockage or an air lock).'
            : 'Either the pump/loop has stopped or the flow sensor is dead; the pack is not warming yet, which points at the sensor.'),
      };
    }
    const eLow = (expected - flow) / (0.6 * expected);
    const eHigh = (flow - expected) / (expected + 4);
    if (eLow >= 1) {
      return {
        ...base,
        e: eLow,
        diagnosis: 'AMBIGUOUS',
        code: 'flow_low',
        text: `Flow ${fmtNum(flow)} L/min is only ${fmtNum((flow / expected) * 100, 0)} % of the ~${fmtNum(expected)} L/min expected at ${dutyPct} % duty: partial blockage, air in the loop, or sensor drift.`,
      };
    }
    if (eHigh >= 1) {
      return {
        ...base,
        e: eHigh,
        diagnosis: 'SENSOR',
        code: 'flow_high',
        text: `Flow ${fmtNum(flow)} L/min is more than the pump can deliver at ${dutyPct} % duty (~${fmtNum(expected)} L/min).`,
      };
    }
    return { ...base, e: Math.max(0, eLow, eHigh), text: `Flow ${fmtNum(flow)} L/min matches the ~${fmtNum(expected)} L/min expected at ${dutyPct} % pump duty.` };
  },
};

const brakeLampCheck: CheckSpec = {
  id: 'lamp.brake',
  check: 'brake_lamp',
  label: 'Brake lamp vs deceleration',
  group: 'body',
  unit: 'on/off',
  persist: 2,
  evaluate(ctx) {
    const { s } = ctx;
    const lamp = s.brake;
    const a = s.accelLong;
    if (lamp === null || !isNum(a)) return NA('Brake lamp or longitudinal acceleration not reported in this sample.');
    const measured = lamp ? 1 : 0;
    const twin = a < -BRAKE_LAMP_REQUIRED_DECEL ? 1 : a > BRAKE_LAMP_MAX_ACCEL ? 0 : null;
    const base = { measured, twin, residual: twin === null ? null : measured - twin };
    if (!lamp && a < -BRAKE_LAMP_REQUIRED_DECEL) {
      const slope = speedSlope(ctx);
      const confirmed = slope !== null && slope < -0.8;
      return {
        ...base,
        e: -a / BRAKE_LAMP_REQUIRED_DECEL,
        diagnosis: confirmed ? 'SENSOR' : 'AMBIGUOUS',
        code: 'lamp_off_decel',
        text:
          `Decelerating at ${fmtNum(-a)} m/s² with the brake lamp off; above ${fmtNum(BRAKE_LAMP_REQUIRED_DECEL)} m/s² the stop lamp must be lit (regenerative braking included). ` +
          (confirmed
            ? 'The speed history confirms the deceleration, so the lamp circuit or its switch is suspect.'
            : 'The speed history does not confirm it, so it is either the lamp circuit or the accelerometer.'),
      };
    }
    if (lamp && a > BRAKE_LAMP_MAX_ACCEL) {
      return {
        ...base,
        e: a / BRAKE_LAMP_MAX_ACCEL,
        diagnosis: 'AMBIGUOUS',
        code: 'lamp_on_accel',
        text: `Brake lamp lit while accelerating at +${fmtNum(a)} m/s²: a stuck brake-light switch, or the driver resting a foot on the pedal.`,
      };
    }
    return {
      ...base,
      e: 0,
      text: lamp
        ? `Brake lamp on at ${fmtNum(a, 2)} m/s²: consistent.`
        : `Lamp off at ${fmtNum(a, 2)} m/s²: consistent (no stop-lamp demand below ${fmtNum(BRAKE_LAMP_REQUIRED_DECEL)} m/s² deceleration).`,
    };
  },
};

const rollCheck: CheckSpec = {
  id: 'rh.roll',
  check: 'roll',
  label: 'Suspension roll vs lateral acceleration',
  group: 'chassis',
  unit: 'cm',
  persist: 2,
  evaluate({ s }) {
    const [fl, fr, rl, rr] = s.travelM;
    const a = s.accelLat;
    if (!isNum(fl) || !isNum(fr) || !isNum(rl) || !isNum(rr)) return NA('Suspension travel not reported for all four corners.');
    if (!isNum(a)) return NA('Lateral acceleration not reported in this sample.');
    const lr = (fl + rl) / 2 - (fr + rr) / 2;
    const expected = -ROLL_TRAVEL_M_PER_MPS2 * a;
    const base = { measured: lr * 100, twin: expected * 100, residual: (lr - expected) * 100 };
    if (Math.abs(a) < 0.5) return { ...base, e: 0, text: `Little lateral load (${fmtNum(a, 2)} m/s²); roll not checked.` };
    const tol = 0.015 + 0.6 * Math.abs(expected);
    const e = Math.abs(lr - expected) / tol;
    const dir = a > 0 ? 'left' : 'right';
    if (e < 1) {
      return { ...base, e, text: `Left−right travel ${fmtNum(lr * 100)} cm vs ${fmtNum(expected * 100)} cm expected for ${fmtNum(a)} m/s² towards the ${dir}.` };
    }
    const flipped = Math.sign(lr) === Math.sign(a) && Math.abs(lr) > 0.005;
    if (flipped) {
      return {
        ...base,
        e,
        diagnosis: 'SENSOR',
        code: 'roll_inverted',
        text: `The body leans the wrong way: left−right suspension travel is ${fmtNum(lr * 100)} cm while the car accelerates ${fmtNum(Math.abs(a))} m/s² towards the ${dir} (expected ≈ ${fmtNum(expected * 100)} cm, outer side compressed). Swapped or inverted travel sensors, or a lateral-sign error.`,
      };
    }
    const more = Math.abs(lr) > Math.abs(expected);
    return {
      ...base,
      e,
      diagnosis: more ? 'PROCESS' : 'AMBIGUOUS',
      code: more ? 'roll_excess' : 'roll_low',
      text: more
        ? `Body roll is ${fmtNum(Math.abs(lr / expected))}× the expected for ${fmtNum(a)} m/s²: weak anti-roll bar or dampers, or a heavy load.`
        : `Less roll than expected for ${fmtNum(a)} m/s² (${fmtNum(lr * 100)} vs ${fmtNum(expected * 100)} cm): a stuck travel sensor or seized suspension.`,
    };
  },
};

/** Steady-state lateral acceleration v²·κ from speed (km/h) and steering-wheel angle (deg), m/s². */
export function lateralFromSteering(speedKmh: number, steeringDeg: number): number {
  const v = speedKmh / 3.6;
  const delta = ((steeringDeg / STEERING_RATIO) * Math.PI) / 180;
  return (v * v * Math.tan(delta)) / EFFECTIVE_WHEELBASE_M;
}

const steerCheck: CheckSpec = {
  id: 'sas',
  check: 'steer_lat',
  label: 'Steering vs lateral acceleration',
  group: 'chassis',
  unit: 'm/s²',
  persist: 2,
  evaluate({ s }) {
    const sw = s.steeringDeg;
    const v = s.speedKmh;
    const a = s.accelLat;
    if (!isNum(sw) || !isNum(v) || !isNum(a)) return NA('Steering angle, speed or lateral acceleration not reported in this sample.');
    const expected = lateralFromSteering(v, sw);
    const base = { measured: a, twin: expected, residual: a - expected };
    if (Math.abs(v) < 15) return { ...base, e: 0, text: 'Below 15 km/h; the steady-state cornering check is skipped.' };
    const tol = 0.5 + 0.25 * Math.abs(expected);
    const e = Math.abs(a - expected) / tol;
    if (e < 1) {
      return { ...base, e, text: `Lateral ${fmtNum(a, 2)} m/s² matches v²·κ = ${fmtNum(expected, 2)} m/s² from ${fmtNum(sw)}° steering at ${fmtNum(v, 0)} km/h.` };
    }
    const opposite = Math.sign(a) !== Math.sign(expected) && Math.abs(expected) > 1 && Math.abs(a) > 0.3;
    if (opposite) {
      return {
        ...base,
        e,
        diagnosis: 'SENSOR',
        code: 'steer_sign',
        text: `Steering ${fmtNum(sw)}° should give ≈ ${fmtNum(expected)} m/s² at ${fmtNum(v, 0)} km/h, but lateral acceleration is ${fmtNum(a)} m/s², the other way: a steering-angle or lateral-accelerometer sign/offset fault.`,
      };
    }
    const under = Math.abs(a) < Math.abs(expected);
    return {
      ...base,
      e,
      diagnosis: under ? 'PROCESS' : 'AMBIGUOUS',
      code: under ? 'understeer' : 'steer_excess',
      text: under
        ? `The car turns less than the steering asks (${fmtNum(a)} vs ${fmtNum(expected)} m/s² expected): understeer or a slippery surface.`
        : `More lateral acceleration than the steering explains (${fmtNum(a)} vs ${fmtNum(expected)} m/s²): a steering-angle offset or the lateral sensor over-reading.`,
    };
  },
};

const battTempCheck: CheckSpec = {
  id: 'bms.pack',
  check: 'batt_temp',
  label: 'Battery temperature vs power',
  group: 'battery',
  unit: '°C',
  persist: 2,
  evaluate(ctx) {
    const { s } = ctx;
    const T = s.battTempC;
    if (!isNum(T)) return NA('Battery temperature not reported in this sample.');
    const current = isNum(s.currentA) ? s.currentA : isNum(s.powerKw) ? (s.powerKw * 1000) / PACK_NOMINAL_V : null;
    const heatW = current === null ? 0 : current * current * PACK_R_OHM;
    const twinRate = (heatW / PACK_HEAT_CAPACITY_J_PER_K) * 60; // °C/min
    const prev = prevWith(ctx, (x) => x.battTempC, 180);
    const dtMin = prev ? (s.t - prev.s.t) / 60 : 0;
    const twin = prev && dtMin > 0 ? prev.v + twinRate * dtMin : null;
    const base = { measured: T, twin, residual: twin === null ? null : T - twin };
    if (T < -30 || T > 80) {
      return { ...base, e: 10, immediate: true, diagnosis: 'SENSOR', code: 'temp_range', invalid: invalidOf(T, LIVE_LIMITS.battTempC, '°C'), text: `Pack temperature ${fmtNum(T)} °C is outside the plausible −30…80 °C range for a running pack.` };
    }
    const p = isNum(s.powerKw) ? s.powerKw : null;
    const pTxt = p === null ? 'unknown power' : `${fmtNum(p)} kW`;
    if (prev && dtMin > 0) {
      const rate = (T - prev.v) / dtMin;
      if (Math.abs(rate) > MAX_PACK_TEMP_RATE_C_PER_MIN) {
        return {
          ...base,
          e: Math.abs(rate) / MAX_PACK_TEMP_RATE_C_PER_MIN,
          diagnosis: 'SENSOR',
          code: 'temp_rate',
          text: `Pack temperature moved ${fmtNum(T - prev.v)} °C in ${fmtNum(dtMin * 60, 0)} s (${fmtNum(rate)} °C/min). At ${current === null ? 'this load' : `${fmtNum(current, 0)} A`} the pack can warm by only ~${fmtNum(twinRate, 2)} °C/min (I²R heat into a ~400 kJ/K pack), so the reading is implausible.`,
        };
      }
    }
    if (T > 50) {
      const loaded = p !== null && p > 20;
      return {
        ...base,
        e: T / 50,
        diagnosis: loaded ? 'PROCESS' : 'AMBIGUOUS',
        code: 'temp_high',
        text: loaded
          ? `Pack at ${fmtNum(T)} °C under ${pTxt}: real heating, power derating likely.`
          : `Pack reads ${fmtNum(T)} °C at only ${pTxt}: check the sensor against the coolant loop.`,
      };
    }
    return { ...base, e: Math.max(0, T / 50 - 0.2), text: `${fmtNum(T)} °C at ${pTxt} is plausible (I²R heating ≈ ${fmtNum(twinRate, 2)} °C/min).` };
  },
};

const gearCheck: CheckSpec = {
  id: 'gear',
  check: 'gear',
  label: 'Gear vs speed',
  group: 'powertrain',
  unit: '',
  persist: 2,
  evaluate({ s }) {
    const g = s.gear;
    const v = s.speedKmh;
    if (!isNum(g) || !isNum(v)) return NA('Gear or speed not reported in this sample.');
    const base = { measured: g, twin: null, residual: null };
    const bad = (code: string, text: string, e = 2): Ev => ({ ...base, e, diagnosis: 'SENSOR', code, text });
    if (!Number.isInteger(g) || Math.abs(g) > 127) return bad('gear_invalid', `Gear value ${fmtNum(g, 2)} is not a valid gear code.`);
    const speed = fmtNum(Math.abs(v), 0);
    if (g === 126) return Math.abs(v) > 3 ? bad('gear_park_moving', `Gear reports PARK while moving at ${speed} km/h.`) : { ...base, e: 0, text: 'Parked.' };
    if (g === 127) return { ...base, e: 0, text: `Drive at ${speed} km/h.` };
    if (g < 0) {
      return v > 15
        ? bad('gear_reverse_fast', `Reverse gear reported at ${speed} km/h forward; reverse is limited to walking pace.`, v / 15)
        : { ...base, e: 0, text: `Reverse at ${speed} km/h: consistent.` };
    }
    if (g === 0) {
      const p = s.powerKw ?? 0;
      return Math.abs(v) > 5 && p > 5
        ? bad('gear_neutral_power', `Neutral reported while drawing ${fmtNum(p)} kW at ${speed} km/h; no traction power can flow in neutral.`)
        : { ...base, e: 0, text: 'Neutral: consistent.' };
    }
    return v < -8
      ? bad('gear_forward_backwards', `Forward gear ${g} reported while moving backwards at ${speed} km/h.`)
      : { ...base, e: 0, text: `Forward gear ${g} at ${speed} km/h: consistent (single-speed EV drive, any forward gear code accepted).` };
  },
};

/** The cross-checks in display order (the staleness row is appended last). */
export const LIVE_CHECKS: readonly CheckSpec[] = [
  wheelCheck(0),
  wheelCheck(1),
  wheelCheck(2),
  wheelCheck(3),
  vehicleSpeedCheck,
  steerCheck,
  rollCheck,
  brakeLampCheck,
  socCheck,
  battTempCheck,
  coolantCheck,
  gearCheck,
];

/** Ids of all rows produced by runDiagnostics, in order. */
export const DIAGNOSTIC_IDS: readonly string[] = [...LIVE_CHECKS.map((c) => c.id), 'link'];

/** Sort by time, drop duplicates / non-finite times, keep the most recent MAX_HISTORY samples. */
export function normalizeHistory(history: readonly LiveSample[]): LiveSample[] {
  const sorted = history.filter((s) => Number.isFinite(s.t)).sort((a, b) => a.t - b.t);
  const out: LiveSample[] = [];
  for (const s of sorted) if (!out.length || s.t > out[out.length - 1]!.t) out.push(s);
  return out.length > MAX_HISTORY ? out.slice(out.length - MAX_HISTORY) : out;
}

function runCheck(spec: CheckSpec, samples: readonly LiveSample[]): DiagnosticRow {
  const rule: RuleDef = { id: spec.id, feature: spec.id, op: 'gt', threshold: 1, clear: CLEAR, persist: spec.persist, severity: 'medium' };
  const rs = new RuleState(rule);
  let last: Ev | null = null;
  let lastAt: number | null = null;
  let violation: Ev | null = null;
  for (let i = 0; i < samples.length; i++) {
    const s = samples[i]!;
    const ev = spec.evaluate({ s, i, samples });
    const prevState = rs.state;
    rs.step(ev.e);
    if (ev.e !== null && ev.e >= 1) {
      if (ev.immediate && rs.state !== 'ALARM') {
        rs.state = 'ALARM';
        rs.count = Math.max(rs.count, rule.persist);
      }
      violation = ev;
    } else if (rs.state === 'NORMAL' && prevState !== 'NORMAL') violation = null;
    if (ev.e !== null) {
      last = ev;
      lastAt = s.t;
    }
  }
  const row: DiagnosticRow = {
    id: spec.id,
    label: spec.label,
    group: spec.group,
    unit: spec.unit,
    measured: last?.measured ?? null,
    twin: last?.twin ?? null,
    residual: last?.residual ?? null,
    health: 'NO_DATA',
    virtual: false,
    check: spec.check,
    code: null,
    explanation: last?.text ?? (samples.length ? spec.evaluate({ s: samples[samples.length - 1]!, i: samples.length - 1, samples }).text : 'No samples yet.'),
    at: lastAt,
  };
  if (!last) {
    row.quality = 'missing';
    row.raw = null;
    return row;
  }
  row.raw = last.measured;
  row.quality = 'ok';
  if (last.invalid) {
    // physically impossible: reported (raw) but never presented as a measured value
    row.quality = 'implausible';
    row.raw = last.invalid.raw;
    row.measured = null;
    row.residual = null;
    row.validRange = [last.invalid.range[0], last.invalid.range[1]];
    row.reason = limitReason(last.invalid.range, last.invalid.unit, last.invalid.raw);
  }
  row.health = rs.state;
  if (rs.state === 'NORMAL') return row;
  const v = violation ?? last;
  row.code = v.code ?? null;
  if (v.diagnosis) row.diagnosis = v.diagnosis;
  if (rs.state === 'PENDING') row.persist = { count: rs.count, of: rule.persist };
  // ALARM held by hysteresis while the latest sample is already back under the threshold
  if (last.e !== null && last.e < 1) row.explanation = `Holding until the residual drops below the clear level. Last violation: ${v.text}`;
  else row.explanation = rs.state === 'PENDING' ? `${last.text} (needs ${rule.persist} consecutive samples to alarm.)` : last.text;
  row.virtual = rs.state === 'ALARM' && row.diagnosis === 'SENSOR' && row.twin !== null;
  return row;
}

/** Median sampling interval over the recent history (gaps longer than 2 min ignored), s. */
export function sampleCadence(samples: readonly LiveSample[]): number | null {
  const dts: number[] = [];
  for (let i = Math.max(1, samples.length - 12); i < samples.length; i++) {
    const dt = samples[i]!.t - samples[i - 1]!.t;
    if (dt > 0 && dt <= 120) dts.push(dt);
  }
  return dts.length ? median(dts) : null;
}

function stalenessRow(lastT: number | null, cadence: number | null, now: number, staleAfterS: number): DiagnosticRow {
  const row: DiagnosticRow = {
    id: 'link',
    label: 'Telemetry freshness',
    group: 'link',
    unit: 's',
    measured: null,
    twin: null,
    residual: null,
    health: 'NO_DATA',
    virtual: false,
    check: 'staleness',
    code: null,
    explanation: 'No samples received yet.',
    at: null,
  };
  if (lastT === null) return row;
  const age = Math.max(0, now - lastT);
  row.measured = age;
  row.twin = cadence;
  row.residual = cadence === null ? null : age - cadence;
  row.at = lastT;
  const every = cadence === null ? '' : ` (samples normally arrive about every ${fmtNum(cadence, 0)} s)`;
  if (age > staleAfterS) {
    row.health = 'STALE';
    row.code = 'stale';
    row.explanation = `No new sample for ${fmtNum(age, 0)} s${every}. Everything shown is the last value received.`;
  } else {
    row.health = 'NORMAL';
    row.explanation = `Last sample ${fmtNum(age, 0)} s ago${every}.`;
  }
  return row;
}

/** The cross-checks evaluated over a history, before freshness is applied (cacheable per sample). */
export interface EvaluatedChecks {
  rows: readonly DiagnosticRow[];
  /** Producer time of the latest sample (epoch s), null without samples. */
  lastT: number | null;
  /** Median sampling interval, s. */
  cadence: number | null;
}

export function evaluateChecks(history: readonly LiveSample[]): EvaluatedChecks {
  const samples = normalizeHistory(history);
  return {
    rows: LIVE_CHECKS.map((spec) => runCheck(spec, samples)),
    lastT: samples.length ? samples[samples.length - 1]!.t : null,
    cadence: sampleCadence(samples),
  };
}

/**
 * Apply freshness at time `now`: append the staleness row and, when the data is stale, turn NORMAL /
 * PENDING rows into STALE (an ALARM stays, as the last known state). Returns new row objects.
 */
export function withFreshness(ev: EvaluatedChecks, now: number, staleAfterS = LIVE_STALE_AFTER_S): DiagnosticRow[] {
  const link = stalenessRow(ev.lastT, ev.cadence, now, staleAfterS);
  const stale = link.health === 'STALE';
  const rows = ev.rows.map((r) => {
    const c: DiagnosticRow = { ...r };
    if (r.persist) c.persist = { ...r.persist };
    if (stale && (c.health === 'NORMAL' || c.health === 'PENDING')) {
      c.health = 'STALE';
      delete c.persist;
      c.explanation = `Last known: ${c.explanation}`;
    }
    return c;
  });
  rows.push(link);
  return rows;
}

/**
 * Run every cross-check over a vehicle's recent samples (any order; the latest sample is the one
 * reported) and append the staleness row.
 */
export function runDiagnostics(history: readonly LiveSample[], opts: DiagnosticsOptions): DiagnosticRow[] {
  return withFreshness(evaluateChecks(history), opts.now, opts.staleAfterS ?? LIVE_STALE_AFTER_S);
}

const RANK: Record<Health, number> = { NORMAL: 0, NO_DATA: 1, STALE: 2, PENDING: 3, ALARM: 4 };

export interface DiagnosticsSummary {
  worst: Health;
  alarms: number;
  pending: number;
  /** Reason codes of every non-NORMAL row. */
  codes: string[];
}

/** Worst health over the rows (NO_DATA rows only count when nothing else has data). */
export function summarizeDiagnostics(rows: readonly DiagnosticRow[], ignoreCodes: ReadonlySet<string> = new Set()): DiagnosticsSummary {
  let worst: Health = 'NORMAL';
  let alarms = 0;
  let pending = 0;
  const codes: string[] = [];
  let anyData = false;
  for (const r of rows) {
    if (r.health !== 'NO_DATA') anyData = true;
    if (r.code && ignoreCodes.has(r.code)) continue;
    if (r.health === 'ALARM') alarms++;
    if (r.health === 'PENDING') pending++;
    if (r.code && r.health !== 'NORMAL') codes.push(r.code);
    if (r.health === 'NO_DATA') continue;
    if (RANK[r.health] > RANK[worst]) worst = r.health;
  }
  return { worst: anyData ? worst : 'NO_DATA', alarms, pending, codes };
}

/** Known producer data-quality issues, surfaced in the UI as such (and optionally muted on the map). */
export const KNOWN_DATA_ISSUES: Readonly<Record<string, string>> = {
  soc_zero_moving: 'State of charge reported as 0 % while driving',
  flow_negative: 'Negative coolant-flow readings',
};
