import { describe, expect, it } from 'vitest';
import type { SensorReading } from '@/core/contracts';
import { runScenario } from '@/core/engine';
import { formatReading } from '@/core/format';
import { frameAt, QUALITY_CODES, U8_QUALITY } from '@/core/history';
import { runDiagnostics } from '@/core/live/diagnostics';
import { SCENARIOS } from '@/core/scenarios';
import { ALL_SENSORS, EXPOSED_SENSORS, PHYSICAL_LIMITS, SENSOR_IDS } from '@/core/sensors';
import { vssToSample } from '@/data/live/mapper';
import { frameAtT, framesBetween, reading, run } from './helpers';
import { series, vss } from './liveFixtures';

const T0 = 1_795_870_000;
const EPS = 1e-6;

describe('physical limits table', () => {
  it('covers every exposed and internal channel with a sane range', () => {
    for (const d of ALL_SENSORS) {
      expect(d.valid, d.id).toBeDefined();
      expect(d.valid![0], d.id).toBeLessThan(d.valid![1]);
      expect(PHYSICAL_LIMITS[d.id], d.id).toEqual(d.valid);
    }
    expect(PHYSICAL_LIMITS['cool.flow']).toEqual([0, 40]);
    expect(PHYSICAL_LIMITS['cool.tin']).toEqual([-40, 90]);
    expect(PHYSICAL_LIMITS['hv.iso']).toEqual([0, 20000]);
  });
});

describe('every scenario, every frame: no implausible value reaches `measured`', () => {
  for (const sc of SCENARIOS) {
    it(`${sc.id} (seeds 1-3)`, { timeout: 120_000 }, () => {
      for (const seed of [1, 2, 3]) {
        const r = run({ scenarioId: sc.id, seed });
        const h = r.history;
        for (let i = 0; i < h.n; i++) {
          const f = frameAt(h, i / h.hz, r.track);
          for (const s of f.sensors) {
            const [lo, hi] = s.validRange!;
            if (s.measured !== null) {
              expect(s.measured, `${sc.id}:${seed} ${s.id} @${i}`).toBeGreaterThanOrEqual(lo - EPS * Math.max(1, Math.abs(lo)));
              expect(s.measured, `${sc.id}:${seed} ${s.id} @${i}`).toBeLessThanOrEqual(hi + EPS * Math.max(1, Math.abs(hi)));
            }
            if (s.quality === 'implausible') {
              expect(s.measured, `${s.id} @${i}`).toBeNull();
              expect(s.residual, `${s.id} @${i}`).toBeNull();
              expect(s.reason, `${s.id} @${i}`).toBeTruthy();
            }
          }
        }
      }
    });
  }
});

describe('coolant-flow-sensor: the negative reading is rejected', () => {
  const r = run({ scenarioId: 'coolant-flow-sensor', seed: 1 });
  const onset = r.scriptedFaults[0]!.atS;

  it('quality implausible, measured null, raw < 0, ALARM within 0.5 s, SENSOR, virtual', () => {
    const before = reading(frameAtT(r, onset - 1), 'cool.flow');
    expect(before.quality).toBe('ok');
    expect(before.measured).not.toBeNull();
    const f = frameAtT(r, onset + 0.5);
    const flow = reading(f, 'cool.flow');
    expect(flow.quality).toBe('implausible');
    expect(flow.measured).toBeNull();
    expect(flow.residual).toBeNull();
    expect(flow.raw!).toBeLessThan(0);
    expect(flow.health).toBe('ALARM');
    expect(flow.diagnosis).toBe('SENSOR');
    expect(flow.virtual).toBe(true);
    expect(flow.twin!).toBeGreaterThan(5);
    expect(flow.reason).toMatch(/Below the physical minimum of 0 L\/min/);
    // never a negative `measured` in any frame
    for (const fr of framesBetween(r, 0, r.history.durationS).filter((_, i) => i % 7 === 0)) expect(reading(fr, 'cool.flow').measured === null || reading(fr, 'cool.flow').measured! >= 0).toBe(true);
  });

  it('goes PENDING on the first implausible sample', () => {
    const h = r.history;
    let pending = false;
    for (let i = Math.floor(onset * h.hz); i < Math.floor((onset + 0.5) * h.hz); i++) {
      const s = reading(frameAt(h, i / h.hz, r.track), 'cool.flow');
      if (s.quality === 'implausible' && s.health === 'PENDING') pending = true;
    }
    expect(pending).toBe(true);
  });

  it('emits exactly one validation event on entry, with the rejected value and the twin estimate', () => {
    const ev = r.history.events.filter((e) => e.kind === 'validation' && e.id === 'cool.flow');
    expect(ev).toHaveLength(1);
    expect(ev[0]!.severity).toBe('medium');
    expect(ev[0]!.t).toBeGreaterThanOrEqual(onset);
    expect(ev[0]!.t).toBeLessThan(onset + 0.5);
    expect(ev[0]!.message).toMatch(/^Coolant flow reading −\d\.\d L\/min rejected: outside the valid range 0–40 L\/min\. Using the twin estimate \d+\.\d L\/min\.$/);
  });
});

describe('recovery: a transient implausible spell emits one entry and one clear event', () => {
  it('flow bias for 5 s, then valid again', () => {
    const r = runScenario({
      scenarioId: 'city-breakers',
      seed: 1,
      faults: [{ id: 'f', target: 'cool.flow', kind: 'bias', atS: 40, durationS: 5, params: { value: -60 } }],
    });
    const ev = r.history.events.filter((e) => e.kind === 'validation' && e.id === 'cool.flow');
    expect(ev.map((e) => e.message.replace(/−?\d+(\.\d+)?/g, '#'))).toEqual([
      'Coolant flow reading # L/min rejected: outside the valid range #–# L/min. Using the twin estimate # L/min.',
      'Coolant flow readings valid again.',
    ]);
    const mid = reading(frameAt(r.history, 42, r.track), 'cool.flow');
    expect(mid).toMatchObject({ quality: 'implausible', measured: null, health: 'ALARM', diagnosis: 'SENSOR', virtual: true });
    const after = reading(frameAt(r.history, 60, r.track), 'cool.flow');
    expect(after.quality).toBe('ok');
    expect(after.measured).not.toBeNull();
    expect(after.health).toBe('NORMAL');
  });

  it('defaultValue −40 °C and a 0 V cell are handled consistently with the limits', () => {
    const r = runScenario({
      scenarioId: 'city-breakers',
      seed: 1,
      faults: [
        { id: 'a', target: 'amb.temp', kind: 'defaultValue', atS: 30, durationS: 60, params: { value: -41 } },
        { id: 'b', target: 'bms.vmin', kind: 'zero', atS: 30, durationS: 60 },
      ],
    });
    for (const id of ['amb.temp', 'bms.vmin']) {
      const s = reading(frameAt(r.history, 50, r.track), id);
      expect(s, id).toMatchObject({ quality: 'implausible', measured: null, residual: null, diagnosis: 'SENSOR', virtual: true });
    }
  });
});

describe('fault-free scenarios: no false rejects', () => {
  const clean = SCENARIOS.filter((s) => run({ scenarioId: s.id, seed: 1 }).scriptedFaults.length === 0);
  it('has fault-free scenarios to check', () => {
    expect(clean.length).toBeGreaterThanOrEqual(3);
  });
  for (const sc of clean) {
    it(`${sc.id}: zero implausible samples over 10 seeds`, { timeout: 240_000 }, () => {
      for (let seed = 1; seed <= 10; seed++) {
        const h = runScenario({ scenarioId: sc.id, seed, faults: [] }).history;
        const impl = QUALITY_CODES.indexOf('implausible');
        for (let k = 0; k < SENSOR_IDS.length; k++) {
          for (let i = 0; i < h.n; i++) if (h.u8[(U8_QUALITY + k) * h.n + i] === impl) throw new Error(`${sc.id}:${seed} false reject on ${SENSOR_IDS[k]} at frame ${i}`);
        }
      }
    });
  }
});

describe('live data: physical limits', () => {
  const FLOW = 'Vehicle.Powertrain.TractionBattery.Cooling.FlowRate';
  const SOC = 'Vehicle.Powertrain.TractionBattery.StateOfCharge.Current';
  const row = (rows: ReturnType<typeof runDiagnostics>, id: string) => rows.find((x) => x.id === id)!;
  const diag = (samples: ReturnType<typeof series>) => runDiagnostics(samples, { now: samples[samples.length - 1]!.t + 2 });

  it('negative coolant flow is implausible with a reason and is not presented as a value', () => {
    const c = row(diag(series(T0, 1, 9, () => vss({ [FLOW]: -2.8 }))), 'cool.flow');
    expect(c).toMatchObject({ quality: 'implausible', raw: -2.8, measured: null, health: 'ALARM', diagnosis: 'SENSOR', code: 'flow_negative', validRange: [0, 40] });
    expect(c.reason).toBe('Below the physical minimum of 0 L/min');
    expect(c.explanation).toMatch(/rejected/);
    const ok = row(diag(series(T0, 3, 9)), 'cool.flow');
    expect(ok.quality).toBe('ok');
    expect(ok.measured).toBe(8.4);
  });

  it('SoC outside 0..1 (and as a 0..100 value) is implausible', () => {
    for (const v of [1.07, -0.2, 80]) {
      const s = row(diag(series(T0, 1, 9, () => vss({ [SOC]: v }))), 'bms.soc');
      expect(s, String(v)).toMatchObject({ quality: 'implausible', measured: null, health: 'ALARM', code: 'soc_out_of_range' });
      expect(s.reason).toMatch(/physical (minimum|maximum) of 0|100 %/);
    }
    expect(row(diag(series(T0, 3, 9)), 'bms.soc').quality).toBe('ok');
  });

  it('a negative wheel speed is implausible; reversing and regen current are not', () => {
    const w = row(diag(series(T0, 1, 9, () => vss({ 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed': -12 }))), 'ws.fl');
    expect(w).toMatchObject({ quality: 'implausible', raw: -12, measured: null, health: 'ALARM', code: 'wheel_negative' });
    expect(w.reason).toBe('Below the physical minimum of 0 km/h');
    const rev = diag(series(T0, 3, 9, () => vss({ 'Vehicle.Speed': -4, 'Vehicle.Powertrain.Transmission.CurrentGear': -1, 'Vehicle.Chassis.Axle.Row1.Wheel.Left.Speed': -4, 'Vehicle.Chassis.Axle.Row1.Wheel.Right.Speed': -4, 'Vehicle.Chassis.Axle.Row2.Wheel.Left.Speed': -4, 'Vehicle.Chassis.Axle.Row2.Wheel.Right.Speed': -4 })));
    expect(row(rev, 'ws.fl').quality).toBe('ok');
    // negative motor current = regeneration: legitimate
    const regen = vssToSample(vss({ 'Vehicle.Powertrain.ElectricMotor.Current': -40 }), T0);
    expect(regen.implausible).toBeUndefined();
  });

  it('the mapper flags impossible values on the sample but keeps them as reported', () => {
    const s = vssToSample(vss({ [FLOW]: -2.8, [SOC]: 1.5 }), T0);
    expect(s.coolantFlowLpm).toBe(-2.8);
    expect(s.implausible?.map((x) => x.signal).sort()).toEqual(['coolantFlowLpm', 'soc']);
    expect(s.implausible!.every((x) => x.quality === 'implausible' && x.reason.length > 5)).toBe(true);
    expect(vssToSample(vss(), T0).implausible).toBeUndefined();
  });
});

describe('formatReading', () => {
  const base: SensorReading = { id: 'cool.flow', label: 'Coolant flow', group: 'battery', unit: 'L/min', measured: 14, twin: 14, residual: 0, health: 'NORMAL', virtual: false, quality: 'ok', raw: 14, validRange: [0, 40] };

  it('rejects an implausible reading with the reported value and the valid range', () => {
    expect(formatReading({ ...base, measured: null, residual: null, raw: -2.8, quality: 'implausible' })).toEqual({ value: 'Rejected', note: 'Reported −2.8 L/min · valid 0–40 L/min' });
    expect(formatReading({ ...base, id: 'amb.temp', unit: '°C', measured: null, raw: 75, quality: 'implausible', validRange: [-40, 60] })).toEqual({ value: 'Rejected', note: 'Reported 75.0 °C · valid −40 to 60 °C' });
  });

  it('formats a valid reading normally', () => {
    expect(formatReading(base)).toEqual({ value: '14.0 L/min' });
    expect(formatReading({ ...base, id: 'bms.vmin', unit: 'V', measured: 3.456, validRange: [2, 4.5] })).toEqual({ value: '3.46 V' });
    expect(formatReading({ ...base, measured: -0.04, raw: -0.04 })).toEqual({ value: '0.0 L/min' });
  });

  it('handles missing readings and readings without quality fields', () => {
    expect(formatReading({ ...base, measured: null, raw: null, quality: 'missing', reason: 'No value reported' })).toEqual({ value: 'No data', note: 'No value reported' });
    const bare: SensorReading = { id: 'x', label: 'X', group: 'imu', unit: 'm/s²', measured: 1.25, twin: null, residual: null, health: 'NORMAL', virtual: false };
    expect(formatReading(bare)).toEqual({ value: '1.25 m/s²' });
    expect(formatReading({ ...bare, quality: 'implausible', raw: null })).toEqual({ value: 'Rejected', note: 'Reported no value' });
  });

  it('covers every exposed channel without throwing', () => {
    for (const d of EXPOSED_SENSORS) expect(formatReading({ ...base, id: d.id, unit: d.unit, validRange: d.valid }).value.length).toBeGreaterThan(0);
  });
});
