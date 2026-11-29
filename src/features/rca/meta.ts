/**
 * Per-story UI metadata for the RCA detail panel (watch list, freeze-frame limits, resolution milestones).
 * Data side: allowed imports only.
 */
import { bmsThermalMeta } from './scenarios/bmsThermal';
import { contactorStuckMeta } from './scenarios/contactorStuck';
import { dcdc12vMeta } from './scenarios/dcdc12v';
import { inverterCoolingMeta } from './scenarios/inverterCooling';
import { packImbalanceMeta } from './scenarios/packImbalance';
import type { RcaStoryMeta } from './types';

export const RCA_META: Readonly<Record<string, RcaStoryMeta>> = {
  'rca.bms-thermal': bmsThermalMeta,
  'rca.inverter-cooling': inverterCoolingMeta,
  'rca.contactor-stuck': contactorStuckMeta,
  'rca.dcdc-12v': dcdc12vMeta,
  'rca.pack-imbalance': packImbalanceMeta,
};

export const EMPTY_META: RcaStoryMeta = { watch: [], limits: {}, plan: {} };

/** The metadata of an RCA story (an empty set for unknown ids, for example test-only stories). */
export const rcaMeta = (storyId: string): RcaStoryMeta => RCA_META[storyId] ?? EMPTY_META;
