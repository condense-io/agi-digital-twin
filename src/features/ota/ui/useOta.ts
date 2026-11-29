import { useMemo } from 'react';
import type { OtaRollout } from '@/story/contracts';
import { countUpTo } from '@/story/engine/player';
import type { StoryHandle } from '@/story/storySim';
import { useStorySelector } from '@/pages/twin/story/hooks';
import { cohortKeys, cohortLabel, firstBreachByGuard, guardValue, sampleFloor, stageSizes, stageStatusAt, stageTargets, type GuardBreach, type OtaPlan, type StagePhase } from '../model';
import { planFor } from '../plans';
import { niceMax } from './geometry';
import { COHORT_COLORS } from './vocab';

export interface OtaModel {
  storyId: string;
  rollout: OtaRollout;
  plan: OtaPlan;
  durationS: number;
  /** series t */
  times: Float64Array;
  /** sampleFloor(rollout) */
  floor: number;
  sizes: Readonly<Record<string, number>>;
  targets: Readonly<Record<string, number>>;
  /** cohorts that ever reach the floor, first 3, COHORT_COLORS by index */
  drawn: readonly { key: string; label: string; color: string }[];
  breachByGuard: Readonly<Record<string, GuardBreach | null>>;
  /** per guard: niceMax(max(limit × 1.6, 1.1 × max value over all frames of drawn cohorts and control)) */
  yMax: Readonly<Record<string, number>>;
}

export function buildOtaModel(story: StoryHandle): OtaModel | null {
  const rollout = story.timeline.payload.ota;
  if (!rollout) return null;
  const floor = sampleFloor(rollout);
  const drawn = cohortKeys(rollout)
    .filter((key) => rollout.series.some((f) => (f.cohorts[key]?.installed ?? 0) >= floor))
    .slice(0, 3)
    .map((key, i) => ({ key, label: cohortLabel(rollout, key), color: COHORT_COLORS[i]! }));
  const yMax: Record<string, number> = {};
  for (const g of rollout.guards) {
    let max = 0;
    for (const f of rollout.series) {
      for (const d of drawn) {
        const m = f.cohorts[d.key];
        if (m && m.installed >= floor) max = Math.max(max, guardValue(m, g.metric));
      }
      if (g.metric === 'regenLossPer10k' || g.metric === 'falseWarnPer10k') max = Math.max(max, f.control[g.metric]);
    }
    yMax[g.id] = niceMax(Math.max(g.limit * 1.6, 1.1 * max));
  }
  return {
    storyId: story.def.id,
    rollout,
    plan: planFor(story.def.id),
    durationS: story.timeline.durationS,
    times: Float64Array.from(rollout.series, (f) => f.t),
    floor,
    sizes: stageSizes(rollout),
    targets: stageTargets(rollout),
    drawn,
    breachByGuard: firstBreachByGuard(rollout),
    yMax,
  };
}

/** Everything derivable from the timeline, computed once per timeline; null without payload.ota. */
export function useOtaModel(story: StoryHandle): OtaModel | null {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => buildOtaModel(story), [story.timeline]);
}

/** Number of series frames reached (changes every few story seconds). */
export function useFrameCount(times: Float64Array): number {
  return useStorySelector((_, t) => countUpTo(times, t), 4) ?? 0;
}

/** The status of every stage at the current time, joined by '|' ('' without a model). */
export function usePhaseKey(model: OtaModel | null): string {
  return (
    useStorySelector(
      (_, t) => (model ? model.rollout.stages.map((s) => stageStatusAt(model.plan, s.id, t, model.rollout.release.toVersion).status).join('|') : ''),
      4,
    ) ?? ''
  );
}

/** True once the story time reaches atS (false for undefined). */
export function useReached(atS: number | undefined): boolean {
  return useStorySelector((_, t) => atS !== undefined && t + 1e-6 >= atS, 4) ?? false;
}

const EMPTY_PHASES: readonly StagePhase[] = [];
const samePhases = (a: readonly StagePhase[], b: readonly StagePhase[]): boolean =>
  a.length === b.length && a.every((p, i) => p.status === b[i]!.status && p.version === b[i]!.version && p.cohort === b[i]!.cohort && p.note === b[i]!.note && p.fromS === b[i]!.fromS);

/** The phase in force for every stage (same order as the rollout's stages); re-renders only when one changes. */
export function useStagePhases(model: OtaModel): readonly StagePhase[] {
  return (
    useStorySelector((_, t) => model.rollout.stages.map((s) => stageStatusAt(model.plan, s.id, t, model.rollout.release.toVersion)), 4, samePhases) ?? EMPTY_PHASES
  );
}
