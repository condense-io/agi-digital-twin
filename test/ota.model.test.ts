import { describe, expect, it } from 'vitest';
import type { OtaCohortMetrics, OtaRollout } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { fmtCount, fmtNum, fmtPct, fmtSigned, fmtSize, fmtTime } from '@/features/ota/format';
import { cohortKey, evaluateGuards, firstBreach, guardValue, OTA_GUARDS, parseCohortKey, sampleFloor, stageSizes, stageStatusAt, stageTargets } from '@/features/ota/model';
import { OTA_PLANS } from '@/features/ota/plans';
import { remoteFix } from '@/features/ota/scenarios/remoteFix';
import { STAGED_PLAN, stagedRollout } from '@/features/ota/scenarios/stagedRollout';
import { targetedRecall } from '@/features/ota/scenarios/targetedRecall';

const m = (over: Partial<OtaCohortMetrics> = {}): OtaCohortMetrics => ({ installed: 1000, failed: 0, rolledBack: 0, regenLossPer10k: 0, falseWarnPer10k: 0, ...over });
const rollout = (series: OtaRollout['series'], population = 200000): OtaRollout => ({
  release: { id: 'r', component: 'c', fromVersion: '1', toVersion: '2', sizeMb: 1, signer: 'k' },
  population,
  consent: { required: true, optInPct: 94 },
  guards: OTA_GUARDS,
  stages: [{ id: 'canary', label: 'Canary', share: 0.01, startS: 0 }],
  series,
});

describe('ota model', () => {
  it('guardValue passes per-10k metrics through and normalises counts per 10 000 installs', () => {
    const x = m({ installed: 2000, failed: 5, regenLossPer10k: 3.2, falseWarnPer10k: 1.1 });
    expect(guardValue(x, 'regenLossPer10k')).toBe(3.2);
    expect(guardValue(x, 'failed')).toBe(25);
    expect(guardValue(m({ installed: 0, failed: 3 }), 'failed')).toBe(0);
  });

  it('evaluateGuards: collecting below the floor, breached only strictly above the limit', () => {
    const frame = (inst: number, regen: number) => ({ t: 0, cohorts: { 'a@1': m({ installed: inst, regenLossPer10k: regen }) }, control: m() });
    const state = (f: ReturnType<typeof frame>) => evaluateGuards(f, OTA_GUARDS, 500).find((c) => c.guardId === 'regen-loss')!.state;
    expect(state(frame(499, 50))).toBe('collecting');
    expect(state(frame(500, 10))).toBe('within');
    expect(state(frame(500, 10.1))).toBe('breached');
  });

  it('firstBreach returns the first frame, cohort and guard in order, or null', () => {
    const ok = m({ installed: 1000 });
    const bad = m({ installed: 1000, regenLossPer10k: 20, falseWarnPer10k: 40 });
    const r = rollout([
      { t: 0, cohorts: { a: ok, b: ok }, control: ok },
      { t: 4, cohorts: { a: ok, b: ok }, control: ok },
      { t: 8, cohorts: { a: bad, b: bad }, control: ok },
    ]);
    expect(firstBreach(r)).toEqual({ t: 8, frame: 2, cohort: 'a', guardId: 'regen-loss', value: 20, limit: 10 });
    expect(firstBreach(rollout([{ t: 0, cohorts: { a: ok }, control: ok }]))).toBeNull();
  });

  it('stageSizes and stageTargets follow cumulative shares and consent', () => {
    const at = (def: typeof stagedRollout) => compileStory(def, 1).payload.ota!;
    const flag = at(stagedRollout);
    expect(stageSizes(flag)).toEqual({ canary: 2000, 'wave-2': 8000, 'wave-3': 40000, 'wave-4': 150000 });
    expect(stageTargets(flag)).toEqual({ canary: 1880, 'wave-2': 7520, 'wave-3': 37600, 'wave-4': 141000 });
    const recall = at(targetedRecall);
    expect(stageSizes(recall)).toEqual({ 'at-risk': 2860, batch: 6740 });
    expect(stageTargets(recall)).toEqual({ 'at-risk': 2860, batch: 6740 });
    const fix = at(remoteFix);
    expect(stageSizes(fix)).toEqual({ pilot: 124, all: 1116 });
    expect(stageTargets(fix)).toEqual({ pilot: 109, all: 982 });
  });

  it('sampleFloor is min(500, 5 % of the population)', () => {
    expect(sampleFloor(rollout([], 200000))).toBe(500);
    expect(sampleFloor(rollout([], 9600))).toBe(480);
    expect(sampleFloor(rollout([], 1240))).toBe(62);
  });

  it('cohortKey and parseCohortKey round-trip', () => {
    expect(cohortKey('canary', '7.4.0')).toBe('canary@7.4.0');
    expect(parseCohortKey('canary@7.4.0')).toEqual({ stageId: 'canary', version: '7.4.0' });
  });

  it('stageStatusAt follows the flagship plan', () => {
    const at = (t: number, id: string) => stageStatusAt(STAGED_PLAN, id, t, '7.4.0');
    expect(at(0, 'canary')).toMatchObject({ status: 'pending', version: '7.4.0' });
    expect(at(10, 'canary')).toMatchObject({ status: 'installing', version: '7.4.0' });
    expect(at(50, 'canary').status).toBe('complete');
    expect(at(72, 'canary').status).toBe('halted');
    expect(at(100, 'canary').status).toBe('rolling-back');
    expect(at(130, 'canary')).toMatchObject({ status: 'rolled-back', version: '7.3.2' });
    expect(at(180, 'canary')).toMatchObject({ status: 'installing', version: '7.4.1' });
    expect(at(220, 'canary')).toMatchObject({ status: 'complete', version: '7.4.1' });
    expect(at(50, 'wave-2').status).toBe('pending');
    expect(at(100, 'wave-2').status).toBe('held');
    expect(at(220, 'wave-2')).toMatchObject({ status: 'installing', version: '7.4.1' });
    expect(at(100, 'wave-4').status).toBe('held');
    expect(at(220, 'wave-4').status).toBe('pending');
  });

  it('plan phases are ascending per stage for every plan', () => {
    for (const plan of Object.values(OTA_PLANS)) {
      const last: Record<string, number> = {};
      for (const p of plan.phases) {
        expect(p.fromS, `${plan.storyId} ${p.stageId}`).toBeGreaterThanOrEqual(last[p.stageId] ?? 0);
        last[p.stageId] = p.fromS;
      }
      for (let i = 1; i < plan.notes.length; i++) expect(plan.notes[i]!.atS).toBeGreaterThanOrEqual(plan.notes[i - 1]!.atS);
    }
  });

  it('format helpers', () => {
    expect(fmtCount(200000)).toBe('200 000');
    expect(fmtCount(1880)).toBe('1880');
    expect(fmtPct(1)).toBe('1 %');
    expect(fmtPct(29.79)).toBe('29.8 %');
    expect(fmtTime(72)).toBe('01:12');
    expect(fmtSize(46)).toBe('46 MB');
    expect(fmtSize(0.02)).toBe('20 kB');
    expect(fmtSigned(53)).toBe('+53');
    expect(fmtNum(-2.5, 1)).toBe('−2.5');
    expect(fmtNum(-0.04, 1)).toBe('0.0');
  });
});
