import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TwinFrame } from '@/core/contracts';
import { CORNERS, TELL_TALES } from '@/core/contracts';
import { DIAGNOSTIC_IDS } from '@/core/live/diagnostics';
import { createLiveSim, isLiveVehicleId, type LiveSimController } from '@/sim/liveSim';
import { fleetPayload, vss } from './liveFixtures';

const T0 = 1_795_872_000;
const SPEEDS = [40, 40, 50, 50, 50, 60];
const STEER = [0, 0, 10, 10, 10, 5];

let nowMs = 0;
let latest = { ts: T0 + 54, signals: vss({ 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 5 }) };
const fetchMock = vi.fn(async (input: string) => {
  const now = nowMs / 1000;
  const reply = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
  if (input.startsWith('/api/vehicles/V001/telemetry')) {
    const rows = SPEEDS.map((v, i) => ({ ts: T0 + 9 * i, vss: vss({ 'Vehicle.Speed': v, 'Vehicle.Chassis.SteeringWheel.Angle': STEER[i]! }) }));
    return reply({ now, id: 'V001', since: now - 900, limit: 400, rows });
  }
  if (input === '/api/vehicles/V001') return reply({ now, id: 'V001', ts: latest.ts, payload: fleetPayload('V001', latest.ts, latest.signals) });
  return reply({ error: 'not_found', message: 'Not found.' }, 404);
});

function sane(f: TwinFrame | null): TwinFrame {
  expect(f).not.toBeNull();
  const fr = f!;
  for (const p of [fr.physical, fr.twin]) {
    for (const v of [p.x, p.z, p.yaw, p.hover, p.heave, p.pitch, p.roll, p.steer, p.steeringWheel, ...p.wheelLift, ...p.wheelSpin]) expect(Number.isFinite(v)).toBe(true);
    expect(p.wheelLift).toHaveLength(CORNERS.length);
    expect(Math.abs(p.pitch)).toBeLessThanOrEqual(0.08);
    expect(Math.abs(p.roll)).toBeLessThanOrEqual(0.08);
  }
  expect(fr.physical.x).toBe(fr.twin.x);
  expect(fr.physical.z).toBe(fr.twin.z);
  expect(fr.physical.yaw).toBe(fr.twin.yaw);
  const ids = fr.sensors.map((s) => s.id);
  expect(new Set(ids).size).toBe(ids.length);
  for (const id of DIAGNOSTIC_IDS) expect(ids).toContain(id);
  expect(ids).toEqual(expect.arrayContaining(['speed.model', 'imu.ay', 'rh.fl', 'motor', 'lamp.brake_l']));
  expect(Object.keys(fr.tellTales).sort()).toEqual([...TELL_TALES].sort());
  expect(fr.gear).toBe('D');
  expect(fr.battery.soc).toBeCloseTo(0.8, 6);
  expect(fr.battery.packV).toBeCloseTo(400, 6);
  expect(fr.battery.packA).toBeLessThan(0); // discharging
  return fr;
}

const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

describe('live twin source (createLiveSim)', () => {
  let sim: LiveSimController;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockClear();
    nowMs = (T0 + 60) * 1000;
    latest = { ts: T0 + 54, signals: vss({ 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 5 }) };
    sim = createLiveSim('V001', { clock: () => nowMs, visibility: null });
  });

  afterEach(() => {
    sim.dispose();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('validates ids and exposes one live scenario', () => {
    expect(() => createLiveSim('V1')).toThrow();
    expect(() => createLiveSim('../x')).toThrow();
    expect(isLiveVehicleId('SIM-004')).toBe(true);
    expect(sim.scenarios).toEqual([expect.objectContaining({ id: 'live-V001', title: 'Live · V001' })]);
    expect(sim.tick(0.016)).toBeNull();
    expect(sim.current()).toBeNull();
    return expect(sim.load('city-breakers')).rejects.toThrow();
  });

  it('seeds the buffer from /telemetry, follows the live edge and replays inside the buffer', async () => {
    let notified = 0;
    sim.subscribe(() => notified++);
    await sim.load('live-V001');
    expect(sim.scenarioId).toBe('live-V001');
    expect(sim.sampleCount).toBe(7);
    expect(sim.duration).toBeCloseTo(60, 6);
    expect(sim.time).toBeCloseTo(60, 6);
    expect(sim.track!.closed).toBe(true);
    expect(sim.track!.points.length).toBeGreaterThanOrEqual(6);
    expect(notified).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.map((c) => String(c[0]).split('?')[0])).toEqual(expect.arrayContaining(['/api/vehicles/V001/telemetry', '/api/vehicles/V001']));

    const live = sane(sim.current());
    expect(live.mode).toBe('DRIVING');
    expect(live.speedKmh).toBeCloseTo(60, 0);
    expect(live.sensors.find((s) => s.id === 'link')!.health).toBe('NORMAL');
    for (const s of live.sensors.filter((x) => DIAGNOSTIC_IDS.includes(x.id))) expect([s.id, s.health]).toEqual([s.id, 'NORMAL']);

    // replay: distance integrates speed, wheels roll forward, all inside the buffer
    sim.seek(0);
    const f0 = sane(sim.current());
    sim.seek(9);
    const f9 = sane(sim.current());
    expect(f9.t).toBeCloseTo(9, 6);
    expect(f9.s - f0.s).toBeCloseTo((40 / 3.6) * 9, 0);
    expect(f9.twin.wheelSpin[0]).toBeGreaterThan(f0.twin.wheelSpin[0]);
    sim.seek(-50);
    expect(sim.time).toBe(0);
    sim.seek(1e9);
    expect(sim.time).toBeCloseTo(sim.duration, 6);

    // continuous playback from the start at 4×: smooth, monotonic motion
    sim.seek(0);
    sim.setRate(4);
    sim.play();
    let prev = sim.tick(0)!;
    let maxStep = 0;
    let maxSteerStep = 0;
    for (let i = 0; i < 600; i++) {
      const f = sim.tick(1 / 60)!;
      expect(f.s).toBeGreaterThanOrEqual(prev.s);
      maxStep = Math.max(maxStep, Math.hypot(f.twin.x - prev.twin.x, f.twin.z - prev.twin.z));
      maxSteerStep = Math.max(maxSteerStep, Math.abs(f.twin.steeringWheel - prev.twin.steeringWheel));
      prev = f;
    }
    expect(sim.time).toBeCloseTo(40, 3); // 10 s wall at 4×
    expect(maxStep).toBeLessThan(((60 / 3.6) * 4) / 60 + 0.05); // never jumps further than speed × dt
    expect(maxSteerStep).toBeLessThan(0.03); // eases (τ 0.5 s) instead of jumping the full 10° (0.17 rad)
  });

  it('assimilates each sample: the residual is the innovation at the correction', async () => {
    await sim.load('live-V001');
    const c = sim.corrections;
    expect(c).toHaveLength(6);
    for (const k of c) expect(k.residualKmh).toBeCloseTo(k.measuredKmh - k.predictedKmh, 9);
    expect(c.map((k) => Math.round(k.measuredKmh))).toEqual([40, 50, 50, 50, 60, 60]);
    // constant-speed segments are predicted exactly; steps show up as the residual
    expect(c[0]!.residualKmh).toBeCloseTo(0, 4);
    expect(c[1]!.residualKmh).toBeCloseTo(10, 4);
    expect(c[4]!.residualKmh).toBeCloseTo(10, 4);
    for (const k of c) expect(k.gain).toBeGreaterThan(0.99);
    sim.seek(9 * 2 + 1);
    const row = sim.current()!.sensors.find((s) => s.id === 'speed.model')!;
    expect(row.residual).toBeCloseTo(10, 4);
    expect(row.measured).toBe(50);
  });

  it('polls new samples, then goes STALE and stops dead reckoning when the feed dries up', async () => {
    await sim.load('live-V001');
    sim.play();
    latest = { ts: T0 + 63, signals: vss({ 'Vehicle.Speed': 62, 'Vehicle.Chassis.SteeringWheel.Angle': 5 }) };
    nowMs += 2000;
    await vi.advanceTimersByTimeAsync(2100);
    await flush();
    expect(sim.sampleCount).toBe(8);
    expect(sim.corrections).toHaveLength(7);
    expect(sim.status).toBe('live');
    const f = sane(sim.tick(0.016));
    expect(f.t).toBeCloseTo(sim.duration, 6);

    // no new samples for a minute: STALE, NET tell-tale, and the car stops extrapolating after 30 s
    nowMs += 60_000;
    await vi.advanceTimersByTimeAsync(60_000);
    const stale = sim.tick(0.016)!;
    expect(stale.sensors.find((s) => s.id === 'link')!.health).toBe('STALE');
    expect(stale.sensors.find((s) => s.id === 'ws.fl')!.health).toBe('STALE');
    expect(stale.tellTales.NET).toBe('YELLOW');
    nowMs += 10_000;
    const later = sim.tick(0.016)!;
    expect(later.s).toBeCloseTo(stale.s, 6);
  });

  it('what-if faults perturb the live channels and the diagnostics react', async () => {
    await sim.load('live-V001');
    sim.inject({ id: 'f1', target: 'ws.fl', kind: 'bias', atS: 20, params: { value: -10 } });
    expect(sim.faults.map((f) => f.id)).toEqual(['f1']);
    sim.seek(sim.duration);
    const r = sim.current()!.sensors.find((s) => s.id === 'ws.fl')!;
    expect(r.health).toBe('ALARM');
    expect(r.diagnosis).toBe('SENSOR');
    expect(sim.current()!.tellTales.ABS).toBe('YELLOW');
    expect(sim.events.some((e) => e.kind === 'rule' && e.id === 'ws.fl' && e.to === 'ALARM')).toBe(true);
    sim.seek(10); // before the onset the replay is clean
    expect(sim.current()!.sensors.find((s) => s.id === 'ws.fl')!.health).toBe('NORMAL');
    sim.clearFaults();
    sim.seek(sim.duration);
    expect(sim.current()!.sensors.find((s) => s.id === 'ws.fl')!.health).toBe('NORMAL');
  });

  it('trims the buffer at its cap without moving the car', async () => {
    sim.dispose();
    sim = createLiveSim('V001', { clock: () => nowMs, visibility: null, maxSamples: 5 });
    await sim.load('live-V001');
    expect(sim.sampleCount).toBe(4); // 7 fetched → over the cap → oldest trimmed to 90 %
    const t0 = sim.originEpochS!;
    const push = async (ts: number) => {
      latest = { ts, signals: vss({ 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 5 }) };
      nowMs = (ts + 1) * 1000;
      await vi.advanceTimersByTimeAsync(2100);
      await flush();
    };
    await push(T0 + 63);
    expect(sim.sampleCount).toBe(5);
    const ref = T0 + 63 - t0;
    sim.seek(ref);
    const before = sim.current()!;
    await push(T0 + 72); // 6 > 5 → trim again
    expect(sim.sampleCount).toBe(4);
    sim.seek(ref);
    const after = sim.current()!;
    expect(after.s).toBeCloseTo(before.s, 6);
    expect(after.twin.wheelSpin[0]).toBeCloseTo(before.twin.wheelSpin[0], 6);
    expect(after.twin.x).toBeCloseTo(before.twin.x, 4);
  });

  it('dispose stops polling', async () => {
    await sim.load('live-V001');
    await vi.advanceTimersByTimeAsync(100);
    sim.dispose();
    const n = fetchMock.mock.calls.length;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(fetchMock.mock.calls.length).toBe(n);
  });
});
