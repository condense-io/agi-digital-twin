/** M4 dcdc-output (P0A94 output stage, P0A95 open fuse): the 12 V rail falls and modules shed, then drop off. */
import { RULE_TONE } from '../../vocab';
import { integralAt, integrate, smooth, wrap01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export const DCDC_MODULES: readonly string[] = ['Gateway', 'BECM', 'Brakes', 'Steering', 'Cluster', 'Media', 'Climate', 'Seats'];

export interface DcdcState extends SimState {
  /** 0 powered, 1 shed, 2 offline */
  modules: Uint8Array;
  fuseOpen: number;
  convA: number;
  feedPhase: number;
}

const KEYS = ['rail', 'convOut', 'modulesOnline'] as const;
const DURATION = 24;

const railAt = (t: number): number => (t < 3 ? 14.1 : t < 3.5 ? 14.1 - 1.4 * smooth(t, 3, 3.5) : t < 5.5 ? 12.7 - 0.2 * (t - 3.5) : 12.3 - 0.12 * (t - 5.5));
const convAAt = (t: number): number => (t < 3 ? 60 : 60 * (1 - smooth(t, 3, 3.5)));

export function createDcdcOutputModel(p: SimParams): SimModel<DcdcState> {
  const fuse = p.variant === 'fuse';
  const feedI = integrate((t) => (convAAt(t) / 60) * 0.4, DURATION);
  const moments: SimMoment[] = [
    {
      t: 3.0,
      kind: 'fault',
      label: fuse ? 'HV fuse to the converter opens: converter output drops to 0 V' : 'Converter output stage fails: output falls below the 14.2 V set point',
    },
    { t: 4.0, kind: 'fault', label: 'The 12 V battery now carries every load: the rail falls below 12.6 V' },
    { t: 5.0, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 5.5, kind: 'action', label: actionLabel(p.rule) },
    { t: 6.0, kind: 'notice', label: 'In-car notice: stop safely within the remaining 12 V reserve' },
  ];
  if (p.secondary) moments.push({ t: 11.17, kind: 'rule', label: ruleLabel(p.secondary), ruleId: p.secondary.id });
  moments.push(
    { t: 18.0, kind: 'fault', label: 'Rail at 10.8 V: the instrument cluster resets' },
    { t: 20.5, kind: 'fault', label: 'Rail at 10.5 V: the battery control module drops off the bus (U0111)' },
    {
      t: 21.0,
      kind: 'service',
      label: fuse
        ? 'Roadside assistance is dispatched; the service centre replaces the HV fuse and tests the converter'
        : 'Roadside assistance is dispatched; the service centre replaces the converter',
    },
  );
  const readouts: readonly SimReadoutDef[] = [
    { key: 'rail', label: '12 V battery voltage', unit: 'V', dp: 2, channel: 'lv.batt', limit: { op: '<', value: 12.6 } },
    { key: 'convOut', label: 'DC/DC output (set point 14.2 V)', unit: 'V', dp: 1 },
    { key: 'modulesOnline', label: 'Modules powered', unit: 'of 8', dp: 0 },
  ];
  const secondary = p.secondary;
  const trace: SimTraceDef = {
    key: 'rail',
    label: '12 V rail',
    unit: 'V',
    min: 10,
    max: 14.6,
    thresholds: [
      { value: 12.6, label: `${p.rule.id} limit 12.6 V`, tone: RULE_TONE[p.rule.severity] },
      { value: 11.8, label: `${secondary?.id ?? 'E-LV-01'} limit 11.8 V`, tone: RULE_TONE[secondary?.severity ?? 'warning'] },
    ],
  };
  return {
    hook: 'dcdc-output',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 5.5,
    pace: 'Time-lapse: 24 s show 8 min of driving.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), modules: new Uint8Array(8), fuseOpen: 0, convA: 0, feedPhase: 0 }),
    sample(t, s) {
      const rail = railAt(t);
      const convOut = t < 3 ? 14.2 : fuse ? 14.2 - 14.2 * smooth(t, 3, 3.2) : 14.2 - 3.2 * smooth(t, 3, 3.5);
      const shed = t >= 5.5 ? 1 : 0;
      const m = s.modules;
      m[0] = 0;
      m[1] = rail < 10.5 ? 2 : 0;
      m[2] = 0;
      m[3] = 0;
      m[4] = rail < 10.8 ? 2 : 0;
      m[5] = shed;
      m[6] = shed;
      m[7] = shed;
      let online = 0;
      for (let i = 0; i < 8; i++) if (m[i] === 0) online++;
      const v = s.values;
      v.rail = rail;
      v.convOut = convOut;
      v.modulesOnline = online;
      s.convA = convAAt(t);
      s.fuseOpen = fuse && t >= 3 ? 1 : 0;
      s.feedPhase = wrap01(integralAt(feedI, t));
    },
  };
}
