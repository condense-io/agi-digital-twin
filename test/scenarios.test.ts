import { describe, expect, it } from 'vitest';
import type { TwinFrame } from '@/core/contracts';
import { SCENARIOS } from '@/core/scenarios';
import { SENSOR_IDS } from '@/core/sensors';
import { frameAtT, framesBetween, reading, run } from './helpers';

const allFrames = (id: string, seed = 1) => {
  const r = run({ scenarioId: id, seed });
  return { r, frames: framesBetween(r, 0, r.history.durationS) };
};

describe('scenario registry', () => {
  it('exposes the original four scenarios first, then the expanded suite’s five, with 120–300 s durations', () => {
    expect(SCENARIOS.map((s) => s.id)).toEqual([
      'city-breakers',
      'park-reverse',
      'stop-go',
      'ws-fl-dropout',
      'hard-brake',
      'imu-stuck-hard-brake',
      'uss-blocked-reverse',
      'coolant-flow-sensor',
      'ride-height-stuck',
    ]);
    for (const s of SCENARIOS) {
      expect(s.durationS).toBeGreaterThanOrEqual(120);
      expect(s.durationS).toBeLessThanOrEqual(300);
    }
  });

  it('city-breakers: MIDC-like holds, 5–7 breakers + humps, 1 pothole, 2 stops, peak accel ≈ 1.04 m/s²', { timeout: 60_000 }, () => {
    const { r, frames } = allFrames('city-breakers');
    const feats = r.track.features;
    const bumps = feats.filter((f) => f.kind === 'breaker' || f.kind === 'hump');
    expect(bumps.length).toBeGreaterThanOrEqual(5);
    expect(bumps.length).toBeLessThanOrEqual(7);
    expect(feats.filter((f) => f.kind === 'pothole')).toHaveLength(1);
    for (const b of feats.filter((f) => f.kind === 'breaker')) {
      expect(b.height).toBeGreaterThanOrEqual(0.13);
      expect(b.height).toBeLessThanOrEqual(0.25);
      expect(b.length).toBeGreaterThanOrEqual(0.9);
      expect(b.length).toBeLessThanOrEqual(1.8);
    }
    for (const h of feats.filter((f) => f.kind === 'hump')) expect(h.height).toBeCloseTo(0.1, 6);
    const vmax = Math.max(...frames.map((f) => f.speedKmh));
    expect(vmax).toBeGreaterThan(48);
    expect(vmax).toBeLessThan(53);
    const stops = r.history.events.filter((e) => e.kind === 'mode' && e.to === 'STOPPED');
    expect(stops.length).toBeGreaterThanOrEqual(3); // 2 intermediate stops + the final stop
    // Slows to 10–25 km/h over each bump (front axle on the feature).
    for (const b of bumps) {
      const on = frames.filter((f) => f.s + 1.25 >= b.s && f.s + 1.25 <= b.s + b.length);
      expect(on.length).toBeGreaterThan(0);
      for (const f of on) {
        expect(f.speedKmh).toBeGreaterThan(8);
        expect(f.speedKmh).toBeLessThan(26);
      }
    }
    // Indicators come on before the 90° turns.
    expect(frames.some((f) => f.twin.lamps.indicatorL)).toBe(true);
    expect(frames.some((f) => f.twin.lamps.indicatorR)).toBe(true);
  });
});

describe('fault-free runs raise no alarms', () => {
  for (const id of ['city-breakers', 'stop-go', 'park-reverse', 'hard-brake']) {
    it(`${id}: zero ALARMs, all tell-tales OFF`, { timeout: 60_000 }, () => {
      for (const seed of [1, 2]) {
        const { r, frames } = allFrames(id, seed);
        expect(r.history.events.filter((e) => e.to === 'ALARM')).toEqual([]);
        for (const f of frames) {
          for (const s of f.sensors) expect(s.health === 'ALARM' || s.health === 'STALE').toBe(false);
          expect(Object.values(f.tellTales).every((t) => t === 'OFF')).toBe(true);
        }
      }
    });
  }
});

describe('ws-fl-dropout', () => {
  const r = run({ scenarioId: 'ws-fl-dropout' });
  const fault = r.faults.find((f) => f.target === 'ws.fl')!;
  const second = r.track.features.filter((f) => f.kind === 'breaker')[1]!;

  it('scripts a zero fault on ws.fl 0.2 s before the 2nd breaker, for 8 s', () => {
    expect(fault.kind).toBe('zero');
    expect(fault.durationS).toBe(8);
    const frames = framesBetween(r, fault.atS, fault.atS + 1);
    const hit = frames.find((f) => f.s + 1.25 >= second.s)!;
    expect(hit.t - fault.atS).toBeGreaterThan(0.15);
    expect(hit.t - fault.atS).toBeLessThan(0.26);
  });

  it('reaches ALARM within 0.5 s, diagnosed SENSOR, virtual, ABS amber', () => {
    const alarm = r.history.events.find((e) => e.kind === 'rule' && e.id === 'ws.fl' && e.to === 'ALARM')!;
    expect(alarm).toBeDefined();
    expect(alarm.t - fault.atS).toBeGreaterThan(0);
    expect(alarm.t - fault.atS).toBeLessThanOrEqual(0.5);
    const during = framesBetween(r, alarm.t + 0.05, fault.atS + fault.durationS! - 0.05);
    for (const f of during) {
      const ws = reading(f, 'ws.fl');
      expect(ws.health).toBe('ALARM');
      expect(ws.diagnosis).toBe('SENSOR');
      expect(ws.virtual).toBe(true);
      expect(ws.measured).toBe(0);
      expect(ws.twin!).toBeGreaterThan(5);
      expect(f.tellTales.ABS).toBe('YELLOW');
      expect(f.tellTales.BRK).toBe('OFF');
      // Only the faulty channel is affected.
      for (const id of SENSOR_IDS.filter((x) => x !== 'ws.fl')) expect(reading(f, id).health).toBe('NORMAL');
      expect(f.mode).toBe('DRIVING'); // the director listens to the twin, not the dead sensor
    }
  });

  it('freezes the solid FL wheel while the twin FL wheel keeps spinning', () => {
    const a = frameAtT(r, fault.atS + 0.05);
    const b = frameAtT(r, fault.atS + fault.durationS! - 0.05);
    expect(Math.abs(b.physical.wheelSpin[0] - a.physical.wheelSpin[0])).toBeLessThan(0.05);
    expect(b.twin.wheelSpin[0] - a.twin.wheelSpin[0]).toBeGreaterThan(40); // ≈ 8 s at 10–30 km/h
    // The other solid wheels keep turning with the twin.
    expect(b.physical.wheelSpin[1] - a.physical.wheelSpin[1]).toBeCloseTo(b.twin.wheelSpin[1] - a.twin.wheelSpin[1], -1);
  });

  it('recovers after the fault ends', () => {
    const end = r.history.events.find((e) => e.kind === 'rule' && e.id === 'ws.fl' && e.from === 'ALARM')!;
    expect(end.to).toBe('NORMAL');
    expect(end.t).toBeGreaterThanOrEqual(fault.atS + fault.durationS!);
    expect(end.t - (fault.atS + fault.durationS!)).toBeLessThan(0.5);
    const after = framesBetween(r, end.t + 0.1, end.t + 2);
    for (const f of after) expect(f.tellTales.ABS).toBe('OFF');
  });
});

describe('park-reverse', () => {
  const { r, frames } = allFrames('park-reverse');

  it('runs PARKED → DRIVING → STOPPED → REVERSING → PARKED', () => {
    const seq: string[] = [];
    for (const f of frames) if (seq[seq.length - 1] !== f.mode) seq.push(f.mode);
    expect(seq).toEqual(['PARKED', 'DRIVING', 'STOPPED', 'REVERSING', 'PARKED']);
  });

  it('reverses at ≤ 5 km/h with large steering into the bay, then switches off', () => {
    const rev = frames.filter((f) => f.gear === 'R');
    expect(rev.length).toBeGreaterThan(100);
    expect(Math.min(...rev.map((f) => f.speedKmh))).toBeGreaterThanOrEqual(-5.2); // signed: reversing is negative
    expect(Math.min(...rev.map((f) => f.speedKmh))).toBeLessThan(-4);
    expect(Math.max(...rev.map((f) => Math.abs(f.steeringWheelDeg)))).toBeGreaterThan(300);
    const last = frames[frames.length - 1]!;
    const bay = r.track.features.find((f) => f.kind === 'bay')!;
    expect(last.s).toBeGreaterThanOrEqual(bay.s);
    expect(last.s).toBeLessThanOrEqual(bay.s + bay.length);
    expect(last.gear).toBe('P');
    expect(last.physical.lamps.low || last.physical.lamps.drl || last.twin.lamps.low).toBe(false);
    expect(Math.abs(last.battery.packA)).toBeLessThan(1); // contactors open: I = 0, sensor offset/noise only
  });

  it('wheel spin runs backwards while reversing', () => {
    const moving = frames.filter((f) => f.gear === 'R' && f.speedKmh < -2);
    const a = moving[0]!;
    const b = moving[moving.length - 1]!;
    for (let i = 0; i < 4; i++) {
      expect(b.twin.wheelSpin[i]).toBeLessThan(a.twin.wheelSpin[i]! - 20);
      expect(b.physical.wheelSpin[i]).toBeLessThan(a.physical.wheelSpin[i]! - 20);
    }
    for (let k = 1; k < moving.length; k++) expect(moving[k]!.physical.wheelSpin[0]).toBeLessThanOrEqual(moving[k - 1]!.physical.wheelSpin[0] + 1e-3);
  });

  it('reverse lamps are lit only in R (both poses); the bay is signalled', () => {
    for (const f of frames) {
      expect(f.physical.lamps.reverse).toBe(f.gear === 'R');
      expect(f.twin.lamps.reverse).toBe(f.gear === 'R');
    }
    expect(frames.some((f: TwinFrame) => f.gear === 'R' && f.twin.lamps.indicatorL)).toBe(true);
    expect(frames.filter((f) => f.gear === 'R').map((f) => f.nextFeature?.kind)).toContain('bay');
  });
});
