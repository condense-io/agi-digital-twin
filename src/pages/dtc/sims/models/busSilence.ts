/** M5 bus-silence (U0111): the battery control module resets after a 12 V dip and stays silent. */
import { ramp } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export const BUS_NODES: readonly string[] = ['BECM', 'Gateway', 'Inverter', 'Charger'];

export interface BusFrame {
  node: 0 | 1 | 2 | 3;
  t: number;
  kind: 'data' | 'retry';
}

function buildSchedule(): readonly BusFrame[] {
  const out: BusFrame[] = [];
  for (let k = 0; k <= 6; k++) out.push({ node: 0, t: k, kind: 'data' });
  for (let k = 0; k < 40; k++) out.push({ node: 1, t: k * 0.5, kind: 'data' });
  for (let k = 0; k < 40; k++) out.push({ node: 2, t: 0.25 + k * 0.5, kind: 'data' });
  for (let k = 0; k < 20; k++) out.push({ node: 3, t: 0.5 + k, kind: 'data' });
  for (const t of [11.5, 13.5, 15.5]) out.push({ node: 1, t, kind: 'retry' });
  out.sort((a, b) => a.t - b.t || a.node - b.node || (a.kind === b.kind ? 0 : a.kind === 'data' ? -1 : 1));
  return Object.freeze(out.map((f) => Object.freeze(f)));
}
/** Every frame on the bus, sorted by time. */
export const BUS_SCHEDULE: readonly BusFrame[] = buildSchedule();

export interface BusState extends SimState {
  silent: number;
}

const KEYS = ['becmAge', 'lv', 'packA', 'mod5', 'retries', 'becmState', 'contactors'] as const;
const DURATION = 20;

export function createBusSilenceModel(p: SimParams): SimModel<BusState> {
  const moments: readonly SimMoment[] = [
    { t: 6.0, kind: 'fault', label: 'Last message from the battery control module' },
    { t: 6.2, kind: 'fault', label: '12 V dip to 9.6 V: the battery control module resets and stays silent' },
    { t: 11.0, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 11.5, kind: 'action', label: actionLabel(p.rule) },
    { t: 15.5, kind: 'outcome', label: 'Third wake-up retry: no answer' },
    { t: 16.5, kind: 'action', label: 'Contactors opened safely: no drive and no charge' },
    { t: 17.5, kind: 'notice', label: 'In-car notice: the vehicle cannot drive; assistance is on its way' },
    { t: 18.0, kind: 'cloud', label: 'Cloud sends the bus log to the service centre before the vehicle arrives' },
    { t: 18.5, kind: 'service', label: 'Roadside assistance tests the 12 V battery; then BECM power, ground and wiring' },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'becmAge', label: 'Time since the last BECM message', unit: 'ms', dp: 0, limit: { op: '>', value: 500 } },
    { key: 'lv', label: '12 V battery voltage', unit: 'V', dp: 2, channel: 'lv.batt' },
    { key: 'packA', label: 'Pack current', unit: 'A', dp: 0, channel: 'bms.pack' },
    { key: 'mod5', label: 'Module 5 temperature', unit: '°C', dp: 1, channel: 'bms.mod5' },
    { key: 'retries', label: 'Wake-up retries', unit: '', dp: 0 },
    { key: 'becmState', label: 'Battery control module', unit: '', dp: 0, states: ['Online', 'Silent'] },
    { key: 'contactors', label: 'Main contactors', unit: '', dp: 0, states: ['Closed', 'Opened safely'] },
  ];
  const trace: SimTraceDef = {
    key: 'becmAge',
    label: 'Time since the last BECM message',
    unit: 'ms',
    min: 0,
    max: 1500,
    thresholds: [{ value: 500, label: 'E-NET-01 limit 500 ms', tone: 'alarm' }],
  };
  return {
    hook: 'bus-silence',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 11.5,
    pace: 'Slow motion: 20 s show 2 s on the bus.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), silent: 0 }),
    sample(t, s) {
      const v = s.values;
      v.becmAge = t < 6 ? 100 * (t - Math.floor(t)) : 100 * (t - 6);
      v.lv = t < 6.2 ? 12.4 : t < 6.25 ? 9.6 : t < 6.6 ? 9.6 + 2.3 * ramp(t, 6.25, 6.6) : 11.9;
      v.packA = t < 6.2 ? 35 + 5 * Math.sin((2 * Math.PI * t) / 3) : null;
      v.mod5 = t < 6.2 ? 31.5 : null;
      v.retries = t < 11.5 ? 0 : t < 13.5 ? 1 : t < 15.5 ? 2 : 3;
      const becm = t < 6.2 ? 0 : 1;
      v.becmState = becm;
      v.contactors = t < 16.5 ? 0 : 1;
      s.silent = becm;
    },
  };
}
