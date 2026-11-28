/**
 * One name per thing, the same way everywhere (spec §6.4). The simulation's channel labels stay as they are
 * (they are hashed into the recorded event log), and the UI derives its display names from them here:
 *
 *  - dense:  "Wheel speed FL"            (lists, tables, the alarm rows)
 *  - full:   "Wheel speed · front left"  (titles, tooltips, accessible names)
 *  - tag:    ≤ 20 characters             (3D annotation labels: "{tag} · {state}" stays within 28)
 *
 * Raw ids (ws.fl) appear only in mono id slots. Enum words are sentence case; the lamp colour is "amber".
 */
import type { FaultKind, Health, SensorGroup, TellTaleState } from '@/core/contracts';

const CORNER: Record<string, string> = { FL: 'front left', FR: 'front right', RL: 'rear left', RR: 'rear right' };

/** Raw simulation / live-feed labels that read as shorthand → their display name (dense form). */
const RENAME: Record<string, string> = {
  'IMU long. accel': 'Longitudinal acceleration',
  'IMU lat. accel': 'Lateral acceleration',
  'IMU vert. accel': 'Vertical acceleration',
  'IMU yaw rate': 'Yaw rate',
  'IMU roll rate': 'Roll rate',
  'IMU pitch rate': 'Pitch rate',
  'Longitudinal accel': 'Longitudinal acceleration',
  'Lateral accel': 'Lateral acceleration',
  'Vertical accel': 'Vertical acceleration',
  'Cell voltage min': 'Lowest cell voltage',
  'Cell voltage max': 'Highest cell voltage',
  'BMS SOC': 'State of charge',
  'HV isolation resistance': 'High-voltage isolation',
  'Front camera frame counter': 'Front camera frame counter',
  'Front radar target count': 'Front radar target count',
  'Suspension roll vs lateral accel': 'Suspension roll vs lateral acceleration',
  'Steering vs lateral accel': 'Steering vs lateral acceleration',
};

/** Short forms for the 3D labels (≤ 20 characters); the full name is in the hover tooltip and the lists. */
const TAG: Record<string, string> = {
  'Longitudinal acceleration': 'Long. acceleration',
  'Lateral acceleration': 'Lateral accel.',
  'Vertical acceleration': 'Vertical accel.',
  'Coolant inlet temperature': 'Coolant temperature',
  'High-voltage isolation': 'HV isolation',
  'Front camera frame counter': 'Front camera',
  'Front radar target count': 'Front radar',
  'Highest cell voltage': 'Highest cell',
  'Lowest cell voltage': 'Lowest cell',
  'Inverter temperature': 'Inverter temp.',
  'Ambient temperature': 'Ambient temp.',
  '12 V battery voltage': '12 V battery',
  'Brake lamp current, left': 'Brake lamp left',
  'Brake lamp current, right': 'Brake lamp right',
  'Module 5 temperature': 'Module 5 temp.',
};

export interface ChannelNames {
  dense: string;
  full: string;
  tag: string;
}

const cache = new Map<string, ChannelNames>();

/** Display names for a channel, from its raw label (and id, for the few shapes a label alone cannot tell). */
export function channelNames(id: string, rawLabel: string): ChannelNames {
  const key = `${id}\u0000${rawLabel}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let dense = RENAME[rawLabel] ?? rawLabel;
  let full = dense;
  const lamp = /^Brake lamp (L|R) current$/.exec(rawLabel);
  const uss = /^(Rear|Front) ultrasonic (\d) \((.+)\)$/.exec(rawLabel);
  const corner = /^(.*) (FL|FR|RL|RR)$/.exec(dense);
  if (lamp) {
    dense = `Brake lamp current, ${lamp[1] === 'L' ? 'left' : 'right'}`;
    full = dense;
  } else if (uss) {
    dense = `${uss[1]} parking sensor ${uss[2]}`;
    full = `${dense} · ${uss[3]}`;
  } else if (corner) {
    full = `${corner[1]} · ${CORNER[corner[2]!]}`;
  }
  const tag = uss ? `${uss[1]} parking ${uss[2]}` : (TAG[dense] ?? (dense.length <= 20 ? dense : dense.replace(/ temperature$/, ' temp.')));
  const out = { dense, full, tag };
  cache.set(key, out);
  return out;
}

/** "Wheel speed FL · Alarm": the 3D annotation text, at most 28 characters (the state word goes first). */
export function annotationText(tag: string, state: string): { text: string; sub: string } {
  return `${tag} · ${state}`.length <= 28 ? { text: tag, sub: state } : { text: tag, sub: '' };
}

export const HEALTH_WORD: Record<Health, string> = { NORMAL: 'Normal', PENDING: 'Pending', ALARM: 'Alarm', STALE: 'Stale', NO_DATA: 'No data' };

export const DIAGNOSIS_WORD = { SENSOR: 'Sensor fault', PROCESS: 'Process fault', AMBIGUOUS: 'Undetermined' } as const;
export type DiagnosisCode = keyof typeof DIAGNOSIS_WORD;

/** What a diagnosis means, in one sentence (spec §6.8). */
export const DIAGNOSIS_TEXT: Record<DiagnosisCode, string> = {
  SENSOR: 'Independent signals agree with the estimate; the fault is isolated to this channel.',
  PROCESS: 'Independent signals confirm the measured behaviour; the vehicle state has changed.',
  AMBIGUOUS: 'Current evidence does not yet distinguish a sensor fault from a process change.',
};
export const DIAGNOSIS_PENDING_TEXT = 'Threshold exceeded. Collecting corroborating evidence.';

export const GROUP_NAME: Record<SensorGroup, string> = {
  chassis: 'Chassis',
  imu: 'Inertial',
  powertrain: 'Powertrain',
  battery: 'Battery',
  body: 'Body and lamps',
  gnss: 'Positioning',
  tpms: 'Tyres',
  adas: 'Driver assistance',
  link: 'Telemetry link',
};

/** Lamp states in words: "Red: warning", "Amber: malfunction" (ISO 2575 colour words). */
export const LAMP_STATE_WORD: Record<TellTaleState, string> = {
  RED: 'Red: warning',
  YELLOW: 'Amber: malfunction',
  INFO: 'Info',
  OFF: 'Off',
  NOT_AVAILABLE: 'Not available',
};

export const FAULT_KIND_NAME: Record<FaultKind, string> = {
  zero: 'Zero output',
  stuck: 'Stuck value',
  dropout: 'Dropout (no samples)',
  spike: 'Spikes',
  bias: 'Offset',
  drift: 'Drift',
  noiseBurst: 'Noise burst',
  nan: 'Invalid values (NaN)',
  defaultValue: 'Default value',
  dirStuck: 'Direction bit stuck',
  open: 'Open circuit',
  latency: 'Added latency',
  offline: 'Offline',
};

/** Drive-state codes from the simulation → sentence case. */
export function driveStateWord(mode: string): string {
  const m = mode.toUpperCase();
  if (m === 'PARKED') return 'Parked';
  if (m === 'DRIVING') return 'Driving';
  if (m === 'STOPPED') return 'Stopped';
  if (m === 'REVERSING' || m === 'REVERSE') return 'Reversing';
  return m.charAt(0) + m.slice(1).toLowerCase();
}

/** Health / mode enum codes as they appear inside event fields → sentence case. */
export function enumWord(code: string | undefined): string {
  if (!code) return '';
  if (code in HEALTH_WORD) return HEALTH_WORD[code as Health];
  return driveStateWord(code);
}

/** Road-feature words (spec §6.8: Hump · Speed breaker · Rumble strip · Parking bay). */
export const FEATURE_WORD: Record<string, string> = {
  hump: 'Hump',
  breaker: 'Speed breaker',
  pothole: 'Pothole',
  rumble: 'Rumble strip',
  curve: 'Curve',
  bay: 'Parking bay',
};

/** Pluralised count ("1 alarm", "2 alarms"). */
export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
