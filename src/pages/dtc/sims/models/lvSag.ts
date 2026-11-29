/** M8 lv-sag (P0562 weak battery, P0561 unstable rail): the 12 V rail sags under load until the vehicle is Ready. */
import { integralAt, integrate, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export const LV_LOADS: readonly string[] = ['Wake-up modules', 'Brake pump', 'Steering assist', 'Blower', 'Seat heaters'];

export interface LvSagState extends SimState {
  /** A per load */
  loads: Float32Array;
  converterOn: number;
  feedPhase: number;
}

const KEYS = ['rail', 'loadA', 'rInt', 'ready'] as const;
const DURATION = 24;

const inR = (t: number, a: number, b: number): boolean => t >= a && t < b;
const isReady = (t: number): boolean => t >= 8 && t < 15;
const isPulse = (t: number): boolean => inR(t, 3, 3.5) || inR(t, 12, 12.5) || inR(t, 20.5, 21);
function loadK(k: number, t: number): number {
  switch (k) {
    case 0:
      return inR(t, 2, 16.5) || t >= 19.5 ? 8 : 0;
    case 1:
      return isPulse(t) ? 25 : 0;
    case 2:
      return isReady(t) ? 8 : 0;
    case 3:
      return inR(t, 4, 8) || t >= 20 ? 6 : 0;
    default:
      return inR(t, 4, 6) || t >= 20 ? 16 : 0;
  }
}
const currentAt = (t: number): number => 2 + loadK(0, t) + loadK(1, t) + loadK(2, t) + loadK(3, t) + loadK(4, t);

export function createLvSagModel(p: SimParams): SimModel<LvSagState> {
  const weak = p.variant === 'weak';
  const feedI = integrate((t) => (currentAt(t) / 40) * 0.4, DURATION);
  const moments: readonly SimMoment[] = [
    { t: 2.0, kind: 'fault', label: weak ? 'Driver unlocks: modules wake and the weak 12 V battery sags' : 'Loose battery terminal: the 12 V rail fluctuates' },
    { t: 3.0, kind: 'fault', label: weak ? 'Brake pump runs: the rail dips to 10.9 V, then recovers' : 'Brake pump runs: the rail dips to 11.5 V, then recovers' },
    { t: 4.0, kind: 'fault', label: 'Blower and seat heaters on: the rail stays below 11.8 V' },
    { t: 5.5, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 6.0, kind: 'action', label: actionLabel(p.rule) },
    { t: 6.5, kind: 'notice', label: 'In-car notice: keep the vehicle in Ready so the converter can charge' },
    { t: 8.0, kind: 'outcome', label: 'Driver selects Ready: the converter holds the rail at 14.1 V' },
    { t: 15.0, kind: 'outcome', label: 'Parked again: the battery alone holds the rail' },
    { t: 16.0, kind: 'cloud', label: weak ? 'Cloud trends the resting voltage: the battery is near end of life' : 'Cloud sees the ripple pattern of a loose terminal' },
    {
      t: 18.0,
      kind: 'service',
      label: weak ? 'Service centre tests the 12 V battery at 55 % of rated capacity and replaces it' : 'Service centre cleans and tightens the terminals: the ripple is gone',
    },
    {
      t: 20.0,
      kind: 'outcome',
      label: weak ? 'Same loads after the repair: the rail stays above 11.8 V' : 'Same loads after the repair: no ripple and no lasting sag',
    },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'rail', label: '12 V battery voltage', unit: 'V', dp: 2, channel: 'lv.batt', limit: { op: '<', value: 11.8 } },
    { key: 'loadA', label: '12 V load current', unit: 'A', dp: 0 },
    { key: 'rInt', label: 'Battery internal resistance', unit: 'mΩ', dp: 0 },
    { key: 'ready', label: 'Vehicle state', unit: '', dp: 0, states: ['Parked', 'Ready'] },
  ];
  const trace: SimTraceDef = {
    key: 'rail',
    label: '12 V rail',
    unit: 'V',
    min: 10,
    max: 14.6,
    thresholds: [{ value: 11.8, label: 'E-LV-01 limit 11.8 V', tone: 'pending' }],
  };
  return {
    hook: 'lv-sag',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 6,
    pace: 'Time-lapse: 24 s show 8 min parked, driving and parked again.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), loads: new Float32Array(5), converterOn: 0, feedPhase: 0 }),
    sample(t, s) {
      const R = weak ? (t < 18 ? 0.038 : 0.012) : 0.02;
      const ready = isReady(t);
      const ocv = t < 8 ? 12.25 - 0.01 * t : t < 15 ? 12.4 : t < 18 ? 12.4 - 0.005 * (t - 15) : 12.65;
      for (let k = 0; k < 5; k++) s.loads[k] = loadK(k, t);
      const I = currentAt(t);
      const ripple = !weak && t >= 2 && t < 18 ? 0.2 * Math.sin(2 * Math.PI * 2.2 * t) : 0;
      const v = s.values;
      v.rail = (ready ? 14.1 - 0.005 * I : ocv - I * R) + ripple;
      v.loadA = I;
      v.rInt = R * 1000;
      v.ready = ready ? 1 : 0;
      s.converterOn = ready ? 1 : 0;
      s.feedPhase = wrap01(integralAt(feedI, t));
    },
  };
}
