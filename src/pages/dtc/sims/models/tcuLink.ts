/** M9 tcu-link (U0198): the telematics unit talks to an unlisted host; the edge isolates it, then restores it restricted. */
import { smooth, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface TcuState extends SimState {
  trusted: number;
  unlisted: number;
  blocked: number;
  isolated: number;
  phase: number;
}

const KEYS = ['unknownKbps', 'tcuState', 'gnss', 'services'] as const;
const DURATION = 20;

export function createTcuLinkModel(p: SimParams): SimModel<TcuState> {
  const moments: readonly SimMoment[] = [
    { t: 3.0, kind: 'fault', label: 'Unexpected outbound connection from the telematics unit to an unlisted host' },
    { t: 4.0, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 4.5, kind: 'action', label: actionLabel(p.rule) },
    { t: 5.0, kind: 'outcome', label: 'Modules lose contact with the telematics unit: U0198 is set' },
    { t: 5.5, kind: 'outcome', label: 'Remote services are paused: unlock, climate, OTA and emergency-call data' },
    { t: 7.0, kind: 'notice', label: 'In-car notice: remote services are paused' },
    { t: 9.0, kind: 'cloud', label: 'Cloud security correlates the logs with other vehicles' },
    { t: 12.0, kind: 'action', label: 'Gateway restarts the telematics unit inside its restricted profile' },
    { t: 13.5, kind: 'outcome', label: 'Emergency-call data restored; OTA stays paused until the review ends' },
    { t: 15.0, kind: 'service', label: 'If the alert repeats, the service centre reflashes or replaces the unit' },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'unknownKbps', label: 'Traffic to unlisted hosts', unit: 'kbit/s', dp: 0, limit: { op: '>', value: 0 } },
    { key: 'tcuState', label: 'Telematics unit', unit: '', dp: 0, states: ['Online', 'Isolated', 'Restarting', 'Restricted'] },
    { key: 'gnss', label: 'GNSS speed', unit: 'km/h', dp: 0, channel: 'gnss' },
    { key: 'services', label: 'Remote services available', unit: 'of 4', dp: 0 },
  ];
  const trace: SimTraceDef = {
    key: 'unknownKbps',
    label: 'Traffic to unlisted hosts',
    unit: 'kbit/s',
    min: 0,
    max: 50,
    thresholds: [{ value: 0.5, label: 'E-IDS-04: any traffic to an unlisted host', tone: 'alarm' }],
  };
  return {
    hook: 'tcu-link',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 5,
    pace: 'Time-lapse: 20 s show 4 min.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), trusted: 0, unlisted: 0, blocked: 0, isolated: 0, phase: 0 }),
    sample(t, s) {
      const state = t < 4.5 ? 0 : t < 12 ? 1 : t < 13.5 ? 2 : 3;
      const v = s.values;
      v.unknownKbps = t < 3 ? 0 : t < 4.5 ? 38 * smooth(t, 3, 3.2) : 0;
      v.tcuState = state;
      v.gnss = t < 4.5 || t >= 13.5 ? 48 + 2 * Math.sin((2 * Math.PI * t) / 7) : null;
      v.services = t < 5.5 ? 4 : t < 13.5 ? 0 : 1;
      s.trusted = state === 0 || state === 3 ? 1 : 0;
      s.unlisted = t >= 3 && t < 4.5 ? 1 : 0;
      s.blocked = t >= 4.5 ? 1 : 0;
      s.isolated = state === 1 || state === 2 ? 1 : 0;
      s.phase = wrap01(0.6 * t);
    },
  };
}
