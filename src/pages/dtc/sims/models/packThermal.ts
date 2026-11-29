/** M6 pack-thermal (P0A7E): module 5 overheats after the coolant pump weakens; the edge raises duty then derates. */
import { integralAt, integrate, knots, smooth, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface PackThermalState extends SimState {
  temps: Float32Array;
  flowPhase: number;
}

const KEYS = ['mod5', 'tin', 'flow', 'pump', 'amb', 'limit'] as const;
const DURATION = 24;
const T5: readonly (readonly [number, number])[] = [
  [0, 45],
  [3, 45],
  [8, 80],
  [8.5, 83.5],
  [11, 95],
  [12, 97],
  [15, 90],
  [18.5, 80],
  [21, 77],
  [24, 76],
];
const BASE = [38.0, 39.0, 40.5, 41.0, 45.0, 41.5, 40.0, 39.5] as const;
const K = [0.3, 0.35, 0.5, 0.6, 1.0, 0.7, 0.45, 0.35] as const;
const flowAt = (t: number): number => 18 - 11 * smooth(t, 3, 5) + 2 * smooth(t, 8.5, 9.5);

export function createPackThermalModel(p: SimParams): SimModel<PackThermalState> {
  const second = p.secondary;
  const flowI = integrate((t) => (flowAt(t) / 18) * 0.2, DURATION);
  const moments: SimMoment[] = [
    { t: 3.0, kind: 'fault', label: 'Battery coolant pump weakens: flow falls from 18 to 7 L/min' },
    { t: 8.5, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 8.75, kind: 'action', label: actionLabel(p.rule) },
  ];
  if (second) {
    moments.push({ t: 11.25, kind: 'rule', label: ruleLabel(second), ruleId: second.id }, { t: 11.5, kind: 'action', label: actionLabel(second) });
  }
  moments.push(
    { t: 12.0, kind: 'notice', label: 'In-car notice: battery temperature warning with eco-coaching tips' },
    { t: 15.0, kind: 'cloud', label: 'Cloud compares module 5 with similar packs: cooling contact suspected' },
    { t: 19.0, kind: 'action', label: 'Module 5 below 80 °C: the derate is lifted' },
    { t: 21.0, kind: 'service', label: 'If it repeats, the service centre checks the pump and the module cooling contact' },
  );
  const readouts: readonly SimReadoutDef[] = [
    { key: 'mod5', label: 'Module 5 temperature', unit: '°C', dp: 1, channel: 'bms.mod5', limit: { op: '>', value: 80 } },
    { key: 'tin', label: 'Coolant inlet temperature', unit: '°C', dp: 1, channel: 'cool.tin' },
    { key: 'flow', label: 'Coolant flow', unit: 'L/min', dp: 1, channel: 'cool.flow' },
    { key: 'pump', label: 'Coolant pump duty', unit: '%', dp: 0, channel: 'cool.pump' },
    { key: 'amb', label: 'Ambient temperature', unit: '°C', dp: 1, channel: 'amb.temp' },
    { key: 'limit', label: 'Motor current limit', unit: '%', dp: 0 },
  ];
  const trace: SimTraceDef = {
    key: 'mod5',
    label: 'Module 5 temperature',
    unit: '°C',
    min: 30,
    max: 105,
    thresholds: [
      { value: 80, label: 'E-THERM-01 limit 80 °C', tone: 'pending' },
      { value: 95, label: 'E-THERM-02 limit 95 °C', tone: 'alarm' },
      { value: 100, label: 'Shutdown 100 °C', tone: 'alarm' },
    ],
  };
  return {
    hook: 'pack-thermal',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 11.5,
    pace: 'Time-lapse: 24 s show 8 min of driving at 41 °C.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), temps: new Float32Array(8), flowPhase: 0 }),
    sample(t, s) {
      const t5 = knots(T5, t);
      for (let m = 0; m < 8; m++) s.temps[m] = BASE[m]! + K[m]! * (t5 - 45);
      const v = s.values;
      v.mod5 = t5;
      v.flow = flowAt(t);
      v.pump = t < 8.5 ? 40 : t < 21 ? 100 : 60;
      v.tin = 30 + 8 * smooth(t, 3, 12) - 4 * smooth(t, 15, 22);
      v.amb = 41;
      v.limit = t >= 11.25 && t < 19 ? 60 : 100;
      s.flowPhase = wrap01(integralAt(flowI, t));
    },
  };
}
