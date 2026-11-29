import { describe, expect, it } from 'vitest';
import { Rng } from '@/core/rng';
import { compileStory } from '@/story/engine/compose';
import { evaluateGuards, firstBreach, stageStatusAt } from '@/features/ota/model';
import { frameTimes, rampCounts, stepValue } from '@/features/ota/rollout';
import { STAGED_PLAN, STAGED_T, stagedRollout } from '@/features/ota/scenarios/stagedRollout';

const SEEDS = [1, 7, 42];

describe('ota rollout series', () => {
  it('rampCounts is integer, monotonic, 0 up to t0 and exactly total from t1', () => {
    const times = frameTimes(100, 4);
    const v = rampCounts(times, 10, 70, 1000, new Rng('t'));
    expect(v).toHaveLength(times.length);
    v.forEach((n, i) => {
      expect(Number.isInteger(n)).toBe(true);
      if (i > 0) expect(n).toBeGreaterThanOrEqual(v[i - 1]!);
      if (times[i]! <= 10) expect(n).toBe(0);
      if (times[i]! >= 70) expect(n).toBe(1000);
      expect(n).toBeLessThanOrEqual(1000);
    });
  });

  it('stepValue holds the last key at or before t', () => {
    const keys = [[10, 1], [20, 3]] as const;
    expect(stepValue(keys, 5)).toBe(0);
    expect(stepValue(keys, 10)).toBe(1);
    expect(stepValue(keys, 19)).toBe(1);
    expect(stepValue(keys, 25)).toBe(3);
  });

  for (const seed of SEEDS) {
    const tl = compileStory(stagedRollout, seed);
    const rollout = tl.payload.ota!;

    it(`seed ${seed}: 61 sorted frames, monotonic counters, rolledBack within installed`, () => {
      expect(rollout.series).toHaveLength(61);
      rollout.series.forEach((f, i) => {
        expect(f.t).toBe(i * 4);
      });
      const prev: Record<string, { installed: number; failed: number; rolledBack: number }> = {};
      for (const f of rollout.series) {
        for (const [k, c] of Object.entries(f.cohorts)) {
          const p = prev[k];
          if (p) {
            expect(c.installed).toBeGreaterThanOrEqual(p.installed);
            expect(c.failed).toBeGreaterThanOrEqual(p.failed);
            expect(c.rolledBack).toBeGreaterThanOrEqual(p.rolledBack);
          }
          expect(c.rolledBack).toBeLessThanOrEqual(c.installed);
          prev[k] = c;
        }
      }
    });

    it(`seed ${seed}: the halt triggers in the canary before 5 % and long before 25 %`, () => {
      expect(firstBreach(rollout)).toMatchObject({ t: 72, frame: 18, cohort: 'canary@7.4.0', guardId: 'regen-loss', value: 16, limit: 10 });
      const wave = (id: string) => rollout.stages.find((s) => s.id === id)!.startS;
      expect(72).toBeLessThan(wave('wave-2'));
      expect(wave('wave-2')).toBeLessThan(wave('wave-3'));
      const f72 = rollout.series.find((f) => f.t === 72)!;
      expect(Object.keys(f72.cohorts).some((k) => k.startsWith('wave-3') || k.startsWith('wave-4') || k.startsWith('wave-2'))).toBe(false);
      expect(tl.events.find((e) => e.key === 'halt')!.t).toBe(72);
      expect(STAGED_T.halt).toBe(72);
      expect(STAGED_PLAN.phases.find((p) => p.stageId === 'canary' && p.status === 'halted')!.fromS).toBe(72);
      expect(f72.cohorts['canary@7.4.0']!.falseWarnPer10k).toBe(37.2);
      expect(rollout.series.find((f) => f.t === 64)!.cohorts['canary@7.4.0']!.falseWarnPer10k).toBe(21.3);
    });

    it(`seed ${seed}: values stay inside every guard before the breach`, () => {
      for (const f of rollout.series) {
        if (f.t >= 72) continue;
        expect(evaluateGuards(f, rollout.guards, 500).filter((c) => c.state === 'breached'), `t=${f.t}`).toEqual([]);
      }
    });

    it(`seed ${seed}: install failures stay at or below 47.9 per 10 000 installs`, () => {
      for (const f of rollout.series) {
        for (const c of evaluateGuards(f, rollout.guards, 500)) if (c.guardId === 'install-failure') expect(c.value).toBeLessThanOrEqual(47.9);
      }
    });

    it(`seed ${seed}: rollback restores 7.3.2 in counters, rates and fleet statuses`, () => {
      for (const f of rollout.series) {
        const c = f.cohorts['canary@7.4.0']!;
        if (f.t >= 128) {
          expect(c.rolledBack).toBe(1879);
          expect(c.installed).toBe(1880);
        }
        if (f.t >= 116) expect(c.regenLossPer10k).toBeLessThanOrEqual(10);
        if (f.t >= 120) expect(c.falseWarnPer10k).toBeLessThanOrEqual(25);
      }
      expect(stageStatusAt(STAGED_PLAN, 'canary', 130, '7.4.0')).toMatchObject({ status: 'rolled-back', version: '7.3.2' });
      const ev = (key: string) => tl.events.find((e) => e.key === key)!;
      expect(ev('approve-rollback').t).toBe(76);
      expect(ev('approve-rollback').gate?.id).toBe('g-rollback');
      expect(ev('rollback-cmd').t).toBe(78);
      expect(ev('rollback-done').t).toBe(128);
      expect(ev('rollback-done').t).toBeGreaterThan(ev('approve-rollback').t);
      expect(ev('rollback-done').t).toBeGreaterThan(ev('rollback-cmd').t);

      const fleet = tl.payload.fleet!;
      const frame = (t: number) => fleet.frames.find((f) => f.t === t)!;
      const idx = (group: string, focus: boolean) => fleet.vehicles.map((v, i) => ({ v, i })).filter(({ v }) => v.group === group && !!v.focus === focus).map(({ i }) => i);
      const canary = idx('Canary (1 %)', false);
      expect(canary).toHaveLength(23);
      for (const i of canary) {
        expect(frame(132).vehicles[i]!.status).toBe('rolled-back');
        expect(frame(212).vehicles[i]!.status).toBe('updated');
      }
      const focus = idx('Canary (1 %)', true);
      expect(focus).toHaveLength(1);
      expect(frame(132).vehicles[focus[0]!]!.status).toBe('failed');
      for (const g of ['Wave 3 (25 %)', 'Wave 4 (100 %)']) for (const i of idx(g, false)) expect(frame(100).vehicles[i]!.status).toBe('held');
    });
  }

  it('rollout data is deterministic per seed', () => {
    expect(JSON.stringify(compileStory(stagedRollout, 7))).toBe(JSON.stringify(compileStory(stagedRollout, 7)));
    const a = compileStory(stagedRollout, 1);
    const b = compileStory(stagedRollout, 7);
    expect(a.events.map((e) => [e.t, e.title])).toEqual(b.events.map((e) => [e.t, e.title]));
    expect(JSON.stringify(a.payload.ota!.series)).not.toBe(JSON.stringify(b.payload.ota!.series));
  });
});
