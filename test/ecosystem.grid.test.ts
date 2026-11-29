/** ecosystem.grid-offline: the planner on hand-made inputs, and the generated fleet's invariants on many seeds. */
import { describe, expect, it } from 'vitest';
import {
  buildGridOffline,
  currentPlanKm,
  GRID_FRAME_STEP_S,
  GRID_HUB,
  GRID_STORY_ID,
  GRID_T,
  gridCharger,
  gridIsOpenAt,
  isAtRisk,
  marginKm,
  planGridReroute,
  routeKm,
  type GridPlanInput,
} from '@/features/ecosystem/model/grid';
import { composerRng } from '@/features/ecosystem/model/rng';

const hubOff = gridIsOpenAt(GRID_T.plan);
const v = (index: number, x: number, dir: 1 | -1, soc: number, planned: string | null = GRID_HUB): GridPlanInput => ({ index, id: `Q1-${1000 + index}`, x, dir, soc, planned });

describe('grid planner', () => {
  it('measures routes ahead only, including the access road', () => {
    expect(routeKm(66, 1, gridCharger('ch-hill'))).toBe(22);
    expect(routeKm(66, 1, gridCharger('ch-ridge'))).toBe(70);
    expect(routeKm(66, -1, gridCharger('ch-ridge'))).toBeNull();
    expect(routeKm(116, -1, gridCharger('ch-river'))).toBe(19);
  });
  it('drives on past a closed hub to the next open site when judging the current plan', () => {
    // 26 km to the hub, then 14 km on the A1 and 9 km of access road to Riverside
    expect(currentPlanKm(v(0, 66, 1, 0.188), hubOff)).toBe(49);
    expect(isAtRisk(v(0, 66, 1, 0.188), hubOff)).toBe(true);
    expect(isAtRisk(v(1, 66, 1, 0.5), hubOff)).toBe(false);
    expect(isAtRisk(v(2, 66, 1, 0.1, null), hubOff)).toBe(false);
  });
  it('ranks by charge margin and sends low charge to the near off-corridor stalls', () => {
    const plan = planGridReroute([v(0, 66, 1, 0.188), v(1, 70, 1, 0.55), v(2, 30, 1, 0.9, null)], hubOff);
    expect(plan.affected).toEqual([0, 1]);
    expect(plan.atRisk).toEqual([0]);
    expect(plan.assignments.map((a) => a.index)).toEqual([0, 1]);
    expect(marginKm(v(0, 66, 1, 0.188), hubOff)).toBeLessThan(marginKm(v(1, 70, 1, 0.55), hubOff));
    const [low, more] = plan.assignments;
    expect(low).toMatchObject({ rank: 1, chargerId: 'ch-hill', km: 22, detourKm: 20, waitMin: 0, options: 1, reason: 'only-option' });
    expect(low!.arrivalSoc).toBeCloseTo(0.188 - 22 * (0.17 / 42), 9);
    expect(more).toMatchObject({ rank: 2, chargerId: 'ch-ridge', detourKm: 0, waitMin: 0, reason: 'on-route' });
  });
  it('queues the vehicle beyond a site’s free stalls instead of stranding it', () => {
    const five = [0, 1, 2, 3, 4].map((i) => v(i, 70 + i, 1, 0.14));
    const plan = planGridReroute(five, hubOff);
    expect(plan.assignments.every((a) => a.chargerId === 'ch-hill')).toBe(true);
    expect(plan.assignments.map((a) => a.waitMin)).toEqual([0, 0, 0, 0, 15]);
    expect(plan.assignments.every((a) => a.arrivalSoc >= 0.05)).toBe(true);
  });
  it('reports a vehicle with no open site in range instead of inventing one', () => {
    const plan = planGridReroute([v(0, 74, 1, 0.06)], hubOff);
    expect(plan.assignments[0]).toMatchObject({ chargerId: null, reason: 'none' });
  });
});

describe('grid fleet (seeds 1–20)', () => {
  for (let seed = 1; seed <= 20; seed++) {
    it(`seed ${seed}: 60 vehicles, 41 sorted frames, no vehicle stranded, KPIs match the frames`, () => {
      const sc = buildGridOffline(composerRng(GRID_STORY_ID, seed), seed);
      const { track, plan } = sc;
      expect(track.vehicles).toHaveLength(60);
      expect(track.frames.map((f) => f.t)).toEqual(Array.from({ length: 41 }, (_, i) => i * GRID_FRAME_STEP_S));
      expect(track.vehicles[0]).toMatchObject({ focus: true, group: 'Eastbound' });
      expect(track.vehicles.filter((x) => x.focus)).toHaveLength(1);
      expect(plan.affected).toHaveLength(22);
      expect(plan.atRisk).toHaveLength(8);
      // every affected vehicle gets an open site it reaches with the 5 % reserve
      expect(plan.assignments).toHaveLength(22);
      for (const a of plan.assignments) {
        expect(a.chargerId).not.toBeNull();
        expect(a.arrivalSoc).toBeGreaterThanOrEqual(0.05);
      }
      // the at-risk vehicles are processed first and take the off-corridor stalls
      for (const i of plan.atRisk) {
        const a = plan.assignments.find((x) => x.index === i)!;
        expect(a.rank).toBeLessThanOrEqual(8);
        expect(gridCharger(a.chargerId!).spurKm).toBeGreaterThan(0);
      }
      expect(plan.uncoordinatedWaitMin).toBeGreaterThan(plan.meanWaitMin);
      for (const f of track.frames) {
        expect(f.vehicles).toHaveLength(60);
        expect(f.sites![GRID_HUB]).toBe(f.t >= GRID_T.outage && f.t < GRID_T.restore ? 'offline' : f.sites![GRID_HUB] === 'busy' ? 'busy' : 'online');
        for (const s of f.vehicles) {
          expect(s.status).not.toBe('stranded');
          expect(s.soc!).toBeGreaterThanOrEqual(0.045);
          expect(s.x).toBeGreaterThanOrEqual(0);
          expect(s.x).toBeLessThanOrEqual(track.map.widthKm);
          expect(s.y).toBeGreaterThanOrEqual(0);
          expect(s.y).toBeLessThanOrEqual(track.map.heightKm);
        }
        const k = [...track.kpis!].reverse().find((x) => x.t <= f.t)!.values;
        expect(f.vehicles.filter((s) => s.status === 'critical')).toHaveLength(k.atRisk!);
        expect(k.stranded).toBe(0);
      }
      expect(sc.focus.chargerId).toBe('ch-hill');
      expect(sc.focusArriveS).toBeLessThan(240);
      expect(sc.lastAtRiskArriveS).toBeLessThan(GRID_T.restore);
    });
  }
});
