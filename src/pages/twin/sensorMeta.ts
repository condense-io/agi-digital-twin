import type { FaultKind, SensorGroup, SensorReading, TellTaleId } from '@/core/contracts';
import { lampsOfSensor } from '@/core/lamps';
import { ALL_SENSORS, faultHits, type SensorDef } from '@/core/sensors';
import { DIAGNOSIS_TEXT as DIAGNOSIS_TEXT_UI, GROUP_NAME } from './names';

/**
 * UI-side sensor metadata. The contract carries no thresholds or lamp mapping, so chart reference lines
 * come from the simulation's own channel definitions (ALL_SENSORS) when the id and unit match, and fall
 * back to the plan's §6 rule table otherwise. The sim alone decides health; these only annotate.
 */
export const GROUP_ORDER: SensorGroup[] = ['chassis', 'imu', 'powertrain', 'battery', 'tpms', 'body', 'gnss', 'adas', 'link'];
/** Group names (sentence case, spec §6.8): see names.ts. */
export const GROUP_LABEL = GROUP_NAME;

interface Rule {
  test: (id: string) => boolean;
  /** unit the fallback thresholds are expressed in; no reference lines when a sim reports another unit */
  unit?: string;
  thr: number;
  clr: number;
  short: (id: string, unit?: string) => string;
}

const corner = (id: string) => id.split('.')[1]?.toUpperCase() ?? '';
const IMU_SHORT: Record<string, string> = { imu: 'IMU aₓ', 'imu.ay': 'IMU a_y', 'imu.az': 'IMU a_z', 'imu.gz': 'IMU r', 'imu.gx': 'IMU p', 'imu.gy': 'IMU q' };

const RULES: Rule[] = [
  // expanded suite (thresholds come from the sim's own channel definitions; these only label them)
  { test: (id) => id.startsWith('rh.'), unit: 'mm', thr: 12, clr: 6, short: (id) => `RH ${corner(id)}` },
  { test: (id) => id.startsWith('uss.'), unit: 'm', thr: 0.35, clr: 0.18, short: (id) => `USS ${id.slice(4).toUpperCase()}` },
  { test: (id) => id === 'pedal.acc', unit: '%', thr: 10, clr: 5, short: () => 'APP' },
  { test: (id) => id === 'pedal.brk', thr: 0.5, clr: 0.25, short: () => 'BRK SW' },
  { test: (id) => id === 'motor.temp', unit: '°C', thr: 4, clr: 2, short: () => 'MOT T' },
  { test: (id) => id === 'inv.temp', unit: '°C', thr: 4, clr: 2, short: () => 'INV T' },
  { test: (id) => id === 'cool.tin', unit: '°C', thr: 2, clr: 1, short: () => 'COOL T' },
  { test: (id) => id === 'cool.flow', unit: 'L/min', thr: 2, clr: 1, short: () => 'COOL Q' },
  { test: (id) => id === 'cool.pump', unit: '%', thr: 12, clr: 6, short: () => 'PUMP' },
  { test: (id) => id === 'bms.vmin' || id === 'bms.vmax', unit: 'V', thr: 0.025, clr: 0.012, short: (id) => (id === 'bms.vmin' ? 'CELL MIN' : 'CELL MAX') },
  { test: (id) => id === 'hv.iso', unit: 'kΩ', thr: 600, clr: 300, short: () => 'ISO' },
  { test: (id) => id === 'camera.fc', thr: 10, clr: 5, short: () => 'CAM' },
  { test: (id) => id === 'radar.tgt', thr: 0.5, clr: 0.25, short: () => 'RADAR' },
  { test: (id) => id === 'amb.temp', unit: '°C', thr: 4, clr: 2, short: () => 'AMB T' },
  { test: (id) => id === 'lv.batt', unit: 'V', thr: 0.6, clr: 0.3, short: () => '12V' },
  { test: (id) => id.startsWith('ws.'), unit: 'km/h', thr: 3.6, clr: 1.8, short: (id) => `WS ${corner(id)}` },
  { test: (id) => id === 'imu' || id.startsWith('imu.'), unit: 'm/s²', thr: 1.5, clr: 0.7, short: (id) => IMU_SHORT[id] ?? id.toUpperCase() },
  { test: (id) => id === 'sas', unit: '°', thr: 4, clr: 2, short: () => 'SAS' },
  { test: (id) => id === 'brake' || id.startsWith('brk'), unit: 'bar', thr: 6, clr: 3, short: () => 'BRK P' },
  { test: (id) => id.startsWith('gnss'), unit: 'km/h', thr: 4, clr: 2, short: () => 'GNSS' },
  { test: (id) => id.startsWith('tpms.'), unit: 'kPa', thr: 25, clr: 12, short: (id) => `TPMS ${corner(id)}` },
  { test: (id) => id === 'bms.pack', unit: 'V', thr: 4, clr: 2, short: (_id, unit) => (unit === 'A' ? 'PACK I' : 'PACK V') },
  { test: (id) => id.startsWith('bms.mod'), unit: '°C', thr: 2.5, clr: 1.2, short: (id) => `MOD ${id.replace('bms.mod', '')} T` },
  { test: (id) => id.startsWith('bms.cell'), thr: 0.01, clr: 0.006, short: (id) => id.replace('bms.', '').toUpperCase() },
  { test: (id) => id.startsWith('lamp.'), unit: 'A', thr: 0.2, clr: 0.1, short: (id) => id.replace('lamp.', '').replace('_', ' ').toUpperCase() },
  { test: (id) => id === 'motor' || id === 'inverter' || id.startsWith('inverter.'), thr: 250, clr: 125, short: (id) => id.toUpperCase() },
  { test: (id) => id.startsWith('link') || id.startsWith('net') || id.startsWith('can'), thr: 1, clr: 0.5, short: (id) => id.toUpperCase() },
];

const ruleFor = (id: string) => RULES.find((r) => r.test(id));
const defFor = (id: string): SensorDef | undefined => ALL_SENSORS.find((d) => d.id === id);

/**
 * Threshold / clear levels for the residual chart. Wheel speeds use the twin's dynamic rule
 * (max(3.6 km/h, 10 % of speed), clear at half), so pass the current twin speed.
 */
export function thresholdsFor(r: Pick<SensorReading, 'id'> & { unit?: string }, speedKmh = 0): { thr: number; clr: number; dynamic?: boolean } | null {
  const def = defFor(r.id);
  if (def?.rule && (r.unit === undefined || r.unit === def.unit)) {
    if (r.id.startsWith('ws.')) {
      const thr = Math.max(def.rule.threshold, 0.1 * Math.abs(speedKmh));
      return { thr, clr: thr / 2, dynamic: true };
    }
    return { thr: def.rule.threshold, clr: def.rule.clear };
  }
  const rule = ruleFor(r.id);
  if (!rule || (rule.unit && r.unit !== undefined && r.unit !== rule.unit)) return null;
  return { thr: rule.thr, clr: rule.clr };
}

/** The alarm lamps a channel feeds: the twin's own lamp table (core/lamps.ts), not a copy of it. */
export function lampsFor(id: string): TellTaleId[] {
  return lampsOfSensor(id);
}

export function shortLabel(id: string, unit?: string): string {
  return ruleFor(id)?.short(id, unit) ?? id.toUpperCase();
}

export function rateFor(id: string): string | undefined {
  const hz = defFor(id)?.rateHz;
  return hz ? `${hz} Hz` : undefined;
}

/** Default fault size for the injection console (from the channel's own fault defaults when known). */
export function faultDefault(id: string, kind: FaultKind): number {
  const d = defFor(id);
  if (kind === 'latency') return 300;
  if (d) {
    if (kind === 'drift') return d.faults.driftPerS;
    if (kind === 'spike') return d.faults.spike;
    if (kind === 'noiseBurst') return d.faults.noiseFactor;
    if (kind === 'defaultValue') return d.faults.defaultValue;
    return d.faults.bias;
  }
  const drift = kind === 'drift';
  if (kind === 'noiseBurst') return 20;
  if (id.startsWith('ws.')) return drift ? 0.4 : 8;
  if (id === 'sas') return drift ? 0.6 : 12;
  if (id.startsWith('imu')) return drift ? 0.05 : 1.2;
  if (id === 'brake') return drift ? 0.5 : 10;
  if (id.startsWith('gnss')) return drift ? 0.3 : 6;
  if (id.startsWith('tpms.')) return drift ? -1.5 : -40;
  if (id.startsWith('bms.')) return drift ? 0.1 : 5;
  if (id.startsWith('lamp.')) return drift ? -0.02 : -0.3;
  return 1;
}

/** Decimal places per unit (and channel, where one unit spans scales), fixed so digits never shift width. */
export function dpFor(unit: string, id?: string): number {
  if (id === 'bms.vmin' || id === 'bms.vmax') return 3; // cell volts: millivolts matter
  switch (unit) {
    case 'km/h':
      return 1;
    case 'm/s²':
    case 'g':
    case 'm':
    case 'V':
      return 2;
    case 'A':
    case '°/s':
      return 1;
    case 'rpm':
    case 'kPa':
    case 'kΩ':
    case 'frm':
    case 'obj':
    case 'on/off':
      return 0;
    default:
      return 1;
  }
}

/**
 * Dotted-prefix groups with ≥ 2 members (fault targets may be a group: 'ws', 'imu', 'tpms', 'uss', 'rh', 'cool'…),
 * counted the way the simulation applies a group fault (motor.temp is its own device: 'motor' hits only 'motor').
 */
export function groupTargets(ids: readonly string[]): { prefix: string; count: number }[] {
  const prefixes = [...new Set(ids.map((id) => id.split('.')[0]!))];
  return prefixes
    .map((prefix) => ({ prefix, count: ids.filter((id) => faultHits(prefix, id)).length }))
    .filter((g) => g.count >= 2);
}

/** What a diagnosis means (spec §6.8): see names.ts. */
export const DIAGNOSIS_TEXT = DIAGNOSIS_TEXT_UI;

/** "Speed breaker #2 · 18 cm" already carries its size; don't append the height again. */
export const labelHasSize = (label: string) => /\d\s?(mm|cm|m)\b/.test(label);
