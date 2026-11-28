import { describe, expect, it } from 'vitest';
import type { FaultKind, FaultSpec } from '@/core/contracts';
import { F } from '@/core/history';
import { SENSOR_IDS } from '@/core/sensors';
import { frameAtT, framesBetween, reading, run } from './helpers';

const city = (faults: FaultSpec[] = []) => run({ scenarioId: 'city-breakers', seed: 1, faults });

describe('fault kinds', () => {
  // [kind, target, params, onset] — the lamp fault needs a window with braking (stop #2 ≈ 170–186 s).
  const kinds: [FaultKind, string, FaultSpec['params']?, number?][] = [
    ['zero', 'ws.fr'],
    ['stuck', 'gnss'],
    ['dropout', 'tpms.rl'],
    ['spike', 'motor'],
    ['bias', 'imu.gz'],
    ['drift', 'sas'],
    ['noiseBurst', 'imu'],
    ['nan', 'brake'],
    ['defaultValue', 'bms.mod5'],
    ['dirStuck', 'ws.rr', { dir: 'rev' }],
    ['open', 'lamp.brake_r', undefined, 160],
    ['latency', 'ws.rl', { ms: 400 }],
    ['offline', 'bms.pack'],
  ];
  for (const [kind, target, params, onset = 100] of kinds) {
    it(`${kind} on ${target} changes only that channel's measurement`, { timeout: 30_000 }, () => {
      const base = city();
      const r = city([{ id: `k-${kind}`, target, kind, atS: onset, durationS: 30, params }]);
      const k = SENSOR_IDS.indexOf(target);
      const h0 = base.history;
      const h1 = r.history;
      let changed = 0;
      for (let i = Math.floor(onset * h0.hz); i < Math.floor((onset + 30) * h0.hz); i++) {
        const a = h0.f32[(F.sensors + 3 * k) * h0.n + i]!;
        const b = h1.f32[(F.sensors + 3 * k) * h1.n + i]!;
        if (!(a === b || (Number.isNaN(a) && Number.isNaN(b)))) changed++;
      }
      expect(changed).toBeGreaterThan(0);
      // Untouched channels keep identical measurements (independent noise streams).
      const other = SENSOR_IDS.indexOf(target === 'gnss' ? 'sas' : 'gnss');
      for (let i = 0; i < h0.n; i += 7) {
        const a = h0.f32[(F.sensors + 3 * other) * h0.n + i]!;
        expect(h1.f32[(F.sensors + 3 * other) * h1.n + i]!).toBe(a);
      }
      expect(r.history.events.some((e) => e.kind === 'fault' && e.id === `k-${kind}` && e.to === 'ACTIVE')).toBe(true);
    });
  }
});

describe('diagnosis, tell-tales and the physical / twin split', () => {
  it('brake-lamp L open circuit: solid left lamp dark, ghost lit, LAMP amber (PROCESS: lamp outage)', { timeout: 30_000 }, () => {
    const r = city([{ id: 'lamp', target: 'lamp.brake_l', kind: 'open', atS: 150 }]);
    const braking = framesBetween(r, 150, r.history.durationS).filter((f) => f.twin.lamps.brake && f.t > 152);
    expect(braking.length).toBeGreaterThan(20);
    const f = braking[braking.length - 1]!;
    expect(f.physical.lamps.brakeL).toBe(false);
    expect(f.physical.lamps.brakeR).toBe(true);
    expect(f.physical.lamps.brake).toBe(true);
    expect(f.twin.lamps.brakeL).toBe(true);
    const lamp = reading(f, 'lamp.brake_l');
    expect(lamp.health).toBe('ALARM');
    expect(lamp.diagnosis).toBe('PROCESS');
    expect(lamp.virtual).toBe(false); // a real outage is not papered over by a virtual sensor
    expect(f.tellTales.LAMP).toBe('YELLOW');
  });

  it('brake-pressure fault: BRK red; the twin recommends hazards at once, the driver 2 s later', { timeout: 30_000 }, () => {
    const r = city([{ id: 'brk', target: 'brake', kind: 'bias', atS: 110, durationS: 10, params: { value: 30 } }]);
    const alarm = r.history.events.find((e) => e.id === 'brake' && e.to === 'ALARM')!;
    expect(alarm).toBeDefined();
    expect(alarm.t - 110).toBeLessThan(1);
    const f0 = frameAtT(r, alarm.t + 0.5);
    expect(f0.tellTales.BRK).toBe('RED');
    expect(f0.twin.lamps.hazard).toBe(true);
    expect(f0.physical.lamps.hazard).toBe(false);
    expect(frameAtT(r, alarm.t + 2.2).physical.lamps.hazard).toBe(true);
    expect(reading(f0, 'brake').diagnosis).toBe('SENSOR');
  });

  it('wheel-speed RL direction bit stuck "forward" while reversing: solid RL spins forward', { timeout: 30_000 }, () => {
    const r = run({ scenarioId: 'park-reverse', seed: 1, faults: [{ id: 'dir', target: 'ws.rl', kind: 'dirStuck', atS: 0, params: { dir: 'fwd' } }] });
    const rev = framesBetween(r, 0, r.history.durationS).filter((f) => f.gear === 'R' && f.speedKmh < -3);
    const a = rev[0]!;
    const b = rev[rev.length - 1]!;
    expect(b.physical.wheelSpin[2]).toBeGreaterThan(a.physical.wheelSpin[2] + 20); // forward
    expect(b.twin.wheelSpin[2]).toBeLessThan(a.twin.wheelSpin[2] - 20); // backward (truth)
    const ws = reading(b, 'ws.rl');
    expect(ws.health).toBe('ALARM');
    expect(ws.diagnosis).toBe('SENSOR');
    expect(b.tellTales.ABS).toBe('YELLOW');
  });

  it('TPMS reads 0 (default value): TPMS amber, SENSOR (rolling radius says the tyre is fine)', { timeout: 30_000 }, () => {
    const r = city([{ id: 'tp', target: 'tpms.fl', kind: 'defaultValue', atS: 60, params: { value: 0 } }]);
    const f = frameAtT(r, 70);
    const tp = reading(f, 'tpms.fl');
    expect(tp.health).toBe('ALARM');
    expect(tp.diagnosis).toBe('SENSOR');
    expect(tp.virtual).toBe(true);
    expect(tp.twin!).toBeGreaterThan(200);
    expect(f.tellTales.TPMS).toBe('YELLOW');
  });

  it('pack-current Hall offset +3 A: HV amber from the power balance', { timeout: 30_000 }, () => {
    const r = city([{ id: 'hall', target: 'bms.pack', kind: 'bias', atS: 60, params: { value: 3 } }]);
    const alarm = r.history.events.find((e) => e.id === 'bms.pack' && e.to === 'ALARM')!;
    expect(alarm).toBeDefined();
    expect(alarm.t - 60).toBeLessThan(15);
    expect(frameAtT(r, alarm.t + 1).tellTales.HV).toBe('YELLOW');
  });

  it('module-5 temperature goes NaN: STALE, virtual thermal-model value, BTEMP amber', { timeout: 30_000 }, () => {
    const r = city([{ id: 't5', target: 'bms.mod5', kind: 'nan', atS: 50, durationS: 30 }]);
    const f = frameAtT(r, 70);
    const m5 = reading(f, 'bms.mod5');
    expect(m5.measured).toBeNull();
    expect(m5.health).toBe('STALE');
    expect(m5.virtual).toBe(true);
    expect(m5.twin!).toBeGreaterThan(25);
    expect(f.tellTales.BTEMP).toBe('YELLOW');
    expect(r.history.events.some((e) => e.kind === 'gap' && e.id === 'bms.mod5')).toBe(true);
    expect(reading(frameAtT(r, 95), 'bms.mod5').health).toBe('NORMAL');
  });

  it('IMU stuck: the solid body stops pitching while the twin keeps responding', { timeout: 30_000 }, () => {
    const r = city([{ id: 'imu', target: 'imu', kind: 'stuck', atS: 60, durationS: 40 }]);
    const fr = framesBetween(r, 61, 99);
    const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
    expect(spread(fr.map((f) => f.physical.pitch))).toBeLessThan(0.002);
    expect(spread(fr.map((f) => f.twin.pitch))).toBeGreaterThan(0.03); // hump + breaker in this window
  });
});
