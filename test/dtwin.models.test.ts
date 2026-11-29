/** Digital-twin models: the drive plan against the truth run, and the drive-cycle, fatigue and calibration physics. */
import { describe, expect, it } from 'vitest';
import { buildScenario } from '@/core/scenarios';
import { simulateTruth } from '@/core/vehicle';
import { VEHICLE } from '@/core/vehicleSpec';
import { evaluate, evaluateRegions, GLOBAL_CAL, REGIONS } from '@/features/digital-twin/models/calibration';
import { airDensity, DRIVE_ENV, HABITUAL, searchProfiles, simulateTrip, TRIP } from '@/features/digital-twin/models/driveCycle';
import { cycleDamage, FATIGUE, fatigueResult, partG, wearBand, WEAR_PARTS } from '@/features/digital-twin/models/fatigue';
import { featureCrossings, motionIntervals, planDrive } from '@/features/digital-twin/models/plan';
import { fx, grp, km, minSec, pct, times, u } from '@/features/digital-twin/models/text';

const KINDS = ['breaker', 'hump', 'breaker', 'pothole', 'rumble', 'hump', 'breaker', 'breaker', 'hump'];

describe('dtwin plan: when the city drive reaches each road feature', () => {
  for (const seed of [1, 7, 42]) {
    it(`seed ${seed}: front and rear axle times within 0.6 s of the truth run`, () => {
      const def = buildScenario('city-breakers', seed);
      const truth = simulateTruth(def);
      const cs = featureCrossings(def, planDrive(def));
      expect(cs.map((c) => c.kind)).toEqual(KINDS);
      for (const c of cs) {
        expect(Math.abs(c.tFront - truth.frontAxleReaches(c.feature.s)!), `${c.kind} #${c.n} front`).toBeLessThan(0.6);
        expect(Math.abs(c.tRear - truth.frontAxleReaches(c.feature.s + VEHICLE.wheelbase)!), `${c.kind} #${c.n} rear`).toBeLessThan(0.6);
        expect(c.tRear).toBeGreaterThan(c.tFront);
      }
    });
  }

  it('motion intervals stay inside the window, last at least 1.5 s and never overlap', () => {
    const def = buildScenario('city-breakers', 1);
    const iv = motionIntervals(planDrive(def), 68, 240);
    expect(iv.length).toBeGreaterThanOrEqual(10);
    expect(iv.some((x) => x.kind === 'regen')).toBe(true);
    expect(iv.some((x) => x.kind === 'traction')).toBe(true);
    for (let i = 0; i < iv.length; i++) {
      expect(iv[i]!.t0).toBeGreaterThanOrEqual(68);
      expect(iv[i]!.t1).toBeLessThanOrEqual(240);
      expect(iv[i]!.t1 - iv[i]!.t0).toBeGreaterThanOrEqual(1.5);
      if (i > 0) expect(iv[i]!.t0).toBeGreaterThanOrEqual(iv[i - 1]!.t1);
    }
  });

  it('positionAt follows the plan and clamps outside it', () => {
    const plan = planDrive(buildScenario('city-breakers', 1));
    expect(plan.positionAt(0)).toBe(plan.samples[0]!.s);
    expect(plan.positionAt(1e6)).toBe(plan.samples[plan.samples.length - 1]!.s);
    expect(plan.positionAt(100)).toBeGreaterThan(plan.positionAt(50));
  });
});

describe('dtwin drive-cycle model', () => {
  it('air density at 560 m and 31 °C is 1.087 kg/m³', () => {
    expect(airDensity(560, 31)).toBeCloseTo(1.0866, 3);
    expect(airDensity(0, 15)).toBeCloseTo(1.225, 3);
  });

  it('the planned route is 18.4 km with 13 stops and 24 slowdowns', () => {
    expect(TRIP.reduce((a, s) => a + s.km, 0)).toBeCloseTo(18.4, 6);
    expect(TRIP.reduce((a, s) => a + s.stops, 0)).toBe(13);
    expect(TRIP.reduce((a, s) => a + s.slowdowns, 0)).toBe(24);
  });

  it('habitual profile: 18.3 kWh/100 km, 30.0 min, pack 37.7 °C, regen 0.37 kWh', () => {
    const r = simulateTrip(DRIVE_ENV, HABITUAL);
    expect(r.kwhPer100km).toBeCloseTo(18.32, 1);
    expect(r.timeS / 60).toBeCloseTo(29.98, 1);
    expect(r.packPeakC).toBeCloseTo(37.73, 1);
    expect(r.regenKwh).toBeCloseTo(0.371, 2);
  });

  it('search: 64 candidates, 16 within limits; best is 1.2 m/s², 85 % regen, 25 % coast, pre-cooling, 22 °C', () => {
    const s = searchProfiles(DRIVE_ENV);
    expect(s.candidates).toBe(64);
    expect(s.feasible).toBe(16);
    expect(s.best).toMatchObject({ accelMs2: 1.2, regenShare: 0.85, coastShare: 0.25, preCool: true, cabinSetC: 22 });
    expect(s.optimised.kwhPer100km).toBeCloseTo(15.93, 1);
    expect(s.optimised.timeS / 60).toBeCloseTo(31.15, 1);
    expect(s.optimised.packPeakC).toBeCloseTo(34.39, 1);
  });

  it('the optimised profile wins on energy, pack peak, regen and arrival charge within the 4 % time limit', () => {
    const { habitual: h, optimised: o } = searchProfiles(DRIVE_ENV);
    expect(o.kwhPer100km).toBeLessThan(h.kwhPer100km);
    expect(o.packPeakC).toBeLessThanOrEqual(35);
    expect(o.regenKwh).toBeGreaterThan(h.regenKwh);
    expect(o.socEnd).toBeGreaterThan(h.socEnd);
    expect(o.timeS).toBeLessThanOrEqual(h.timeS * 1.04);
  });
});

describe('dtwin fatigue model', () => {
  const def = buildScenario('city-breakers', 1);
  const cs = featureCrossings(def, planDrive(def));

  it('a feature only loads the corners on its side', () => {
    const pothole = cs.find((c) => c.kind === 'pothole')!;
    const other = pothole.feature.side === 'right' ? 'suspension-fl' : 'suspension-fr';
    expect(partG(other, pothole.feature, pothole.vMs)).toBe(0);
    expect(partG(pothole.feature.side === 'right' ? 'suspension-fr' : 'suspension-fl', pothole.feature, pothole.vMs)).toBeGreaterThan(0);
  });

  it('loads saturate at the jounce bumper and cycles below the threshold do no damage', () => {
    for (const c of cs) for (const p of WEAR_PARTS) expect(partG(p, c.feature, c.vMs)).toBeLessThanOrEqual(FATIGUE.gCap * FATIGUE.oneSidedTwist + 1e-9);
    expect(cycleDamage('suspension-fl', FATIGUE.thresholdG - 0.01)).toBe(0);
    expect(cycleDamage('suspension-fl', 1)).toBeCloseTo(1, 9);
  });

  it('seed 1: front-right suspension at 2.81× design, 1.14× with damping; mounts and enclosure below design', () => {
    const r = fatigueResult(cs, 1.587, 5.3, 25300);
    expect(r.worst.part).toBe('suspension-fr');
    expect(r.worst.before).toBeCloseTo(2.81, 1);
    expect(r.worst.after).toBeCloseTo(1.14, 1);
    expect(r.rates[4]!.before).toBeLessThan(1);
    expect(r.rates[5]!.before).toBeLessThan(1);
    expect(r.enclosurePeakG).toBeLessThan(1.5);
    expect(r.inspectionKm).toBeGreaterThan(25300);
    expect(r.inspectionKm % 1000).toBe(0);
  });

  it('every part wears more slowly with the calibration, for seeds 1–30', () => {
    for (let seed = 1; seed <= 30; seed++) {
      const d = buildScenario('city-breakers', seed);
      const r = fatigueResult(featureCrossings(d, planDrive(d)), 1.587, 5.5, 22000);
      for (const x of r.rates) expect(x.after, `seed ${seed} ${x.part}`).toBeLessThan(x.before);
      expect(r.worst.before, `seed ${seed}`).toBeGreaterThan(1.0);
    }
  });

  it('wear bands by life used: ≥ 30 % high, ≥ 20 % elevated, ≥ 10 % moderate, else low', () => {
    expect(wearBand(31).tone).toBe('alarm');
    expect(wearBand(20).tone).toBe('warning');
    expect(wearBand(10).tone).toBe('info');
    expect(wearBand(9.9)).toEqual({ tone: 'ok', glyph: '●', word: 'Low wear' });
  });
});

describe('dtwin calibration model', () => {
  it('hot desert: 60 min of derate per 1000 km on the global calibration, none tuned', () => {
    const hd = REGIONS.find((r) => r.id === 'hot-desert')!;
    const g = evaluate(hd, GLOBAL_CAL);
    const t = evaluate(hd, hd.tuned);
    expect(g.derateMinPer1000km).toBeCloseTo(60.1, 0);
    expect(t.derateMinPer1000km).toBe(0);
    expect(g.packPeakC).toBeCloseTo(46.5, 1);
    expect(t.packPeakC).toBeCloseTo(43.5, 1);
    expect(t.agePctPerYear).toBeLessThan(g.agePctPerYear);
    expect(t.kwhPer100km).toBeGreaterThan(g.kwhPer100km); // the honest trade-off: cooling costs energy
  });

  it('cold north: pre-heat lifts regen from 49 % to 89 %', () => {
    const cn = REGIONS.find((r) => r.id === 'cold-north')!;
    expect(evaluate(cn, GLOBAL_CAL).regenPct).toBeCloseTo(49.3, 0);
    expect(evaluate(cn, cn.tuned).regenPct).toBeCloseTo(88.6, 0);
  });

  it('four regions, 18 400 vehicles; mountain and humid coast use less energy tuned', () => {
    const rs = evaluateRegions();
    expect(rs.map((r) => r.region.id)).toEqual(['hot-desert', 'cold-north', 'mountain', 'humid-coast']);
    expect(rs.reduce((a, r) => a + r.region.vehicles, 0)).toBe(18400);
    for (const id of ['cold-north', 'mountain', 'humid-coast']) {
      const r = rs.find((x) => x.region.id === id)!;
      expect(r.tuned.kwhPer100km, id).toBeLessThan(r.global.kwhPer100km);
    }
  });
});

describe('dtwin copy helpers', () => {
  it('format numbers with no-break spaces, the minus sign and thousands grouping from five digits', () => {
    expect(u(31, '°C')).toBe('31 °C');
    expect(fx(-0.04, 1)).toBe('0.0');
    expect(fx(-1.25, 1)).toBe('−1.3');
    expect(grp(4600)).toBe('4600');
    expect(grp(24300)).toBe('24 300');
    expect(km(240000)).toBe('240 000 km');
    expect(pct(18.32, 15.93)).toBe('−13 %');
    expect(pct(29.98, 31.15)).toBe('+4 %');
    expect(times(2.81)).toBe('2.8×');
    expect(minSec(1799)).toBe('29 min 59 s');
  });
});
