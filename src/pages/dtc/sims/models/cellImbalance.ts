/** M1 cell-imbalance (P0A80): one module fades faster than the rest; the edge limits power and widens balancing. */
import { hash01 } from '../math';
import { actionLabel, createValues, ruleLabel } from '../rules';
import type { SimModel, SimMoment, SimParams, SimReadoutDef, SimState, SimTraceDef } from '../types';

export interface CellState extends SimState {
  /** cell voltages, V (global index m * 12 + c) */
  cells: Float32Array;
  /** deficit against the healthy level, V */
  deficit: Float32Array;
  balancing: Uint8Array;
}

const KEYS = ['vmax', 'vmin', 'spread', 'packA', 'limit'] as const;
const DURATION = 24;

export function createCellImbalanceModel(p: SimParams): SimModel<CellState> {
  const j = new Float64Array(96);
  const share = new Float64Array(96);
  for (let i = 0; i < 96; i++) {
    j[i] = -0.005 + 0.01 * hash01(i, 1);
    share[i] = 0.55 + 0.4 * hash01(i, 2);
  }
  j[84] = 0.005;
  j[31] = -0.005;
  share[31] = 1;

  const moments: readonly SimMoment[] = [
    { t: 1.0, kind: 'fault', label: 'Module 3 cells start to fade faster than the rest' },
    { t: 5.0, kind: 'fault', label: 'Balancing cannot close the gap: healthy modules bleed energy to match module 3' },
    { t: 8.5, kind: 'rule', label: ruleLabel(p.rule), ruleId: p.rule.id, primary: true },
    { t: 9.0, kind: 'action', label: actionLabel(p.rule) },
    { t: 10.0, kind: 'notice', label: 'In-car notice: range is reduced; a service booking is offered' },
    { t: 12.0, kind: 'cloud', label: 'Cloud compares the cell spread with similar packs and flags module 3' },
    { t: 19.0, kind: 'service', label: 'Service centre rebuilds the pack at module level: spread back to 0.010 V' },
  ];
  const readouts: readonly SimReadoutDef[] = [
    { key: 'vmax', label: 'Highest cell voltage', unit: 'V', dp: 3, channel: 'bms.vmax' },
    { key: 'vmin', label: 'Lowest cell voltage', unit: 'V', dp: 3, channel: 'bms.vmin' },
    { key: 'spread', label: 'Spread (highest − lowest)', unit: 'V', dp: 3, limit: { op: '>', value: 0.15 } },
    { key: 'packA', label: 'Peak pack current', unit: 'A', dp: 0, channel: 'bms.pack' },
    { key: 'limit', label: 'Peak power limit', unit: '%', dp: 0 },
  ];
  const trace: SimTraceDef = {
    key: 'spread',
    label: 'Cell voltage spread',
    unit: 'V',
    min: 0,
    max: 0.25,
    thresholds: [{ value: 0.15, label: 'E-CELL-01 limit 0.15 V', tone: 'pending' }],
  };

  return {
    hook: 'cell-imbalance',
    variant: p.variant,
    code: p.code,
    durationS: DURATION,
    stillT: 9.5,
    pace: 'Time-lapse: 24 s show 12 months of use.',
    rule: p.rule,
    moments,
    readouts,
    trace,
    createState: () => ({ values: createValues(KEYS), cells: new Float32Array(96), deficit: new Float32Array(96), balancing: new Uint8Array(8) }),
    sample(t, s) {
      const tau = t < 9 ? t : 9 + 0.3 * (t - 9);
      const dWeak = t >= 19 ? 0 : 0.02 * Math.max(0, tau - 1);
      const dNb = t >= 19 ? 0 : 0.008 * Math.max(0, tau - 6);
      let vmax = -Infinity;
      let vmin = Infinity;
      for (let i = 0; i < 96; i++) {
        const m = (i / 12) | 0;
        const d = (m === 2 ? dWeak : m === 0 || m === 3 || m === 4 ? dNb : 0) * share[i]!;
        const v = 3.7 + j[i]! - d;
        s.deficit[i] = d;
        s.cells[i] = v;
        if (v > vmax) vmax = v;
        if (v < vmin) vmin = v;
      }
      const spread = vmax - vmin;
      const limit = t >= 9 && t < 19 ? 70 : 100;
      for (let m = 0; m < 8; m++) {
        const dm = m === 2 ? dWeak : m === 0 || m === 3 || m === 4 ? dNb : 0;
        s.balancing[m] = spread > 0.05 && t < 9 && dm === 0 ? 1 : 0;
      }
      const v = s.values;
      v.vmax = vmax;
      v.vmin = vmin;
      v.spread = spread;
      v.packA = 3 * limit;
      v.limit = limit;
    },
  };
}
