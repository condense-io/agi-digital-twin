/** M2 contactor-weld (P0AA1 positive, P0AA4 negative): the contacts weld, the bus stays live, the edge acts. */
import { clamp01, integralAt, integrate, ramp, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface ContactorState extends SimState {
  /** 0 = positive welded, 1 = negative welded (constant) */
  welded: number;
  cmdOpen: number;
  jiggle: number;
  arc: number;
  heat: number;
  current: number;
  flowPhase: number;
}

const KEYS = ['busV', 'busExpected', 'packA', 'iso', 'contactT', 'kState'] as const;
const DURATION = 20;

const currentAt = (t: number): number => (t < 4 ? 140 + 20 * Math.sin((2 * Math.PI * t) / 2.5) : t < 6.5 ? 6 : 0);

export function createContactorWeldModel(p: SimParams): SimModel<ContactorState> {
  const neg = p.variant === 'negative';
  const short = neg ? 'K−' : 'K+';
  const long = neg ? 'negative contactor (K−)' : 'positive contactor (K+)';
  const side = neg ? 'Negative' : 'Positive';
  const I = integrate((t) => (currentAt(t) * 0.25) / 140, DURATION);
  const moments: readonly SimMoment[] = [
    { t: 2.0, kind: 'fault', label: `High-resistance joint heats the ${short} contacts above 75 °C` },
    { t: 4.0, kind: 'fault', label: `Key off: the weld check sends the open command to the ${long}` },
    { t: 4.3, kind: 'fault', label: 'The contacts stay welded: current keeps flowing and the HV bus stays live' },
    { t: 6.0, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 6.5, kind: 'action', label: actionLabel(p.rule) },
    { t: 8.0, kind: 'notice', label: 'In-car notice: stop safely and do not charge' },
    { t: 9.0, kind: 'cloud', label: 'Cloud opens a roadside case and sends the freeze frame to the service centre' },
    { t: 10.0, kind: 'service', label: `Flatbed recovery; an HV-qualified technician replaces the ${long}` },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'busV', label: 'HV bus voltage', unit: 'V', dp: 0, limit: { op: '>', value: 60 } },
    { key: 'busExpected', label: 'Expected after opening', unit: 'V', dp: 0 },
    { key: 'packA', label: 'Pack current', unit: 'A', dp: 0, channel: 'bms.pack' },
    { key: 'iso', label: 'HV isolation resistance', unit: 'kΩ', dp: 0, channel: 'hv.iso' },
    { key: 'contactT', label: `${short} contact temperature`, unit: '°C', dp: 1 },
    { key: 'kState', label: `${side} contactor`, unit: '', dp: 0, states: ['Closed', 'Open command sent', 'Welded closed'] },
  ];
  const trace: SimTraceDef = {
    key: 'busV',
    expectedKey: 'busExpected',
    label: 'HV bus voltage',
    unit: 'V',
    min: 0,
    max: 400,
    thresholds: [{ value: 60, label: `${p.rule.id} limit 60 V`, tone: 'alarm' }],
  };
  return {
    hook: 'contactor-weld',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 6.5,
    pace: 'Real time: 20 s.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), welded: neg ? 1 : 0, cmdOpen: 0, jiggle: 0, arc: 0, heat: 0, current: 0, flowPhase: 0 }),
    sample(t, s) {
      const busV = t < 4 ? 355 : 355 - 3 * ramp(t, 4, 6);
      const busExpected = t < 4 ? 355 : 355 * Math.exp(-(t - 4) / 0.4);
      const current = currentAt(t);
      const contactT = t < 4 ? 55 + 43 * (t / 4) : t < 10 ? 98 : 98 - 28 * ramp(t, 10, 18);
      const v = s.values;
      v.busV = busV;
      v.busExpected = busExpected;
      v.packA = current;
      v.iso = 4800;
      v.contactT = contactT;
      v.kState = t < 4 ? 0 : t < 6 ? 1 : 2;
      s.cmdOpen = t >= 4 ? 1 : 0;
      s.jiggle = t >= 4 && t < 4.3 ? 2 * Math.sin((Math.PI * (t - 4)) / 0.3) : 0;
      s.arc = t >= 4 && t < 4.35 ? 1 : 0;
      s.heat = clamp01((contactT - 50) / 50);
      s.current = current;
      s.flowPhase = wrap01(integralAt(I, t));
    },
  };
}
