import type { Rng } from '@/core/rng';

export const RECALL_SCOPE = {
  batchId: 'CT-2311',
  fleet: 200000,
  batch: 9600,
  atRisk: 2860,
  watched: 6740,
  reports: 23,
  criteria: [
    { id: 'batch', label: 'Contactor batch CT-2311', detail: 'Fitted November 2023 to February 2024' },
    { id: 'open-time', label: 'Open time over 1.0 s', detail: 'Timed at every switch-off by rule E-CONT-03' },
    { id: 'use', label: 'Over 40 000 km, over 35 % fast charging', detail: 'More contactor heating per charge' },
  ],
  capacity: { centres: 4, slotsPerWeek: 480, hoursPerRepair: 3, weeks: [480, 480, 480, 480, 480, 460] },
} as const;

/** The at-risk rule (thresholds are strict: "over"). */
export const RECALL_RULE = { openTimeS: 1.0, km: 40000, fastShare: 0.35 } as const;

export interface RecallVehicle { id: string; inBatch: boolean; km: number; fastShare: number; openTimeS: number }

export function selectAtRisk(v: RecallVehicle): boolean {
  return v.inBatch && (v.openTimeS > RECALL_RULE.openTimeS || (v.km > RECALL_RULE.km && v.fastShare > RECALL_RULE.fastShare));
}

const round2 = (v: number): number => Math.round(v * 100) / 100;

/** 150 vehicles: index 0 is the focus vehicle (fixed), 1–59 in the batch, 60–149 outside it. Draws per vehicle 1–149,
 *  in order: km, fast-charge share, then a skewed open time. */
export function buildRecallSample(rng: Rng): RecallVehicle[] {
  const out: RecallVehicle[] = [{ id: 'v001', inBatch: true, km: 52400, fastShare: 0.41, openTimeS: 1.4 }];
  for (let i = 1; i < 150; i++) {
    const km = Math.round(rng.uniform(5000, 80000));
    const fastShare = round2(rng.uniform(0.05, 0.6));
    const u = rng.next();
    const openTimeS = round2(0.4 + 0.75 * u * u);
    out.push({ id: `v${String(i + 1).padStart(3, '0')}`, inBatch: i < 60, km, fastShare, openTimeS });
  }
  return out;
}
