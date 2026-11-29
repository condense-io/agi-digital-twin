/** M3 coolant-loop (P0A93 air in the loop, P0C73 pump failure): flow collapses, the inverter overheats, the edge derates. */
import { hash01, integralAt, integrate, knots, smooth, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface CoolantState extends SimState {
  air: number;
  /** degrees */
  pumpAngle: number;
  flowPhase: number;
  bubbleOffsets: Float32Array;
}

const DURATION = 24;
const BASE_KEYS = ['invT', 'invModel', 'invDelta', 'motorT', 'ambT', 'flow', 'pumpDuty', 'limit', 'invLimit'] as const;
const DELTA: readonly (readonly [number, number])[] = [
  [0, 0],
  [5, 0],
  [10, 25],
  [15, 18],
  [17, 18],
  [21, 0],
  [24, 0],
];

export function createCoolantLoopModel(p: SimParams): SimModel<CoolantState> {
  const airV = p.variant === 'air';
  const pumpV = !airV;
  const keys: readonly string[] = pumpV ? [...BASE_KEYS, 'pumpSpeed'] : BASE_KEYS;

  const airAt = (t: number): number => (airV ? (t < 17 ? smooth(t, 4, 8) : 1 - smooth(t, 17, 18)) : 0);
  const pumpSpeedAt = (t: number): number => (pumpV ? (t < 17 ? 3800 - 3200 * smooth(t, 5, 8) : 600 + 3200 * smooth(t, 17, 18)) : 3800);
  const flowAt = (t: number): number => (airV ? 12 - 8 * airAt(t) : (12 * pumpSpeedAt(t)) / 3800);
  const angleI = integrate((t) => (pumpSpeedAt(t) / 3800) * 1.5, DURATION);
  const flowI = integrate((t) => (flowAt(t) / 12) * 0.15, DURATION);

  const t1 = airV ? 4.0 : 5.0;
  const t2 = airV ? 7.0 : 8.0;
  const moments: readonly SimMoment[] = [
    { t: t1, kind: 'fault', label: airV ? 'Air pockets reach the pump after a coolant service' : 'The pump stops following its duty command: speed falls' },
    {
      t: t2,
      kind: 'fault',
      label: airV ? 'Coolant flow falls to about 5 L/min although pump duty is at 100 %' : 'Coolant flow falls below 2 L/min while the duty command is 100 %',
    },
    { t: 9.0, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 9.5, kind: 'action', label: actionLabel(p.rule) },
    { t: 11.0, kind: 'notice', label: 'In-car notice: reduce speed; a coolant check is requested' },
    { t: 13.0, kind: 'cloud', label: airV ? 'Cloud links the fault to the recent coolant service and books a bleed' : 'Cloud matches the pump-speed signature with similar vehicles' },
    {
      t: 17.0,
      kind: 'service',
      label: airV ? 'Service centre bleeds the loop and tops up the coolant: flow back to 12 L/min' : 'Service centre replaces the drive-unit coolant pump: flow back to 12 L/min',
    },
  ];
  const readouts: SimReadoutDef[] = [
    { key: 'invT', label: 'Inverter temperature', unit: '°C', dp: 1, channel: 'inv.temp' },
    { key: 'invModel', label: 'Model prediction', unit: '°C', dp: 1 },
    { key: 'invDelta', label: 'Above the model', unit: '°C', dp: 1, limit: { op: '>', value: 15 } },
    { key: 'motorT', label: 'Motor temperature', unit: '°C', dp: 1, channel: 'motor.temp' },
    { key: 'ambT', label: 'Ambient temperature', unit: '°C', dp: 1, channel: 'amb.temp' },
    { key: 'flow', label: 'Coolant flow (estimated)', unit: 'L/min', dp: 1 },
    { key: 'pumpDuty', label: 'Pump duty', unit: '%', dp: 0 },
    { key: 'limit', label: 'Motor current limit', unit: '%', dp: 0 },
  ];
  if (pumpV) readouts.push({ key: 'pumpSpeed', label: 'Pump speed', unit: 'rpm', dp: 0 });
  const trace: SimTraceDef = { key: 'invT', expectedKey: 'invModel', limitKey: 'invLimit', label: 'Inverter temperature', unit: '°C', min: 40, max: 100, thresholds: [] };

  return {
    hook: 'coolant-loop',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 9.5,
    pace: 'Time-lapse: 24 s show 8 min of driving.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState() {
      const bubbleOffsets = new Float32Array(10);
      for (let k = 0; k < 10; k++) bubbleOffsets[k] = hash01(k, 7);
      return { values: createValues(keys), air: 0, pumpAngle: 0, flowPhase: 0, bubbleOffsets };
    },
    sample(t, s) {
      const invModel = 55 + 11 * smooth(t, 4, 9) - 6 * smooth(t, 9.5, 13) - 5 * smooth(t, 17, 20);
      const delta = knots(DELTA, t);
      const v = s.values;
      v.invModel = invModel;
      v.invDelta = delta;
      v.invT = invModel + delta;
      v.invLimit = invModel + 15;
      v.motorT = 60 + 0.5 * delta + 4 * smooth(t, 4, 9) - 3 * smooth(t, 9.5, 13);
      v.ambT = 32;
      v.flow = flowAt(t);
      v.pumpDuty = t < 17 ? 45 + 55 * smooth(t, 4.5, 7) : 100 - 55 * smooth(t, 17, 19);
      v.limit = t >= 9.5 && t < 17.5 ? 60 : 100;
      if (pumpV) v.pumpSpeed = pumpSpeedAt(t);
      s.air = airAt(t);
      s.pumpAngle = 360 * wrap01(integralAt(angleI, t));
      s.flowPhase = wrap01(integralAt(flowI, t));
    },
  };
}
