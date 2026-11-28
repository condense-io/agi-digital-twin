import { describe, expect, it } from 'vitest';
import { TELL_TALES } from '@/core/contracts';
import { LAMP_SOURCES, lampsOfSensor, NO_LAMP_SENSORS } from '@/core/lamps';
import { SENSOR_IDS } from '@/core/sensors';
import { lampsFor } from '@/pages/twin/sensorMeta';
import { explainLamp, tooltipLines } from '@/pages/twin/sensorText';
import { lampMembers } from '@/pages/twin/hud/LampPopover';
import { framesBetween, frameAtT, run } from './helpers';

describe('warning lamps: one lamp → sensor table', () => {
  it('every lamp has a non-empty mapping of exposed sensors', () => {
    expect(Object.keys(LAMP_SOURCES).sort()).toEqual([...TELL_TALES].sort());
    for (const lamp of TELL_TALES) {
      const src = LAMP_SOURCES[lamp];
      expect(src.ids.length, lamp).toBeGreaterThan(0);
      for (const id of src.ids) expect(SENSOR_IDS, `${lamp} → ${id}`).toContain(id);
      expect(src.watches.length, lamp).toBeGreaterThan(10);
    }
  });

  it('every exposed sensor feeds at least one alarm lamp, or is listed as “no lamp”', () => {
    for (const id of SENSOR_IDS) {
      const lamps = lampsOfSensor(id);
      if (NO_LAMP_SENSORS.includes(id)) expect(lamps, `${id} is listed as no lamp`).toEqual([]);
      else expect(lamps.length, `${id} feeds no lamp and is not listed as “no lamp”`).toBeGreaterThan(0);
    }
    for (const id of NO_LAMP_SENSORS) expect(SENSOR_IDS).toContain(id);
    // the network lamp watches every channel for timeouts
    expect([...LAMP_SOURCES.NET.ids].sort()).toEqual([...SENSOR_IDS].sort());
    // the UI's alarm filter reads the same table
    for (const id of SENSOR_IDS) expect(lampsFor(id)).toEqual(lampsOfSensor(id));
  });

  it('the twin lights exactly the lamps the table says, frame by frame', { timeout: 120_000 }, () => {
    const runs = [
      run({ scenarioId: 'ws-fl-dropout' }),
      run({ scenarioId: 'uss-blocked-reverse' }),
      run({ scenarioId: 'coolant-flow-sensor' }),
      run({ scenarioId: 'city-breakers', faults: [{ id: 'nan5', target: 'bms.mod5', kind: 'nan', atS: 50, durationS: 20 }] }),
    ];
    let lit = 0;
    for (const r of runs) {
      for (const f of framesBetween(r, 0, r.history.durationS).filter((_, i) => i % 5 === 0)) {
        for (const lamp of TELL_TALES) {
          const src = LAMP_SOURCES[lamp];
          const members = f.sensors.filter((s) => src.ids.includes(s.id));
          const expectOn = src.timeouts ? members.some((s) => s.health === 'STALE') : members.some((s) => s.health === 'ALARM' || s.health === 'STALE');
          const on = f.tellTales[lamp] === 'YELLOW' || f.tellTales[lamp] === 'RED';
          expect(on, `${r.scenarioId} t=${f.t.toFixed(2)} ${lamp}`).toBe(expectOn);
          if (on) lit++;
        }
      }
    }
    expect(lit).toBeGreaterThan(100);
    // a channel that stops arriving lights its own lamp and the network lamp
    const f = frameAtT(runs[3]!, 60);
    expect(f.tellTales.BTEMP).toBe('YELLOW');
    expect(f.tellTales.NET).toBe('YELLOW');
  });
});

describe('lamp popover content', () => {
  it('ABS during the wheel-speed dropout: the FL channel, live values, and why the lamp is lit', () => {
    const r = run({ scenarioId: 'ws-fl-dropout' });
    const fault = r.scriptedFaults[0]!;
    const f = frameAtT(r, fault.atS + 2);
    expect(f.tellTales.ABS).toBe('YELLOW');
    const members = lampMembers('ABS', f.sensors);
    expect(members.map((s) => s.id)).toEqual(['ws.fl', 'ws.fr', 'ws.rl', 'ws.rr']);
    const why = explainLamp(f.tellTales.ABS, members)!;
    expect(why).toMatch(/^Wheel speed FL reads 0\.0 km\/h; the estimate is \d+\.\d km\/h\. The estimate replaces it as a virtual value\.$/);
    // the popover rows and the 3D hotspot tooltip say the same thing (sensorText.ts)
    const fl = members[0]!;
    expect(tooltipLines(fl)[0]).toBe('Wheel speed · front left');
    expect(tooltipLines(fl)[1]).toBe('▲ Alarm · ◆ Virtual value · Sensor fault');
    expect(explainLamp('OFF', members)).toBeNull();
  });

  it('the network lamp lists only the channels that timed out', () => {
    const r = run({ scenarioId: 'city-breakers', faults: [{ id: 'nan5', target: 'bms.mod5', kind: 'nan', atS: 50, durationS: 20 }] });
    const f = frameAtT(r, 60);
    expect(lampMembers('NET', f.sensors).map((s) => s.id)).toEqual(['bms.mod5']);
    expect(explainLamp(f.tellTales.NET, lampMembers('NET', f.sensors))).toMatch(/^Module 5 temperature has stopped reporting\. The estimate \(.+\) is used in its place\.$/);
  });
});
