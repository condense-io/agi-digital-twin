/** M7 pack-ageing (P0A7F): capacity fades faster than the expected curve after frequent hot fast charging. */
import { clamp01, hash01 } from '../math';
import { createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface PackAgeingState extends SimState {
  years: number;
  /** share of fast charging per month, 0–1, 48 months */
  monthShare: Float32Array;
}

const KEYS = ['soh', 'expected', 'gap', 'limit', 'range', 'vmax', 'vmin', 'mod5'] as const;
const DURATION = 20;
export const ageingHot = (y: number): number => (y < 1 ? 0.2 : y < 2.55 ? 0.7 : 0.35);

export function createPackAgeingModel(p: SimParams): SimModel<PackAgeingState> {
  const moments: readonly SimMoment[] = [
    { t: 5.0, kind: 'fault', label: 'Frequent fast charging in hot weather: capacity fades faster than expected' },
    { t: 11.25, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 11.75, kind: 'notice', label: 'Owner notified with charging tips; a 90 % daily limit is proposed' },
    { t: 12.75, kind: 'action', label: "Edge action: with the owner's consent, the daily charge limit is capped at 90 %" },
    { t: 14.0, kind: 'cloud', label: 'Cloud flags the cell batch for the warranty forecast' },
    { t: 17.0, kind: 'service', label: 'Warranty assessment at the next service visit: state of health 85.6 %' },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'soh', label: 'State of health', unit: '%', dp: 1 },
    { key: 'expected', label: 'Expected for its age', unit: '%', dp: 1 },
    { key: 'gap', label: 'Below expected', unit: '%', dp: 1, limit: { op: '>', value: 5 } },
    { key: 'limit', label: 'Daily charge limit', unit: '%', dp: 0 },
    { key: 'range', label: 'Range at full charge', unit: 'km', dp: 0 },
    { key: 'vmax', label: 'Highest cell at full charge', unit: 'V', dp: 3, channel: 'bms.vmax' },
    { key: 'vmin', label: 'Lowest cell at full charge', unit: 'V', dp: 3, channel: 'bms.vmin' },
    { key: 'mod5', label: 'Module 5 after a fast charge', unit: '°C', dp: 1, channel: 'bms.mod5' },
  ];
  const trace: SimTraceDef = {
    key: 'gap',
    label: 'Gap to the expected curve',
    unit: '%',
    min: 0,
    max: 8,
    thresholds: [{ value: 5, label: 'E-CELL-02 limit 5 %', tone: 'info' }],
  };
  return {
    hook: 'pack-ageing',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 12,
    pace: 'Time-lapse: 20 s show 4 years. Bottom strip: fast-charge share per month.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState() {
      const monthShare = new Float32Array(48);
      for (let k = 0; k < 48; k++) monthShare[k] = clamp01(ageingHot(k / 12) + 0.1 * (hash01(k, 11) - 0.5));
      return { values: createValues(KEYS), years: 0, monthShare };
    },
    sample(t, s) {
      const y = t / 5;
      const expected = 100 - 4.2 * Math.sqrt(y);
      const gap = y < 1 ? 0 : y < 2.55 ? 4 * (y - 1) : 6.2 + 0.5 * (y - 2.55);
      const soh = expected - gap;
      const limit = t >= 12.75 ? 90 : 100;
      const vmax = limit === 90 ? 4.1 : 4.18;
      const v = s.values;
      v.soh = soh;
      v.expected = expected;
      v.gap = gap;
      v.limit = limit;
      v.range = 420 * (soh / 100) * (limit / 100);
      v.vmax = vmax;
      v.vmin = vmax - (0.02 + 0.006 * gap);
      v.mod5 = 34 + 18 * ageingHot(y);
      s.years = y;
    },
  };
}
