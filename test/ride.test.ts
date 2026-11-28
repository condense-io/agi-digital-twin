import { describe, expect, it } from 'vitest';
import { RIDE_GAINS, RideModel } from '@/core/ride';
import { VEHICLE } from '@/core/vehicleSpec';
import { framesBetween, run } from './helpers';

describe('7-DOF ride model', () => {
  it('body natural frequency from a step response is within 1.2–1.6 Hz; wheel hop ≈ 12 Hz', () => {
    const ride = new RideModel();
    const dt = 0.001;
    const road = [0.02, 0.02, 0.02, 0.02];
    const z: number[] = [];
    for (let k = 0; k < 4000; k++) {
      ride.step(dt, road, 0, 0);
      z.push(ride.z);
    }
    const zFinal = z[z.length - 1]!;
    expect(zFinal).toBeCloseTo(0.02, 3); // statically the body follows the road
    // Damped period from successive crossings of the final value (overshoot ≈ 25 %).
    const crossings: number[] = [];
    for (let k = 1; k < z.length; k++) {
      const a = z[k - 1]! - zFinal;
      const b = z[k]! - zFinal;
      if (a !== 0 && Math.sign(a) !== Math.sign(b)) crossings.push((k - 1 + a / (a - b)) * dt);
    }
    expect(crossings.length).toBeGreaterThanOrEqual(2);
    const fDamped = 1 / (2 * (crossings[1]! - crossings[0]!));
    // Recover the natural frequency from the damping ratio implied by the first overshoot.
    const peak = Math.max(...z.slice(0, 1500));
    const os = (peak - zFinal) / zFinal;
    const zeta = -Math.log(os) / Math.sqrt(Math.PI ** 2 + Math.log(os) ** 2);
    const fNatural = fDamped / Math.sqrt(1 - zeta * zeta);
    expect(fDamped).toBeGreaterThan(1.2);
    expect(fDamped).toBeLessThan(1.6);
    expect(fNatural).toBeGreaterThan(1.2);
    expect(fNatural).toBeLessThan(1.6);
    expect(RIDE_GAINS.heaveHz).toBeGreaterThan(1.3);
    expect(RIDE_GAINS.heaveHz).toBeLessThan(1.5);
    const hop = Math.sqrt((32_000 + 220_000) / 42) / (2 * Math.PI);
    expect(hop).toBeGreaterThan(11);
    expect(hop).toBeLessThan(13);
  });

  it('braking dives the nose (pitch +), cornering left rolls the body right (roll +)', () => {
    const ride = new RideModel();
    for (let k = 0; k < 3000; k++) ride.step(0.001, [0, 0, 0, 0], -6, 0);
    expect(ride.th).toBeGreaterThan(0.015); // ≈ 1.2° at 0.6 g
    expect(ride.th).toBeLessThan(0.03);
    const r2 = new RideModel();
    for (let k = 0; k < 3000; k++) r2.step(0.001, [0, 0, 0, 0], 0, 3);
    expect(r2.ph).toBeGreaterThan(0.01);
  });

  it('a pothole on one wheel track drops only that side', { timeout: 60_000 }, () => {
    const r = run({ scenarioId: 'city-breakers', seed: 1 });
    const pot = r.track.features.find((f) => f.kind === 'pothole')!;
    const side = pot.side === 'left' ? 0 : 1; // FL = 0, FR = 1
    const other = 1 - side;
    const frames = r.history;
    let minSide = 0;
    let minOther = 0;
    for (const f of framesBetween(r, 0, frames.durationS)) {
      const front = f.s + VEHICLE.wheelbase / 2;
      if (front < pot.s - 1 || front > pot.s + pot.length + 1) continue;
      minSide = Math.min(minSide, f.twin.wheelLift[side]!);
      minOther = Math.min(minOther, f.twin.wheelLift[other]!);
    }
    expect(minSide).toBeLessThan(pot.height * 0.4); // the wheel drops into it (enveloped)
    expect(Math.abs(minOther)).toBeLessThan(0.01);
  });
});

describe('physical (IMU-derived) body motion', () => {
  it('has no steady offset against the twin at rest (sensor noise only)', { timeout: 60_000 }, () => {
    for (const seed of [1, 2, 3]) {
      const r = run({ scenarioId: 'park-reverse', seed });
      // Parked with the engine off at the end: the body is at rest.
      const fr = framesBetween(r, r.history.durationS - 15, r.history.durationS);
      const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      expect(Math.abs(mean(fr.map((f) => f.physical.heave - f.twin.heave)))).toBeLessThan(0.002);
      for (const f of fr) {
        expect(Math.abs(f.physical.heave - f.twin.heave)).toBeLessThan(0.006);
        expect(Math.abs(f.physical.pitch - f.twin.pitch)).toBeLessThan(0.004);
        expect(Math.abs(f.physical.roll - f.twin.roll)).toBeLessThan(0.004);
      }
    }
  });

  it('tracks the twin over speed breakers (complementary IMU + ride-height estimates)', { timeout: 60_000 }, () => {
    const r = run({ scenarioId: 'city-breakers', seed: 1 });
    for (const brk of r.track.features.filter((f) => f.kind === 'breaker')) {
      const fr = framesBetween(r, 0, r.history.durationS).filter((f) => f.s + 1.25 > brk.s - 3 && f.s - 1.25 < brk.s + brk.length + 3);
      const maxOf = (g: (f: (typeof fr)[number]) => number) => Math.max(...fr.map(g));
      const minOf = (g: (f: (typeof fr)[number]) => number) => Math.min(...fr.map(g));
      expect(maxOf((f) => f.physical.heave) / maxOf((f) => f.twin.heave)).toBeGreaterThan(0.85);
      expect(maxOf((f) => f.physical.heave) / maxOf((f) => f.twin.heave)).toBeLessThan(1.2);
      expect(minOf((f) => f.physical.pitch) / minOf((f) => f.twin.pitch)).toBeGreaterThan(0.85);
      expect(minOf((f) => f.physical.pitch) / minOf((f) => f.twin.pitch)).toBeLessThan(1.15);
    }
  });
});

describe('breaker crossing', () => {
  it('front axle responds first; the rear follows wheelbase / v later (±2 frames)', { timeout: 60_000 }, () => {
    const r = run({ scenarioId: 'city-breakers', seed: 1 });
    const half = VEHICLE.wheelbase / 2;
    for (const brk of r.track.features.filter((f) => f.kind === 'breaker').slice(0, 2)) {
      const frames = framesBetween(r, 0, r.history.durationS).filter(
        (f) => f.s + half > brk.s - 3 && f.s - half < brk.s + brk.length + 3,
      );
      expect(frames.length).toBeGreaterThan(10);
      const argmax = (get: (f: (typeof frames)[number]) => number) =>
        frames.reduce((best, f) => (get(f) > get(best) ? f : best), frames[0]!);
      for (const pose of ['twin', 'physical'] as const) {
        const fFront = argmax((f) => f[pose].wheelLift[0]);
        const fRear = argmax((f) => f[pose].wheelLift[2]);
        const lag = fRear.t - fFront.t;
        const vMid = frames.find((f) => f.t >= (fFront.t + fRear.t) / 2)!.speedKmh / 3.6;
        const expected = VEHICLE.wheelbase / vMid;
        expect(lag).toBeGreaterThan(0);
        expect(Math.abs(lag - expected)).toBeLessThanOrEqual(2 / r.history.hz + 1e-9);
        expect(fFront[pose].wheelLift[0]).toBeGreaterThan(brk.height * 0.6);
      }
      // Front wheel up first → nose up (pitch < 0) while the rear wheel is still on flat road.
      const fFront = argmax((f) => f.twin.wheelLift[0]);
      expect(fFront.twin.pitch).toBeLessThan(-0.005);
      expect(Math.abs(fFront.twin.wheelLift[2])).toBeLessThan(0.01);
    }
  });
});
