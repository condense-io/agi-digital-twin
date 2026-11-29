import { describe, expect, it } from 'vitest';
import { Rng } from '@/core/rng';
import { compileStory } from '@/story/engine/compose';
import { buildRecallSample, RECALL_SCOPE, selectAtRisk, type RecallVehicle } from '@/features/ota/recall';
import { targetedRecall } from '@/features/ota/scenarios/targetedRecall';

const v = (o: Partial<RecallVehicle>): RecallVehicle => ({ id: 'x', inBatch: true, km: 10000, fastShare: 0.1, openTimeS: 0.5, ...o });

describe('ota recall', () => {
  it('selectAtRisk follows the rule table', () => {
    expect(selectAtRisk(v({ inBatch: false, openTimeS: 1.4 }))).toBe(false);
    expect(selectAtRisk(v({ openTimeS: 1.01 }))).toBe(true);
    expect(selectAtRisk(v({ openTimeS: 1.0, km: 40000, fastShare: 0.35 }))).toBe(false);
    expect(selectAtRisk(v({ km: 40001, fastShare: 0.36, openTimeS: 0.5 }))).toBe(true);
    expect(selectAtRisk(v({ km: 80000, fastShare: 0.2, openTimeS: 0.9 }))).toBe(false);
    expect(selectAtRisk(v({ km: 30000, fastShare: 0.6, openTimeS: 0.9 }))).toBe(false);
  });

  it('a targeted recall selects only at-risk vehicles: 150-vehicle sample, focus at risk, nothing outside the batch', () => {
    for (const seed of [1, 7, 42]) {
      const out = buildRecallSample(new Rng(`ota-recall:${seed}`));
      expect(out).toHaveLength(150);
      expect(out[0]).toEqual({ id: 'v001', inBatch: true, km: 52400, fastShare: 0.41, openTimeS: 1.4 });
      expect(out.filter((x) => x.inBatch)).toHaveLength(60);
      const picked = out.filter(selectAtRisk);
      expect(picked.length).toBeGreaterThanOrEqual(8);
      expect(picked.length).toBeLessThanOrEqual(30);
      expect(picked.every((x) => x.inBatch)).toBe(true);
    }
  });

  it('recall fleet statuses match each group in every frame', () => {
    for (const seed of [1, 7, 42]) {
      const fleet = compileStory(targetedRecall, seed).payload.fleet!;
      expect(fleet.vehicles).toHaveLength(150);
      expect(fleet.vehicles[0]).toMatchObject({ focus: true, group: 'At risk' });
      for (const f of fleet.frames) {
        fleet.vehicles.forEach((veh, i) => {
          const s = f.vehicles[i]!.status;
          if (veh.group === 'Not affected') expect(s).toBe('ok');
          else if (veh.group === 'Batch CT-2311, watched') expect(s).toBe(f.t < 12 ? 'ok' : 'watch');
          else expect(f.t < 12 ? ['ok'] : ['critical', 'queued', 'in-service']).toContain(s);
        });
      }
    }
  });

  it('recall scope numbers add up', () => {
    expect(RECALL_SCOPE.capacity.weeks.reduce((a, b) => a + b, 0)).toBe(RECALL_SCOPE.atRisk);
    expect(RECALL_SCOPE.atRisk + RECALL_SCOPE.watched).toBe(RECALL_SCOPE.batch);
    expect(Math.round((RECALL_SCOPE.atRisk / RECALL_SCOPE.fleet) * 1000) / 10).toBe(1.4);
  });
});
