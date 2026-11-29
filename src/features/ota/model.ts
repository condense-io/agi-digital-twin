import type { OtaCohortMetrics, OtaRollout } from '@/story/contracts';

export type OtaGuard = OtaRollout['guards'][number];
export type OtaFrame = OtaRollout['series'][number];

/** Guard ranges shared by every OTA story: a cohort above `limit` halts the rollout. */
export const OTA_GUARDS: readonly OtaGuard[] = [
  { id: 'regen-loss', label: 'Regen braking lost', metric: 'regenLossPer10k', limit: 10, unit: 'per 10 000 vehicles' },
  { id: 'false-warning', label: 'False battery warnings', metric: 'falseWarnPer10k', limit: 25, unit: 'per 10 000 vehicles' },
  { id: 'install-failure', label: 'Install failures', metric: 'failed', limit: 50, unit: 'per 10 000 installs' },
];

/** Installs a cohort needs before its guards are evaluated (statistical floor). */
export const MIN_SAMPLE = 500;
/** Vehicles in the control group: matched vehicles still on the previous version. */
export const CONTROL_SAMPLE = 20000;

/** min(MIN_SAMPLE, 5 % of the population, rounded up): small populations get a smaller floor. */
export function sampleFloor(rollout: OtaRollout): number {
  return Math.min(MIN_SAMPLE, Math.ceil(rollout.population * 0.05));
}

/** Cohort keys in the series are `<stageId>@<version>`, for example 'canary@7.4.0'. */
export const cohortKey = (stageId: string, version: string): string => `${stageId}@${version}`;
export function parseCohortKey(key: string): { stageId: string; version: string } {
  const i = key.lastIndexOf('@');
  return i < 0 ? { stageId: key, version: '' } : { stageId: key.slice(0, i), version: key.slice(i + 1) };
}

export const round1 = (v: number): number => Math.round(v * 10) / 10;

/** Guard value of a cohort: per-10 000 metrics as they are; counts (failed, rolledBack) per 10 000 installs. */
export function guardValue(m: OtaCohortMetrics, metric: OtaGuard['metric']): number {
  if (metric === 'regenLossPer10k' || metric === 'falseWarnPer10k') return m[metric];
  if (metric === 'installed') return m.installed;
  return m.installed > 0 ? round1((m[metric] / m.installed) * 10000) : 0;
}

export type GuardState = 'collecting' | 'within' | 'breached';
export interface GuardCheck { cohort: string; guardId: string; value: number; limit: number; state: GuardState }
export interface GuardBreach { t: number; frame: number; cohort: string; guardId: string; value: number; limit: number }

/** Every guard for every cohort of one key frame, in cohort insertion order, then guard order. */
export function evaluateGuards(frame: OtaFrame, guards: readonly OtaGuard[], floor: number): GuardCheck[] {
  const out: GuardCheck[] = [];
  for (const cohort of Object.keys(frame.cohorts)) {
    const m = frame.cohorts[cohort]!;
    for (const g of guards) {
      const value = guardValue(m, g.metric);
      const state: GuardState = m.installed < floor ? 'collecting' : value > g.limit ? 'breached' : 'within';
      out.push({ cohort, guardId: g.id, value, limit: g.limit, state });
    }
  }
  return out;
}

/** THE HALT DECISION: the first key frame at which any cohort breaches any guard (null = never). */
export function firstBreach(rollout: OtaRollout): GuardBreach | null {
  const floor = sampleFloor(rollout);
  for (let i = 0; i < rollout.series.length; i++) {
    const f = rollout.series[i]!;
    const hit = evaluateGuards(f, rollout.guards, floor).find((c) => c.state === 'breached');
    if (hit) return { t: f.t, frame: i, cohort: hit.cohort, guardId: hit.guardId, value: hit.value, limit: hit.limit };
  }
  return null;
}

/** First breach per guard id (chart markers); null where a guard never breaches. */
export function firstBreachByGuard(rollout: OtaRollout): Readonly<Record<string, GuardBreach | null>> {
  const floor = sampleFloor(rollout);
  const out: Record<string, GuardBreach | null> = {};
  for (const g of rollout.guards) {
    out[g.id] = null;
    for (let i = 0; i < rollout.series.length && out[g.id] === null; i++) {
      const f = rollout.series[i]!;
      const hit = evaluateGuards(f, rollout.guards, floor).find((c) => c.guardId === g.id && c.state === 'breached');
      if (hit) out[g.id] = { t: f.t, frame: i, cohort: hit.cohort, guardId: g.id, value: hit.value, limit: hit.limit };
    }
  }
  return out;
}

/** Cohort keys in order of first appearance across the series (stable; colours follow this order, never rank). */
export function cohortKeys(rollout: OtaRollout): string[] {
  const seen: string[] = [];
  for (const f of rollout.series) for (const k of Object.keys(f.cohorts)) if (!seen.includes(k)) seen.push(k);
  return seen;
}

/** The metrics of a cohort at a frame index, or null when absent / index out of range. */
export function cohortAt(rollout: OtaRollout, frameIndex: number, key: string | undefined): OtaCohortMetrics | null {
  if (!key) return null;
  const f = rollout.series[frameIndex];
  return f ? (f.cohorts[key] ?? null) : null;
}

/** Vehicles invited per stage (shares are cumulative): round(population × (share − previous share)). */
export function stageSizes(rollout: OtaRollout): Readonly<Record<string, number>> {
  const out: Record<string, number> = {};
  let prev = 0;
  for (const s of rollout.stages) {
    out[s.id] = Math.round(rollout.population * (s.share - prev));
    prev = s.share;
  }
  return out;
}

/** Installs expected per stage: consent required gives round(size × optInPct / 100), else size. */
export function stageTargets(rollout: OtaRollout): Readonly<Record<string, number>> {
  const sizes = stageSizes(rollout);
  const out: Record<string, number> = {};
  for (const s of rollout.stages) {
    const n = sizes[s.id] ?? 0;
    out[s.id] = rollout.consent.required ? Math.round((n * rollout.consent.optInPct) / 100) : n;
  }
  return out;
}

/** "<stage label> <version>", for example 'Canary 7.4.0'. */
export function cohortLabel(rollout: OtaRollout, key: string): string {
  const { stageId, version } = parseCohortKey(key);
  const label = rollout.stages.find((s) => s.id === stageId)?.label ?? stageId;
  return version ? `${label} ${version}` : label;
}

// plans: the per-story schedule of stage statuses the detail panel shows
export type StageStatus = 'pending' | 'installing' | 'complete' | 'halted' | 'rolling-back' | 'rolled-back' | 'held';
export interface StagePhase {
  stageId: string;
  /** story time the phase starts */
  fromS: number;
  status: StageStatus;
  /** the version the stage's vehicles are on or receiving in this phase */
  version: string;
  /** series cohort key whose counters this phase shows; absent while nothing is installed */
  cohort?: string;
  /** replaces the stepper's default progress line */
  note?: string;
}
export interface PlanNote { atS: number; tone: 'info' | 'ok' | 'warning'; label: string }
export interface TelemetryRow { id: string; label: string; source: 'DTC' | 'BMS' | 'Inverter' | 'Boot log' | 'Owner app'; unit: string; canary: number; control: number }
export interface OtaPlan {
  storyId: string;
  /** phases of ONE stage are in ascending fromS; stages may interleave */
  phases: readonly StagePhase[];
  /** ascending atS */
  notes: readonly PlanNote[];
  studyLabels?: { before: string; after: string };
  /** the study's before column appears at this time, its after column at studyAtS */
  studyBeforeAtS?: number;
  studyAtS?: number;
  telemetry?: { atS: number; controlLabel: string; rows: readonly TelemetryRow[] };
  /** the recall scope appears at this time */
  recallAtS?: number;
}

/** The phase in force for a stage at t (the latest with fromS ≤ t + 1e-6), else pending on `defaultVersion` from 0. */
export function stageStatusAt(plan: OtaPlan, stageId: string, t: number, defaultVersion: string): StagePhase {
  let out: StagePhase | null = null;
  for (const p of plan.phases) {
    if (p.stageId === stageId && p.fromS <= t + 1e-6) out = p;
  }
  return out ?? { stageId, fromS: 0, status: 'pending', version: defaultVersion };
}
