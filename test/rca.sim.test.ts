/**
 * RCA stories end to end over the real (in-process) vehicle simulation: the overlay shows the story on real frames
 * (values, health, lamps, the derate) and the base drives line up with the storyline (parked at the U0111 reset,
 * switched off before the weld check).
 */
import { afterAll, describe, expect, it } from 'vitest';
import type { TwinFrame } from '@/core/contracts';
import { createSim } from '@/sim/realSim';
import { createStorySim, type StorySimController } from '@/story/storySim';
import { valueAt } from '@/features/rca/kit';
import { FLOW_KEYS, tempKeys } from '@/features/rca/scenarios/bmsThermal';

const sims: StorySimController[] = [];
afterAll(() => sims.forEach((s) => s.dispose()));

async function open(id: string, seed: number): Promise<StorySimController> {
  const sim = createStorySim(createSim({ worker: false }));
  sims.push(sim);
  await sim.load(id, seed);
  return sim;
}
function frameAt(sim: StorySimController, t: number): TwinFrame {
  sim.seek(t);
  return sim.current()!;
}
const sensor = (f: TwinFrame, id: string) => f.sensors.find((s) => s.id === id)!;

describe('rca.bms-thermal over the hot city drive (seed 1)', () => {
  it('shows the temperature, lamps and derate on real frames', async () => {
    const sim = await open('rca.bms-thermal', 1);
    expect(sim.base.scenarioId).toBe('coolant-flow-sensor');
    expect(sim.faults).toEqual([]);
    expect(sim.duration).toBe(240);
    const temp = tempKeys(sim.story!.timeline.signals.find((s) => s.channel === 'bms.mod5')!.keys[4]![1]);

    const f40 = frameAt(sim, 40);
    expect(sensor(f40, 'bms.mod5').measured).toBeCloseTo(valueAt(temp, 40), 6);
    expect(sensor(f40, 'bms.mod5').health).toBe('PENDING');
    expect(sensor(f40, 'cool.flow').measured).toBeCloseTo(valueAt(FLOW_KEYS, 40), 6);
    expect(f40.tellTales.BTEMP).toBe('YELLOW');

    const f100 = frameAt(sim, 100);
    expect(sensor(f100, 'bms.mod5').measured).toBeCloseTo(valueAt(temp, 100), 6);
    expect(sensor(f100, 'bms.mod5').health).toBe('ALARM');
    expect(sensor(f100, 'bms.mod5').diagnosis).toBe('PROCESS');
    expect(f100.battery.tMaxC).toBeCloseTo(valueAt(temp, 100), 6);
    expect(f100.tellTales.BTEMP).toBe('RED');

    let maxDerated = -Infinity;
    for (let t = 60; t <= 188; t += 1) maxDerated = Math.max(maxDerated, frameAt(sim, t).battery.powerKw);
    expect(maxDerated).toBeLessThanOrEqual(12 + 1e-9);
    let maxAfter = -Infinity;
    for (let t = 196; t <= 239; t += 1) maxAfter = Math.max(maxAfter, frameAt(sim, t).battery.powerKw);
    expect(maxAfter).toBeGreaterThan(14);

    const f200 = frameAt(sim, 200);
    expect(f200.tellTales.BTEMP).toBe('OFF');
    expect(sensor(f200, 'bms.mod5').health).toBe('NORMAL');
  }, 120_000);
});

describe('rca.dcdc-12v over the city drive', () => {
  for (const seed of [1, 7, 42]) {
    it(`is parked when the BECM drops off the bus (seed ${seed})`, async () => {
      const sim = await open('rca.dcdc-12v', seed);
      expect(sim.duration).toBe(265);
      for (let t = 254.5; t <= 265; t += 0.5) expect(Math.abs(frameAt(sim, t).speedKmh), `t = ${t}`).toBeLessThan(0.5);
      const f = frameAt(sim, 258);
      expect(f.tellTales.NET).toBe('RED');
      expect(f.tellTales.HV).toBe('RED');
      expect(f.tellTales.LV).toBe('RED');
      expect(sensor(f, 'bms.pack').health).toBe('STALE');
      expect(sensor(f, 'lv.batt').health).toBe('ALARM');
      expect(f.battery.powerKw).toBe(0);
    }, 120_000);
  }
});

describe('rca.contactor-stuck over the parking drive', () => {
  for (const seed of [1, 7, 42]) {
    it(`switches off before the weld check and shows the stuck contactor (seed ${seed})`, async () => {
      const sim = await open('rca.contactor-stuck', seed);
      const before = frameAt(sim, 89.9);
      expect(sensor(before, 'cool.pump').measured).toBeLessThan(1);
      expect(sensor(frameAt(sim, 91), 'bms.pack').measured).toBeCloseTo(-2.4, 6);
      const f = frameAt(sim, 100);
      expect(f.tellTales.HV).toBe('RED');
      expect(sensor(f, 'bms.pack').health).toBe('ALARM');
    }, 120_000);
  }
});
