import { describe, expect, it } from 'vitest';
import type { SimController, TwinFrame } from '@/core/contracts';
import { CORNERS, TELL_TALES } from '@/core/contracts';
import { SCENARIOS } from '@/core/scenarios';
import { SENSOR_IDS } from '@/core/sensors';
import { createSim } from '@/sim/realSim';
import { createSim as createPublicSim } from '@/sim';

function sane(f: TwinFrame | null, duration: number): TwinFrame {
  expect(f).not.toBeNull();
  const fr = f!;
  expect(fr.t).toBeGreaterThanOrEqual(0);
  expect(fr.t).toBeLessThanOrEqual(duration + 1e-6);
  for (const p of [fr.physical, fr.twin]) {
    for (const v of [p.x, p.z, p.yaw, p.hover, p.heave, p.pitch, p.roll, p.steer, p.steeringWheel, ...p.wheelLift, ...p.wheelSpin]) {
      expect(Number.isFinite(v)).toBe(true);
    }
    expect(p.wheelLift).toHaveLength(CORNERS.length);
    expect(Math.abs(p.pitch)).toBeLessThan(0.3);
    expect(Math.abs(p.roll)).toBeLessThan(0.3);
  }
  expect(fr.physical.x).toBe(fr.twin.x);
  expect(fr.physical.z).toBe(fr.twin.z);
  expect(fr.physical.yaw).toBe(fr.twin.yaw);
  expect(fr.physical.hover).toBe(fr.twin.hover);
  expect(fr.sensors.map((s) => s.id)).toEqual([...SENSOR_IDS]);
  expect(Object.keys(fr.tellTales).sort()).toEqual([...TELL_TALES].sort());
  expect(['PARKED', 'DRIVING', 'STOPPED', 'REVERSING']).toContain(fr.mode);
  expect(['P', 'R', 'N', 'D']).toContain(fr.gear);
  expect(Number.isFinite(fr.speedKmh)).toBe(true);
  expect(Number.isFinite(fr.battery.soc) && fr.battery.soc > 0 && fr.battery.soc <= 1).toBe(true);
  return fr;
}

describe('SimController (in-process fallback)', () => {
  it('load → tick → seek → inject → clearFaults produce sane frames', { timeout: 60_000 }, async () => {
    const sim: SimController = createSim({ worker: false });
    expect(sim.scenarios.map((s) => s.id)).toEqual(SCENARIOS.map((s) => s.id));
    expect(sim.scenarios.slice(0, 4).map((s) => s.id)).toEqual(['city-breakers', 'park-reverse', 'stop-go', 'ws-fl-dropout']);
    expect(sim.tick(0.016)).toBeNull(); // nothing loaded yet
    let notified = 0;
    const off = sim.subscribe(() => notified++);

    await sim.load('city-breakers', 4);
    expect(sim.scenarioId).toBe('city-breakers');
    expect(sim.seed).toBe(4);
    expect(sim.duration).toBeCloseTo(265, 6);
    expect(sim.track).not.toBeNull();
    expect(sim.track!.points.length).toBe(3 * sim.track!.yaw.length);
    expect(sim.track!.length).toBeCloseTo((sim.track!.yaw.length - 1) * sim.track!.step, 6);
    expect(sim.events.length).toBeGreaterThan(0);
    expect(sim.faults).toEqual([]);
    expect(notified).toBeGreaterThan(0);

    // Paused: ticking does not move the playhead, and returns the same frame object.
    const f0 = sane(sim.tick(0.5), sim.duration);
    expect(sim.time).toBe(0);
    expect(sim.tick(0.5)).toBe(f0);
    expect(f0.mode).toBe('PARKED');
    expect(f0.gear).toBe('P');

    sim.setRate(100);
    expect(sim.rate).toBe(16);
    sim.setRate(2);
    sim.play();
    expect(sim.playing).toBe(true);
    const before = notified;
    for (let k = 0; k < 60; k++) sane(sim.tick(1 / 60), sim.duration); // 1 s wall at 2× → 2 s sim
    expect(sim.time).toBeCloseTo(2, 6);
    expect(notified - before).toBeGreaterThanOrEqual(5); // ≈ 10 Hz while playing
    expect(notified - before).toBeLessThanOrEqual(11);

    sim.seek(100.3);
    const f1 = sane(sim.current(), sim.duration);
    expect(f1.t).toBeCloseTo(100.3, 6);
    expect(f1.mode).toBe('DRIVING');
    expect(f1.speedKmh).toBeGreaterThan(10);
    sim.seek(-5);
    expect(sim.time).toBe(0);
    sim.seek(1e9);
    expect(sim.time).toBe(sim.duration);
    sim.seek(100.3);

    // Inject: re-simulated synchronously in-process, playhead preserved.
    sim.pause();
    sim.inject({ id: 'u1', target: 'sas', kind: 'bias', atS: 101, durationS: 30, params: { value: 15 } });
    expect(sim.time).toBeCloseTo(100.3, 6);
    expect(sim.faults.map((f) => f.id)).toEqual(['u1']);
    sim.seek(110);
    const f2 = sane(sim.current(), sim.duration);
    const sas = f2.sensors.find((s) => s.id === 'sas')!;
    expect(sas.health).toBe('ALARM');
    expect(sas.diagnosis).toBe('SENSOR');
    expect(sas.virtual).toBe(true);
    expect(f2.tellTales.STR).toBe('YELLOW');
    // Solid steering wheel off-centre by the bias; the twin's (cyan) one is not.
    expect(Math.abs((f2.physical.steeringWheel - f2.twin.steeringWheel) * (180 / Math.PI) - 15)).toBeLessThan(3);
    expect(sim.events.some((e) => e.kind === 'fault' && e.id === 'u1')).toBe(true);

    sim.clearFaults();
    expect(sim.faults).toEqual([]);
    const f3 = sane(sim.current(), sim.duration);
    expect(f3.sensors.find((s) => s.id === 'sas')!.health).toBe('NORMAL');

    // Play to the end: playback stops by itself.
    sim.seek(sim.duration - 0.5);
    sim.play();
    sim.tick(1);
    expect(sim.playing).toBe(false);
    expect(sim.time).toBe(sim.duration);
    sane(sim.current(), sim.duration);

    off();
    const n = notified;
    sim.seek(3);
    expect(notified).toBe(n);
    sim.dispose();
  });

  it('a scripted scenario exposes its fault; clearFaults removes it', { timeout: 60_000 }, async () => {
    const sim = createSim({ worker: false });
    await sim.load('ws-fl-dropout');
    expect(sim.seed).toBe(1);
    const scripted = sim.faults;
    expect(scripted).toHaveLength(1);
    expect(scripted[0]!.target).toBe('ws.fl');
    sim.seek(scripted[0]!.atS + 1);
    expect(sim.current()!.tellTales.ABS).toBe('YELLOW');
    sim.clearFaults();
    expect(sim.faults).toEqual([]);
    expect(sim.current()!.tellTales.ABS).toBe('OFF');
    await sim.load('ws-fl-dropout'); // reload restores the scripted fault
    expect(sim.faults).toHaveLength(1);
    await expect(sim.load('no-such-scenario')).rejects.toThrow(/Unknown scenario/);
    sim.dispose();
  });

  it('the public entry exports the real simulation', async () => {
    const sim = createPublicSim();
    await sim.load('park-reverse', 2);
    expect(sim.duration).toBeCloseTo(120, 6);
    sane(sim.current(), sim.duration);
    sim.dispose();
  });
});
