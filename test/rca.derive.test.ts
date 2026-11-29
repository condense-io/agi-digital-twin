/** Pure helpers of the RCA feature: kit (keys, probabilities) and derive (inputs, DTC states, chains, seek, paths, watch). */
import { describe, expect, it } from 'vitest';
import { rngStream } from '@/core/rng';
import type { RcaResult } from '@/story/contracts';
import { compileStory } from '@/story/engine/compose';
import { StoryPlayer } from '@/story/engine/player';
import {
  breaches,
  causalChain,
  countInputs,
  countWord,
  dtcStates,
  edgeStatus,
  evidenceText,
  evidenceTime,
  evidenceWord,
  fmtNum,
  historyLabel,
  inputOf,
  latestEdgeRule,
  limitText,
  NBSP,
  parseWatchKey,
  resolutionView,
  sparkGeometry,
  watchKey,
} from '@/features/rca/derive';
import { LOG, secondsAbove, shiftTop2, valueAt } from '@/features/rca/kit';
import { rcaMeta } from '@/features/rca/meta';
import { bmsThermal } from '@/features/rca/scenarios/bmsThermal';
import { dcdc12v } from '@/features/rca/scenarios/dcdc12v';
import { inverterCooling } from '@/features/rca/scenarios/inverterCooling';
import { fakeFrame } from './storyFixtures';

describe('kit', () => {
  it('interpolates keys and measures the time above a level', () => {
    const k = [[0, 0], [10, 10], [20, 0]] as const;
    expect(valueAt(k, -5)).toBe(0);
    expect(valueAt(k, 5)).toBe(5);
    expect(valueAt(k, 15)).toBe(5);
    expect(valueAt(k, 30)).toBe(0);
    expect(secondsAbove(k, 5)).toBeCloseTo(10, 9);
    expect(secondsAbove(k, 10)).toBe(0);
  });

  it('shifts the top two probabilities without changing their order or sum', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const p = shiftTop2(rngStream(seed, 'test'), [0.55, 0.22, 0.13, 0.06, 0.04]);
      expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 9);
      for (let i = 1; i < p.length; i++) expect(p[i - 1]!).toBeGreaterThanOrEqual(p[i]!);
      expect(Math.abs(p[0]! - 0.55)).toBeLessThanOrEqual(0.03 + 1e-9);
    }
  });
});

describe('derive: inputs and labels', () => {
  it('maps evidence to the requirement inputs and counts them per RCA result', () => {
    expect(inputOf({ kind: 'dtc', code: 'P0A7E', status: 'confirmed' })).toBe('dtc');
    expect(inputOf({ kind: 'signal', channel: 'bms.mod5', label: 'x', value: 1, unit: '°C' })).toBe('signal');
    expect(inputOf({ kind: 'can', frameId: '0x1', bus: 'powertrain', note: 'x' })).toBe('can');
    expect(inputOf({ kind: 'log', source: LOG.drive, line: 'x' })).toBe('drive');
    expect(inputOf({ kind: 'log', source: LOG.event, line: 'x' })).toBe('event');
    expect(inputOf({ kind: 'log', source: LOG.health, line: 'x' })).toBe('health');
    expect(inputOf({ kind: 'log', source: LOG.rules, line: 'x' })).toBe('rules');
    expect(inputOf({ kind: 'log', source: 'Other', line: 'x' })).toBeNull();
    expect(inputOf({ kind: 'note', text: 'x' })).toBeNull();
    const r = compileStory(bmsThermal, 1).payload.rca as RcaResult;
    expect(countInputs(r)).toEqual({ dtc: 1, signal: 2, can: 1, drive: 1, event: 2, health: 1, rules: 1 });
  });

  it('formats numbers, history spans and limits', () => {
    expect(fmtNum(-2.4, 1)).toBe('\u22122.4');
    expect(fmtNum(-0.04, 1)).toBe('0.0');
    expect(fmtNum(null, 1)).toBe('—');
    expect(historyLabel(5400)).toBe(`1.5${NBSP}h`);
    expect(historyLabel(4320)).toBe(`1.2${NBSP}h`);
    expect(historyLabel(3600)).toBe(`1${NBSP}h`);
    expect(historyLabel(7200)).toBe(`2${NBSP}h`);
    expect(limitText({ max: 80 }, '°C')).toBe(`≤${NBSP}80${NBSP}°C`);
    expect(limitText({ min: 12.6 }, 'V')).toBe(`≥${NBSP}12.6${NBSP}V`);
    expect(limitText({ note: 'x' }, 'V')).toBeNull();
    expect(breaches(96.4, { max: 80 })).toBe(true);
    expect(breaches(13, { min: 12 })).toBe(false);
    expect(breaches(5, undefined)).toBe(false);
  });
});

describe('derive: DTC states and backtracking (rca.dcdc-12v, seed 1)', () => {
  const tl = compileStory(dcdc12v, 1);
  const p = new StoryPlayer(tl);
  const at = (t: number) => dtcStates(p.eventsUpTo(t), p.rcaAt(t));

  it('shows pending, confirmed and forecast codes as the chain unfolds', () => {
    expect(at(50)).toEqual([]);
    expect(at(100)).toEqual([{ code: 'P0A94', state: 'pending' }]);
    expect(at(120)).toEqual([{ code: 'P0A94', state: 'confirmed' }]);
    expect(at(150)).toEqual([
      { code: 'P0A94', state: 'confirmed' },
      { code: 'P0562', state: 'predicted' },
      { code: 'U0111', state: 'predicted' },
    ]);
    expect(at(195.2)).toEqual([
      { code: 'P0A94', state: 'confirmed' },
      { code: 'P0562', state: 'pending' },
      { code: 'U0111', state: 'predicted' },
    ]);
    expect(at(257).map((d) => d.state)).toEqual(['confirmed', 'confirmed', 'confirmed']);
  });

  it('backtracks U0111 to the first DC/DC symptom', () => {
    expect(causalChain(p.eventsUpTo(262)).map((e) => e.key)).toEqual(['backtrack', 'dtc-u0111', 'net-01', 'dip', 'dtc-p0562', 'lv-01', 'dtc-p0a94', 'lv-02', 'lv-low', 'droop']);
    expect(causalChain(p.eventsUpTo(262), 3)).toHaveLength(3);
  });
});

describe('derive: evidence seek targets', () => {
  it('finds the time of DTC, signal, CAN, fleet and rulebook evidence; notes have none', () => {
    const tl = compileStory(bmsThermal, 1);
    const dtcSet = tl.events.find((e) => e.key === 'dtc-set')!;
    expect(evidenceTime({ kind: 'dtc', code: 'P0A7E', status: 'confirmed' }, tl)).toEqual({ t: 57.5, eventId: dtcSet.id });
    expect(evidenceTime({ kind: 'signal', channel: 'cool.flow', label: 'x', value: 1, unit: 'L/min' }, tl)).toEqual({ t: 57.5, eventId: null });
    expect(evidenceTime({ kind: 'can', frameId: '0x3B4', bus: 'powertrain', note: 'x' }, tl)?.t).toBe(14);
    expect(evidenceTime({ kind: 'fleet', metric: 'Vehicles with low coolant flow after a hot soak', value: 1, unit: 'vehicles' }, tl)?.t).toBe(84);
    expect(evidenceTime({ kind: 'note', text: 'x' }, tl)).toBeNull();
    const inv = compileStory(inverterCooling, 1);
    expect(evidenceTime({ kind: 'log', source: LOG.rules, line: 'E-INV-01 v1 fired at 01:24' }, inv)?.t).toBe(84);
    expect(evidenceTime({ kind: 'log', source: LOG.event, line: 'No rule here' }, inv)).toBeNull();
  });
});

describe('derive: resolution paths (rca.bms-thermal, seed 1)', () => {
  const tl = compileStory(bmsThermal, 1);
  const p = new StoryPlayer(tl);
  const view = (t: number) => resolutionView(bmsThermal.resolution!, rcaMeta(bmsThermal.id).plan, tl, p.eventsUpTo(t), 'P0A7E');

  it('orders primary, also used, then the alternative with its catalogue text', () => {
    const v = view(40);
    expect(v.map((x) => `${x.path}:${x.role}`)).toEqual(['edge-self-fix:primary', 'in-car-notification:also', 'service-call:alternative']);
    expect(v[0]!.milestones.map((m) => m.done)).toEqual([true, true, false, false]);
    expect(v[2]!.note).toBe('If it repeats, the service centre checks the pump and the module cooling contact.');
    expect(v[2]!.milestones).toEqual([]);
  });

  it('marks the path of the latest completed milestone as active', () => {
    expect(view(10).find((x) => x.active)!.path).toBe('edge-self-fix');
    expect(view(120).find((x) => x.active)!.path).toBe('in-car-notification');
    expect(view(191).find((x) => x.active)!.path).toBe('edge-self-fix');
    expect(view(193).find((x) => x.active)!.path).toBe('in-car-notification');
    expect(view(240).filter((x) => x.active)).toHaveLength(1);
  });
});

describe('derive: edge status, evidence text, counts and sparklines', () => {
  it('follows the edge before the RCA: watching, DTC confirmed, freeze frame sent; latest rule detection', () => {
    const tl = compileStory(bmsThermal, 1);
    const p = new StoryPlayer(tl);
    expect(edgeStatus(p.eventsUpTo(10))).toEqual({ kind: 'watching' });
    expect(edgeStatus(p.eventsUpTo(58))).toEqual({ kind: 'dtc', code: 'P0A7E', t: 57.5 });
    expect(edgeStatus(p.eventsUpTo(70))).toEqual({ kind: 'uplinked', t: 61 });
    expect(latestEdgeRule(p.eventsUpTo(20))).toBeNull();
    expect(latestEdgeRule(p.eventsUpTo(45))!.key).toBe('therm-01');
    expect(latestEdgeRule(p.eventsUpTo(100))!.key).toBe('therm-02');
    expect(latestEdgeRule(p.eventsUpTo(239))!.key).toBe('therm-02');
  });

  it('writes one line per piece of evidence with its label', () => {
    expect(evidenceText({ kind: 'signal', channel: 'bms.mod5', label: 'Module 5 temperature', value: 96.2, unit: '°C', limit: 95 })).toBe(`Module 5 temperature: 96.2${NBSP}°C (limit 95${NBSP}°C)`);
    expect(evidenceText({ kind: 'signal', channel: 'bms.pack', label: 'Pack current', value: -2.4, unit: 'A' })).toBe(`Pack current: −2.4${NBSP}A`);
    expect(evidenceText({ kind: 'dtc', code: 'P0A7E', status: 'confirmed' })).toBe('P0A7E confirmed: Hybrid/EV battery pack over temperature');
    expect(evidenceText({ kind: 'can', frameId: '0x3B4', bus: 'powertrain', note: 'Pump at 100 %' })).toBe('Frame 0x3B4 on the powertrain bus: Pump at 100 %');
    expect(evidenceText({ kind: 'fleet', metric: 'Similar vehicles', value: 43, unit: 'vehicles' })).toBe(`Similar vehicles: 43${NBSP}vehicles`);
    expect(evidenceText({ kind: 'note', text: 'Plain note.' })).toBe('Plain note.');
    expect(evidenceWord({ kind: 'log', source: LOG.drive, line: 'x' })).toBe('Drive cycle');
    expect(evidenceWord({ kind: 'can', frameId: '0x1', bus: 'powertrain', note: 'x' })).toBe('CAN');
    expect(countWord(4)).toBe('four');
    expect(countWord(5, true)).toBe('Five');
    expect(countWord(12)).toBe('12');
  });

  it('scales a sparkline into its box with the limit inside the range', () => {
    const g = sparkGeometry([[-100, 0], [-50, 10], [0, 5]], 100, 200, 40, 20);
    expect(g.min).toBe(0);
    expect(g.max).toBe(10);
    expect(g.d.startsWith('M0.0 ')).toBe(true);
    expect(g.d).toContain('L200.0 ');
    expect(g.limitY).not.toBeNull();
    expect(g.limitY!).toBeGreaterThanOrEqual(0);
    expect(g.limitY!).toBeLessThan(40 * 0.1);
    const flat = sparkGeometry([[-10, 3], [0, 3]], 10, 100, 40);
    expect(flat.d).toBe('M0.0 20.0 L100.0 20.0');
    expect(flat.limitY).toBeNull();
  });
});

describe('derive: live watch values', () => {
  it('reads sensors and battery fields, subtracts, scales, flags breaches and round-trips through the key', () => {
    const f = fakeFrame(10, 50);
    f.battery.soc = 0.776;
    f.battery.powerKw = 12.34;
    f.sensors.find((s) => s.id === 'bms.vmax')!.measured = 3.84;
    f.sensors.find((s) => s.id === 'bms.vmin')!.measured = 3.65;
    f.sensors.find((s) => s.id === 'bms.vmin')!.health = 'ALARM';
    const watch = [
      { channel: 'bms.vmax', minus: 'bms.vmin', label: 'Spread', unit: 'V', dp: 3, max: 0.15 },
      { channel: 'battery.soc', label: 'Charge', unit: '%', dp: 1, scale: 100 },
      { channel: 'battery.powerKw', label: 'Power', unit: 'kW', dp: 1 },
      { channel: 'nope', label: 'Missing', unit: 'V', dp: 1 },
    ];
    const key = watchKey(f, watch);
    expect(key).toBe('0.190~ALARM~1|77.6~~0|12.3~~0|—~~0');
    expect(parseWatchKey(key, 4)).toEqual([
      { text: '0.190', health: 'ALARM', breach: true },
      { text: '77.6', health: null, breach: false },
      { text: '12.3', health: null, breach: false },
      { text: '—', health: null, breach: false },
    ]);
    expect(watchKey(null, watch)).toBe('');
    expect(parseWatchKey('', 2)).toEqual([
      { text: '—', health: null, breach: false },
      { text: '—', health: null, breach: false },
    ]);
  });
});
