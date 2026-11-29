/** ecosystem.highway-detour: the energy model, the re-plan rules and the generated fleet's invariants. */
import { describe, expect, it } from 'vitest';
import {
  detourSite,
  buildHighwayDetour,
  DETOUR_STORY_ID,
  DETOUR_T,
  energyKwh,
  EXTRA_KWH,
  PASS_ENERGY_KWH,
  planDetour,
  pointAtU,
  rangeKmAlong,
  siteU,
  summitU,
  uOfX,
} from '@/features/ecosystem/model/detour';
import { composerRng } from '@/features/ecosystem/model/rng';

describe('detour energy model', () => {
  it('prices the pass at 19.76 kWh, 12.96 kWh more than the closed 40 km', () => {
    expect(PASS_ENERGY_KWH).toBeCloseTo(19.76, 9);
    expect(EXTRA_KWH).toBeCloseTo(12.96, 9);
    expect(energyKwh(1, 84, 184, false)).toBeCloseTo(19.76, 6);
    expect(energyKwh(1, 84, 184, true)).toBeCloseTo(0.88 * 16 + 3.76, 6);
    expect(energyKwh(1, 60, 84, false)).toBeCloseTo(24 * 0.17, 6);
  });
  it('maps both directions onto one route coordinate', () => {
    expect(uOfX(1, 72)).toBe(72);
    expect(uOfX(1, 136)).toBe(196);
    expect(uOfX(-1, 136)).toBe(64);
    expect(uOfX(-1, 72)).toBe(188);
    expect(summitU(1)).toBe(134);
    expect(summitU(-1)).toBe(126);
    expect(siteU(1, 'ch-summit')).toBe(134);
    const [sx, sy] = pointAtU(1, summitU(1));
    expect(sx).toBeCloseTo(detourSite("ch-summit").x, 0);
    expect(sy).toBeCloseTo(detourSite("ch-summit").y, 0);
    expect(pointAtU(1, 84)[0]).toBeCloseTo(84, 6);
    expect(pointAtU(-1, 76)[0]).toBeCloseTo(124, 6);
  });
  it('estimates range along the route with the climb', () => {
    // 46.46 % charge 6 km before the pass: 6 km highway + 50 km climb + about 29 km of descent
    expect(rangeKmAlong(1, 78, 0.4646)).toBeGreaterThan(80);
    expect(rangeKmAlong(1, 78, 0.4646)).toBeLessThan(90);
  });
});

describe('detour re-plan rules', () => {
  const base = { dir: 1 as const, planned: 'ch-ridgeway' };
  it('keeps, advises eco, tops up before the pass or sends to the Nandi Hills station, in that order', () => {
    const plan = planDetour([
      { index: 0, id: 'Q1-1000', u: 70, soc: 0.9, ...base },
      { index: 1, id: 'Q1-1001', u: 70, soc: 0.665, ...base },
      { index: 2, id: 'Q1-1002', u: 40, soc: 0.3, ...base },
      { index: 3, id: 'Q1-1003', u: 78, soc: 0.46, ...base },
    ]);
    const by = new Map(plan.decisions.map((d) => [d.index, d] as const));
    expect(by.get(0)!.action).toBe('keep');
    expect(by.get(1)!.action).toBe('eco');
    expect(by.get(2)).toMatchObject({ action: 'top-up', siteId: 'ch-lakeview', waitMin: 0 });
    expect(by.get(3)).toMatchObject({ action: 'summit', siteId: 'ch-summit', waitMin: 0 });
    expect(plan.decisions.map((d) => d.index)).toEqual([2, 3, 1, 0]);
    expect(plan.cannotReach).toBe(3);
  });
});

describe('detour fleet (seeds 1–20)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    it(`seed ${seed}: every decision matches its cohort, nobody strands, KPIs match the frames`, () => {
      const sc = buildHighwayDetour(composerRng(DETOUR_STORY_ID, seed), seed);
      expect(sc.track.vehicles).toHaveLength(38);
      expect(sc.track.frames).toHaveLength(41);
      for (const d of sc.plan.decisions) expect(d.action).toBe(sc.defs[d.index]!.cohort);
      expect(sc.plan).toMatchObject({ cannotReach: 22, eco: 10, stops: 12 });
      const summit = sc.plan.decisions.filter((d) => d.action === 'summit');
      expect(summit).toHaveLength(4);
      expect(summit.filter((d) => d.waitMin === 15)).toHaveLength(1);
      expect(sc.focus.action).toBe('summit');
      expect(sc.focusArriveS).toBeLessThan(236);
      for (const f of sc.track.frames) {
        for (const s of f.vehicles) {
          expect(s.status).not.toBe('stranded');
          expect(s.soc!).toBeGreaterThanOrEqual(0.045);
          expect(s.soc!).toBeLessThanOrEqual(0.99);
        }
        expect(f.sites!['inc-a2']).toBe(f.t >= DETOUR_T.crash ? 'closed' : 'online');
        const k = [...sc.track.kpis!].reverse().find((x) => x.t <= f.t)!.values;
        expect(f.vehicles.filter((s) => s.status === 'critical')).toHaveLength(k.cannotReach!);
      }
    });
  }
});
