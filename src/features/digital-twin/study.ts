/** Shared by the scenario data and the detail panel: the reveal convention and chart axis metadata. */
import type { TwinStudy } from '@/story/contracts';

/** Every digital-twin story has exactly one event with this key; the detail panel reveals the study from its time. */
export const STUDY_REVEAL_KEY = 'study-ready';

export interface SeriesMeta {
  /** 'line' = x is numeric (axis label + unit); 'bars' = x is 1…n and labels come from `categories` */
  kind: 'line' | 'bars';
  xLabel: string;
  xUnit?: string;
  categories?: readonly string[];
  /** caption under the chart (defines abbreviations) */
  note?: string;
}

export const SERIES_META: Readonly<Record<string, SeriesMeta>> = {
  'energy-by-segment': { kind: 'bars', xLabel: 'Route segment', categories: ['City', 'Arterial', 'Ring road', 'Residential'] },
  'pack-temp': { kind: 'line', xLabel: 'Distance', xUnit: 'km' },
  'impact-load': { kind: 'bars', xLabel: 'Road feature', categories: ['B1', 'H1', 'B2', 'P1', 'R1', 'H2', 'B3', 'B4', 'H3'], note: 'B speed breaker, H hump, P pothole, R rumble strip.' },
  'life-used': { kind: 'line', xLabel: 'Odometer', xUnit: '1000 km' },
  'derate-by-region': { kind: 'bars', xLabel: 'Region', categories: ['Hot desert', 'Cold north', 'Mountain', 'Humid coast'] },
  'energy-by-region': { kind: 'bars', xLabel: 'Region', categories: ['Hot desert', 'Cold north', 'Mountain', 'Humid coast'] },
  'regen-by-region': { kind: 'bars', xLabel: 'Region', categories: ['Hot desert', 'Cold north', 'Mountain', 'Humid coast'] },
};

/** Column words for before / after, per study kind. */
export const STUDY_WORDS: Readonly<Record<TwinStudy['kind'], { kind: string; before: string; after: string; settings: string }>> = {
  'drive-cycle': { kind: 'Drive cycle', before: 'Habitual', after: 'Optimised', settings: 'Profile settings' },
  fatigue: { kind: 'Durability', before: 'Today', after: 'With damping', settings: 'Settings' },
  calibration: { kind: 'Calibration', before: 'Global', after: 'Tuned', settings: 'Regional settings' },
  'virtual-test': { kind: 'Virtual test', before: 'Before', after: 'After', settings: 'Settings' },
  baseline: { kind: 'Baseline', before: 'Before', after: 'After', settings: 'Settings' },
};
