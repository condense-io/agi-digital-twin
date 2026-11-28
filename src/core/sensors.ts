/**
 * Sensor layer: channel definitions, seeded noise / bias / quantisation at each channel's own rate
 * (sample-and-hold to the twin rate) and signal-level fault injection (FaultSpec).
 *
 * IMU axes follow ISO 8855 (x forward, y left, z up): imu = a_x, imu.ay = a_y (+ left), imu.gz = yaw
 * rate (+ left); internal imu.az / imu.gx (roll rate, + right side down) / imu.gy (pitch rate, + nose down).
 * A fault whose target is a prefix ('imu', 'ws', 'tpms', 'lamp', 'bms') hits every channel below it.
 */
import type { FaultSpec, SensorGroup, Severity } from './contracts';
import { rngStream, type Rng } from './rng';

export interface SensorRuleSpec {
  threshold: number;
  clear: number;
  /** Persistence in seconds (converted to samples at the channel rate). */
  persistS: number;
  /** Longer persistence inside bump windows (map-known humps / breakers / potholes / rumble). */
  persistBumpS?: number;
  severity: Severity;
}

export interface FaultDefaults {
  bias: number;
  driftPerS: number;
  spike: number;
  noiseFactor: number;
  defaultValue: number;
}

export interface SensorDef {
  id: string;
  label: string;
  group: SensorGroup;
  unit: string;
  rateHz: number;
  /** Output range clamp models the sensor's physical range (e.g. a pressure sensor cannot read < 0). */
  noise: { sigma: number; biasSigma?: number; quant?: number; min?: number; sat?: [number, number] };
  faults: FaultDefaults;
  rule?: SensorRuleSpec;
  /** Exposed as a SensorReading in TwinFrame.sensors. */
  exposed: boolean;
  staleAfterS: number;
  /**
   * Physically plausible reading range (additive). A reading outside it is a sensor fault by definition: it
   * counts as rule evidence and is diagnosed SENSOR.
   */
  plaus?: [number, number];
  /** Physical limits in display units (from PHYSICAL_LIMITS): a reading outside them is rejected, never used. */
  valid?: [number, number];
  /**
   * The dotted-prefix group a group fault ('ws', 'imu', 'bms'…) must name to hit this channel. Default: the id's
   * prefix. `null` = a separate device that only an exact-id fault hits (motor.temp is an NTC in the stator,
   * not part of the motor-speed resolver that the 'motor' channel is).
   */
  faultGroup?: string | null;
}


/**
 * PHYSICAL LIMITS: the single table of what each channel can possibly read, in display units. A reading outside
 * it is physically impossible, so the twin rejects it (quality 'implausible', measured = null) instead of
 * treating it as data. Passive / noisy-at-rest channels keep the sign the sensor reports.
 */
export const PHYSICAL_LIMITS: Readonly<Record<string, [number, number]>> = {
  // wheel speeds: Hall sensors with a direction bit report signed speed (negative = rolling backwards)
  'ws.fl': [-250, 250],
  'ws.fr': [-250, 250],
  'ws.rl': [-250, 250],
  'ws.rr': [-250, 250],
  motor: [-20000, 20000], // motor resolver speed, rpm, signed (reverse)
  imu: [-100, 100], // longitudinal acceleration, m/s², ±~10 g, symmetric
  'imu.ay': [-100, 100], // lateral acceleration, m/s², symmetric
  'imu.gz': [-600, 600], // yaw rate, °/s, symmetric
  sas: [-900, 900], // steering-wheel angle, °, symmetric (about ±2.5 turns)
  brake: [0, 200], // brake line pressure, bar
  gnss: [0, 250], // GNSS ground speed, km/h (magnitude)
  'tpms.fl': [0, 1000], // tyre pressure, kPa (absolute limit of the sensor)
  'tpms.fr': [0, 1000], // tyre pressure, kPa
  'tpms.rl': [0, 1000], // tyre pressure, kPa
  'tpms.rr': [0, 1000], // tyre pressure, kPa
  'bms.pack': [-600, 600], // pack current, A (+ = charging)
  'bms.mod5': [-40, 150], // module temperature, °C
  'lamp.brake_l': [0, 10], // brake lamp current, A
  'lamp.brake_r': [0, 10], // brake lamp current, A
  'rh.fl': [-150, 150], // ride-height travel, mm
  'rh.fr': [-150, 150], // ride-height travel, mm
  'rh.rl': [-150, 150], // ride-height travel, mm
  'rh.rr': [-150, 150], // ride-height travel, mm
  'pedal.acc': [0, 100], // accelerator pedal position, %
  'pedal.brk': [0, 1], // brake switch, on/off
  'motor.temp': [-40, 150], // stator NTC, °C
  'inv.temp': [-40, 150], // inverter NTC, °C
  'cool.tin': [-40, 90], // coolant inlet temperature, °C
  'cool.flow': [0, 40], // coolant flow, L/min (a pump cannot push backwards)
  'cool.pump': [0, 100], // pump duty, %
  'bms.vmin': [2, 4.5], // weakest cell voltage, V
  'bms.vmax': [2, 4.5], // strongest cell voltage, V
  'hv.iso': [0, 20000], // HV isolation resistance, kΩ
  'uss.r1': [0.15, 4.5], // ultrasonic range, m (4.5 = no echo)
  'uss.r2': [0.15, 4.5], // ultrasonic range, m
  'uss.r3': [0.15, 4.5], // ultrasonic range, m
  'uss.r4': [0.15, 4.5], // ultrasonic range, m
  'uss.f1': [0.15, 4.5], // ultrasonic range, m
  'uss.f2': [0.15, 4.5], // ultrasonic range, m
  'uss.f3': [0.15, 4.5], // ultrasonic range, m
  'uss.f4': [0.15, 4.5], // ultrasonic range, m
  'camera.fc': [0, 16_777_215], // frame clock, 24-bit counter, never negative
  'radar.tgt': [0, 64], // tracked target count
  'amb.temp': [-40, 60], // ambient temperature, °C
  'lv.batt': [0, 16], // 12 V battery voltage, V
  // internal channels (not exposed, still validated before they feed the twin)
  'inverter.tq': [-1000, 1000], // inverter torque, N·m, symmetric
  'imu.az': [-100, 100], // vertical acceleration, m/s², symmetric
  'imu.gx': [-10, 10], // roll rate, rad/s, symmetric
  'imu.gy': [-10, 10], // pitch rate, rad/s, symmetric
  'bms.v': [200, 450], // pack voltage, V
  'bms.soc': [0, 100], // state of charge, %
  'bms.mod1': [-40, 150], // module temperature, °C
  'bms.mod2': [-40, 150], // module temperature, °C
  'bms.mod3': [-40, 150], // module temperature, °C
  'bms.mod4': [-40, 150], // module temperature, °C
  'bms.mod6': [-40, 150], // module temperature, °C
  'bms.mod7': [-40, 150], // module temperature, °C
  'bms.mod8': [-40, 150], // module temperature, °C
  'susp.fl': [-0.4, 0.4], // wheel-centre vertical lift, m, symmetric (a 0.25 m breaker lifts the wheel by up to 0.24 m)
  'susp.fr': [-0.4, 0.4], // wheel-centre vertical lift, m
  'susp.rl': [-0.4, 0.4], // wheel-centre vertical lift, m
  'susp.rr': [-0.4, 0.4], // wheel-centre vertical lift, m
  gear: [0, 3], // selected gear code P, R, N, D
};

/** Range-edge tolerance: quantisation arithmetic may land a hair outside an exact limit. */
const EDGE = 1e-9;

/** 'ok' / 'implausible' for a finite value against a channel's physical limits. */
export function isPhysical(range: readonly [number, number] | undefined, v: number): boolean {
  return !range || (v >= range[0] - EDGE * Math.max(1, Math.abs(range[0])) && v <= range[1] + EDGE * Math.max(1, Math.abs(range[1])));
}

/** Plain-English reason for a reading outside its limits, e.g. "Below the physical minimum of 0 L/min". */
export function limitReason(range: readonly [number, number], unit: string, v: number): string {
  const u = unit && unit !== 'on/off' ? ` ${unit}` : '';
  return v < range[0] ? `Below the physical minimum of ${range[0]}${u}` : `Above the physical maximum of ${range[1]}${u}`;
}

const fd = (bias: number, driftPerS: number, spike: number, defaultValue = 0, noiseFactor = 20): FaultDefaults => ({
  bias,
  driftPerS,
  spike,
  noiseFactor,
  defaultValue,
});

const stale = (rateHz: number) => Math.max(0.1, 5 / rateHz);

function ch(d: Omit<SensorDef, 'staleAfterS' | 'exposed'> & { exposed?: boolean }): SensorDef {
  const valid = PHYSICAL_LIMITS[d.id];
  return { exposed: true, staleAfterS: stale(d.rateHz), ...d, valid, plaus: valid };
}

const wheel = (c: string, name: string): SensorDef =>
  ch({
    id: `ws.${c}`,
    label: `Wheel speed ${name}`,
    group: 'chassis',
    unit: 'km/h',
    rateHz: 50,
    noise: { sigma: 0.04, quant: 1 / 32 },
    faults: fd(5, 1, -8),
    rule: { threshold: 3.6, clear: 1.8, persistS: 0.1, persistBumpS: 0.3, severity: 'medium' },
  });

const tyre = (c: string, name: string): SensorDef =>
  ch({
    id: `tpms.${c}`,
    label: `Tyre pressure ${name}`,
    group: 'tpms',
    unit: 'kPa',
    rateHz: 1,
    noise: { sigma: 0.4, quant: 1, min: 0 },
    faults: fd(-30, -0.5, -40),
    rule: { threshold: 25, clear: 12, persistS: 3, severity: 'medium' },
  });

/** Ultrasonic parking sensors: 4 per bumper, numbered left (+X) to right; "no echo" reads the max range. */
export const USS_MAX_RANGE = 4.5;
export const USS_IDS = ['uss.r1', 'uss.r2', 'uss.r3', 'uss.r4', 'uss.f1', 'uss.f2', 'uss.f3', 'uss.f4'] as const;
export const RIDE_HEIGHT_IDS = ['rh.fl', 'rh.fr', 'rh.rl', 'rh.rr'] as const;

function EXPANDED_SENSORS(): SensorDef[] {
  const rh = (c: string, name: string): SensorDef =>
    ch({
      id: `rh.${c}`,
      label: `Ride height ${name}`,
      group: 'chassis',
      unit: 'mm',
      rateHz: 50,
      noise: { sigma: 0.4, biasSigma: 0.5, quant: 0.1 },
      faults: fd(8, 0.5, 25),
      rule: { threshold: 12, clear: 6, persistS: 0.12, severity: 'low' },
    });
  const uss = (id: string, label: string): SensorDef =>
    ch({
      id,
      label,
      group: 'adas',
      unit: 'm',
      rateHz: 10,
      noise: { sigma: 0.008, quant: 0.01, min: 0, sat: [0, USS_MAX_RANGE] },
      faults: fd(0.5, 0.05, -1, 0),
      rule: { threshold: 0.35, clear: 0.18, persistS: 0.5, severity: 'low' },
    });
  const temp = (id: string, label: string, persistS: number): SensorDef =>
    ch({
      id,
      label,
      group: 'powertrain',
      unit: '°C',
      rateHz: 10,
      noise: { sigma: 0.1, biasSigma: 0.3, quant: 0.1 },
      faults: fd(8, 0.1, 30, -40),
      rule: { threshold: 4, clear: 2, persistS, severity: 'medium' },
    });
  const cell = (id: string, label: string): SensorDef =>
    ch({
      id,
      label,
      group: 'battery',
      unit: 'V',
      rateHz: 10,
      noise: { sigma: 0.0008, quant: 0.001, min: 0 },
      faults: fd(0.05, 0.002, 0.3),
      rule: { threshold: 0.025, clear: 0.012, persistS: 3, severity: 'medium' },
    });
  return [
    rh('fl', 'FL'),
    rh('fr', 'FR'),
    rh('rl', 'RL'),
    rh('rr', 'RR'),
    ch({
      id: 'pedal.acc',
      label: 'Accelerator pedal',
      group: 'powertrain',
      unit: '%',
      rateHz: 50,
      noise: { sigma: 0.15, quant: 0.1, min: 0, sat: [0, 100] },
      faults: fd(10, 1, 40),
      rule: { threshold: 10, clear: 5, persistS: 0.3, severity: 'medium' },
    }),
    ch({
      id: 'pedal.brk',
      label: 'Brake pedal switch',
      group: 'chassis',
      unit: 'on/off',
      rateHz: 50,
      noise: { sigma: 0, quant: 1, min: 0 },
      faults: fd(1, 0.05, 1),
      rule: { threshold: 0.5, clear: 0.25, persistS: 0.4, severity: 'low' },
    }),
    { ...temp('motor.temp', 'Motor temperature', 8), faultGroup: null },
    temp('inv.temp', 'Inverter temperature', 5),
    ch({
      id: 'cool.tin',
      label: 'Coolant inlet temperature',
      group: 'battery',
      unit: '°C',
      rateHz: 1,
      noise: { sigma: 0.05, biasSigma: 0.15, quant: 0.1 },
      faults: fd(4, 0.05, 15, -40),
      rule: { threshold: 2, clear: 1, persistS: 8, severity: 'medium' },
    }),
    ch({
      id: 'cool.flow',
      label: 'Coolant flow',
      group: 'battery',
      unit: 'L/min',
      rateHz: 10,
      noise: { sigma: 0.08, quant: 0.05, sat: [0, 40] }, // a healthy flow meter cannot read below 0 (pump off)
      faults: fd(-4, -0.2, 8),
      rule: { threshold: 2, clear: 1, persistS: 2, severity: 'medium' },
    }),
    ch({
      id: 'cool.pump',
      label: 'Coolant pump duty',
      group: 'battery',
      unit: '%',
      rateHz: 10,
      noise: { sigma: 0.2, quant: 0.5, min: 0, sat: [0, 100] },
      faults: fd(25, 1, 40),
      rule: { threshold: 12, clear: 6, persistS: 1.5, severity: 'low' },
    }),
    cell('bms.vmin', 'Cell voltage min'),
    cell('bms.vmax', 'Cell voltage max'),
    ch({
      id: 'hv.iso',
      label: 'HV isolation resistance',
      group: 'battery',
      unit: 'kΩ',
      rateHz: 1,
      noise: { sigma: 12, quant: 1, min: 0 },
      faults: fd(-1500, -20, -2500),
      rule: { threshold: 600, clear: 300, persistS: 5, severity: 'high' },
    }),
    uss('uss.r1', 'Rear ultrasonic 1 (left outer)'),
    uss('uss.r2', 'Rear ultrasonic 2 (left inner)'),
    uss('uss.r3', 'Rear ultrasonic 3 (right inner)'),
    uss('uss.r4', 'Rear ultrasonic 4 (right outer)'),
    uss('uss.f1', 'Front ultrasonic 1 (left outer)'),
    uss('uss.f2', 'Front ultrasonic 2 (left inner)'),
    uss('uss.f3', 'Front ultrasonic 3 (right inner)'),
    uss('uss.f4', 'Front ultrasonic 4 (right outer)'),
    ch({
      id: 'camera.fc',
      label: 'Front camera frame counter',
      group: 'adas',
      unit: 'frm',
      rateHz: 10,
      noise: { sigma: 0, quant: 1, min: 0 },
      faults: fd(45, 3, 60),
      rule: { threshold: 10, clear: 5, persistS: 0.3, severity: 'medium' },
    }),
    ch({
      id: 'radar.tgt',
      label: 'Front radar target count',
      group: 'adas',
      unit: 'obj',
      rateHz: 20,
      noise: { sigma: 0, quant: 1, min: 0 },
      faults: fd(3, 0.05, 5),
      rule: { threshold: 0.5, clear: 0.25, persistS: 1, severity: 'medium' },
    }),
    ch({
      id: 'amb.temp',
      label: 'Ambient temperature',
      group: 'body',
      unit: '°C',
      rateHz: 1,
      noise: { sigma: 0.05, biasSigma: 0.2, quant: 0.1 },
      faults: fd(6, 0.05, 15, -40),
      rule: { threshold: 4, clear: 2, persistS: 15, severity: 'low' },
    }),
    ch({
      id: 'lv.batt',
      label: '12 V battery voltage',
      group: 'body',
      unit: 'V',
      rateHz: 10,
      noise: { sigma: 0.01, biasSigma: 0.02, quant: 0.01, min: 0 },
      faults: fd(1.5, 0.05, 3),
      rule: { threshold: 0.6, clear: 0.3, persistS: 2, severity: 'medium' },
    }),
  ];
}

/** Exposed channels, in the fixed order of TwinFrame.sensors. */
export const EXPOSED_SENSORS: readonly SensorDef[] = [
  wheel('fl', 'FL'),
  wheel('fr', 'FR'),
  wheel('rl', 'RL'),
  wheel('rr', 'RR'),
  ch({
    id: 'motor',
    label: 'Motor speed',
    group: 'powertrain',
    unit: 'rpm',
    rateHz: 20,
    noise: { sigma: 2, quant: 1 },
    faults: fd(300, 50, 800),
    rule: { threshold: 250, clear: 125, persistS: 0.1, persistBumpS: 0.3, severity: 'medium' },
  }),
  ch({
    id: 'imu',
    label: 'IMU long. accel',
    group: 'imu',
    unit: 'm/s²',
    rateHz: 100,
    noise: { sigma: 0.03, biasSigma: 0.02, quant: 0.005 },
    faults: fd(0.8, 0.05, 4),
    rule: { threshold: 1.5, clear: 0.7, persistS: 0.1, severity: 'medium' },
  }),
  ch({
    id: 'imu.ay',
    label: 'IMU lat. accel',
    group: 'imu',
    unit: 'm/s²',
    rateHz: 100,
    noise: { sigma: 0.03, biasSigma: 0.02, quant: 0.005 },
    faults: fd(0.8, 0.05, 4),
    rule: { threshold: 1.5, clear: 0.7, persistS: 0.2, severity: 'medium' },
  }),
  ch({
    id: 'imu.gz',
    label: 'IMU yaw rate',
    group: 'imu',
    unit: '°/s',
    rateHz: 100,
    noise: { sigma: 0.06, biasSigma: 0.05, quant: 0.01 },
    faults: fd(3, 1 / 60, 15),
    rule: { threshold: 2, clear: 1, persistS: 0.3, severity: 'medium' },
  }),
  ch({
    id: 'sas',
    label: 'Steering angle',
    group: 'chassis',
    unit: '°',
    rateHz: 50,
    noise: { sigma: 0.1, biasSigma: 0.2, quant: 0.1 },
    faults: fd(6, 0.5, 30),
    rule: { threshold: 6, clear: 3, persistS: 0.5, severity: 'medium' },
  }),
  ch({
    id: 'brake',
    label: 'Brake pressure',
    group: 'chassis',
    unit: 'bar',
    rateHz: 50,
    noise: { sigma: 0.15, biasSigma: 0.05, quant: 0.1, min: 0 },
    faults: fd(10, 1, 30),
    rule: { threshold: 12, clear: 6, persistS: 0.2, severity: 'high' },
  }),
  ch({
    id: 'gnss',
    label: 'GNSS speed',
    group: 'gnss',
    unit: 'km/h',
    rateHz: 10,
    noise: { sigma: 0.15, quant: 0.01, min: 0 },
    faults: fd(5, 0.5, 20),
    rule: { threshold: 3.6, clear: 1.8, persistS: 1, severity: 'low' },
  }),
  tyre('fl', 'FL'),
  tyre('fr', 'FR'),
  tyre('rl', 'RL'),
  tyre('rr', 'RR'),
  ch({
    id: 'bms.pack',
    label: 'Pack current',
    group: 'battery',
    unit: 'A',
    rateHz: 10,
    noise: { sigma: 0.25, biasSigma: 0.05, quant: 0.1 },
    faults: fd(3, 0.05, 60),
    // Rule runs on the 5 s mean power-balance residual.
    rule: { threshold: 1.5, clear: 0.75, persistS: 3, severity: 'medium' },
  }),
  ch({
    id: 'bms.mod5',
    label: 'Module 5 temperature',
    group: 'battery',
    unit: '°C',
    rateHz: 1,
    noise: { sigma: 0.1, biasSigma: 0.3, quant: 0.01 },
    faults: fd(3, 0.05, 15, -40),
    rule: { threshold: 1, clear: 0.5, persistS: 20, severity: 'medium' },
  }),
  ch({
    id: 'lamp.brake_l',
    label: 'Brake lamp L current',
    group: 'body',
    unit: 'A',
    rateHz: 10,
    noise: { sigma: 0.01, quant: 0.01, min: 0 },
    faults: fd(0.3, 0.01, 0.5),
    rule: { threshold: 0.2, clear: 0.1, persistS: 0.2, severity: 'low' },
  }),
  ch({
    id: 'lamp.brake_r',
    label: 'Brake lamp R current',
    group: 'body',
    unit: 'A',
    rateHz: 10,
    noise: { sigma: 0.01, quant: 0.01, min: 0 },
    faults: fd(0.3, 0.01, 0.5),
    rule: { threshold: 0.2, clear: 0.1, persistS: 0.2, severity: 'low' },
  }),
  // ───────── expanded suite (appended: every channel above keeps its index, column and noise stream) ─────────
  ...EXPANDED_SENSORS(),
];

/** Internal channels: measured and faultable, used by the physical pose / twin, not exposed. */
export const INTERNAL_SENSORS: readonly SensorDef[] = [
  ch({ id: 'inverter.tq', label: 'Inverter torque', group: 'powertrain', unit: 'N·m', rateHz: 20, noise: { sigma: 1.5, quant: 0.5 }, faults: fd(20, 2, 80), exposed: false }),
  ch({ id: 'imu.az', label: 'IMU vert. accel', group: 'imu', unit: 'm/s²', rateHz: 100, noise: { sigma: 0.03, biasSigma: 0.02, quant: 0.005 }, faults: fd(0.8, 0.05, 4), exposed: false }),
  ch({ id: 'imu.gx', label: 'IMU roll rate', group: 'imu', unit: 'rad/s', rateHz: 100, noise: { sigma: 0.0017, biasSigma: 0.0005 }, faults: fd(0.05, 0.001, 0.3), exposed: false }),
  ch({ id: 'imu.gy', label: 'IMU pitch rate', group: 'imu', unit: 'rad/s', rateHz: 100, noise: { sigma: 0.0017, biasSigma: 0.0005 }, faults: fd(0.05, 0.001, 0.3), exposed: false }),
  ch({ id: 'bms.v', label: 'Pack voltage', group: 'battery', unit: 'V', rateHz: 10, noise: { sigma: 0.05, quant: 0.01 }, faults: fd(5, 0.1, 30), exposed: false }),
  ch({ id: 'bms.soc', label: 'BMS SOC', group: 'battery', unit: '%', rateHz: 1, noise: { sigma: 0.3, quant: 0.01 }, faults: fd(5, 0.01, 10), exposed: false }),
  ...[1, 2, 3, 4, 6, 7, 8].map((m) =>
    ch({
      id: `bms.mod${m}`,
      label: `Module ${m} temperature`,
      group: 'battery',
      unit: '°C',
      rateHz: 1,
      noise: { sigma: 0.1, biasSigma: 0.3, quant: 0.01 },
      faults: fd(3, 0.05, 15, -40),
      exposed: false,
    }),
  ),
  ...['fl', 'fr', 'rl', 'rr'].map((c) =>
    ch({ id: `susp.${c}`, label: `Ride height ${c.toUpperCase()}`, group: 'chassis', unit: 'm', rateHz: 100, noise: { sigma: 0.0005 }, faults: fd(0.02, 0.001, 0.05), exposed: false }),
  ),
  ch({ id: 'gear', label: 'Selected gear', group: 'powertrain', unit: '', rateHz: 100, noise: { sigma: 0 }, faults: fd(0, 0, 0), exposed: false }),
];

export const ALL_SENSORS: readonly SensorDef[] = [...EXPOSED_SENSORS, ...INTERNAL_SENSORS];

/** Stable ids of the exposed readings (TwinFrame.sensors order). */
export const SENSOR_IDS: readonly string[] = EXPOSED_SENSORS.map((d) => d.id);

export function sensorDef(id: string): SensorDef {
  const d = ALL_SENSORS.find((x) => x.id === id);
  if (!d) throw new Error(`Unknown sensor '${id}'`);
  return d;
}

/** Channels whose group-fault prefix differs from their id prefix (see SensorDef.faultGroup). */
const FAULT_GROUP = new Map<string, string | null>(ALL_SENSORS.filter((d) => d.faultGroup !== undefined).map((d) => [d.id, d.faultGroup ?? null]));

/** The group a group fault must name to hit channel `id` (its dotted prefix unless overridden), or null. */
export function faultGroupOf(id: string): string | null {
  if (FAULT_GROUP.has(id)) return FAULT_GROUP.get(id) ?? null;
  const dot = id.indexOf('.');
  return dot > 0 ? id.slice(0, dot) : null;
}

/** Does a fault aimed at `target` hit channel `id`? (exact id, or a dotted prefix group) */
export function faultHits(target: string, id: string): boolean {
  if (target === id || target === '*') return true;
  if (!id.startsWith(`${target}.`)) return false;
  return !FAULT_GROUP.has(id) || FAULT_GROUP.get(id) === target;
}

export function faultActive(f: FaultSpec, t: number): boolean {
  return t >= f.atS && (f.durationS === undefined || t < f.atS + f.durationS);
}

const num = (p: FaultSpec['params'], key: string): number | undefined => {
  const v = p?.[key];
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
};

/**
 * One measured channel: sample-and-hold at its own rate with seeded noise, a fixed per-unit bias,
 * quantisation and signal faults. Twin code reads `value` (null = missing / NaN).
 */
export class ChannelSampler {
  readonly every: number;
  /** Validated value the twin may use: null when missing OR physically implausible. */
  value: number | null = null;
  /** The value as reported (before validation); null / NaN when the channel sent nothing. */
  raw: number | null = null;
  quality: 'ok' | 'implausible' | 'missing' = 'missing'; // until the first sample
  lastValidT = Number.NEGATIVE_INFINITY;
  everValid = false;
  fresh = false;
  private readonly bias: number;
  private readonly rng: Rng;
  private readonly faultRng = new Map<string, Rng>();
  private readonly stuck = new Map<string, number>();
  private readonly lastSpike = new Map<string, number>();

  constructor(
    readonly def: SensorDef,
    seed: number,
    twinHz: number,
  ) {
    this.every = Math.max(1, Math.round(twinHz / def.rateHz));
    this.rng = rngStream(seed, `sensor:${def.id}`);
    this.bias = def.noise.biasSigma ? this.rng.gauss(0, def.noise.biasSigma) : 0;
  }

  /**
   * Sample at tick k if due. `truthAt(k)` returns the true value at a tick (used for latency faults).
   * Returns true when a new sample was taken.
   */
  sample(k: number, t: number, truthAt: (k: number) => number, faults: readonly FaultSpec[]): boolean {
    this.fresh = false;
    if (k % this.every !== 0) return false;
    this.fresh = true;
    const d = this.def;
    let truth = truthAt(k);
    for (const f of faults) {
      if (f.kind === 'latency') {
        const ms = num(f.params, 'ms') ?? 300;
        truth = truthAt(Math.max(0, k - Math.round((ms / 1000) * (this.every * d.rateHz))));
      } else if (f.kind === 'open') {
        truth = 0; // actuator open circuit: no current flows (the lamp is dark)
      }
    }
    let v: number | null = truth + this.bias + (d.noise.sigma > 0 ? d.noise.sigma * this.rng.normal() : 0);
    // a healthy transducer saturates at its range end (noise cannot push a no-echo ultrasonic past 4.5 m)
    if (d.noise.sat) v = Math.min(d.noise.sat[1], Math.max(d.noise.sat[0], v));
    for (const f of faults) {
      if (v === null) break;
      switch (f.kind) {
        case 'zero':
          v = 0;
          break;
        case 'stuck': {
          let held = this.stuck.get(f.id);
          if (held === undefined) {
            held = num(f.params, 'value') ?? this.value ?? v;
            this.stuck.set(f.id, held);
          }
          v = held;
          break;
        }
        case 'dropout':
        case 'nan':
        case 'offline':
          v = null;
          break;
        case 'bias':
          v += num(f.params, 'value') ?? d.faults.bias;
          break;
        case 'drift':
          v += (num(f.params, 'rate') ?? d.faults.driftPerS) * (t - f.atS);
          break;
        case 'spike': {
          const period = 1 / (num(f.params, 'rateHz') ?? 2);
          const last = this.lastSpike.get(f.id) ?? Number.NEGATIVE_INFINITY;
          if (t - last >= period - 1e-9) {
            v += num(f.params, 'value') ?? d.faults.spike;
            this.lastSpike.set(f.id, t);
          }
          break;
        }
        case 'noiseBurst': {
          let r = this.faultRng.get(f.id);
          if (!r) {
            r = rngStream(f.id, `fault:${d.id}`);
            this.faultRng.set(f.id, r);
          }
          const sigma = Math.max(d.noise.sigma, 1e-3) * (num(f.params, 'factor') ?? d.faults.noiseFactor);
          v += sigma * r.normal();
          break;
        }
        case 'defaultValue':
          v = num(f.params, 'value') ?? d.faults.defaultValue;
          break;
        case 'dirStuck': {
          const dir = f.params?.dir === 'rev' || f.params?.dir === 'reverse' ? -1 : 1;
          v = Math.abs(v) * dir;
          break;
        }
        default:
          break; // latency / open handled above
      }
    }
    if (v !== null && d.noise.min !== undefined && v < d.noise.min) v = d.noise.min;
    if (v !== null && d.noise.quant) v = Math.round(v / d.noise.quant) * d.noise.quant;
    if (v !== null && !Number.isFinite(v)) v = null;
    // Physical validation: an impossible value is reported (raw) but never reaches `value`.
    this.raw = v;
    if (v === null) {
      this.quality = 'missing';
      this.value = null;
    } else if (!isPhysical(d.valid, v)) {
      this.quality = 'implausible';
      this.value = null;
    } else {
      this.quality = 'ok';
      this.value = v;
    }
    if (v !== null) {
      this.lastValidT = t; // data arrived (even an implausible sample proves the channel is alive)
      this.everValid = true;
    }
    return true;
  }
}
