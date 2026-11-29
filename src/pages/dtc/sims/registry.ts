/** Hook → model, variants, trace series and the moment index. Pure. */
import type { DtcEntry, DtcSimHook } from '@/story/contracts';
import { createBusSilenceModel } from './models/busSilence';
import { createCellImbalanceModel } from './models/cellImbalance';
import { createContactorWeldModel } from './models/contactorWeld';
import { createCoolantLoopModel } from './models/coolantLoop';
import { createDcdcOutputModel } from './models/dcdcOutput';
import { createLvSagModel } from './models/lvSag';
import { createPackAgeingModel } from './models/packAgeing';
import { createPackThermalModel } from './models/packThermal';
import { createTcuLinkModel } from './models/tcuLink';
import { ruleById } from './rules';
import type { SimModel, SimMoment, SimParams, SimVariant, TraceSeries } from './types';

export const DEFAULT_RULE: Readonly<Record<DtcSimHook, string>> = {
  'cell-imbalance': 'E-CELL-01',
  'contactor-weld': 'E-CONT-01',
  'coolant-loop': 'E-INV-01',
  'dcdc-output': 'E-LV-02',
  'bus-silence': 'E-NET-01',
  'pack-thermal': 'E-THERM-01',
  'pack-ageing': 'E-CELL-02',
  'lv-sag': 'E-LV-01',
  'tcu-link': 'E-IDS-04',
};
export const SECONDARY_RULE: Partial<Record<DtcSimHook, string>> = { 'dcdc-output': 'E-LV-01', 'pack-thermal': 'E-THERM-02' };

export const SIM_FACTORIES: Readonly<Record<DtcSimHook, (p: SimParams) => SimModel>> = {
  'cell-imbalance': createCellImbalanceModel,
  'contactor-weld': createContactorWeldModel,
  'coolant-loop': createCoolantLoopModel,
  'dcdc-output': createDcdcOutputModel,
  'bus-silence': createBusSilenceModel,
  'pack-thermal': createPackThermalModel,
  'pack-ageing': createPackAgeingModel,
  'lv-sag': createLvSagModel,
  'tcu-link': createTcuLinkModel,
};

export function simVariant(entry: DtcEntry): SimVariant {
  switch (entry.simHook) {
    case 'contactor-weld':
      return entry.part === 'contactor-negative' ? 'negative' : 'positive';
    case 'coolant-loop':
      return entry.code === 'P0C73' ? 'pump' : 'air';
    case 'dcdc-output':
      return entry.code === 'P0A95' ? 'fuse' : 'stage';
    case 'lv-sag':
      return entry.code === 'P0561' ? 'unstable' : 'weak';
    default:
      return 'default';
  }
}

const CACHE = new Map<string, SimModel>();

/** The model of a code (cached per code). */
export function simFor(entry: DtcEntry): SimModel {
  const hit = CACHE.get(entry.code);
  if (hit) return hit;
  const variant = simVariant(entry);
  const hook = entry.simHook;
  const primary = hook === 'contactor-weld' ? (variant === 'negative' ? 'E-CONT-02' : 'E-CONT-01') : DEFAULT_RULE[hook];
  const sec = SECONDARY_RULE[hook];
  const model = SIM_FACTORIES[hook]({ code: entry.code, variant, rule: ruleById(primary), secondary: sec ? ruleById(sec) : null });
  CACHE.set(entry.code, model);
  return model;
}

/** The largest index k with moments[k].t <= t, or -1. */
export function momentIndex(moments: readonly SimMoment[], t: number): number {
  let k = -1;
  for (let i = 0; i < moments.length; i++) {
    if (moments[i]!.t <= t) k = i;
    else break;
  }
  return k;
}

export function traceSeries(model: SimModel, n = 241): TraceSeries {
  const s = model.createState();
  const D = model.durationS;
  const tr = model.trace;
  const t = new Float32Array(n);
  const actual = new Float32Array(n);
  const expected = tr.expectedKey ? new Float32Array(n) : null;
  const limit = tr.limitKey ? new Float32Array(n) : null;
  for (let k = 0; k < n; k++) {
    const tk = Math.min((k * D) / (n - 1), D - 1e-6);
    model.sample(tk, s);
    t[k] = tk;
    actual[k] = s.values[tr.key] ?? NaN;
    if (expected && tr.expectedKey) expected[k] = s.values[tr.expectedKey] ?? NaN;
    if (limit && tr.limitKey) limit[k] = s.values[tr.limitKey] ?? NaN;
  }
  return { t, actual, expected, limit };
}
