import { describe, expect, it } from 'vitest';
import type { FaultKind, FaultSpec, TwinFrame } from '@/core/contracts';
import { TELL_TALES } from '@/core/contracts';
import { F, frameAt } from '@/core/history';
import { HARD_BRAKE_STOP_S } from '@/core/scenarios';
import { EXPOSED_SENSORS, faultHits, SENSOR_IDS, USS_IDS, USS_MAX_RANGE } from '@/core/sensors';
import { buildScenario } from '@/core/scenarios';
import { simulateTruth } from '@/core/vehicle';
import { frameAtT, framesBetween, reading, run } from './helpers';
import { LEGACY_SENSOR_IDS } from './legacy';

const DEG = 180 / Math.PI;
const NEW_IDS = SENSOR_IDS.filter((id) => !(LEGACY_SENSOR_IDS as readonly string[]).includes(id));
const firstAlarm = (r: ReturnType<typeof run>, id: string) => r.history.events.find((e) => e.kind === 'rule' && e.id === id && e.to === 'ALARM');
const alarmsOf = (r: ReturnType<typeof run>) => r.history.events.filter((e) => e.to === 'ALARM');
const lampsOn = (f: TwinFrame) => TELL_TALES.filter((id) => f.tellTales[id] !== 'OFF');

describe('expanded sensor suite: channels', () => {
  it('exposes 26 new channels after the original 19, each with a rule, a plausible range and an anchor-able id', () => {
    expect(SENSOR_IDS.slice(0, 19)).toEqual([...LEGACY_SENSOR_IDS]);
    expect(NEW_IDS).toHaveLength(26);
    for (const d of EXPOSED_SENSORS.slice(19)) {
      expect(d.rule, d.id).toBeDefined();
      expect(d.plaus, d.id).toBeDefined();
    }
    expect(NEW_IDS).toEqual(expect.arrayContaining([...USS_IDS, 'rh.fl', 'pedal.acc', 'pedal.brk', 'motor.temp', 'inv.temp', 'cool.tin', 'cool.flow', 'cool.pump', 'bms.vmin', 'bms.vmax', 'hv.iso', 'camera.fc', 'radar.tgt', 'amb.temp', 'lv.batt']));
  });

  it('a group fault on the motor-speed resolver never hits the stator thermistor', () => {
    expect(faultHits('motor', 'motor')).toBe(true);
    expect(faultHits('motor', 'motor.temp')).toBe(false);
    expect(faultHits('motor.temp', 'motor.temp')).toBe(true);
    expect(faultHits('imu', 'imu.ay')).toBe(true);
    expect(faultHits('uss', 'uss.r2')).toBe(true);
    expect(faultHits('*', 'motor.temp')).toBe(true);
  });

  it('every new channel takes every generic fault kind (stuck, bias, drift, dropout, nan, spike, zero, defaultValue)', { timeout: 120_000 }, () => {
    // hard-brake 50–95 s: launch, cruise, the firm stop in front of the soft target, hold, reverse
    const base = run({ scenarioId: 'hard-brake', seed: 1 });
    const h0 = base.history;
    const kinds: FaultKind[] = ['stuck', 'bias', 'drift', 'dropout', 'nan', 'spike', 'zero', 'defaultValue'];
    for (const kind of kinds) {
      const faults: FaultSpec[] = NEW_IDS.map((id) => {
        const d = EXPOSED_SENSORS.find((x) => x.id === id)!;
        // a stuck value that differs from everything the channel reads in this window; a default of −1 / 999
        const params: FaultSpec['params'] =
          kind === 'stuck' ? { value: d.plaus![0] + 0.37 * (d.plaus![1] - d.plaus![0]) } : kind === 'defaultValue' ? { value: -7 } : undefined;
        return { id: `${kind}-${id}`, target: id, kind, atS: 50, durationS: 45, params };
      });
      const r = run({ scenarioId: 'hard-brake', seed: 1, faults });
      const h1 = r.history;
      for (const id of NEW_IDS) {
        const k = SENSOR_IDS.indexOf(id);
        let changed = 0;
        for (let i = Math.floor(50 * h0.hz) + 2; i < Math.floor(95 * h0.hz); i++) {
          const a = h0.f32[(F.sensors + 3 * k) * h0.n + i]!;
          const b = h1.f32[(F.sensors + 3 * k) * h1.n + i]!;
          if (!(a === b || (Number.isNaN(a) && Number.isNaN(b)))) changed++;
        }
        expect(changed, `${kind} on ${id}`).toBeGreaterThan(0);
      }
      // the original channels are untouched by faults on the new ones
      for (const id of LEGACY_SENSOR_IDS) {
        const k = SENSOR_IDS.indexOf(id);
        for (let i = 0; i < h0.n; i += 13) expect(h1.f32[(F.sensors + 3 * k) * h1.n + i], `${kind}: ${id}`).toBe(h0.f32[(F.sensors + 3 * k) * h0.n + i]);
      }
    }
  });
});

describe('hard-brake: a firm 0.6 g stop', () => {
  const r = run({ scenarioId: 'hard-brake', seed: 1 });
  const truth = simulateTruth(buildScenario('hard-brake', 1));

  it('drives a straight lane at 60 km/h, then brakes at ≈ 6 m/s² to a halt short of the soft target', () => {
    let vMax = 0;
    let aMin = 0;
    for (let k = 0; k < truth.n; k++) {
      vMax = Math.max(vMax, truth.v[k]!);
      if (truth.s[k]! > 300) aMin = Math.min(aMin, truth.ax[k]!);
    }
    expect(vMax * 3.6).toBeGreaterThan(58);
    expect(vMax * 3.6).toBeLessThan(62.5);
    expect(aMin).toBeLessThan(-5.7);
    expect(aMin).toBeGreaterThan(-7.5);
    const halt = framesBetween(r, 0, r.history.durationS).find((f) => f.s > HARD_BRAKE_STOP_S - 5 && f.mode === 'STOPPED')!;
    expect(halt).toBeDefined();
    expect(Math.abs(halt.s - HARD_BRAKE_STOP_S)).toBeLessThan(1);
  });

  it('dives the body by more than 1° (truth, and both rendered poses)', () => {
    let truthPeak = 0;
    for (let k = 0; k < truth.n; k++) if (truth.s[k]! > 300) truthPeak = Math.max(truthPeak, truth.pitch[k]!);
    expect(truthPeak * DEG).toBeGreaterThanOrEqual(1.0);
    const fr = framesBetween(r, 60, 75);
    expect(Math.max(...fr.map((f) => f.physical.pitch)) * DEG).toBeGreaterThanOrEqual(1.0);
    expect(Math.max(...fr.map((f) => f.twin.pitch)) * DEG).toBeGreaterThanOrEqual(1.0);
  });

  it('ranges the soft target with the front ultrasonics (≈ 2 m) and counts it on the radar; no alarms', () => {
    const halt = framesBetween(r, 0, r.history.durationS).find((f) => f.s > HARD_BRAKE_STOP_S - 5 && f.mode === 'STOPPED')!;
    const at = frameAtT(r, halt.t + 1);
    for (const id of ['uss.f1', 'uss.f2', 'uss.f3', 'uss.f4']) {
      const u = reading(at, id);
      expect(u.measured!, id).toBeGreaterThan(1.6);
      expect(u.measured!, id).toBeLessThan(2.6);
      expect(Math.abs(u.residual ?? 9), id).toBeLessThan(0.2);
    }
    for (const id of ['uss.r1', 'uss.r2', 'uss.r3', 'uss.r4']) expect(reading(at, id).measured!).toBeGreaterThan(USS_MAX_RANGE - 0.06); // nothing behind
    expect(reading(at, 'radar.tgt').twin!).toBeGreaterThanOrEqual(1);
    expect(alarmsOf(r)).toEqual([]);
  });
});

describe('imu-stuck-hard-brake: the IMU freezes in the firm stop', () => {
  const r = run({ scenarioId: 'imu-stuck-hard-brake', seed: 1 });
  const fault = r.scriptedFaults[0]!;

  it('is scripted on the whole IMU once the brake line passes 30 bar', () => {
    expect(fault).toMatchObject({ target: 'imu', kind: 'stuck', durationS: 10 });
    expect(frameAtT(r, fault.atS + 0.02).brakeBar).toBeGreaterThan(28);
  });

  it('alarms within 0.4 s, SENSOR, virtual, ESC amber — the gap gentle braking never closed', () => {
    const al = firstAlarm(r, 'imu')!;
    expect(al).toBeDefined();
    expect(al.t - fault.atS).toBeGreaterThan(0);
    expect(al.t - fault.atS).toBeLessThanOrEqual(0.4);
    const f = frameAtT(r, al.t + 0.3);
    const imu = reading(f, 'imu');
    expect(imu.diagnosis).toBe('SENSOR');
    expect(imu.virtual).toBe(true);
    expect(f.tellTales.ESC).toBe('YELLOW');
    expect(f.tellTales.BRK).toBe('OFF');
    // one alarm for the whole fault (no toggling as the residual passes through zero), nothing else alarms
    expect(alarmsOf(r).map((e) => e.id)).toEqual(['imu']);
  });

  it('the solid body follows the frozen IMU (no rebound) while the twin dives and settles at the halt', () => {
    const fr = framesBetween(r, fault.atS + 0.1, fault.atS + 6);
    expect(Math.max(...fr.map((f) => f.twin.pitch)) * DEG).toBeGreaterThan(1.0);
    const end = fr[fr.length - 1]!;
    expect(end.speedKmh).toBeCloseTo(0, 0);
    expect(Math.abs(end.twin.pitch) * DEG).toBeLessThan(0.3); // the twin: stood still, level
    expect((end.physical.pitch - end.twin.pitch) * DEG).toBeGreaterThan(2); // the solid car: still tipped forward
  });

  it('the same freeze during gentle braking never alarms (the original gap)', () => {
    const g = run({ scenarioId: 'hard-brake', seed: 1, faults: [{ id: 'g', target: 'imu', kind: 'stuck', atS: 24, durationS: 8 }] });
    expect(firstAlarm(g, 'imu')).toBeUndefined();
  });
});

describe('uss-blocked-reverse: a blocked rear parking sensor', () => {
  const r = run({ scenarioId: 'uss-blocked-reverse', seed: 1 });
  const fault = r.scriptedFaults[0]!;

  it('blocks rear sensor 2 (no echo) from the moment R is selected', () => {
    expect(fault).toMatchObject({ target: 'uss.r2', kind: 'stuck' });
    expect(frameAtT(r, fault.atS + 0.1).gear).toBe('R');
  });

  it('is isolated once its neighbours range the back wall: within 1.5 s of both reading < 3.5 m, SENSOR, PARK amber', () => {
    const al = firstAlarm(r, 'uss.r2')!;
    expect(al).toBeDefined();
    const fr = framesBetween(r, fault.atS, r.history.durationS);
    const seen = fr.find((f) => reading(f, 'uss.r1').measured! < 3.5 && reading(f, 'uss.r3').measured! < 3.5)!;
    expect(seen).toBeDefined();
    expect(al.t - seen.t).toBeLessThanOrEqual(1.5);
    const f = frameAtT(r, al.t + 0.5);
    const u = reading(f, 'uss.r2');
    expect(u.measured).toBeCloseTo(USS_MAX_RANGE, 1);
    expect(u.twin!).toBeLessThan(3.5); // what it should read: the wall, from its neighbours
    expect(u.diagnosis).toBe('SENSOR');
    expect(u.virtual).toBe(true);
    expect(f.tellTales.PARK).toBe('YELLOW');
    expect(alarmsOf(r).map((e) => e.id)).toEqual(['uss.r2']);
  });

  it('the neighbours close on the wall at the reversing speed (kinematics) and stop ≈ 1 m short of it', () => {
    const a = frameAtT(r, 75);
    const b = frameAtT(r, 76);
    const closing = reading(a, 'uss.r3').measured! - reading(b, 'uss.r3').measured!;
    const travel = Math.abs(b.s - a.s);
    if (travel > 0.3) expect(Math.abs(closing - travel)).toBeLessThan(0.25);
    const end = frameAtT(r, r.history.durationS - 1);
    expect(reading(end, 'uss.r3').measured!).toBeGreaterThan(0.6);
    expect(reading(end, 'uss.r3').measured!).toBeLessThan(1.2);
  });
});

describe('coolant-flow-sensor: an impossible flow reading', () => {
  const r = run({ scenarioId: 'coolant-flow-sensor', seed: 1 });
  const fault = r.scriptedFaults[0]!;

  it('reads negative while the pump runs near full duty; ALARM within 0.5 s, SENSOR, B° amber', () => {
    const al = firstAlarm(r, 'cool.flow')!;
    expect(al).toBeDefined();
    // an impossible value is rejected on sight (physical validation): ALARM after 3 samples at 10 Hz
    expect(al.t - fault.atS).toBeLessThanOrEqual(0.5);
    const f = frameAtT(r, al.t + 1);
    const flow = reading(f, 'cool.flow');
    expect(flow.quality).toBe('implausible');
    expect(flow.measured).toBeNull();
    expect(flow.raw!).toBeLessThan(0);
    expect(flow.twin!).toBeGreaterThan(10);
    expect(flow.diagnosis).toBe('SENSOR');
    expect(flow.virtual).toBe(true);
    expect(reading(f, 'cool.pump').measured!).toBeGreaterThan(80);
    expect(f.tellTales.BTEMP).toBe('YELLOW');
  });

  it('the modules and the coolant inlet stay normal: only the flow channel alarms', () => {
    expect(alarmsOf(r).map((e) => e.id)).toEqual(['cool.flow']);
    for (const f of framesBetween(r, fault.atS, r.history.durationS).filter((_, i) => i % 50 === 0)) {
      expect(reading(f, 'bms.mod5').health).toBe('NORMAL');
      expect(reading(f, 'cool.tin').health).toBe('NORMAL');
    }
  });
});

describe('ride-height-stuck: a frozen travel sensor before a breaker', () => {
  const r = run({ scenarioId: 'ride-height-stuck', seed: 1 });
  const fault = r.scriptedFaults[0]!;
  const breaker = r.track.features.filter((f) => f.kind === 'breaker')[0]!;

  it('freezes rh.fl 1.5 s before breaker #1 and alarms within 0.4 s of the front axle reaching it', () => {
    expect(fault).toMatchObject({ target: 'rh.fl', kind: 'stuck' });
    const hit = framesBetween(r, fault.atS, fault.atS + 5).find((f) => f.s + 1.25 >= breaker.s)!;
    expect(hit.t - fault.atS).toBeGreaterThan(1.3);
    const al = firstAlarm(r, 'rh.fl')!;
    expect(al).toBeDefined();
    expect(al.t).toBeGreaterThan(hit.t - 0.05);
    expect(al.t - hit.t).toBeLessThanOrEqual(0.4);
  });

  it('SENSOR (the other corners and the IMU respond as the ride model says), SUSP amber, one alarm', () => {
    const al = firstAlarm(r, 'rh.fl')!;
    const f = frameAtT(r, al.t + 0.3);
    const fl = reading(f, 'rh.fl');
    expect(fl.diagnosis).toBe('SENSOR');
    expect(fl.virtual).toBe(true);
    for (const id of ['rh.fr', 'rh.rl', 'rh.rr', 'imu']) expect(reading(f, id).health, id).toBe('NORMAL');
    expect(f.tellTales.SUSP).toBe('YELLOW');
    expect(alarmsOf(r).map((e) => e.id)).toEqual(['rh.fl']);
    expect(lampsOn(f)).toEqual(['SUSP']);
  });
});

describe('the new channels track the vehicle (fault-free city run)', () => {
  const r = run({ scenarioId: 'city-breakers', seed: 1 });

  it('ride height compresses on a breaker, front axle first', () => {
    const b = r.track.features.filter((f) => f.kind === 'breaker')[0]!;
    const fr = framesBetween(r, 0, r.history.durationS).filter((f) => f.s + 1.25 > b.s - 2 && f.s - 1.25 < b.s + b.length + 2);
    const tMin = (id: string) => fr.reduce((best, f) => (reading(f, id).measured! < reading(best, id).measured! ? f : best), fr[0]!).t;
    expect(Math.min(...fr.map((f) => reading(f, 'rh.fl').measured!))).toBeLessThan(-30);
    expect(tMin('rh.rl')).toBeGreaterThan(tMin('rh.fl'));
  });

  it('temperatures warm with use, the pump duty follows the battery, the 12 V rail sits on the DC-DC', () => {
    const a = frameAt(r.history, 5, r.track);
    const b = frameAt(r.history, 250, r.track);
    expect(reading(b, 'inv.temp').measured!).toBeGreaterThan(reading(a, 'inv.temp').measured! + 1);
    expect(reading(b, 'motor.temp').measured!).toBeGreaterThan(reading(a, 'motor.temp').measured! + 1);
    expect(reading(b, 'cool.pump').measured!).toBeGreaterThan(30);
    expect(reading(b, 'cool.flow').measured!).toBeGreaterThan(3);
    expect(reading(b, 'lv.batt').measured!).toBeGreaterThan(13.5);
    expect(reading(b, 'bms.vmax').measured!).toBeGreaterThanOrEqual(reading(b, 'bms.vmin').measured!);
    expect(reading(b, 'camera.fc').measured!).toBeGreaterThan(reading(a, 'camera.fc').measured! + 30 * 240);
  });
});
