import { describe, expect, it } from 'vitest';
import {
  DIAGNOSTIC_IDS,
  evaluateChecks,
  lateralFromSteering,
  runDiagnostics,
  summarizeDiagnostics,
  withFreshness,
  type DiagnosticRow,
} from '@/core/live/diagnostics';
import { G, TRAVEL_TO_M, vssToSample } from '@/data/live/mapper';
import { latG, series, simPayload, vss, vssLegacy } from './liveFixtures';

const T0 = 1_795_870_000;
const row = (rows: DiagnosticRow[], id: string) => {
  const r = rows.find((x) => x.id === id);
  if (!r) throw new Error(`no row ${id}`);
  return r;
};
/** Diagnostics evaluated right after the last sample (fresh data). */
const diag = (samples: ReturnType<typeof series>) => runDiagnostics(samples, { now: samples[samples.length - 1]!.t + 2 });

describe('VSS mapper units', () => {
  it('converts lateral g → m/s² and travel cm → m, keeps the rest', () => {
    const s = vssToSample(vss({ 'Vehicle.Acceleration.Lateral': 0.1, 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Suspension.Travel': 2.5 }), T0);
    expect(s.accelLat).toBeCloseTo(0.1 * G, 6);
    expect(s.travelM[0]).toBeCloseTo(2.5 * TRAVEL_TO_M, 9);
    expect(s.speedKmh).toBe(54);
    expect(s.brake).toBe(false);
    expect(s.lowBeam).toBe(true);
    expect(s.soc).toBe(0.8);
  });

  it('the fixture geometry matches the steady-state check (lateral g × g = v²κ)', () => {
    const s = vssToSample(vss({ 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 12 }), T0);
    expect(s.accelLat!).toBeCloseTo(lateralFromSteering(60, 12), 2);
  });

  it('maps a SIM-shaped payload (no position / windows) and an 8-signal legacy row', () => {
    const p = simPayload('SIM-003', T0);
    const s = vssToSample(p.vss, p.ts);
    expect(s.speedKmh).toBe(54);
    const legacy = vssToSample(vssLegacy(), T0);
    expect(legacy.steeringDeg).toBeNull();
    expect(legacy.wheelKmh).toEqual([null, null, null, null]);
    expect(legacy.soc).toBe(0.8);
  });
});

describe('live diagnostics', () => {
  it('a healthy cruising history is NORMAL on every row', () => {
    const rows = diag(series(T0, 8, 9));
    expect(rows.map((r) => r.id)).toEqual([...DIAGNOSTIC_IDS]);
    for (const r of rows) expect([r.id, r.health]).toEqual([r.id, 'NORMAL']);
    expect(summarizeDiagnostics(rows).worst).toBe('NORMAL');
    for (const r of rows) expect(r.explanation.length).toBeGreaterThan(5);
  });

  it('flags SoC = 0 while driving as an immediate SENSOR alarm (the V### fleet defect)', () => {
    const rows = diag(series(T0, 1, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0 })));
    const soc = row(rows, 'bms.soc');
    expect(soc.health).toBe('ALARM');
    expect(soc.diagnosis).toBe('SENSOR');
    expect(soc.code).toBe('soc_zero_moving');
    expect(soc.explanation).toMatch(/0 %.*drives at 54 km\/h/);
    // parked at 0 % is merely empty, not implausible
    const parked = diag(series(T0, 2, 9, () => vss({ 'Vehicle.Speed': 0, 'Vehicle.Powertrain.ElectricMotor.Power': 0, 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0 })));
    expect(row(parked, 'bms.soc').health).toBe('NORMAL');
    // out of range
    const over = diag(series(T0, 1, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 1.07 })));
    expect(row(over, 'bms.soc')).toMatchObject({ health: 'ALARM', code: 'soc_out_of_range', diagnosis: 'SENSOR' });
    // the summary can mute a known issue
    const known = diag(series(T0, 1, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': 0 })));
    expect(summarizeDiagnostics(known).worst).toBe('ALARM');
    expect(summarizeDiagnostics(known, new Set(['soc_zero_moving'])).worst).toBe('NORMAL');
  });

  it('isolates a single wheel-speed sensor with persistence and hysteresis', () => {
    const low = (i: number) => (i >= 3 && i <= 5 ? vss({ 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed': 48 }) : vss());
    const samples = series(T0, 9, 9, low);
    expect(row(diag(samples.slice(0, 4)), 'ws.fl')).toMatchObject({ health: 'PENDING', persist: { count: 1, of: 2 } });
    const alarm = diag(samples.slice(0, 5));
    expect(row(alarm, 'ws.fl')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR', code: 'wheel_outlier' });
    expect(row(alarm, 'ws.fl').residual!).toBeCloseTo(48 - 54, 0);
    expect(row(alarm, 'ws.fl').virtual).toBe(true);
    for (const id of ['ws.fr', 'ws.rl', 'ws.rr', 'veh.speed']) expect(row(alarm, id).health).toBe('NORMAL');
    // back in tolerance → clears
    expect(row(diag(samples), 'ws.fl').health).toBe('NORMAL');
    // hysteresis: 3.5 km/h low (between clear 0.75·tol and tol) holds the alarm
    const hold = series(T0, 4, 9, (i) => vss({ 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed': i < 2 ? 48 : 51.9 }));
    const held = row(diag(hold), 'ws.fl');
    expect(held.health).toBe('ALARM');
    expect(held.explanation).toMatch(/^Holding/);
  });

  it('blames the speed signal when all four wheels agree against it', () => {
    const rows = diag(series(T0, 3, 9, () => ({ ...vss(), 'Vehicle.Speed': 64 })));
    expect(row(rows, 'veh.speed')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR' });
    for (const id of ['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr']) expect(row(rows, id).health).toBe('NORMAL');
  });

  it('coolant: negative flow alarms immediately; zero flow is AMBIGUOUS, or PROCESS when the pack warms', () => {
    const neg = diag(series(T0, 1, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': -0.16 })));
    expect(row(neg, 'cool.flow')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR', code: 'flow_negative' });
    const zero = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': 0 })));
    expect(row(zero, 'cool.flow')).toMatchObject({ health: 'ALARM', diagnosis: 'AMBIGUOUS', code: 'flow_zero' });
    const warming = diag(
      series(T0, 3, 30, (i) =>
        vss({ 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': 0, 'Vehicle.Powertrain.TractionBattery.Temperature.Average': 30 + 0.5 * i }),
      ),
    );
    expect(row(warming, 'cool.flow')).toMatchObject({ health: 'ALARM', diagnosis: 'PROCESS' });
    const low = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': 2.5 })));
    expect(row(low, 'cool.flow')).toMatchObject({ health: 'ALARM', code: 'flow_low' });
    const idle = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate': 0, 'Vehicle.Powertrain.TractionBattery.Cooling.PumpDuty': 0.1 })));
    expect(row(idle, 'cool.flow').health).toBe('NORMAL');
  });

  it('brake lamp vs deceleration (stop lamp required above 1.3 m/s²)', () => {
    const braking = (i: number) =>
      vss({ 'Vehicle.Speed': 60 - 7 * i, 'Vehicle.Acceleration.Longitudinal': i ? -2 : 0, 'Vehicle.Body.Lights.Brake.IsActive': 0 });
    const rows = diag(series(T0, 3, 1, braking));
    expect(row(rows, 'lamp.brake')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR', code: 'lamp_off_decel', measured: 0, twin: 1 });
    const lit = diag(series(T0, 3, 1, (i) => ({ ...braking(i), 'Vehicle.Body.Lights.Brake.IsActive': 1 })));
    expect(row(lit, 'lamp.brake').health).toBe('NORMAL');
    const dragging = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Acceleration.Longitudinal': 0.83, 'Vehicle.Body.Lights.Brake.IsActive': 1 })));
    expect(row(dragging, 'lamp.brake')).toMatchObject({ health: 'ALARM', code: 'lamp_on_accel' });
    // the producer's own braking pattern (lamp on at −0.83 m/s²) is consistent
    const sim = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Acceleration.Longitudinal': -0.833, 'Vehicle.Body.Lights.Brake.IsActive': 1 })));
    expect(row(sim, 'lamp.brake').health).toBe('NORMAL');
  });

  it('suspension roll must lean to the outside of the turn', () => {
    const turning = { 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 15 };
    const ok = diag(series(T0, 3, 9, () => vss(turning)));
    expect(row(ok, 'rh.roll').health).toBe('NORMAL');
    expect(row(ok, 'sas').health).toBe('NORMAL');
    expect(row(ok, 'rh.roll').measured!).toBeLessThan(0); // left turn: right side compressed
    // travel sensors swapped left/right → the body appears to lean into the turn
    const travel = (row: 1 | 2, side: 'Left' | 'Right') => `Vehicle.Chassis.Axle.Row${row}.Wheel.${side}.Suspension.Travel`;
    const swapped = () => {
      const v = vss(turning);
      return {
        ...v,
        [travel(1, 'Left')]: v[travel(1, 'Right')]!,
        [travel(1, 'Right')]: v[travel(1, 'Left')]!,
        [travel(2, 'Left')]: v[travel(2, 'Right')]!,
        [travel(2, 'Right')]: v[travel(2, 'Left')]!,
      };
    };
    const bad = diag(series(T0, 3, 9, swapped));
    expect(row(bad, 'rh.roll')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR', code: 'roll_inverted' });
  });

  it('steering vs lateral acceleration (v²·κ): sign fault vs understeer', () => {
    const base = { 'Vehicle.Speed': 60, 'Vehicle.Chassis.SteeringWheel.Angle': 15 };
    const expected = latG(60, 15);
    const flipped = diag(series(T0, 3, 9, () => vss({ ...base, 'Vehicle.Acceleration.Lateral': -expected })));
    expect(row(flipped, 'sas')).toMatchObject({ health: 'ALARM', diagnosis: 'SENSOR', code: 'steer_sign' });
    const under = diag(series(T0, 3, 9, () => vss({ ...base, 'Vehicle.Acceleration.Lateral': expected * 0.3 })));
    expect(row(under, 'sas')).toMatchObject({ health: 'ALARM', diagnosis: 'PROCESS', code: 'understeer' });
    const slow = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Speed': 10, 'Vehicle.Chassis.SteeringWheel.Angle': 200, 'Vehicle.Acceleration.Lateral': 0 })));
    expect(row(slow, 'sas').health).toBe('NORMAL');
  });

  it('battery temperature: implausible jumps and out-of-range readings are SENSOR', () => {
    const jump = diag(series(T0, 3, 9, (i) => vss({ 'Vehicle.Powertrain.TractionBattery.Temperature.Average': i === 2 ? 40 : 30 })));
    expect(row(jump, 'bms.pack')).toMatchObject({ health: 'PENDING', code: 'temp_rate', diagnosis: 'SENSOR', persist: { count: 1, of: 2 } });
    const hot = diag(series(T0, 1, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Temperature.Average': 95 })));
    expect(row(hot, 'bms.pack')).toMatchObject({ health: 'ALARM', code: 'temp_range' });
    const loaded = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Powertrain.TractionBattery.Temperature.Average': 56 })));
    expect(row(loaded, 'bms.pack')).toMatchObject({ health: 'ALARM', diagnosis: 'PROCESS', code: 'temp_high' });
    const slowDrift = diag(series(T0, 6, 9, (i) => vss({ 'Vehicle.Powertrain.TractionBattery.Temperature.Average': 30 + 0.1 * i })));
    expect(row(slowDrift, 'bms.pack').health).toBe('NORMAL');
  });

  it('gear vs speed', () => {
    const rev = diag(series(T0, 2, 9, () => vss({ 'Vehicle.Powertrain.Transmission.CurrentGear': -1 })));
    expect(row(rev, 'gear')).toMatchObject({ health: 'ALARM', code: 'gear_reverse_fast' });
    const park = diag(series(T0, 2, 9, () => vss({ 'Vehicle.Powertrain.Transmission.CurrentGear': 126 })));
    expect(row(park, 'gear')).toMatchObject({ health: 'ALARM', code: 'gear_park_moving' });
    expect(row(diag(series(T0, 2, 9)), 'gear').health).toBe('NORMAL'); // the fleet's constant gear 3
  });

  it('staleness: old data turns NORMAL rows STALE, alarms stay ALARM', () => {
    const samples = series(T0, 4, 9, (i) => vss({ 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current': i === 3 ? 0 : 0.8 }));
    const last = samples[samples.length - 1]!.t;
    const fresh = runDiagnostics(samples, { now: last + 5 });
    expect(row(fresh, 'link')).toMatchObject({ health: 'NORMAL', twin: 9 });
    const stale = runDiagnostics(samples, { now: last + 45 });
    expect(row(stale, 'link')).toMatchObject({ health: 'STALE', code: 'stale' });
    expect(row(stale, 'link').measured).toBeCloseTo(45, 6);
    expect(row(stale, 'ws.fl').health).toBe('STALE');
    expect(row(stale, 'bms.soc').health).toBe('ALARM');
    expect(summarizeDiagnostics(stale, new Set(['soc_zero_moving'])).worst).toBe('STALE');
    // withFreshness never mutates the cached evaluation
    const ev = evaluateChecks(samples);
    withFreshness(ev, last + 45);
    expect(ev.rows.find((r) => r.id === 'ws.fl')!.health).toBe('NORMAL');
    // no samples at all
    const none = runDiagnostics([], { now: T0 });
    expect(none.every((r) => r.health === 'NO_DATA')).toBe(true);
    expect(summarizeDiagnostics(none).worst).toBe('NO_DATA');
  });

  it('legacy 8-signal rows hold the state of checks that need missing signals', () => {
    const mixed = [...series(T0, 3, 9, () => vssLegacy()), ...series(T0 + 27, 2, 9)];
    const rows = diag(mixed);
    expect(rows.every((r) => r.health === 'NORMAL')).toBe(true);
    const onlyLegacy = diag(series(T0, 3, 9, () => vssLegacy()));
    expect(row(onlyLegacy, 'sas').health).toBe('NO_DATA');
    expect(row(onlyLegacy, 'bms.soc').health).toBe('NORMAL');
    // unsorted input with duplicates is normalised
    const shuffled = [...series(T0, 5, 9)].reverse();
    shuffled.push(shuffled[0]!);
    expect(diag(shuffled).every((r) => r.health === 'NORMAL')).toBe(true);
  });
});
